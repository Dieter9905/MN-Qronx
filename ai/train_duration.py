"""Train model đoán THỜI LƯỢNG một công việc (lớp 2 — xem ai/TRAINING.md mục 9).

Không phải mạng nơ-ron: dữ liệu là tiêu đề ngắn + vài trường bối cảnh, vài
nghìn dòng. TF-IDF (từ + chữ) + Ridge trên log(phút) học nhanh (vài giây, CPU),
không overfit, và quan trọng nhất là **đo được** — nếu không thắng nổi bảng từ
khoá đang chạy thì script tự báo và khuyên đừng deploy.

Dữ liệu vào: JSONL do backend/scripts/export-ai-duration.mjs xuất
    {"title": "Họp team", "minutes": 55, "hour": 9, "weekday": 3,
     "priority": "HIGH", "category": "Công việc"}

Chạy:
    python train_duration.py --data data/duration.jsonl --out checkpoints/duration
"""
import argparse
import json
import math
import os
import platform
import subprocess
import sys
import time
from datetime import datetime

for _stream in (sys.stdout, sys.stderr):
    if hasattr(_stream, "reconfigure"):
        try:
            _stream.reconfigure(encoding="utf-8", errors="replace")
        except (ValueError, OSError):
            pass

HERE = os.path.dirname(os.path.abspath(__file__))
# Ít hơn ngần này thì học thuộc vài câu rồi đoán bừa phần còn lại.
MIN_ROWS = 200


def load_rows(path):
    rows = []
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            o = json.loads(line)
            title = str(o.get("title") or "").strip()
            minutes = o.get("minutes")
            if not title or not isinstance(minutes, (int, float)):
                continue
            if not (3 <= minutes <= 8 * 60):
                continue
            rows.append(o)
    return rows


def featurize(rows):
    """Văn bản = tiêu đề + bối cảnh dạng token (giờ, thứ, ưu tiên, danh mục).

    Nhét bối cảnh vào cùng một chuỗi thay vì ghép ma trận: đơn giản hơn nhiều
    mà TF-IDF vẫn tách được, vì các token này không bao giờ trùng tiếng Việt
    thường ("h09", "wd3", "pri_HIGH").
    """
    out = []
    for o in rows:
        bits = [str(o.get("title") or "")]
        if o.get("hour") is not None:
            bits.append(f"h{int(o['hour']):02d}")
        if o.get("weekday") is not None:
            bits.append(f"wd{int(o['weekday'])}")
        if o.get("priority"):
            bits.append(f"pri_{o['priority']}")
        if o.get("category"):
            bits.append("cat_" + str(o["category"]).replace(" ", "_"))
        out.append(" ".join(bits))
    return out


def keyword_baseline(rows):
    """Bảng từ khoá đang chạy trong analyze.py — mốc phải vượt qua."""
    from analyze import estimate_duration
    return [estimate_duration(o.get("title"))[0] for o in rows]


def mae(a, b):
    return sum(abs(x - y) for x, y in zip(a, b)) / max(1, len(a))


def write_log(out_dir, info):
    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(out_dir, "train-log.json"), "w", encoding="utf-8") as f:
        json.dump(info, f, ensure_ascii=False, indent=2)
    m = info["metrics"]
    lines = [
        "# Báo cáo huấn luyện — model thời lượng việc",
        "",
        f"- Kết thúc: **{info['finishedAt']}** · chạy **{info['durationSeconds']} giây**",
        f"- Dữ liệu: `{info['data']['file']}` — {info['data']['rows']} dòng "
        f"(train {info['data']['train']} / test {info['data']['test']})",
        f"- Thuật toán: {info['algorithm']}",
        f"- Môi trường: python {info['env']['python']} · scikit-learn "
        f"{info['env'].get('sklearn')} · commit `{info['env'].get('gitCommit')}`",
        "",
        "## Kết quả (trên tập test, đơn vị phút)",
        "",
        "| Cách đoán | MAE | Sai trung vị |",
        "| --- | --- | --- |",
        f"| Bảng từ khoá (đang chạy) | {m['baselineMae']} | {m['baselineMedian']} |",
        f"| **Model này** | **{m['modelMae']}** | **{m['modelMedian']}** |",
        "",
        f"Cải thiện: **{m['improvementPercent']} %** so với bảng từ khoá.",
        "",
    ]
    if m["improvementPercent"] < 10:
        lines += [
            "> ⚠ Dưới 10 % thì **đừng deploy**: model phức tạp hơn mà không hơn"
            " được bảng từ khoá bao nhiêu, lại thêm một thứ phải bảo trì.",
            "",
        ]
    lines += [
        "## Cách đưa vào chạy",
        "",
        "1. Copy cả thư mục này lên VPS: `/opt/mn-qronx/ai/checkpoints/duration/`",
        "2. `systemctl restart mn-qronx-ai`",
        "3. `GET /health` phải có `durationModel: true`",
        "",
        "Model hỏng lúc chạy thì `analyze.py` tự rơi về bảng từ khoá — request"
        " không bao giờ chết vì chuyện này (xem `estimate_duration`).",
    ]
    with open(os.path.join(out_dir, "TRAIN-REPORT.md"), "w", encoding="utf-8") as f:
        f.write("\n".join(lines))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="data/duration.jsonl")
    ap.add_argument("--out", default="checkpoints/duration")
    ap.add_argument("--test-size", type=float, default=0.2)
    ap.add_argument("--seed", type=int, default=42)
    args = ap.parse_args()

    data_path = os.path.join(HERE, args.data) if not os.path.isabs(args.data) else args.data
    out_dir = os.path.join(HERE, args.out) if not os.path.isabs(args.out) else args.out

    if not os.path.exists(data_path):
        raise SystemExit(
            f"Không thấy {data_path}.\n"
            "Xuất dữ liệu trước: cd backend && node scripts/export-ai-duration.mjs"
        )

    rows = load_rows(data_path)
    print(f"dữ liệu: {len(rows)} dòng")
    if len(rows) < MIN_ROWS:
        raise SystemExit(
            f"Chỉ có {len(rows)} dòng (< {MIN_ROWS}). Bảng từ khoá hiện tại còn tốt hơn —"
            " đợi người dùng hoàn thành thêm việc rồi xuất lại."
        )

    t0 = time.time()
    import joblib
    import numpy as np
    from sklearn.feature_extraction.text import TfidfVectorizer
    from sklearn.linear_model import Ridge
    from sklearn.model_selection import train_test_split
    from sklearn.pipeline import FeatureUnion, Pipeline

    X_text = featurize(rows)
    # Học trên log(phút): sai 10 phút với việc 15 phút nghiêm trọng hơn nhiều
    # so với sai 10 phút của việc 4 tiếng — log phản ánh đúng điều đó.
    y = np.log1p(np.array([float(o["minutes"]) for o in rows]))

    idx = np.arange(len(rows))
    tr, te = train_test_split(idx, test_size=args.test_size, random_state=args.seed)

    model = Pipeline([
        ("feat", FeatureUnion([
            ("word", TfidfVectorizer(ngram_range=(1, 2), min_df=2, sublinear_tf=True)),
            # n-gram chữ cứu được lỗi gõ và biến thể dấu ("hop team", "họp team")
            ("char", TfidfVectorizer(analyzer="char_wb", ngram_range=(3, 5), min_df=2)),
        ])),
        ("reg", Ridge(alpha=1.0)),
    ])
    model.fit([X_text[i] for i in tr], y[tr])

    pred = np.expm1(model.predict([X_text[i] for i in te]))
    pred = np.clip(np.round(pred), 5, 8 * 60)
    truth = [float(rows[i]["minutes"]) for i in te]
    base = [float(x) for x in keyword_baseline([rows[i] for i in te])]

    model_mae = mae(pred, truth)
    base_mae = mae(base, truth)
    model_med = float(np.median([abs(p - t) for p, t in zip(pred, truth)]))
    base_med = float(np.median([abs(b - t) for b, t in zip(base, truth)]))
    improve = round((base_mae - model_mae) / base_mae * 100, 1) if base_mae else 0.0

    print(f"MAE bảng từ khoá : {base_mae:.1f} phút")
    print(f"MAE model        : {model_mae:.1f} phút  ({improve:+.1f} %)")

    os.makedirs(out_dir, exist_ok=True)
    joblib.dump(model, os.path.join(out_dir, "model.joblib"))

    try:
        import sklearn
        sk_ver = sklearn.__version__
    except Exception:
        sk_ver = None
    try:
        commit = subprocess.run(["git", "rev-parse", "--short", "HEAD"], cwd=HERE,
                                capture_output=True, text=True, timeout=5).stdout.strip()
    except Exception:
        commit = None

    write_log(out_dir, {
        "finishedAt": datetime.now().astimezone().isoformat(timespec="seconds"),
        "durationSeconds": round(time.time() - t0, 1),
        "algorithm": "TF-IDF(word 1-2 + char_wb 3-5) → Ridge(alpha=1) trên log(phút)",
        "data": {"file": args.data, "rows": len(rows), "train": len(tr), "test": len(te)},
        "metrics": {
            "modelMae": round(model_mae, 1), "baselineMae": round(base_mae, 1),
            "modelMedian": round(model_med, 1), "baselineMedian": round(base_med, 1),
            "improvementPercent": improve,
        },
        "env": {"python": sys.version.split()[0], "platform": platform.platform(),
                "sklearn": sk_ver, "gitCommit": commit},
    })
    print(f"→ {os.path.join(out_dir, 'model.joblib')}")
    print(f"→ {os.path.join(out_dir, 'TRAIN-REPORT.md')}")
    if improve < 10:
        print("\n⚠ Chưa hơn bảng từ khoá quá 10 % → KHÔNG nên deploy (xem báo cáo).")


if __name__ == "__main__":
    main()
