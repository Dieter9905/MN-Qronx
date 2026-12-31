"""Fine-tune ViT5 (+QLoRA 4-bit, vừa GPU 4GB như RTX 3050 Laptop)
cho task parse tiếng Việt → JSON công việc.

Input : "parse: Hôm nay là thứ Hai, ngày 22/09/2026. Sáng 7h tập gym..."
Target: '{"tasks":[{...}]}'  (đúng ai/dataset_schema.json)

VD:  python train.py --train data/train.jsonl --eval data/eval.jsonl --out checkpoints/v1
     python train.py --demo   (khói: 200 mẫu, 1 epoch, CPU/GPU đều chạy)
"""
import argparse
import json
import os
import platform
import random
import shutil
import subprocess
import sys
import time
from datetime import datetime

import numpy as np

# Console Windows mặc định là cp1252 → in tiếng Việt sẽ UnicodeEncodeError.
for _stream in (sys.stdout, sys.stderr):
    if hasattr(_stream, "reconfigure"):
        try:
            _stream.reconfigure(encoding="utf-8", errors="replace")
        except (ValueError, OSError):
            pass

PREFIX = "parse: "
SRC_LEN, TGT_LEN = 320, 768  # câu dài 4-5 việc JSON ~600 token


# ─── Hai dạng target ────────────────────────────────────────────────
# "full"    — y nguyên nhãn: có dueAt, reminders, date của ràng buộc.
# "compact" — BỎ hết phần thời gian tuyệt đối.
#
# Vì sao cắt: `serve._merge_hybrid` LUÔN lấy dueAt/reminders của parser luật,
# kể cả khi model có sinh ra — nghĩa là phần dài nhất, khó nhất của target
# đang được sinh ra rồi ném đi. Đo trên v8: due_hour chỉ 25 % (luật ~100 %),
# và đúng phần `constraints` dài dòng là chỗ model kẹt vòng lặp tới hết
# 600 token. Cắt đi thì target ngắn ~3 lần và model chỉ còn học ĐÚNG ba thứ
# nó thật sự đóng góp: tách việc, đặt tiêu đề, nhận ràng buộc.
COMPACT_TASK_KEYS = ["title", "priority", "repeatType", "repeatDays", "categoryName"]
COMPACT_CON_KEYS = ["kind", "when"]


# Trường mang giá trị mặc định thì BỎ LUÔN khỏi target: "priority":"MEDIUM" và
# "repeatType":"NONE" chiếm chỗ ở gần như mọi việc mà không dạy model điều gì.
# Thiếu trường = mặc định (đúng như backend đang sanitize).
COMPACT_DEFAULTS = {"priority": "MEDIUM", "repeatType": "NONE",
                    "repeatDays": [], "categoryName": None}


def compact_output(out):
    tasks = []
    for t in out.get("tasks", []):
        row = {"title": t.get("title")}
        for k in COMPACT_TASK_KEYS[1:]:
            v = t.get(k)
            if v not in (None, "", []) and v != COMPACT_DEFAULTS.get(k):
                row[k] = v
        tasks.append(row)
    return {
        "tasks": tasks,
        "constraints": [{k: c.get(k) for k in COMPACT_CON_KEYS}
                        for c in out.get("constraints", [])],
    }


def load_pairs(path, limit=None, target="full"):
    pairs = []
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            obj = json.loads(line)
            src = PREFIX + obj["input"][:2000]
            out = compact_output(obj["output"]) if target == "compact" else obj["output"]
            tgt = json.dumps(out, ensure_ascii=False)
            pairs.append((src, tgt))
            if limit and len(pairs) >= limit:
                break
    return pairs


def brace_warmup_inprocess_unused(model, tok, pairs, lr=1e-3, steps=40,
                                  max_pairs=80, log=print):
    """ĐÃ BỎ KHỎI LUỒNG — chỉ giữ để đối chiếu, KHÔNG gọi.

    Gọi hàm này ngay sau `Trainer.train()` (model còn trong bộ nhớ) thì KHÔNG
    cập nhật được gì: gradient chảy vào tensor khác với tensor được truyền cho
    optimizer, đo được loss tại ngoặc 11,603 → 10,987 và norm đứng yên. Đường
    chạy đúng là `warmup.warmup_checkpoint()` trên checkpoint ĐÃ LƯU rồi
    `continue_train.continue_train()`.

    Giai đoạn 2 — bắt buộc, nếu không model KHÔNG sinh được JSON.

    Hai hàng embedding của '{' '}' được thêm mới nên khởi tạo ngẫu nhiên. Trong
    lần chạy 250 bước × LR 2e-4, chúng gần như không dịch chuyển: đo trên
    checkpoints/v2 thấy loss tại MỌI vị trí ngoặc ≈ 11,5 (p ≈ 1,6e-6, tức ngẫu
    nhiên) trong khi mọi vị trí khác ≈ 0,00 — model thuộc làu nội dung nhưng
    không thể phát ra ngoặc ⇒ output không phải JSON. LR 2e-4 quá nhỏ cho hai
    hàng còn lại ở giá trị khởi tạo. Giai đoạn này chỉ huấn luyện riêng 2 hàng
    đó với LR cao hơn, giữ nguyên toàn bộ phần còn lại (LoRA + base).
    """
    import torch

    lb = tok.convert_tokens_to_ids("{")
    rb = tok.convert_tokens_to_ids("}")
    unk = tok.unk_token_id
    if lb in (None, unk) or rb in (None, unk):
        log("!! tokenizer thiếu token '{' '}' — bỏ qua warmup")
        return
    target = None
    for name, mod in model.named_modules():
        if "lm_head" in name and name.endswith("modules_to_save.default"):
            target = mod.weight
    if target is None:
        log("!! không thấy lm_head trong modules_to_save — bỏ qua warmup")
        return

    model.gradient_checkpointing_disable()  # không cần, và tránh lỗi "no input requires grad"
    model.eval()
    sample = pairs[:max_pairs]
    enc = []
    for src, tgt in sample:
        e = tok(src, truncation=True, max_length=SRC_LEN)
        lab = tok(tgt, truncation=True, max_length=TGT_LEN)["input_ids"]
        enc.append((e, lab))

    def brace_loss():
        model.eval()
        tot = n = 0
        with torch.no_grad():
            for e, lab in enc[:10]:
                ids = torch.tensor([lab]).to(model.device)
                src = {k: torch.tensor([v]).to(model.device) for k, v in e.items()}
                lg = model(**src, labels=ids).logits[0].float()
                ls = torch.nn.functional.cross_entropy(lg, ids[0], reduction="none")
                for i, t in enumerate(lab):
                    if t in (lb, rb):
                        tot += ls[i].item()
                        n += 1
        return tot / max(n, 1)

    before = brace_loss()
    log(f"brace warmup: loss tại ngoặc trước = {before:.3f} "
        f"(lr={lr:g}, {steps} bước, {len(enc)} mẫu)")
    for p in model.parameters():
        p.requires_grad_(False)
    target.requires_grad_(True)
    opt = torch.optim.AdamW([target], lr=lr, eps=1e-6)
    mask = torch.zeros_like(target)
    mask[[lb, rb]] = 1.0
    model.train()
    for s in range(steps):
        e, lab = enc[s % len(enc)]
        src = {k: torch.tensor([v]).to(model.device) for k, v in e.items()}
        ids = torch.tensor([lab]).to(model.device)
        loss = model(**src, labels=ids).loss
        opt.zero_grad()
        loss.backward()
        target.grad.mul_(mask)  # chỉ 2 hàng ngoặc được cập nhật
        opt.step()
    after = brace_loss()
    log(f"brace warmup: loss tại ngoặc sau  = {after:.3f}"
        f" | norm ngoặc mở = {target[lb].norm().item():.1f}"
        f" | ngoặc đóng = {target[rb].norm().item():.1f}"
        f" (trung vị các hàng gốc ≈ 60)")
    model.config.use_cache = True


def set_seed(seed=42):
    import torch
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)
    if torch.cuda.is_available():
        torch.cuda.manual_seed_all(seed)


# ─── Log cuối buổi train ────────────────────────────────────────────
# Train xong mà chỉ còn thư mục checkpoint thì một tuần sau không ai nhớ bản
# này train bằng dữ liệu nào, LR bao nhiêu, loss ra sao — và không so được hai
# bản với nhau. Mỗi lần chạy ghi 2 file NGAY TRONG checkpoint:
#   · train-log.json    — máy đọc (so sánh, vẽ biểu đồ)
#   · TRAIN-REPORT.md   — người đọc (dán vào báo cáo, xem nhanh trên VPS)
def _env_info():
    info = {"python": sys.version.split()[0], "platform": platform.platform()}
    try:
        import torch
        info["torch"] = torch.__version__
        info["cuda"] = torch.version.cuda
        info["gpu"] = torch.cuda.get_device_name(0) if torch.cuda.is_available() else None
    except Exception:
        pass
    try:
        import transformers
        info["transformers"] = transformers.__version__
    except Exception:
        pass
    try:
        info["gitCommit"] = subprocess.run(
            ["git", "rev-parse", "--short", "HEAD"],
            capture_output=True, text=True, timeout=5,
            cwd=os.path.dirname(os.path.abspath(__file__)),
        ).stdout.strip() or None
    except Exception:
        info["gitCommit"] = None
    return info


def _epoch_rows(history):
    """Gộp log_history của Trainer thành một hàng mỗi epoch: loss train + eval."""
    rows = {}
    for h in history or []:
        ep = h.get("epoch")
        if ep is None:
            continue
        key = round(float(ep), 3)
        row = rows.setdefault(key, {"epoch": key, "trainLoss": None, "evalLoss": None})
        if "loss" in h:
            row["trainLoss"] = round(float(h["loss"]), 4)
        if "eval_loss" in h:
            row["evalLoss"] = round(float(h["eval_loss"]), 4)
            if h.get("eval_runtime") is not None:
                row["evalSeconds"] = round(float(h["eval_runtime"]), 1)
    return [rows[k] for k in sorted(rows)]


def write_train_log(out_dir, args, stats):
    """Ghi train-log.json + TRAIN-REPORT.md vào thư mục checkpoint."""
    os.makedirs(out_dir, exist_ok=True)
    epochs = _epoch_rows(stats.get("logHistory"))
    best = min((e["evalLoss"] for e in epochs if e["evalLoss"] is not None), default=None)
    log = {
        "finishedAt": datetime.now().astimezone().isoformat(timespec="seconds"),
        "durationMinutes": stats.get("durationMinutes"),
        "checkpoint": os.path.abspath(out_dir),
        "baseModel": args.base,
        "data": {
            "trainFile": args.train, "evalFile": args.eval,
            "trainSamples": stats.get("trainSamples"),
            "evalSamples": stats.get("evalSamples"),
        },
        "targetFormat": getattr(args, "target", "full"),
        "hyperparams": {
            "epochs": args.epochs, "learningRate": args.lr, "seed": args.seed,
            "fullFineTune": bool(getattr(args, "full", False)),
            "batchSize": args.batch if getattr(args, "full", False) else 1,
            "gradAccum": 1 if getattr(args, "full", False) else 16, "quantized4bit": bool(stats.get("quantized")),
            "lora": None if getattr(args, "full", False) else {"r": 8, "alpha": 16, "dropout": 0.05,
                     "targetModules": ["q", "v"], "modulesToSave": ["lm_head", "shared"]},
            "srcLen": SRC_LEN, "tgtLen": TGT_LEN,
            "braceWarmup": not args.no_brace_warmup,
            "braceLr": args.brace_lr, "braceSteps": args.brace_steps,
            "extraSteps": args.extra_steps,
        },
        "tokenizer": {"size": stats.get("tokenizerSize"), "addedTokens": stats.get("addedTokens")},
        "trainableParams": stats.get("trainableParams"),
        "metrics": {"bestEvalLoss": best, "finalTrainLoss": stats.get("finalTrainLoss"),
                    "epochs": epochs},
        "postSteps": stats.get("postSteps", {}),
        "env": _env_info(),
    }
    json_path = os.path.join(out_dir, "train-log.json")
    with open(json_path, "w", encoding="utf-8") as f:
        json.dump(log, f, ensure_ascii=False, indent=2)

    lines = [
        f"# Báo cáo huấn luyện — {os.path.basename(os.path.abspath(out_dir))}",
        "",
        f"- Kết thúc: **{log['finishedAt']}** · thời gian chạy: **{log['durationMinutes']} phút**",
        f"- Model gốc: `{args.base}` · checkpoint: `{log['checkpoint']}`",
        f"- Dữ liệu: `{args.train}` ({stats.get('trainSamples')} mẫu) / "
        f"`{args.eval}` ({stats.get('evalSamples')} mẫu)",
        f"- Thiết bị: {log['env'].get('gpu') or 'CPU'} · torch {log['env'].get('torch')} "
        f"· transformers {log['env'].get('transformers')} · commit `{log['env'].get('gitCommit')}`",
        "",
        "## Thông số",
        "",
        "| Thông số | Giá trị |",
        "| --- | --- |",
        f"| dạng target | {getattr(args, 'target', 'full')} |",
        f"| epochs | {args.epochs} |",
        f"| learning rate | {args.lr} |",
        f"| batch × tích luỹ | {f'{args.batch} × 1' if getattr(args, 'full', False) else '1 × 16'} |",
        f"| lượng tử 4-bit | {'có' if stats.get('quantized') else 'không'} |",
        ("| LoRA | không — full fine-tune toàn bộ trọng số |" if getattr(args, "full", False)
         else "| LoRA | r=8, alpha=16, dropout=0.05, target q/v, lưu thêm lm_head+shared |"),
        f"| độ dài vào/ra | {SRC_LEN} / {TGT_LEN} token |",
        f"| tham số huấn luyện | {stats.get('trainableParams') or '—'} |",
        f"| warmup 2 hàng ngoặc | {'có' if not args.no_brace_warmup else 'KHÔNG'} "
        f"(lr={args.brace_lr}, {args.brace_steps} bước) |",
        f"| train chung sau warmup | {args.extra_steps} bước |",
        f"| seed | {args.seed} |",
        "",
        "## Kết quả theo epoch",
        "",
        "| Epoch | Loss train | Loss eval |",
        "| --- | --- | --- |",
    ]
    for e in epochs:
        lines.append(f"| {e['epoch']} | {e['trainLoss'] if e['trainLoss'] is not None else '—'} "
                     f"| {e['evalLoss'] if e['evalLoss'] is not None else '—'} |")
    lines += [
        "",
        f"**Eval loss tốt nhất: {best if best is not None else '—'}** "
        "(checkpoint đã lưu là bản tốt nhất — `load_best_model_at_end`).",
        "",
    ]
    post = stats.get("postSteps") or {}
    if post:
        lines += ["## Bước sau khi train", ""]
        for k, v in post.items():
            lines.append(f"- {k}: {v}")
        lines.append("")
    lines += [
        "## Việc cần làm tiếp",
        "",
        "1. Chấm điểm: `python evaluate.py --ckpt " + out_dir + " --test data/eval.jsonl`",
        "2. Đạt yêu cầu thì đổi tên thành `checkpoints/best` rồi copy lên VPS "
        "(`/opt/mn-qronx/ai/checkpoints/best`), `systemctl restart mn-qronx-ai`.",
        "3. Kiểm tra `GET /health` phải báo `engine: model+rule`.",
        "",
        "Chi tiết: ai/TRAINING.md",
    ]
    md_path = os.path.join(out_dir, "TRAIN-REPORT.md")
    with open(md_path, "w", encoding="utf-8") as f:
        f.write("\n".join(lines))
    print(f"→ log huấn luyện: {json_path}")
    print(f"→ báo cáo       : {md_path}")
    return log


def train_full(args, tok, train_pairs, eval_pairs):
    """Full fine-tune — đường train CHÍNH từ v10.

    Đường LoRA + 4-bit cũ cho kết quả tệ (v7–v9: tách đúng số việc 37–55 %). Ba
    nghi phạm: phần tính toán 4-bit chạy fp16 (họ T5 hay tràn số ở fp16), LoRA
    rank 8 quá hẹp cho việc học cả một định dạng đầu ra, và batch 1 × tích luỹ
    16 chỉ còn ~600 bước cập nhật. ViT5-base 226M đủ nhỏ để fine-tune toàn bộ
    trên 4 GB: trọng số fp32, tính bf16, Adafactor (gần như không tốn bộ nhớ
    trạng thái). Hai hàng '{' '}' học cùng mọi trọng số khác nên không cần
    warmup ngoặc hay continue_train.
    """
    import torch
    from datasets import Dataset
    from transformers import (AutoModelForSeq2SeqLM, DataCollatorForSeq2Seq,
                              Trainer, TrainingArguments)

    added = tok.add_tokens(["{", "}"], special_tokens=False)
    model = AutoModelForSeq2SeqLM.from_pretrained(args.base)
    model.resize_token_embeddings(len(tok))
    model.config.use_cache = False
    model.gradient_checkpointing_enable()

    def tok_fn(batch):
        enc = tok(batch["src"], truncation=True, max_length=SRC_LEN)
        enc["labels"] = tok(text_target=batch["tgt"], truncation=True,
                            max_length=TGT_LEN)["input_ids"]
        return enc

    def ds(pairs):
        return Dataset.from_dict(
            {"src": [p[0] for p in pairs], "tgt": [p[1] for p in pairs]}
        ).map(tok_fn, batched=True, remove_columns=["src", "tgt"])

    use_cuda = torch.cuda.is_available()
    targs = TrainingArguments(
        output_dir=args.out,
        num_train_epochs=args.epochs,
        learning_rate=args.lr,
        warmup_ratio=0.05,
        per_device_train_batch_size=args.batch,
        per_device_eval_batch_size=args.batch,
        optim="adafactor",
        bf16=use_cuda and torch.cuda.is_bf16_supported(),
        group_by_length=True,
        eval_strategy="epoch",
        save_strategy="epoch",
        save_only_model=True,
        save_total_limit=1,
        load_best_model_at_end=True,
        metric_for_best_model="eval_loss",
        greater_is_better=False,
        logging_steps=50,
        report_to="none",
        seed=args.seed,
    )
    trainer = Trainer(model=model, args=targs, train_dataset=ds(train_pairs),
                      eval_dataset=ds(eval_pairs),
                      data_collator=DataCollatorForSeq2Seq(tok, model=model), tokenizer=tok)
    t0 = time.time()
    result = trainer.train()

    model.config.use_cache = True
    model.half()  # 450 MB thay vì 900 MB; from_pretrained tự đổi lại fp32 khi nạp
    model.save_pretrained(args.out)
    tok.save_pretrained(args.out)
    with open(os.path.join(args.out, "target_format.txt"), "w", encoding="utf-8") as f:
        f.write(args.target)
    for name in os.listdir(args.out):  # checkpoint trung gian đã gộp vào bản tốt nhất
        if name.startswith("checkpoint-"):
            shutil.rmtree(os.path.join(args.out, name), ignore_errors=True)
    args.no_brace_warmup, args.extra_steps = True, 0
    write_train_log(args.out, args, {
        "trainSamples": len(train_pairs), "evalSamples": len(eval_pairs),
        "quantized": False, "tokenizerSize": len(tok), "addedTokens": added,
        "trainableParams": sum(p.numel() for p in model.parameters()),
        "durationMinutes": round((time.time() - t0) / 60, 1),
        "logHistory": list(trainer.state.log_history),
        "finalTrainLoss": round(float(result.training_loss), 4),
        "postSteps": {"chế độ": f"full fine-tune, batch {args.batch}, Adafactor, bf16"},
    })


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--train", default="data/train.jsonl")
    ap.add_argument("--eval", default="data/eval.jsonl")
    ap.add_argument("--out", default="checkpoints/v1")
    ap.add_argument("--base", default="VietAI/vit5-base")
    ap.add_argument("--epochs", type=int, default=5)
    ap.add_argument("--lr", type=float, default=2e-4)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--no-quant", action="store_true",
                    help="tắt 4-bit (chỉ khi VRAM >= 12GB)")
    ap.add_argument("--demo", action="store_true")
    ap.add_argument("--brace-lr", type=float, default=1e-3,
                    help="LR cho giai đoạn warmup 2 hàng ngoặc")
    ap.add_argument("--brace-steps", type=int, default=40)
    ap.add_argument("--extra-steps", type=int, default=1500,
                    help="số bước huấn luyện CHUNG (LoRA + 2 hàng ngoặc) sau "
                         "warmup; 0 = tắt (chỉ train, xem continue_train.py)")
    ap.add_argument("--no-brace-warmup", action="store_true",
                    help="tắt warmup (CHỈ để tái hiện lỗi cũ: model sẽ không sinh được JSON)")
    ap.add_argument("--limit", type=int, default=None,
                    help="giới hạn số mẫu train (smoke test)")
    ap.add_argument("--full", action="store_true",
                    help="fine-tune TOÀN BỘ trọng số, không LoRA, không 4-bit "
                         "(bf16). Vừa 4GB VRAM vì ViT5-base chỉ 226M tham số")
    ap.add_argument("--batch", type=int, default=8, help="batch size của chế độ --full")
    ap.add_argument("--target", choices=["full", "compact"], default="compact",
                    help="compact (mặc định từ v9) = bỏ dueAt/reminders khỏi target, "
                         "để parser luật lo phần thời gian; full = nhãn nguyên bản")
    args = ap.parse_args()
    set_seed(args.seed)

    import torch
    from datasets import Dataset
    from transformers import (
        AutoTokenizer, AutoModelForSeq2SeqLM,
        BitsAndBytesConfig, DataCollatorForSeq2Seq,
        TrainingArguments, Trainer,
    )
    from peft import LoraConfig, get_peft_model, TaskType, prepare_model_for_kbit_training

    use_cuda = torch.cuda.is_available()
    print(f"device: {'cuda:' + torch.cuda.get_device_name(0) if use_cuda else 'cpu'}")

    train_pairs = load_pairs(args.train, target=args.target,
                            limit=args.limit or (200 if args.demo else None))
    eval_pairs = (load_pairs(args.eval, target=args.target) if args.eval
                  else train_pairs[-50:])
    print(f"target: {args.target} | dài trung bình "
          f"{sum(len(t) for _, t in train_pairs) / max(1, len(train_pairs)):.0f} ký tự")
    if args.demo:
        args.epochs = 1
    print(f"train: {len(train_pairs)} | eval: {len(eval_pairs)}")

    tok = AutoTokenizer.from_pretrained(args.base)
    if args.full:
        train_full(args, tok, train_pairs, eval_pairs)
        return
    # ViT5 KHÔNG có token cho '{' '}' → mọi dấu ngoặc nhọn trong JSON target bị
    # mã hoá thành <unk>, nên model không thể học sinh ra JSON hợp lệ. Thêm 2
    # token này rồi mở rộng embedding — bắt buộc, phải làm TRƯỚC khi train.
    added = tok.add_tokens(["{", "}"], special_tokens=False)
    print(f"tokenizer: {len(tok)} token (thêm {added} token: '{{' '}}')")
    if use_cuda and not args.no_quant:
        model = AutoModelForSeq2SeqLM.from_pretrained(
            args.base,
            quantization_config=BitsAndBytesConfig(
                load_in_4bit=True, bnb_4bit_quant_type="nf4",
                bnb_4bit_compute_dtype=torch.float16),
            device_map="auto")
        model = prepare_model_for_kbit_training(model)
    else:
        model = AutoModelForSeq2SeqLM.from_pretrained(args.base)
    model.resize_token_embeddings(len(tok))
    model = get_peft_model(model, LoraConfig(
        task_type=TaskType.SEQ_2_SEQ_LM, r=8, lora_alpha=16,
        lora_dropout=0.05, target_modules=["q", "v"],
        # Bắt buộc: lm_head/shared phải được huấn luyện VÀ lưu lại, nếu không
        # hàng embedding mới của '{' '}' chỉ là trung bình ngẫu nhiên và mất khi save.
        modules_to_save=["lm_head", "shared"]))
    model.config.use_cache = False  # bắt buộc khi gradient checkpointing
    model.gradient_checkpointing_enable()
    model.print_trainable_parameters()

    def tok_fn(batch):
        src = tok(batch["src"], truncation=True, max_length=SRC_LEN)
        with tok.as_target_tokenizer():
            tgt = tok(batch["tgt"], truncation=True, max_length=TGT_LEN)
        src["labels"] = tgt["input_ids"]
        return src

    train_ds = Dataset.from_dict(
        {"src": [p[0] for p in train_pairs], "tgt": [p[1] for p in train_pairs]}
    ).map(tok_fn, batched=True, remove_columns=["src", "tgt"])
    eval_ds = Dataset.from_dict(
        {"src": [p[0] for p in eval_pairs], "tgt": [p[1] for p in eval_pairs]}
    ).map(tok_fn, batched=True, remove_columns=["src", "tgt"])

    targs = TrainingArguments(
        output_dir=args.out,
        num_train_epochs=args.epochs,
        learning_rate=args.lr,
        per_device_train_batch_size=1,      # 4GB VRAM: batch 1 × tích lũy 16
        gradient_accumulation_steps=16,
        per_device_eval_batch_size=1,
        eval_strategy="epoch",
        save_strategy="epoch",
        load_best_model_at_end=True,        # chỉ giữ checkpoint eval tốt nhất
        metric_for_best_model="eval_loss",
        greater_is_better=False,
        logging_steps=20,
        report_to="none",
        seed=args.seed,
    )
    trainer = Trainer(
        model=model,
        args=targs,
        train_dataset=train_ds,
        eval_dataset=eval_ds,
        data_collator=DataCollatorForSeq2Seq(tok, model=model),
        tokenizer=tok,
    )
    t0 = time.time()
    train_result = trainer.train()
    # LƯU TRƯỚC rồi mới warmup — thứ tự này là bắt buộc, xem warmup.py.
    model.save_pretrained(args.out)
    tok.save_pretrained(args.out)
    # Đánh dấu dạng target: evaluate.py đọc file này để biết có chấm due_day/
    # due_hour hay không, serve.py để biết phải lấy ngày giờ từ luật.
    with open(os.path.join(args.out, "target_format.txt"), "w", encoding="utf-8") as f:
        f.write(args.target)
    print(f"OK → checkpoint tốt nhất: {args.out} (target={args.target})")

    # Gom thống kê cho log cuối buổi — ghi ở cuối hàm, SAU warmup/continue để
    # báo cáo phản ánh đúng checkpoint thật sự nằm trong thư mục.
    stats = {
        "trainSamples": len(train_pairs),
        "evalSamples": len(eval_pairs),
        "quantized": bool(use_cuda and not args.no_quant),
        "tokenizerSize": len(tok),
        "addedTokens": added,
        "trainableParams": sum(p.numel() for p in model.parameters() if p.requires_grad),
        "durationMinutes": round((time.time() - t0) / 60, 1),
        "logHistory": list(getattr(trainer.state, "log_history", [])),
        "finalTrainLoss": round(float(train_result.training_loss), 4)
        if getattr(train_result, "training_loss", None) is not None else None,
        "postSteps": {},
    }

    if not args.no_brace_warmup:
        # Bắt buộc: nếu bỏ, model học thuộc nội dung nhưng không phát ra được '{'
        # '}' ⇒ output không phải JSON (đúng lỗi của checkpoints/v1 và v2).
        # PHẢI gọi warmup_checkpoint trên bản ĐÃ LƯU: gọi cùng đoạn code đó khi
        # model còn trong bộ nhớ thì gradient chảy vào tensor khác với tensor
        # truyền cho optimizer nên không cập nhật gì (loss 11,60 → 10,99).
        from warmup import warmup_checkpoint
        ok_warm = warmup_checkpoint(args.out, lr=args.brace_lr, steps=args.brace_steps)
        stats["postSteps"]["warmup 2 hàng ngoặc"] = (
            f"{'đạt' if ok_warm else 'KHÔNG đạt'} (lr={args.brace_lr}, {args.brace_steps} bước)")
        if not ok_warm:
            print("!! warmup 2 hàng ngoặc KHÔNG đạt → model sẽ không sinh được "
                  "ngoặc, output không phải JSON (xem warmup.py --dry-run)")

    if args.extra_steps:
        # Bắt buộc nếu muốn dùng được: sau khi 2 hàng ngoặc đổi hướng, LoRA đã
        # học với hướng CŨ nên phải huấn luyện chung thêm (xem continue_train.py).
        from continue_train import continue_train
        continue_train(args.out, steps=args.extra_steps, lr=args.lr,
                       out=args.out)
        stats["postSteps"]["train chung sau warmup"] = f"{args.extra_steps} bước (lr={args.lr})"

    stats["durationMinutes"] = round((time.time() - t0) / 60, 1)
    write_train_log(args.out, args, stats)


if __name__ == "__main__":
    main()
