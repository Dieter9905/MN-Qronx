"""Inference server cho AI riêng MN-Qronx.

- Có checkpoint fine-tune (checkpoints/best) → dùng model.
- Chưa train → parser luật tiếng Việt (đủ chạy production ngay).

Chạy:  uvicorn serve:app --host 0.0.0.0 --port 8000   (thư mục ai/)
API :  GET /health · POST /parse {text} → {tasks, model}
"""
import calendar
import json
import os
import re
import threading
import unicodedata
from datetime import datetime, timedelta, timezone

# Lớp 2 (xung đột lịch + đề xuất) nằm riêng file để test được không cần torch
from analyze import analyze as analyze_schedule, set_ml_hooks  # noqa: F401
# Lớp hiểu Ý của câu: Qwen2.5 chạy cục bộ qua Ollama (xem HUONG_DAN_AI_QWEN.md)
import llm

VN_TZ = timezone(timedelta(hours=7))
MODEL_VERSION = os.environ.get("AI_MODEL_VERSION", "mn-qronx-parser-v1")
# AI_CKPT cho phép trỏ sang bản mới (v3…) mà không phải sửa code.
CKPT = os.environ.get("AI_CKPT") or os.path.join(
    os.path.dirname(__file__), "checkpoints", "best")
# Sinh JSON 3-5 việc cần ~350-450 token; 500 từng làm output bị CẮT giữa chừng
# nên json.loads luôn thất bại dù ngoặc đã học đúng. Đo trên data/eval: độ dài
# target trung bình 345 token, mẫu 5 việc vượt 500 ⇒ để 600.
MAX_NEW_TOKENS = int(os.environ.get("AI_MAX_NEW_TOKENS", "600"))
# Giải mã: ĐO ĐƯỢC mới chọn, không phải phỏng đoán.
#   Đo lần 1 (checkpoint v6, 4 mẫu): beams=4 + no_repeat_ngram=8 → JSON 4/4.
#   Đo lần 2 (checkpoint v7, 20 mẫu eval) — ngược hẳn:
#       no_repeat_ngram=8 → JSON hợp lệ  2/20 = 10 %
#       no_repeat_ngram=0 → JSON hợp lệ 19/20 = 95 %
#   Vì sao: output JSON lặp lại chính nó rất nhiều ("remindAt" gần như trùng
#   "dueAt" tới từng chữ số). Cấm lặp 8-gram là CẤM model viết đúng cái mốc
#   thời gian đó, nên nó đứt giữa chuỗi: …"remindAt": "20], "categoryName"…
#   4 mẫu của lần đo đầu quá ít để thấy chuyện này.
NUM_BEAMS = int(os.environ.get("AI_NUM_BEAMS", "4"))
NO_REPEAT_NGRAM = int(os.environ.get("AI_NO_REPEAT_NGRAM", "0"))
# Model ViT5 (try_load_model/model_parse/needs_model) KHÔNG còn nằm trên đường
# phục vụ: lớp tách câu giờ là llm.py (Qwen qua Ollama). Giữ lại code vì
# test_hybrid.py và test_runon_blind.py vẫn chấm điểm nó, và /health vẫn báo
# checkpoint có hay không. Bỏ luôn ThreadPoolExecutor cũ: llm.py tự hết giờ
# bằng timeout của socket nên không cần luồng phụ.
MODEL_MIN_TITLE_WORDS = int(os.environ.get("AI_MODEL_MIN_TITLE_WORDS", "5"))
_model, _tok = None, None
# Model thời lượng của LỚP 2 (train bằng train_duration.py). Khác hẳn model
# lớp 1: nhỏ, chạy CPU vài mili-giây, nên nạp được ngay cả trên VPS không GPU.
DURATION_CKPT = os.environ.get("AI_DURATION_CKPT") or os.path.join(
    os.path.dirname(__file__), "checkpoints", "duration", "model.joblib")
_duration_model = None
_duration_tried = False


def try_load_duration_model():
    """Nạp model đoán thời lượng (nếu có) và cắm vào lớp 2. Trả True/False."""
    global _duration_model, _duration_tried
    if _duration_tried:
        return _duration_model is not None
    _duration_tried = True
    if not os.path.isfile(DURATION_CKPT):
        return False
    try:
        import joblib
        mdl = joblib.load(DURATION_CKPT)

        def predict_minutes(title):
            # Cùng cách featurize như lúc train (train_duration.featurize):
            # ở đây chỉ có tiêu đề, không có bối cảnh giờ/thứ — model vẫn nhận
            # vì TF-IDF bỏ qua token thiếu.
            import math
            val = float(mdl.predict([str(title or "")])[0])
            return int(round(min(max(math.expm1(val), 5), 8 * 60)))

        _duration_model = predict_minutes
        set_ml_hooks(duration_fn=predict_minutes)
        return True
    except Exception:
        _duration_model = None
        return False


def try_load_model():
    """Load checkpoint fine-tune (full hoặc LoRA adapter) nếu có."""
    global _model, _tok
    if _model is not None or not os.path.isdir(CKPT):
        return _model is not None
    try:
        import torch
        from transformers import AutoTokenizer, AutoModelForSeq2SeqLM
        _tok = AutoTokenizer.from_pretrained(CKPT)
        use_cuda = torch.cuda.is_available()
        if os.path.exists(os.path.join(CKPT, "adapter_config.json")):
            from peft import PeftModel
            cfg = json.load(open(os.path.join(CKPT, "adapter_config.json")))
            base_id = cfg.get("base_model_name_or_path") or "VietAI/vit5-base"
            if use_cuda:
                # Cùng lượng tử 4-bit như lúc train + đẩy lên GPU
                from transformers import BitsAndBytesConfig
                base = AutoModelForSeq2SeqLM.from_pretrained(
                    base_id,
                    quantization_config=BitsAndBytesConfig(
                        load_in_4bit=True, bnb_4bit_quant_type="nf4",
                        bnb_4bit_compute_dtype=torch.float16),
                    device_map="auto")
            else:
                base = AutoModelForSeq2SeqLM.from_pretrained(base_id)
            # Checkpoint mới có thêm token '{' '}' → phải mở rộng embedding cho
            # khớp vocab tokenizer trước khi nạp adapter (nếu không sẽ lệch shape).
            if base.config.vocab_size != len(_tok):
                base.resize_token_embeddings(len(_tok))
            _model = PeftModel.from_pretrained(base, CKPT)
        else:
            _model = AutoModelForSeq2SeqLM.from_pretrained(CKPT)
            if use_cuda:
                _model = _model.to("cuda")
            elif os.environ.get("AI_INT8", "1") == "1":
                # VPS không GPU: lượng tử hoá int8 các lớp Linear → nhanh ~2 lần
                _model = torch.ao.quantization.quantize_dynamic(
                    _model, {torch.nn.Linear}, dtype=torch.qint8)
        _model.eval()
        _model.config.use_cache = True  # train tắt cache để tiết kiệm VRAM, infer bật lại cho nhanh
        return True
    except Exception:
        _model, _tok = None, None
        return False


def _valid_tasks(tasks):
    return (isinstance(tasks, list) and len(tasks) > 0
            and all(isinstance(t, dict) and str(t.get("title") or "").strip()
                    for t in tasks))


# ── Ghép model + luật ───────────────────────────────────────────────
# Model CHỈ làm đúng một việc luật không làm được: chỉ ra câu này có mấy việc và
# việc sau bắt đầu ở đâu ("đi ăn lúc 7h tối ĐI CHƠI với bạn"). Sau đó chèn dấu
# chấm vào đúng chỗ rồi để parser luật đọc lại từ chính chữ người dùng gõ. Nhờ
# vậy giờ, ngày, nhắc nhở, tiêu đề không bao giờ là thứ model tự nghĩ ra: tiêu đề
# model đưa mà không tìm thấy trong câu (bịa) thì bỏ, giữ nguyên kết quả luật.
_TIME_BEFORE_RX = re.compile(
    r"(?:(?<![\wà-ỹ])(?:lúc|luc|vào|vao|sáng|sang|trưa|trua|chiều|chieu|tối|toi|mai|nay|"
    r"\d{1,2}\s*(?:h|giờ|gio)(?:\s?\d{2})?|\d{1,2}:\d{2})\s*)+$", re.I)


def split_by_model(text, ml_tasks):
    """Chèn ". " trước mỗi việc từ việc thứ hai → chuỗi mới, None nếu không chắc."""
    text = unicodedata.normalize("NFC", text)
    low = _norm_keep(text)
    starts, pos = [], 0
    for t in ml_tasks:
        words = _norm_keep(str(t.get("title") or "")).split()
        if not words:
            return None
        rx = r"(?<!\w)" + r"\s+".join(map(re.escape, words[:2])) + r"(?!\w)"
        m = re.compile(rx).search(low, pos)
        if not m:
            return None  # tiêu đề không có trong câu → model bịa, đừng tin
        starts.append(m.start())
        pos = m.end()
    # "8h đi chợ 9h nấu cơm": giờ đứng TRƯỚC việc thì mốc "9h" thuộc việc sau
    time_first = bool(_HAS_CLOCK.search(text[:starts[0]]))
    out = text
    for at in reversed(starts[1:]):
        if time_first:
            m = _TIME_BEFORE_RX.search(out[:at])
            if m:
                at = m.start()
        left = out[:at].rstrip(" ,.;")
        if not left:
            return None
        out = left + ". " + out[at:]
    return out


def suggest_split(text, now, rule_tasks, ml_tasks):
    """Danh sách việc NẾU người dùng đồng ý tách theo model, hoặc None.

    Cố ý không tự áp: đo trên 30 câu viết trước khi xem model (test_runon_blind),
    v11 cắt nhầm 6/15 câu chỉ có một việc. Người dùng bấm thì mới tách, nên model
    đoán sai cũng chỉ tốn một lần bấm "giữ nguyên".
    """
    if not (_valid_tasks(ml_tasks) and len(ml_tasks) > len(rule_tasks)):
        return None
    cut_text = split_by_model(text, ml_tasks)
    if not cut_text:
        return None
    tasks = rule_parse(cut_text, now=now)
    if len(tasks) != len(ml_tasks) or any(len(t["title"].split()) < 2 for t in tasks):
        return None
    return tasks


def needs_model(rule_tasks):
    """Chỉ gọi model khi CÓ KHẢ NĂNG luật gộp nhầm (tiêu đề dài). Câu bình thường
    trả ngay trong vài mili-giây thay vì chờ model vài giây trên CPU."""
    return any(len(t["title"].split()) >= MODEL_MIN_TITLE_WORDS for t in rule_tasks)


# Hai từ KHÔNG DẤU nguy hiểm nhất khi đoán buổi, vì chúng trùng hai từ cực kỳ
# thường gặp mà chẳng liên quan gì tới thời gian:
#   "toi"  = "tối" (buổi tối)  NHƯNG cũng là "tôi" (đại từ)
#   "sang" = "sáng" (buổi sáng) NHƯNG cũng là "sang" (đổi sang, chuyển sang)
# ĐO ĐƯỢC: "toi di lam" ra 20:00, "sang ngày 4/1 đi" ra việc "Đi" lúc 08:00 —
# đúng cái người dùng chụp màn hình gửi về. Dạng CÓ DẤU ("tối", "sáng") thì
# không bao giờ mơ hồ nên không bị chặn.
#
# Luật: chỉ coi "toi"/"sang" là buổi khi nó ĐI KÈM một từ thời gian
# ("toi nay", "sang mai", "buoi toi"…). Đứng một mình thì bỏ qua — thà mất
# "toi di lam" (hiếm, và người dùng có thể gõ dấu) còn hơn gán giờ sai cho mọi
# câu có chữ "tôi".
# Từ đi kèm phải KHÔNG mơ hồ khi bỏ dấu. Đã loại:
#   muon — "muộn" nhưng cũng là "muốn" ("tôi muốn" → tưởng "tối muộn")
#   qua  — "qua" nhưng cũng là "quá"  ("tôi quá mệt" → tưởng "tối qua")
#   nua  — "nữa" nhưng cũng là "nửa", và "tối nữa" gần như không ai nói
_PERIOD_NEIGHBOUR = r"(?:nay|mai|mot|kia|som|nao|ngay mai|chu nhat|thu [2-7])"
_AMBIGUOUS_BARE = {
    "toi": re.compile(rf"(?:(?<!\w)buoi\s+toi(?!\w))|(?:(?<!\w)toi\s+{_PERIOD_NEIGHBOUR}(?!\w))", re.I),
    # "sang mai" cố ý KHÔNG tính là buổi sáng: "đổi sang mai" (dời sang ngày
    # mai) gặp nhiều hơn hẳn "sáng mai" gõ thiếu dấu.
    "sang": re.compile(r"(?:(?<!\w)buoi\s+sang(?!\w))|(?:(?<!\w)sang\s+(?:nay|som)(?!\w))", re.I),
}


def _ambiguous_period(word, clause, match):
    """True ⇒ chữ này KHÔNG đủ chắc để coi là tên buổi, bỏ qua nó."""
    rx = _AMBIGUOUS_BARE.get(word.lower())
    if rx is None:
        return False
    # Chỉ cứu khi chính chỗ vừa khớp nằm trong một cụm rõ nghĩa
    return not any(mm.start() <= match.start() < mm.end() for mm in rx.finditer(clause))


def _norm_keep(s):
    """Thường hoá, GIỮ dấu và độ dài — để vị trí khớp được trên chuỗi gốc."""
    return unicodedata.normalize("NFC", str(s or "")).lower()


# ── Parser luật (fallback / dùng trước khi train) ─────────────

def _norm(s):
    s = unicodedata.normalize("NFD", s.lower())
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    return s.replace("đ", "d")

_REL_RX = [
    (r"ngày mai|ngay mai", 1), (r"ngày kia|ngay kia", 2),
    (r"hôm nay|hom nay|to nay|tối nay", 0), (r"hôm qua|hom qua", -1),
    (r"\btomorrow\b", 1), (r"\btoday\b", 0),
    (r"(?<![\wà-ỹ])mai(?![\wà-ỹ])", 1), (r"(?<![\wà-ỹ])nay(?![\wà-ỹ])", 0),
]
# Không nhận "mon"/"thu"/"sat" lẻ (bỏ dấu: "mon an"→thứ 2, "thu duc"→thứ 5,
# "ap sat"→thứ 7) — vẫn giữ dạng đầy đủ và "thu 5"/"thứ 5" như cũ
_WD_RX = [
    # Bộ sinh nhãn dùng "thứ 1" cho thứ Hai — thiếu alias này thì "thứ 1" không
    # được nhận là ngày nào và dính lại trong tiêu đề.
    (r"thứ\s*(?:1|01|nhất|nhat)|thu\s*(?:1|01|nhat)|monday", 0),
    # Alias viết tắt "t2"…"t7" là cách gõ rất phổ biến ("t4 với t6 hàng tuần"):
    # thiếu thì câu không có ngày và tiêu đề còn nguyên "t4 với t6".
    (r"thứ\s*2|thu\s*2|thứ hai|thu hai|\bt2\b|monday", 0),
    (r"thứ\s*3|thu\s*3|thứ ba|thu ba|\bt3\b|tuesday|\btue\b", 1),
    (r"thứ\s*4|thu\s*4|thứ tư|thu tu|\bt4\b|wednesday|\bwed\b", 2),
    (r"thứ\s*5|thu\s*5|thứ năm|thu nam|\bt5\b|thursday", 3),
    (r"thứ\s*6|thu\s*6|thứ sáu|thu sau|\bt6\b|friday|\bfri\b", 4),
    (r"thứ\s*7|thu\s*7|thứ bảy|thu bay|\bt7\b|saturday", 5),
    (r"chủ nhật|chu nhat|sunday|\bsun\b|(?<![\wà-ỹ])cn(?![\wà-ỹ])", 6),
]

# Ngày trong tuần được NÊU trong câu, quy về ISO 1..7 (1 = Thứ Hai … 7 = Chủ nhật)
# đúng như backend và lịch của app. Dùng cho lịch LẶP theo thứ: "mỗi tối t4 với t6
# hàng tuần" → [3, 5]. Trước đây rule_parse luôn trả repeatDays rỗng nên backend
# phải hạ WEEKLY thành NONE (mất hẳn lịch lặp người dùng vừa nói).
_WD_ISO = [
    (r"thứ\s*2|thu\s*2|thứ hai|thu hai|\bt2\b|monday", 1),
    (r"thứ\s*3|thu\s*3|thứ ba|thu ba|\bt3\b|tuesday|\btue\b", 2),
    (r"thứ\s*4|thu\s*4|thứ tư|thu tu|\bt4\b|wednesday|\bwed\b", 3),
    (r"thứ\s*5|thu\s*5|thứ năm|thu nam|\bt5\b|thursday", 4),
    (r"thứ\s*6|thu\s*6|thứ sáu|thu sau|\bt6\b|friday|\bfri\b", 5),
    (r"thứ\s*7|thu\s*7|thứ bảy|thu bay|\bt7\b|saturday", 6),
    (r"chủ nhật|chu nhat|\bcn\b|sunday|\bsun\b", 7),
]


def _extract_repeat_days(clause):
    n = _norm(clause)
    return sorted({iso for pat, iso in _WD_ISO if re.search(pat, n)})
_CAT = {"hoc tap": "Học tập", "on tap": "Học tập", "study": "Học tập",
        "cong viec": "Công việc", "work": "Công việc", "hop": "Công việc",
        "ca nhan": "Cá nhân", "personal": "Cá nhân",
        "suc khoe": "Sức khỏe", "health": "Sức khỏe", "gym": "Sức khỏe",
        "tap gym": "Sức khỏe", "the duc": "Sức khỏe", "chay bo": "Sức khỏe",
        "thuoc": "Sức khỏe", "doc sach": "Cá nhân", "sach": "Cá nhân",
        # Tên việc thật của người dùng: thiếu nhóm này thì đa số việc không có
        # danh mục dù rất dễ suy ra (phải khớp theo biên từ — xem _word_in).
        "gui email": "Công việc", "email": "Công việc", "bao gia": "Công việc",
        "review": "Công việc", "bao cao": "Công việc", "goi dien": "Công việc",
        "khach hang": "Công việc", "standup": "Công việc", "hop team": "Công việc",
        # Tên việc tiếng Anh (bộ sinh nhãn có cả nhánh EN, người dùng cũng gõ)
        "team meeting": "Công việc", "meeting": "Công việc",
        "quotation": "Công việc", "english": "Học tập",
        "go running": "Sức khỏe", "running": "Sức khỏe", "medicine": "Sức khỏe",
        "read a book": "Cá nhân", "book": "Cá nhân",
        "electricity": "Cá nhân", "bill": "Cá nhân",
        "buy milk": "Cá nhân", "milk": "Cá nhân",
        "sieu thi": "Cá nhân", "tien dien": "Cá nhân", "dong tien": "Cá nhân",
        "mua sua": "Cá nhân", "don nha": "Cá nhân",
        "kham rang": "Sức khỏe", "yoga": "Sức khỏe", "boi": "Sức khỏe",
        "bai tap": "Học tập", "vat ly": "Học tập", "tieng anh": "Học tập",
        "do an": "Học tập", "nop bao cao": "Công việc"}


def _word_in(key, text):
    """Khớp cả cụm theo BIÊN TỪ: "hop" không được khớp bên trong "shopping"."""
    return re.search(rf"(?<!\w){re.escape(key)}(?!\w)", text) is not None
_PRI = [("not urgent", "LOW"), ("not important", "LOW"),
        ("khan cap", "URGENT"), ("urgent", "URGENT"),
        ("quan trong", "HIGH"), ("important", "HIGH"),
        ("uu tien cao", "HIGH"),
        ("trung binh", "MEDIUM"), ("medium", "MEDIUM"),
        ("binh thuong", "MEDIUM"),
        ("thap", "LOW"), ("low", "LOW"), ("chua gap", "LOW")]
_REP = [("hang ngay", "DAILY"), ("moi ngay", "DAILY"), ("daily", "DAILY"),
        ("hang tuan", "WEEKLY"), ("moi tuan", "WEEKLY"), ("weekly", "WEEKLY"),
        ("hang thang", "MONTHLY"), ("moi thang", "MONTHLY"), ("monthly", "MONTHLY"), ("moi sang", "DAILY"), ("moi trua", "DAILY"),
        ("moi chieu", "DAILY"), ("moi toi", "DAILY"), ("moi buoi", "DAILY")]


def _extract_time(clause, now=None):
    # "2 tiếng nữa", "30 phút nữa" → mốc giờ = BÂY GIỜ + N. Thiếu luật này thì
    # "2 tiếng nữa gọi khách" ra 02:00 và tiêu đề còn chữ "nữa".
    m = re.search(r"(?<![\wà-ỹ])(\d{1,3})\s*(phút|phut|tiếng|tieng|giờ|gio)"
                  r"\s+(?:nữa|nua|tới|toi)(?![\wà-ỹ])", clause, re.I)
    if m:
        n = int(m.group(1))
        base = now or datetime.now(VN_TZ)
        delta = timedelta(minutes=n) if _norm(m.group(2)).startswith("ph") else timedelta(hours=n)
        at = base + delta
        return (at.hour, at.minute, False, None), m.group(0), m.start()
    m = re.search(r"(?<![:\d])(\d{1,2})(:\d{2})?\s*(am|pm)\b", clause, re.I)
    if m:
        h = int(m.group(1))
        mi = int(m.group(2)[1:]) if m.group(2) else 0
        if m.group(3).lower() == "pm" and h < 12:
            h += 12
        if m.group(3).lower() == "am" and h == 12:
            h = 0
        # "ampm" = buổi đã tường minh → không kế thừa buổi khác cho câu sau
        return (h, mi, False, "ampm"), m.group(0), m.start()
    # Giờ bắt buộc có mốc (h / : / giờ) + ranh giới từ — số lẻ không phải giờ,
    # "h" trong "hàng" không phải mốc giờ
    m = re.search(
        r"(sáng|sang|trưa|trua|chiều|chieu|tối|toi|đêm|dem|khuya)?\s*(\d{1,2})\s*[:h]\s*(\d{2})?\b\s*(sáng|sang|trưa|trua|chiều|chieu|tối|toi|đêm|dem|khuya)?",
        clause, re.I)
    if not m:
        m = re.search(r"(\d{1,2})\s*(giờ|gio|tiếng|tieng|hour)\b", clause, re.I)
        if not m:
            # Không có giờ cụ thể nhưng có từ chỉ buổi ("trưa đi ăn", "chiều
            # họp") → giờ mặc định của buổi (backend bắt buộc dueAt nên câu
            # trống sẽ bị từ chối lúc tạo công việc)
            for words, hh, bucket in ((("đêm", "dem", "khuya"), 22, "dem"),
                                      (("tối", "toi"), 20, "toi"),
                                      (("chiều", "chieu"), 15, "toi"),
                                      (("trưa", "trua"), 12, "trua"),
                                      (("sáng", "sang"), 8, "sang"),
                                      (("ngủ", "ngu", "sleep"), 22, "ngu")):
                for w in words:
                    mm = re.search(rf"(?<!\w){w}(?!\w)", clause, re.I)
                    if mm and not _ambiguous_period(w, clause, mm):
                        return (hh, 0, False, bucket), mm.group(0), mm.start()
            return None, None, -1
        h, mi, post = int(m.group(1)), 0, None
        pre = None
    else:
        pre, h, mi, post = m.group(1), int(m.group(2)), int(m.group(3) or 0), m.group(4)
    hint = _norm(f"{pre or ''} {post or ''}")
    if h < 0 or h > 24 or mi < 0 or mi > 59:
        return None, None, -1
    nxt = False
    # So NGUYÊN VĂN + biên từ: sau bỏ dấu "tôi"→"toi" trùng "tối" và
    # "người"→"nguoi" chứa "ngu" (ngủ) → trước đây 7h thành 19h, 12h thành 0h hôm sau
    before = clause[:m.start()]

    def _w(raw, *words):
        return any(re.search(rf"(?<!\w){re.escape(w)}(?!\w)", raw, re.I)
                   for w in words)

    def _w_safe(raw, word):
        """Như _w nhưng cho dạng KHÔNG DẤU mơ hồ ("toi", "sang"): chỉ tính khi
        nằm trong cụm rõ nghĩa — xem _ambiguous_period."""
        mm = re.search(rf"(?<!\w){re.escape(word)}(?!\w)", raw, re.I)
        return bool(mm) and not _ambiguous_period(word, raw, mm)

    # Buỗi của câu này — dùng cho câu SAU kế thừa khi câu sau chỉ có số
    # ("…8h30 và …9h" → 9h = 21:00). Thứ tự như periodHintBefore: "sáng" và
    # "ngủ" KHÔNG kế thừa, các buổi còn lại (trưa/chiều/tối/đêm) mới kế thừa.
    if "khuya" in hint or "dem" in hint or _w(before, "đêm", "dem", "khuya"):
        ph = "dem"
    elif "chieu" in hint or "toi" in hint or _w(before, "chiều", "chieu", "tối") \
            or _w_safe(before, "toi"):
        ph = "toi"
    elif "trua" in hint or _w(before, "trưa", "trua"):
        ph = "trua"
    elif "sang" in hint or _w(before, "sáng") or _w_safe(before, "sang"):
        ph = "sang"
    elif _w(before, "ngủ", "ngu", "sleep"):
        ph = "ngu"
    else:
        ph = None

    if "khuya" in hint or "dem" in hint or _w(before, "đêm", "dem", "khuya", "ngủ", "ngu", "sleep"):
        # 0h/12h đêm = nửa đêm hôm sau; 6–11h đêm = buổi tối (+12);
        # 1–5h đêm giữ nguyên ("về 3h sáng" = 03:00, không phải 15:00)
        if h in (0, 12):
            h, nxt = 0, True
        elif 6 <= h < 12:
            h += 12
    elif "chieu" in hint or "toi" in hint:
        if h == 0:  # "Tối 0h" = 00:00 hôm sau
            h, nxt = 0, True
        elif h < 12:
            h += 12
    elif "sang" in hint:
        if h == 12:
            h = 0
    elif "trua" in hint and h <= 10:
        h += 12
    else:
        if _w(before, "chiều", "chieu", "tối") or _w_safe(before, "toi"):
            if h == 0:
                h, nxt = 0, True
            elif h < 12:
                h += 12
        elif _w(before, "trưa", "trua") and h <= 10:
            h += 12
    # "24h khuya" = 00:00 hôm sau (24 nằm ngoài 0–23 nên trước đây bị bỏ
    # hoàn toàn → câu không có giờ → công việc không có thời hạn)
    if h == 24:
        h, nxt = 0, True
    return (h, mi, nxt, ph), m.group(0), m.start()


# Mốc tương đối: "6 tháng nữa", "2 tuần tới", "sau 3 ngày", "tháng sau".
# Trước đây không có luật này nên "nhắc tôi 6 tháng nữa uống thuốc xổ giun"
# ra hạn HÔM NAY 18:00 và cụm "6 tháng nữa" dính lại trong tiêu đề.
_OFFSET_NUM_WORDS = {"mot": 1, "hai": 2, "ba": 3, "bon": 4, "nam": 5,
                     "sau": 6, "bay": 7, "tam": 8, "chin": 9, "muoi": 10}
_OFFSET_AFTER_RX = re.compile(
    r"(?<!\w)(\d{1,3}|mot|hai|ba|bon|nam|sau|bay|tam|chin|muoi)\s*"
    r"(ngay|tuan|thang|nam)\s+(?:nua|toi|sau)(?!\w)")
# Chỉ nhận chữ số ở dạng này ("sau sau thang" không có nghĩa)
_OFFSET_BEFORE_RX = re.compile(r"(?<!\w)(?:sau|trong)\s+(\d{1,3})\s*(ngay|tuan|thang|nam)(?!\w)")
# "tuần sau", "tháng tới", "năm sau" → 1 đơn vị. KHÔNG nhận "ngày sau":
# bỏ dấu thì trùng "ngay sau" (= liền ngay sau đó).
_OFFSET_NEXT_RX = re.compile(r"(?<!\w)(tuan|thang|nam)\s+(?:sau|toi|nua)(?!\w)")


def _add_months(d, months):
    y = d.year + (d.month - 1 + months) // 12
    mo = (d.month - 1 + months) % 12 + 1
    # Không tràn sang tháng kế: 31/8 + 6 tháng = 28/2, không phải 3/3
    return d.replace(year=y, month=mo, day=min(d.day, calendar.monthrange(y, mo)[1]))


def _shift_unit(d, unit, n):
    if unit == "tuan":
        return d + timedelta(days=7 * n)
    if unit == "thang":
        return _add_months(d, n)
    if unit == "nam":
        return _add_months(d, 12 * n)
    return d + timedelta(days=n)


def _extract_offset_date(clause, now):
    n = _norm(clause)
    for rx, numbered in ((_OFFSET_AFTER_RX, True), (_OFFSET_BEFORE_RX, True),
                         (_OFFSET_NEXT_RX, False)):
        m = rx.search(n)
        if not m:
            continue
        if numbered:
            raw, unit = m.group(1), m.group(2)
            cnt = int(raw) if raw.isdigit() else _OFFSET_NUM_WORDS.get(raw, 0)
        else:
            cnt, unit = 1, m.group(1)
        if not 1 <= cnt <= 400:
            continue
        # _norm giữ nguyên độ dài chuỗi → cắt span theo clause gốc (có dấu)
        return _shift_unit(now.date(), unit, cnt), clause[m.start():m.end()]
    return None, None


# "giữa tháng 1", "đầu tháng sau", "cuối tuần", "15 tháng 1", "tầm đầu tuần"
_HEDGE = r"(?:(?:tầm|tam|khoảng|khoang)\s+)?"
_PART_RX = re.compile(
    r"(?<![\wà-ỹ])" + _HEDGE + r"(đầu|dau|giữa|giua|cuối|cuoi)\s+(tuần|tuan|tháng|thang)"
    r"(?:\s+(\d{1,2}|giêng|chạp))?(?:\s+(sau|tới|toi|này|nay))?(?![\wà-ỹ/])", re.I)
_DAY_MONTH_RX = re.compile(
    r"(?<![\wà-ỹ/])" + _HEDGE + r"(?:(?:ngày|ngay|mùng|mung|mồng)\s+)?(\d{1,2})\s+(?:tháng|thang)\s+"
    r"(\d{1,2})(?:\s+(?:năm|nam)\s+(\d{4}))?(?![\wà-ỹ/])", re.I)


def _extract_part_date(clause, now):
    today = now.date()
    m = _DAY_MONTH_RX.search(clause)
    if m:
        d, mo, year = int(m.group(1)), int(m.group(2)), m.group(3)
        for y in ([int(year)] if year else [today.year, today.year + 1]):
            if 1 <= mo <= 12 and 1 <= d <= calendar.monthrange(y, mo)[1]:
                got = today.replace(year=y, month=mo, day=d)
                if year or got >= today:
                    return got, m.group(0)
    m = _PART_RX.search(clause)
    if not m:
        return None, None
    part, unit = _norm(m.group(1)), _norm(m.group(2))
    num, later = (m.group(3) or "").lower(), _norm(m.group(4) or "") in ("sau", "toi")
    if unit == "tuan":
        if num:
            return None, None  # "giữa tuần 3" là tuần thứ 3 của môn học, không phải ngày
        target = {"dau": 0, "giua": 2, "cuoi": 5}[part]  # thứ Hai / Tư / Bảy
        delta = (target - today.weekday()) % 7
        if later:
            delta = 7 - today.weekday() + target
        return today + timedelta(days=delta), m.group(0)

    def in_month(y, mo):
        day = {"dau": 1, "giua": 15}.get(part) or calendar.monthrange(y, mo)[1]
        return today.replace(year=y, month=mo, day=day)

    if num:
        mo = {"giêng": 1, "chạp": 12}.get(num) or int(num)
        if not 1 <= mo <= 12:
            return None, None
        got = in_month(today.year, mo)
        return (got if got >= today else in_month(today.year + 1, mo)), m.group(0)
    base = _add_months(today.replace(day=1), 1) if later else today
    got = in_month(base.year, base.month)
    if got < today:  # "đầu tháng" nói vào ngày 20 → đầu tháng tới
        nxt = _add_months(today.replace(day=1), 1)
        got = in_month(nxt.year, nxt.month)
    return got, m.group(0)


def _extract_date(clause, now):
    d, span = _extract_part_date(clause, now)
    if d is not None:
        return d, span
    # "6 tháng nữa", "sau 3 ngày", "tuần sau" — xét TRƯỚC các mốc tuyệt đối
    off_d, off_sp = _extract_offset_date(clause, now)
    if off_d is not None:
        return off_d, off_sp
    for pat, off in _REL_RX:
        # Chữ "Mai" viết hoa giữa câu là TÊN ("đi ăn với chị Mai") — bỏ qua,
        # nếu không tiêu đề mất tên và việc bị hiểu là ngày mai.
        m = next((x for x in re.finditer(pat, clause, re.I)
                  if not (x.group(0) == "Mai" and clause[:x.start()].rstrip()[-1:].isalpha())),
                 None)
        if m:
            # Nuốt luôn từ chỉ buổi đứng ngay trước ("sáng mai", "chiều nay"):
            # không nuốt thì tiêu đề còn "Tập gym sáng" vì span ngày chỉ là "mai".
            # CHỈ làm với dạng trần (mai/nay/today/tomorrow) — "sáng mai" là cụm cố
            # định, còn "tối ngày kia" thì chữ "tối" thuộc TIÊU ĐỀ ("Ăn tối"), nuốt
            # luôn sẽ biến "Ăn tối" thành "Ăn" (11 tiêu đề sai).
            sp = m.group(0)
            if sp.lower() in ("mai", "nay", "today", "tomorrow"):
                head = re.search(r"(?:sáng|sang|trưa|trua|chiều|chieu|tối|toi|đêm|dem)\s+$",
                                 clause[:m.start()], re.I)
                if head:
                    sp = clause[head.start():m.end()]
            return now.date() + timedelta(days=off), sp
    for pat, wd in _WD_RX:
        m = re.search(pat, clause, re.I)
        if m:
            d = now.date()
            delta = (wd - d.weekday()) % 7 or 7
            return d + timedelta(days=delta), m.group(0)
    base_d = now.date()
    m = _DMY_RX.search(clause)
    if m:
        d, mo, y = int(m.group(1)), int(m.group(3)), m.group(4)
        if 1 <= mo <= 12 and 1 <= d <= 31:
            yy = base_d.year if not y else (int(y) + 2000 if int(y) < 100 else int(y))
            for cand in (yy, yy + 1):
                if d > calendar.monthrange(cand, mo)[1]:
                    continue
                got = base_d.replace(year=cand, month=mo, day=d)
                # Có năm: tôn trọng đúng năm người dùng gõ. Không có năm mà ngày
                # đó đã qua: hiểu là năm sau (giống quy ước "ngày 13" đã qua thì
                # hiểu là tháng sau) để hạn không rơi vào quá khứ.
                if y or got >= base_d:
                    return got, m.group(0)
    # "ngày N" — nhưng KHÔNG được lấy số của GIỜ: "Họp team hằng ngày 8h" từng
    # khớp "ngày 8" ⇒ hạn rơi vào ngày 8 của tháng và tiêu đề còn "Họp team hằng h".
    m = re.search(r"ngày\s*(\d{1,2})(?![hH\d])|ngay\s*(\d{1,2})(?![hH\d])", clause, re.I)
    if m:
        d = int(m.group(1) or m.group(2))
        if not 1 <= d <= 31:
            return None, None
        base = now.date()
        year, month = base.year, base.month
        # "ngày 13" nói khi đã qua ngày 13 → hiểu là 13 của tháng sau. Không dồn
        # thì hạn nằm ở quá khứ, backend từ chối (dueAt phải lớn hơn hiện tại)
        # và người dùng mất công việc vừa nhập.
        if d < base.day:
            month += 1
            if month > 12:
                month, year = 1, year + 1
        last_day = calendar.monthrange(year, month)[1]
        return base.replace(year=year, month=month, day=min(d, last_day)), m.group(0)
    return None, None


def _extract_reminder(clause):
    n = _norm(clause)
    # "báo thức đúng giờ" = nhắc ĐÚNG lúc đến hạn (offset 0). Bộ sinh nhãn dùng
    # đúng cụm này cho mốc 0 phút; không nhận ra thì cụm chữ dính vào tiêu đề và
    # công việc mất nhắc nhở.
    m0 = re.search(r"(?:bao thuc|nhac)\s+(?:dung gio|dung luc|khi den han|den gio)", n)
    if m0:
        return 0, clause[m0.start():m0.end()], m0.start(), m0.end()
    m = re.search(r"nhac.*?(\d+)\s*(phut|tieng|gio|hour|minute)", n)
    if m:
        v = int(m.group(1))
        off = -v * 60 if m.group(2) in ("tieng", "gio", "hour", "hr") else -v
        # map span ngược về chuỗi gốc (độ dài tương đương sau bỏ dấu)
        return off, clause[m.start():m.end()], m.start(), m.end()
    # Tiếng Anh: "remind me 30 minutes before" / "remind 1 hour before" /
    # "remind me on time". Phải lấy TRỌN cụm (kể cả "before"/"on time") làm span:
    # bản trước khớp tới "min" nên phần còn lại dính vào tiêu đề ("…on utes before").
    m = re.search(
        r"\b(?:remind|reminder)(?:\s+me)?"
        r"(?:\s+(\d+)\s*(minutes?|mins?|hours?|hrs?))?"
        r"(?:\s+(?:before|prior|earlier|in advance|on time|ahead))?", n)
    if m:
        v = int(m.group(1)) if m.group(1) else 0
        off = -v * 60 if (m.group(2) or "").startswith(("hour", "hr")) else -v
        return off, clause[m.start():m.end()], m.start(), m.end()
    return None, None, -1, -1


def _clean_title(clause, spans):
    s = _NEAR_RX.sub(" ", clause)
    # Span DÀI bỏ trước. Cụm nhắc chứa luôn con số của nó ("nhắc trước 1 giờ") nên
    # nếu bỏ span giờ "1 giờ" trước thì chuỗi không còn khớp cụm nhắc và tiêu đề
    # giữ lại chữ "nhắc trước" / "remind before" (từng gặp: "Gửi email báo giá
    # nhắc trước", "Dinner remind before").
    for sp in sorted(spans, key=lambda x: -len(x or "")):
        if sp and len(sp) > 1:
            # Span ngắn (vd "mai", "CN") phải khớp nguyên từ — tránh lẹm vào "email"
            pat = rf"\b{re.escape(sp)}\b" if len(sp) <= 4 else re.escape(sp)
            # span "mai" chỉ xoá chữ thường: xoá cả hoa/thường là mất tên "Mai"
            s = re.sub(pat, " ", s, flags=0 if sp == "mai" else re.I)
    s = re.sub(r"(?<![\wà-ỹ])(?:buổi|buỗi|buoi)\s*(?=$|[,.;])", " ", s.rstrip(), flags=re.I)
    s = re.sub(r"(?<!khám)(?<!phòng)\s+(?:nha|nhé|nhe|nhá|nghen|giùm|dùm)\s*(?=$|[,.;])", "", s.rstrip(), flags=re.I)
    # "14h30 chiều nay": span giờ ăn mất "chiều", span ngày "chiều nay" không
    # còn khớp → trơ lại "nay" ("Họp team nay", "Tập gym mai"). Phân biệt hoa
    # thường để tên người ("chị Mai") không bị cắt.
    if any(re.search(r"(?<![\wà-ỹ])(?:mai|nay)(?![\wà-ỹ])", sp or "", re.I) for sp in spans):
        s = re.sub(r"(?<![\wà-ỹ])(?:mai|nay)\s*(?=$|[,.;])", " ", s.rstrip())
    s = re.sub(r"\b(vào lúc|vao luc|vào ngày|vao ngay|vào|vao|tại|tai|lúc|luc|at|on)\b",
               " ", s, flags=re.I)
    # Ngày còn sót — "ngày 23/9", "ngày 26"
    s = re.sub(r"\bngày\s*\d{1,2}\s*[/-]\s*\d{1,2}(?:\s*[/-]\s*\d{2,4})?\b", " ", s, flags=re.I)
    s = re.sub(r"\bngày\s+\d{1,2}\b", " ", s, flags=re.I)
    s = re.sub(r"\b\d{1,2}\s*[/-]\s*\d{1,2}(?:\s*[/-]\s*\d{2,4})?\b", " ", s, flags=re.I)
    # Giờ còn sót — "9h", "24h khuya" (biên như _HAS_CLOCK: "4 học" không mất chữ học)
    s = re.sub(r"\b\d{1,2}\s*[:h](?![a-zà-ỹ])\s*\d{0,2}\s*(?:sáng|sang|trưa|trua|chiều|chieu|tối|toi|đêm|dem|khuya)?",
               " ", s, flags=re.I)
    # Ngày trong tuần còn sót trong tiêu đề ("t4 với t6", "thứ 6", "Chủ nhật"):
    # lịch lặp đã tách sang repeatType + repeatDays nên không để lại trong tên việc.
    for _ in range(3):
        prev_wd = s
        # Bỏ từ nối TRƯỚC khi bỏ ngày: sau khi "t3"/"t5" bị xoá thì "và" không còn
        # đứng ngay trước một ngày nào nữa nên lookahead trượt → tiêu đề giữ "và"
        # ("Tập gym t3 và t5 hàng tuần" → "Tập gym và").
        s = re.sub(_WD_LINK_TITLE_RX, " ", s)
        s = re.sub(_WD_TITLE_RX, " ", s)
        s = re.sub(r"\s+", " ", s).strip()
        if s == prev_wd:
            break
    # Lặp tới khi ổn định — sau khi bỏ span/ngày/giờ, từ nối + chủ ngữ mới
    # trồi ra đầu câu ("Sau đó tôi sẽ qua…" → cần bỏ nhiều lớp mới ra "Qua…")
    for _ in range(6):
        prev = s
        # Từ chỉ buổi ở ĐẦU câu ("Trưa nay…", "Chiều có…", "Tối ăn…")
        s = re.sub(r"^(?:buổi|buỗi)\s+|^(?:sáng|sang|trưa|trua|chiều|chieu|tối|toi|đêm|dem|khuya)\b",
                   " ", s, flags=re.I).strip()
        # Trạng ngữ thời gian ở ĐẦU câu, đứng TRƯỚC cả chủ ngữ nên luật bóc chủ
        # ngữ ngay dưới không với tới: "bây giờ tôi muốn ngồi code" → "ngồi code".
        # Chỉ nhận dạng NHIỀU CHỮ; "giờ" đứng một mình thì bỏ qua vì nó còn là
        # danh từ ("giờ họp team 9h" phải giữ nguyên chữ "giờ").
        s = re.sub(r"^(?:bây giờ|bay gio|hiện giờ|hien gio|hiện tại|hien tai"
                   r"|lát nữa|lat nua|chút nữa|chut nua|tí nữa|ti nua)\b",
                   " ", s, flags=re.I).strip()
        # Chủ ngữ ("tôi đi ăn trưa" → "đi ăn trưa", bỏ cả "chúng tôi sẽ")
        s = re.sub(r"^(?:chúng tôi|chung toi|tôi|toi|em|mình|minh|bạn|ban|chúng ta|chung ta|anh|chị|chi)\b"
                   r"(?:\s+(?:sẽ|se|cần|can|phải|phai|muốn|muon|đi|di))?", " ", s, flags=re.I).strip()
        # Từ nối đầu câu
        s = re.sub(r"^(?:và|va|rồi|roi|sau đó|sau do|kế tiếp|ke tiep|tiếp theo|tiep theo|xong"
                   r"|còn|mà|thì|hãy|hay|cần|can|phải|phai|sẽ|se|every)\b",
                   " ", s, flags=re.I).strip()
        s = re.sub(r"^(?:có|co)\s+", "", s, flags=re.I).strip()
        # "nhắc tôi", "mỗi" còn sót ở đầu câu, và "với" mồ côi sau khi bỏ ngày
        # trong tuần ("mỗi tối với đi học thêm" → "đi học thêm")
        s = re.sub(r"^(?:nhắc|nhac|(?:mỗi|moi)(?!\s+(?:ngày|ngay|tuần|tuan|tháng|thang)))(?![a-zà-ỹ0-9])\s*", " ", s, flags=re.I).strip()
        s = re.sub(r"^(?:với|voi)(?![a-zà-ỹ0-9])\s*", " ", s, flags=re.I).strip()
        if s == prev:
            break
    # Chỉ thị nhắc dạng "…, nhắc tôi khi nào gần tới 12h thì ngừng": mốc nhắc
    # đã được rút ra (hoặc không rút được vì cách nói quá tự do) — đằng nào nó
    # cũng KHÔNG phải tên việc. Trước đây cả cụm dính vào tiêu đề, ra
    # "Ngồi code nhắc tôi khi nào gần tới thì ngừng".
    # Đòi có "tôi/mình/me" ngay sau để không lẹm vào tên việc thật
    # ("gọi nhắc khách hàng" phải giữ nguyên).
    s = re.sub(r"[,;]?\s*\b(?:nhắc|nhac|remind)\s+(?:tôi|toi|mình|minh|me)\b.*$",
               " ", s, flags=re.I)
    # Ưu tiên / lặp lại / kiểu nhắc — phải bỏ khỏi tiêu đề. "chưa gấp", "bình
    # thường", "báo thức đúng giờ" có trong bộ sinh nhãn nên chắc chắn gặp.
    # "hằng ngày" (hằng) là cách viết người dùng rất hay dùng — thiếu thì tiêu đề
    # giữ lại "hằng ngày" dù repeatType đã đúng là DAILY.
    s = re.sub(r"\b(not urgent|not important|not before|khẩn cấp|khan cap|quan trọng|quan trong|important|trung bình|trung binh|binh thuong|bình thường|binh thuong|chưa gấp|chua gap|thấp|thap|urgent|high|medium|low|mỗi ngày|moi ngay|mỗi tuần|moi tuan|mỗi tháng|moi thang|hàng ngày|hằng ngày|hang ngay|hàng tuần|hằng tuần|hang tuan|hàng tháng|hằng tháng|hang thang|daily(?!\s+standup)|weekly|monthly|báo thức đúng giờ|bao thuc dung gio|báo thức|bao thuc|đúng giờ|dung gio|mỗi việc|moi viec|mỗi cái|moi cai|tất cả|tat ca|mọi việc|moi viec)\b",
               " ", s, flags=re.I)
    # Cụm "ưu tiên cao/thấp…" đã đọc vào priority → bỏ hẳn khỏi tiêu đề
    s = re.sub(r"\b(?:ưu tiên|uu tien)\s+(?:cao|thấp|thap|trung bình|trung binh|khẩn cấp|khan cap|urgent|high|low)\b",
               " ", s, flags=re.I)
    s = re.sub(r"\s+", " ", s.replace(",", " ")).strip(" .,;!?")
    s = re.sub(r"\s+nữa$", "", s, flags=re.I)
    s = re.sub(r"^canh\s+(?:để\s+)?(?=đếm)", "", s, flags=re.I)
    return (s[:1].upper() + s[1:]) if s else None


# ── Tách câu → việc: dấu phẩy, "sau đó", "rồi", "xong", "tiếp theo" ──
# Chỉ cắt khi PHÍA TRƯỚC đã có giờ VÀ cụm sau dấu ngắt có giờ riêng
# ("trưa… lúc 12h") hoặc mở đầu như việc mới ("trưa…", "mai…").
# Câu phụ không có giờ riêng ("Đi ăn trưa, có 5 người tham dự lúc 12h")
# và chỉ thị ("…19h, nhắc trước 30 phút") giữ nguyên.
# Ngày trong tuần còn lại trong TIÊU ĐỀ (viết hoa/thường, có dấu) — xem _clean_title
_WD_TITLE_RX = re.compile(
    r"(?<![a-zà-ỹ0-9])(?:thứ|thu)\s*(?:[2-7]|hai|ba|tư|tu|năm|nam|sáu|sau|bảy|bay)(?![a-zà-ỹ0-9])"
    r"|(?<![a-zà-ỹ0-9])t[2-7](?![a-zà-ỹ0-9])"
    r"|(?<![a-zà-ỹ0-9])(?:chủ nhật|chu nhat|cn)(?![a-zà-ỹ0-9])",
    re.I,
)
# Chỉ bỏ "với/và/," khi ngay sau đó là một ngày trong tuần nữa
_WD_LINK_TITLE_RX = re.compile(
    r"(?<![a-zà-ỹ0-9])(?:với|voi|và|va|,|&)(?![a-zà-ỹ0-9])"
    r"(?=\s*(?:t[2-7](?![a-zà-ỹ0-9])|(?:thứ|thu)\s*(?:[2-7]|hai|ba|tư|tu|năm|nam|sáu|sau|bảy|bay)))",
    re.I,
)

_HAS_CLOCK = re.compile(
    r"(?<!\d)\d{1,2}\s*(?:[:h](?![a-zà-ỹ])|(?:giờ|gio|tiếng|tieng|hour)\b|(?:am|pm)\b)",
    re.I)
_TASK_START = re.compile(
    r"^(?:(?:buỗi|buổi|buoi)\s+)?(?:sáng|sang|trưa|trua|chiều|chieu|tối|toi|đêm|dem)\b"
    r"|^(?:ngày\s+|ngay\s+)?(?:mai|nay|kia)\b"
    r"|^(?:lúc|luc)\s*\d|^\d{1,2}\s*[:h]"
    r"|^(?:thứ\s*\d|thu\s*\d|chủ nhật|chu nhat)\b", re.I)
# Mỗi dấu tách kèm LOẠI, vì luật tách khác nhau hẳn theo loại (xem _split_clauses):
#   comma — dấu phẩy: yếu, cần vế trái có giờ hoặc vế phải mở đầu như một việc mới
#   chain — "sau đó/rồi/xong": mạnh, bản thân nó đã là "việc tiếp theo"
#   and   — "và": yếu nhất, bắt buộc vế trái có giờ ("An, Lan và Bình lúc 9h"
#           không được tách thành 3 việc)
_SEP_RES = [(re.compile(r","), "comma"),
            (re.compile(r"\s+(?:sau\s*đó|sau\s*do|rồi|roi|xong|tiếp\s*theo|tiep\s*theo)\s+",
                        re.I), "chain"),
            # "…mà tối nay còn phải nộp báo cáo và còn canh 12…" — "còn" có dấu
            (re.compile(r"\s+(?:mà|và)\s+(?=(?:(?:sáng|trưa|chiều|tối|đêm)\s+nay\s+)?"
                        r"(?:(?:tôi|mình)\s+)?còn\s+(?!lại))", re.I), "chain"),
            (re.compile(r"\s+(?:và|va)\s+", re.I), "and")]
# Ngày của câu trước chỉ được "mang sang" câu KHÔNG nêu ngày khi câu trước nói
# bằng từ ngữ tương đối gần ("Sáng mai 7h đi chợ…, trưa 12h họp" → cùng ngày
# mai). Thứ trong tuần / "ngày kia" / ngày số thì KHÔNG mang: "Buy milk today…
# Gym at 6am" là 6h hôm nay, không phải 6h thứ Năm nêu ở câu trước (nhãn cũng
# vậy) — bản trước mang tất nên 3/254 việc lệch ngày, có việc lệch 6 ngày.
_CARRY_RX = re.compile(
    r"hôm nay|hom nay|tối nay|to nay|sáng nay|sang nay|trưa nay|trua nay"
    r"|chiều nay|chieu nay|đêm nay|dem nay|ngày mai|ngay mai|sáng mai|sang mai"
    r"|trưa mai|trua mai|chiều mai|chieu mai|\btoday\b|\btomorrow\b"
    r"|(?<![\wà-ỹ])mai(?![\wà-ỹ])",
    re.I)
# Cụm sau dấu ngắt chỉ còn là lời nhắc cho việc vừa nêu ("…, nhắc trước 1 giờ")
_REMINDER_ONLY = re.compile(r"^\s*(?:nhắc|nhac|remind)\b", re.I)
# Chỉ thị áp cho MỌI việc trong đoạn ("nhắc trước 30 phút mỗi việc")
_GLOBAL_RX = re.compile(r"mỗi|moi|từng|tung|tất cả|tat ca|mọi|each|every|all", re.I)
# Câu ngữ cảnh ngày ở ĐẦU đoạn ("Hôm nay là thứ Năm, ngày 08/01/2026" /
# "Today is Friday, 07/24/2026") — chỉ là ngữ cảnh, không phải công việc
_CTX_SENT_RX = re.compile(
    r"^\s*(?:hôm nay|hom nay|today)\s+(?:là|la|is)\b[^.?!]{0,45}?\d{1,2}\s*[/-]\s*\d{1,2}\s*[/-]\s*\d{2,4}\s*$",
    re.I)
_CTX_EN_RX = re.compile(r"^\s*today\b", re.I)
_NUM_DATE_RX = re.compile(r"(\d{1,2})\s*[/-]\s*(\d{1,2})\s*[/-]\s*(\d{2,4})")
# "05/10", "5-10", "05/10/2026": người Việt viết NGÀY/THÁNG (ngược mm/dd của
# tiếng Anh). Bản trước chỉ hiểu khi có chữ "ngày" đứng ngay trước, nên
# "họp khách 05/10 9h" rơi về hôm nay/ngày mai — lệch cả tuần mà người dùng
# không hề thấy cảnh báo (câu tiếng Anh không bao giờ dùng ngày số nên đọc theo
# kiểu Việt Nam là an toàn).
# Không nhận khoảng thời lượng ("5-10 phút", "trước 2-3 tiếng") làm ngày.
_DMY_RX = re.compile(
    r"(?<![\w/])(?:ngày\s*|ngay\s*)?(\d{1,2})\s*([/-])\s*(\d{1,2})"
    r"(?:\s*[/-]\s*(\d{2,4}))?(?![\d/])"
    r"(?!\s*(?:phút|phut|tiếng|tieng|giờ|gio|ngày|ngay|tuần|tuan|tháng|thang)\b)",
    re.I)


def _ctx_anchor(clause):
    """Mốc neo ngày lấy từ câu ngữ cảnh ở đầu đoạn, None nếu câu không phải
    ngữ cảnh ngày.

    Dataset (và cả model lúc train) đều tính ngày tương đối từ mốc này, nên
    parser luật phải dùng CÙNG mốc. Trước đây parser bỏ hẳn câu đó rồi lấy
    `datetime.now()`, vì thế mọi mốc 'hôm nay/ngày kia/thứ 3' lệch hẳn so với
    nhãn và không có cách nào đo đúng độ chính xác ngày (due_day 4,3 %).
    """
    if not _CTX_SENT_RX.match(clause):
        return None
    m = _NUM_DATE_RX.search(clause)
    if not m:
        return None
    a, b, y = (int(x) for x in m.groups())
    if y < 100:
        y += 2000
    # Tiếng Anh ghi mm/dd, tiếng Việt ghi dd/mm
    day, month = (b, a) if _CTX_EN_RX.match(clause) else (a, b)
    try:
        # 00:05 để 'hôm nay lúc 10h' không bị luật dồn-quá-khứ đẩy sang ngày mai
        return datetime(y, month, day, 0, 5, tzinfo=VN_TZ)
    except ValueError:
        return None


def _find_seps(text):
    seps = []
    for rx, kind in _SEP_RES:
        seps += [(m.start(), m.end(), kind) for m in rx.finditer(text)]
    return sorted(seps)


def _split_clauses(text):
    chunks, pos = [], 0
    for start, end, kind in _find_seps(text):
        if start < pos:
            continue
        left, rest = text[pos:start], text[end:]
        if len(rest.strip()) < 4:
            continue
        # Câu kể chuyện KHÔNG có giờ nào ("…tiếp khách, chiều còn đi ăn với gia
        # đình, sau đó về làm việc") trước đây không tách được vì luật đòi vế
        # trái phải có giờ ⇒ cả câu dính thành một việc tên dài loằng ngoằng.
        # Nới đúng hai chỗ an toàn: dấu nối "sau đó/rồi/xong", và dấu phẩy mà
        # vế phải mở đầu đúng kiểu một việc mới ("chiều…", "mai…", "lúc 9h…").
        if not _HAS_CLOCK.search(left):
            if kind == "and":
                continue
            if kind == "comma" and not _TASK_START.match(rest.strip()):
                continue
            if len(left.strip()) < 6:
                continue
        nxt = _find_seps(rest)
        head = rest[:nxt[0][0]] if nxt else rest
        # "Đóng tiền điện 20h, nhắc trước 1 giờ": phần sau dấu phẩy là nhắc nhở chứ
        # không phải việc mới — tách ra sẽ sinh việc rác tên "Nhắc trước" và việc
        # gốc mất nhắc nhở. Vẫn tách khi là chỉ thị chung ("… mỗi việc").
        if _REMINDER_ONLY.match(head) and not _GLOBAL_RX.search(head):
            continue
        if kind == "chain" or _HAS_CLOCK.search(head) or _TASK_START.match(rest.strip()):
            chunks.append(left.strip())
            pos = end
    chunks.append(text[pos:].strip())
    return [c for c in chunks if c]


def _drop_words(norm_text, words):
    """Bỏ các từ của tiêu đề khỏi câu đã chuẩn hoá (theo thứ tự, mỗi từ một lần).

    Dùng để soi phần CÒN LẠI của câu: chữ nằm trong tên việc ("Daily standup")
    không được tính là chỉ thị lặp lại, còn chữ thật sự nói về lặp lại thì còn lại.
    """
    if not words:
        return norm_text
    out, i = [], 0
    for w in norm_text.split():
        if i < len(words) and w == words[i]:
            i += 1
            continue
        out.append(w)
    return " ".join(out)


# ─── Câu KỂ TRẠNG THÁI (ràng buộc), không phải công việc ────────────
# "ngày mai có lịch tiếp khách mà trưa mệt quá, bị thiếu ngủ, chiều còn đi ăn
# với gia đình" — bản trước dính cả câu thành MỘT việc tên dài loằng ngoằng vì
# không có mốc giờ nào để cắt. Hai việc phải làm: (1) KHÔNG sinh task từ mệnh
# đề đó, (2) trả nó ra `constraints` để lớp 2 né khung giờ (xem analyze.py).
# Khớp trên chuỗi đã bỏ dấu (_norm).
_CONSTRAINT_RX = [
    (r"(?<!\w)(thieu ngu|met moi|met qua|met ra roi|met lam|met ri|uể oai|ue oai|"
     r"buon ngu|kiet suc|duoi suc|thuc khuya|khong tap trung|met)(?!\w)", "low_energy"),
    (r"(?<!\w)(bi om|dang om|phat om|bi sot|dang sot|sot cao|dau dau|dau bung|"
     r"bi benh|benh roi|bi cam|cam cum)(?!\w)", "sick"),
    (r"(?<!\w)(ban dot xuat|ban roi|ban lam(?! viec)|khong ranh|khong con ranh|co viec gap|"
     r"phai truc|ket lich|vuong viec)(?!\w)", "unavailable"),
    (r"(?<!\w)(di cong tac|di xa|bay som|di tinh)(?!\w)", "travel"),
]
# Bỏ dấu thì "mét" = "mệt", "bàn làm" = "bận lắm". Người dùng ĐÃ gõ dấu thì dấu
# phải đúng; gõ không dấu thì đành chấp nhận khớp trên chuỗi bỏ dấu.
_CONSTRAINT_ACCENTED = {
    "thiếu ngủ", "mệt mỏi", "mệt quá", "mệt rã rời", "mệt lắm", "mệt rỉ", "uể oải",
    "buồn ngủ", "kiệt sức", "đuối sức", "thức khuya", "không tập trung", "mệt",
    "bị ốm", "đang ốm", "phát ốm", "bị sốt", "đang sốt", "sốt cao", "đau đầu", "đau bụng",
    "bị bệnh", "bệnh rồi", "bị cảm", "cảm cúm",
    "bận đột xuất", "bận rồi", "bận lắm", "không rảnh", "không còn rảnh", "có việc gấp",
    "phải trực", "kẹt lịch", "vướng việc",
    "đi công tác", "đi xa", "bay sớm", "đi tỉnh",
}


def _find_constraint(text):
    """Cụm trạng thái ĐẦU TIÊN trong câu → (match trên chuỗi bỏ dấu, kind) | None."""
    text = unicodedata.normalize("NFC", text)
    n, hit = _norm(text), None
    lead = len(text) - len(text.lstrip())  # _norm cắt khoảng trắng đầu
    for pat, kind in _CONSTRAINT_RX:
        for m in re.finditer(pat, n):
            typed = text[m.start() + lead:m.end() + lead].lower()
            if typed != n[m.start():m.end()] and typed not in _CONSTRAINT_ACCENTED:
                continue
            if hit is None or m.start() < hit[0].start():
                hit = (m, kind)
            break
    return hit


_WHEN_RX = [
    (r"(?<!\w)(sang)(?!\w)", "sang"), (r"(?<!\w)(trua)(?!\w)", "trua"),
    (r"(?<!\w)(chieu)(?!\w)", "chieu"), (r"(?<!\w)(toi|dem|khuya)(?!\w)", "toi"),
]
# Mệnh đề vừa có trạng thái vừa có GIỜ CỤ THỂ thì vẫn là việc ("họp 9h xong mệt")
# — chỉ coi là ràng buộc khi không có mốc giờ nào và câu ngắn gọn.
_CONSTRAINT_MAX_LEN = 70


# Ranh giới trái của một mệnh đề trạng thái: dấu câu hoặc từ nối tương phản.
# "mà" rất hay mở đầu mệnh đề kiểu này ("có lịch tiếp khách MÀ trưa mệt quá")
# nhưng KHÔNG được dùng làm dấu tách việc nói chung ("mua đồ mà sếp dặn" chỉ là
# một việc) — nên nó chỉ có hiệu lực ở đây, khi vế phải đúng là trạng thái.
_CON_LEFT_RX = re.compile(r"[,.;]|\s+(?:mà|ma|nhưng|nhung|còn|con|rồi|roi|và|va|nên|nen)\s+", re.I)
# Biên phải: dấu câu HOẶC từ nối sang mệnh đề mới — thiếu vế sau thì
    # "mai đi công tác nên dời họp team sang thứ 6 9h" bị nuốt cả câu và mất
    # luôn việc "dời họp team".
_CON_RIGHT_RX = re.compile(r"[,.;]|\s+(?:nên|nen|rồi|roi|nhưng|nhung|còn|con|sau đó|sau do)\s+", re.I)


def strip_constraints(text, now):
    """Cắt các mệnh đề kể trạng thái khỏi câu → (câu còn lại, list constraint).

    Phải làm TRƯỚC khi tách việc, và phải cắt theo CỤM TỪ chứ không theo cả
    mệnh đề đã tách: để nguyên thì cụm không có mốc giờ dính vào tên việc bên
    cạnh, còn cắt cả mệnh đề thì nuốt mất việc thật nằm chung
    ("ngày mai có lịch tiếp khách mà trưa mệt quá" — phải giữ "tiếp khách").
    """
    out, found, guard = text, [], 0
    while guard < 5:
        guard += 1
        hit = _find_constraint(out)
        if not hit:
            break
        m, kind = hit
        lefts = list(_CON_LEFT_RX.finditer(out, 0, m.start()))
        start = lefts[-1].start() if lefts else 0
        rm = _CON_RIGHT_RX.search(out, m.end())
        end = rm.start() if rm else len(out)
        span = out[start:end]
        # Cụm có MỐC GIỜ thì không phải lời kể trạng thái thuần ("họp 9h xong
        # mệt") — thà để nguyên thành việc còn hơn nuốt mất việc của người dùng.
        if HAS_CLOCK_RX.search(span):
            break
        # Buổi nêu ngay trước trạng thái thuộc về trạng thái ("TRƯA mệt quá")
        when = next((w for pat, w in _WHEN_RX if re.search(pat, _norm(span))), "ca_ngay")
        day, _ = _extract_date(span, now)
        found.append({"kind": kind, "when": when,
                      "date": day.isoformat() if day else None,
                      "endDate": None, "source": span.strip(" ,.;")})
        out = (out[:start] + out[end:]).strip()
        if not out.strip(" ,.;"):
            break
    return out, found


def detect_constraint(clause, now):
    """Mệnh đề này là câu kể trạng thái? → dict constraint, không thì None."""
    n = _norm(clause)
    if len(clause) > _CONSTRAINT_MAX_LEN or HAS_CLOCK_RX.search(clause):
        return None
    hit = _find_constraint(clause)
    kind = hit[1] if hit else None
    if not kind:
        return None
    when = next((w for pat, w in _WHEN_RX if re.search(pat, n)), "ca_ngay")
    day, _span = _extract_date(clause, now)
    return {"kind": kind, "when": when,
            "date": (day or now.date()).isoformat(),
            "endDate": None, "source": clause.strip()}


# Có mốc giờ thật trong câu ("7h", "14:30", "2 giờ", "9am") — dùng để phân biệt
# "chiều 5h đi ăn" (việc) với "chiều bận đột xuất" (trạng thái).
HAS_CLOCK_RX = re.compile(
    r"(?<!\d)\d{1,2}\s*(?:[:h](?![a-zà-ỹ])|(?:giờ|gio|tiếng|tieng|hour)\b|(?:am|pm)\b)", re.I)


# ─── Câu quên dấu phẩy: tự chèn chỗ ngắt ───────────────────────────
# "…đi ăn với ku Đạt lúc 11h chiều làm báo cáo…" — người gõ quên dấu phẩy sau
# "11h", nên luật đọc "11h chiều" = 23:00 và nuốt luôn việc "làm báo cáo" vào
# tiêu đề. Cứu được vì tổ hợp giờ+buổi đó VÔ LÝ trong tiếng Việt: "chiều" là
# 13–18h, không ai nói "11h chiều" (họ nói "11h trưa").
#
# Luật: thấy <số>h + <buổi> KHÔNG khớp nhau, mà phía sau còn ≥ 2 chữ → từ chỉ
# buổi đó thuộc về MỆNH ĐỀ SAU, chèn dấu phẩy trước nó rồi để bộ tách câu sẵn
# có lo tiếp. Còn ≥ 2 chữ là điều kiện bắt buộc: "họp lúc 11h chiều" đứng cuối
# câu thì vẫn hiểu là 23:00 như cũ, không đụng vào.
_PERIOD_HOURS = {
    "sang": range(1, 12),            # sáng 1–11h
    "trua": range(10, 14),           # trưa 10–13h
    "chieu": set(range(1, 7)) | set(range(13, 19)),   # chiều: "2h chiều" hoặc 13–18h
    "toi": set(range(6, 12)) | set(range(18, 24)),    # tối: "8h tối" hoặc 18–23h
    "dem": set(range(9, 13)) | set(range(1, 5)) | set(range(21, 25)),
    "khuya": set(range(10, 13)) | set(range(1, 5)) | set(range(22, 25)),
}
_PERIOD_ALIAS = {"sáng": "sang", "trưa": "trua", "chiều": "chieu", "tối": "toi",
                 "đêm": "dem", "sang": "sang", "trua": "trua", "chieu": "chieu",
                 "toi": "toi", "dem": "dem", "khuya": "khuya"}
# Mốc giờ BẮT BUỘC có chữ "h"/"giờ" và không được đứng sau "ngày/mùng":
# "Đọc sách ngày 13 tối 8h30" có "13 tối" trông y hệt giờ+buổi, chèn phẩy vào
# đó là tách đôi một việc duy nhất (đã làm hỏng 2 test trước khi siết lại).
_HOUR_PERIOD_RX = re.compile(
    r"(?<![a-zà-ỹ0-9])(?<!ngày )(?<!ngay )(?<!mùng )(?<!mung )"
    r"(\d{1,2})\s*(?:h|giờ|gio)\s*"
    r"(sáng|sang|trưa|trua|chiều|chieu|tối|toi|đêm|dem|khuya)"
    r"(?=\s+\S+\s+\S)", re.I)


_CLOCK_TOKEN_RX = re.compile(
    r"(?<![\wà-ỹ:/])\d{1,2}\s*(?:h(?![a-zà-ỹ])(?:\s?\d{2})?|giờ(?![a-zà-ỹ])|:\d{2})", re.I)
_PERIOD_WORD = r"(?:sáng|sang|trưa|trua|chiều|chieu|tối|toi|đêm|dem|khuya)"
# Từ chỉ ngày/buổi/nối đứng quanh mốc giờ — không tính là "tên việc"
_TIME_FILLER_RX = re.compile(
    r"(?<![\wà-ỹ])(?:ngày|ngay|mai|nay|mốt|kia|hôm|hom|thứ|thu|chủ nhật|chu nhat|cn|t[2-7]|"
    r"lúc|luc|vào|vao|từ|tu|" + _PERIOD_WORD[3:-1] + r"|\d{1,2}(?:/\d{1,2})?)(?![\wà-ỹ])", re.I)
# Đứng ngay trước mốc giờ thì mốc đó thuộc về việc ĐANG NÓI ("học đến 10h")
_BEFORE_TIME = {"đến", "den", "tới", "từ", "tu", "trước", "truoc", "sau", "lúc", "luc",
                "nhắc", "nhac", "khoảng", "khoang", "là", "la", "hạn", "han", "-", "và", "va"}
# Động từ mở đầu một việc mới ngay sau "<giờ> <buổi>"
_NEW_ACTION = r"(?:về|ve|xong|đi|di|ăn|an|làm|lam|học|hoc|họp|hop|gọi|goi|đến|qua|ghé|ghe)"


def _words(chunk):
    return [w for w in _TIME_FILLER_RX.sub(" ", chunk).split() if w.strip(" ,.;-")]


def _break_between_clocks(text):
    """Chỗ ngắt suy ra từ HAI mốc giờ trong một câu không dấu phẩy.

    Người Việt nói theo một trong hai thứ tự, và mỗi thứ tự ngắt một chỗ khác:
      · giờ trước  : "8h họp khách 10h30 review code"  → ngắt TRƯỚC mốc thứ hai
      · việc trước : "đi học 7h sáng về ăn cơm lúc 12h" → ngắt SAU mốc + buổi
    Không đoán được thứ tự thì để nguyên — tách sai còn tệ hơn không tách.
    """
    clocks = list(_CLOCK_TOKEN_RX.finditer(text))
    if len(clocks) < 2:
        return text
    cuts = []
    time_first = not _words(text[:clocks[0].start()])
    for prev, cur in zip(clocks, clocks[1:]):
        gap = text[prev.end():cur.start()]
        if any(ch in gap for ch in ",.;") or "nhắc" in gap.lower():
            continue
        if time_first:
            before = gap.split()
            if before and before[-1].lower() in _BEFORE_TIME:
                continue
            tail = text[cur.end():]
            if len(_words(gap)) >= 2 and len(_words(tail)) >= 2:
                lead = re.search(_PERIOD_WORD + r"\s+$", text[:cur.start()], re.I)
                cuts.append(lead.start() if lead else cur.start())
        else:
            m = re.match(r"\s*" + _PERIOD_WORD + r"(?=\s+" + _NEW_ACTION + r"(?![\wà-ỹ]))",
                         text[prev.end():], re.I)
            if m:
                cuts.append(prev.end() + m.end())
    for cut in sorted(set(cuts), reverse=True):
        text = text[:cut].rstrip() + ", " + text[cut:].lstrip()
    return text


# "chút nữa 9h", "lát nữa" → người nói đang chỉ giờ sắp tới gần nhất
_NEAR_RX = re.compile(r"(?<![\wà-ỹ])(?:một\s+)?(?:chút|chốc|lát|tí|tý|xíu|hồi)"
                      r"(?:(?:\s+xíu)?\s+nữa(?![\wà-ỹ])|(?=\s+\d{1,2}\s*(?:h(?![a-zà-ỹ])|giờ|:\d)))", re.I)
_COUNTDOWN_RX = re.compile(r"đếm\s+(?:ngược|cooldown|countdown|down)|countdown|giao\s+thừa|pháo\s+hoa", re.I)
# "Gợi ý giờ làm đi", "chia thời gian sao cho hợp lý" là lời nhờ trợ lý, không phải công việc
_PLAN_ASK_RX = re.compile(
    r"(?<![\wà-ỹ])(?:(?:giờ|bạn|hãy)\s+)*(?:"
    r"(?:gợi\s+ý|đề\s+xuất)\s+(?:giúp\s+)?(?:(?:cho\s+)?(?:tôi|mình)\s+)?(?:giờ|thời\s+gian)(?:\s+làm)?"
    r"(?:\s+(?:đi|giúp|cho|nhé|nha|với|tôi|mình))*(?=\s*(?:$|[,.;!?\n]))"
    r"|(?:chia|sắp\s+xếp|xếp|phân\s+bổ|bố\s+trí|lên|canh)\s+(?=[^,.;!?\n]*(?:hợp\s+lý|giúp|cho\s+(?:tôi|mình)|để\s+(?:tôi|mình)))"
    r"(?:(?:lại|giúp|cho|tôi|mình)\s+)*(?:thời\s+gian|giờ\s+giấc|lịch|giờ)(?![\wà-ỹ])[^,.;!?\n]*)", re.I)
_OTHER_DAY_RX = re.compile(r"(?<![\wà-ỹ])(?:mai|mốt|thứ|tuần|tháng|ngày\s+\d)(?![\wà-ỹ])|\d{1,2}/\d{1,2}", re.I)
# Câu có giờ 13–23h hoặc "sáng/trưa" là đang xếp lịch ban ngày: "8h" trong đó là 8 giờ sáng
_DAY_PLAN_RX = re.compile(
    r"(?<![\d:])(?:1[3-9]|2[0-3])\s*(?:h(?![a-zà-ỹ])|giờ|:\d{2})|(?<![\wà-ỹ])(?:sáng|trưa)(?![\wà-ỹ])", re.I)
# Giờ mặc định theo buổi → giờ buổi đó kết thúc
_PERIOD_END = {8: 11, 12: 14, 15: 18, 20: 23}


def normalize_spoken_time(text):
    """"7 giờ rưỡi" → "7h30", "10h kém 15" → "9h45" (cách nói giờ rất thường gặp)."""
    # "canh 12 để đếm", "lúc 9" — giờ nói trống chữ "h"
    text = re.sub(r"(?<![\wà-ỹ])(canh\s+(?=\d{1,2}\s+để)|lúc\s+(?=\d{1,2}(?:\s+(?:để|thì)|\s*(?:$|[,.;]))))"
                  r"([01]?\d|2[0-4])(?!\d)", r"\1\2h", text, flags=re.I)
    text = re.sub(r"(?<![\d:])(\d{1,2})\s*(?:h|giờ|gio)\s*(?:rưỡi|ruoi)(?![\wà-ỹ])",
                  r"\1h30", text, flags=re.I)

    def minus(m):
        h, mi = int(m.group(1)), int(m.group(2))
        if not (1 <= h <= 23 and 0 < mi < 60):
            return m.group(0)
        return f"{h - 1}h{60 - mi:02d}"

    return re.sub(r"(?<![\d:])(\d{1,2})\s*(?:h|giờ|gio)\s*(?:kém|kem)\s*(\d{1,2})(?:\s*(?:phút|phut))?",
                  minus, text, flags=re.I)


# ─── Khung giờ: "từ 8h đến 10h", "trong khung giờ 5h tới 9h", "14:00-16:00" ──
# Giờ bắt đầu thành hạn của việc; độ dài đi theo trong dấu ¤phút¤ để lớp 2 chấm
# trùng lịch đúng khoảng thật thay vì đoán theo từ khoá.
_P = r"(?:sáng|sang|trưa|trua|chiều|chieu|tối|toi|đêm|dem|khuya)"
_RANGE_RX = re.compile(
    r"(?<![\wà-ỹ:/])"
    r"(?P<lead>(?:(?:trong\s+)?(?:khung\s+giờ|khung\s+gio|khoảng\s+giờ|khung|khoảng|khoang)\s+)?"
    r"(?:(?:từ|tu)\s+)?)"
    r"(?P<h1>\d{1,2})(?:\s*(?P<u1>h|giờ|gio|:)\s*(?P<m1>\d{2})?)?(?:\s*(?P<p1>" + _P + r")(?![\wà-ỹ]))?"
    r"\s*(?:đến|den|tới|toi|->|-|–|—)\s*"
    r"(?P<h2>\d{1,2})\s*(?:h|giờ|gio|:)\s*(?P<m2>\d{2})?(?![\d])"
    r"(?:\s*(?P<p2>" + _P + r")(?![\wà-ỹ]))?", re.I)


def _to_24h(hour, period):
    p = _norm(period or "")
    if p in ("chieu", "toi") and hour < 12:
        return hour + 12
    if p in ("dem", "khuya"):
        return 0 if hour == 12 else hour + 12 if 6 <= hour < 12 else hour
    if p == "sang" and hour == 12:
        return 0
    if p == "trua" and hour <= 10:
        return hour + 12
    return hour


def extract_time_range(text):
    """Thay khung giờ bằng giờ bắt đầu dạng chuẩn + dấu ¤phút¤."""
    def repl(m):
        # "5-10" trần là khoảng số, không phải giờ: giờ đầu cần "h" hoặc chữ "từ"/"khung"
        if not m.group("u1") and not m.group("lead").strip():
            return m.group(0)
        a, b = int(m.group("h1")), int(m.group("h2"))
        ma, mb = int(m.group("m1") or 0), int(m.group("m2") or 0)
        if a > 23 or b > 24 or ma > 59 or mb > 59:
            return m.group(0)
        p1, p2 = m.group("p1"), m.group("p2")
        if not p1 and not p2:  # "tối từ 8h đến 10h": buổi nêu phía trước
            before = re.findall(r"(?<![\wà-ỹ])(sáng|trưa|chiều|tối|đêm)(?![\wà-ỹ])",
                                m.string[:m.start()], re.I)
            p1 = before[-1] if before else None
        start, end = _to_24h(a, p1), _to_24h(b, p2)
        if p2 and not p1 and _to_24h(a, p2) * 60 + ma < end * 60 + mb:
            start = _to_24h(a, p2)  # "2h đến 4h chiều" → 14h–16h
        if p1 and not p2 and end * 60 + mb <= start * 60 + ma and end < 12:
            end += 12
        if not p1 and not p2 and end * 60 + mb <= start * 60 + ma and end < 12 < start + 12 and end + 12 > start:
            end += 12  # "11h đến 1h" → 11h–13h
        minutes = (end * 60 + mb) - (start * 60 + ma)
        if minutes <= 0:
            minutes += 24 * 60  # qua đêm: "10h tối đến 6h sáng"
        clock = f"{start}h{ma:02d}" + (" sáng" if start < 12 else "")
        return f"{clock} ¤{minutes}¤"

    return _RANGE_RX.sub(repl, text)


def insert_missing_breaks(text):
    """Chèn dấu phẩy ở chỗ người gõ quên, khi giờ và buổi không thể đi cùng nhau."""
    out, shift = text, 0
    for m in list(_HOUR_PERIOD_RX.finditer(text)):
        hour = int(m.group(1))
        period = _PERIOD_ALIAS.get(m.group(2).lower())
        if not period or hour in _PERIOD_HOURS[period]:
            continue  # giờ khớp buổi → đúng là "2h chiều", không đụng
        cut = m.start(2) + shift
        out = out[:cut] + ", " + out[cut:]
        shift += 2
    # "12h trưa chiều đi làm" — hai từ chỉ buổi liền nhau: từ sau mở mệnh đề mới
    out = re.sub(r"(\d{1,2}\s*(?:h|giờ)(?:\s?\d{2})?\s*" + _PERIOD_WORD + r")\s+(?="
                 + _PERIOD_WORD + r"\s+\S+\s+\S)", r"\1, ", out, flags=re.I)
    return _break_between_clocks(out)


def _fill_free_slots(tasks, now):
    """Được nhờ chia giờ: việc chưa nói giờ lấp vào khe trống SỚM NHẤT tối nay (coi mỗi việc 1 tiếng)."""
    length = lambda t: timedelta(minutes=t.get("durationMin") or 60)
    busy = [(d, d + length(t)) for t in tasks if t["timeSource"] != "default" and t["dueAt"]
            for d in [datetime.fromisoformat(t["dueAt"])]]
    for t in tasks:
        if t["timeSource"] != "default" or t["reminders"]:
            continue
        start = now.replace(second=0, microsecond=0) + timedelta(minutes=15)
        start += timedelta(minutes=-start.minute % 30)
        while True:
            clash = [end for begin, end in busy if start < end and begin < start + length(t)]
            if not clash:
                break
            start = max(clash)
        if start.date() != now.date():
            continue
        t["dueAt"] = start.isoformat()
        busy.append((start, start + length(t)))


def rule_parse(text, now=None, with_constraints=False):
    text = unicodedata.normalize("NFC", text)
    wants_plan = bool(_PLAN_ASK_RX.search(text))
    text = _PLAN_ASK_RX.sub(" ", text)
    movable_day = not _OTHER_DAY_RX.search(text)
    day_plan = bool(_DAY_PLAN_RX.search(text))
    text = extract_time_range(normalize_spoken_time(text))
    clauses = [c.strip() for c in re.split(r"[.;!?]+\n*|\n+", text) if c.strip()]
    # Câu ngữ cảnh ngày ở đầu: vừa không phải công việc (nếu không sẽ thành
    # việc rác "Is Friday"), vừa là MỐC NEO cho mọi ngày tương đối phía sau.
    if clauses and _CTX_SENT_RX.match(clauses[0]):
        now = now or _ctx_anchor(clauses[0])
        clauses = clauses[1:]
    now = now or datetime.now(VN_TZ)
    # Người gõ quên dấu phẩy → chèn lại trước khi tách (xem insert_missing_breaks)
    clauses = [insert_missing_breaks(c) for c in clauses]
    # Ngoài dấu kết thúc câu, tách thêm theo dấu phẩy / "sau đó" / "rồi"…
    # ("…lên trường lúc 7h…, trưa đi ăn lúc 12h sau đó chiều 2h…" → 3 việc)
    # Cắt mệnh đề kể trạng thái RA TRƯỚC — phần còn lại mới đi tách việc
    constraints, kept = [], []
    for c in clauses:
        rest, cons = strip_constraints(c, now)
        constraints += cons
        if cons:  # "mai đau bụng nên nghỉ, …" → phần "nên nghỉ" không phải việc
            rest = re.sub(r"(?<![\wà-ỹ])(?:nên|nen|đành|danh)\s+(?:nghỉ|nghi|ở nhà|o nha)(?:\s+thôi|\s+thoi)?"
                          r"(?![\wà-ỹ])", " ", rest, flags=re.I)
        if rest.strip(" ,.;"):
            kept.append(rest)
    clauses = [x for c in kept for x in _split_clauses(c)]
    glob_off = None
    infos = []
    for c in clauses:
        # Sau khi tách, mệnh đề nào CHỈ còn là lời kể trạng thái thì cũng bỏ
        # ("họp 9h xong mệt quá" → việc "Họp", không sinh việc rác "Mệt quá").
        con = detect_constraint(c, now)
        if con:
            constraints.append(con)
            continue
        t, tm, tpos = _extract_time(c, now)
        r, rm, rpos, rend = _extract_reminder(c)
        # Cụm chỉ thị chung ("Nhắc trước 10 phút mỗi cái"): có nhắc nhở +
        # từ toàn cục, và con số chỉ thuộc về cụm nhắc (không phải giờ riêng)
        time_in_reminder = (t is not None and r is not None
                            and rpos >= 0 and tpos >= 0 and rpos <= tpos < rend)
        if r is not None and (t is None or time_in_reminder) and _GLOBAL_RX.search(c):
            glob_off = r if glob_off is None else glob_off
            infos.append(None)
        else:
            if time_in_reminder:
                # Con số nằm TRONG cụm nhắc là THỜI LƯỢNG nhắc, không phải giờ
                # đến hạn: "Gửi email báo giá, nhắc trước 1 giờ" từng cho hạn
                # 01:00 (và tiêu đề còn chữ "nhắc trước").
                t, tm = None, None
            infos.append((c, t, tm, r, rm))
    tasks = []
    # Ngày đã biết ở câu trước. Chỉ được mang sang câu KHÔNG nêu ngày khi:
    #   (a) câu trước nói bằng từ tương đối gần — "Sáng mai 7h đi chợ…, trưa
    #       12h họp" → cùng ngày mai; hoặc
    #   (b) câu này NHẮC LẠI đúng tiêu đề đó — "Đi siêu thị thứ 5 7h15. Đi siêu
    #       thị lúc 9h" → cùng ngày (bộ sinh nhãn cũng gán ngày của việc trước).
    # Thứ trong tuần / "ngày kia" / ngày số nêu ở câu trước KHÔNG mang sang việc
    # khác: "Buy milk today… Gym at 6am" là 6h hôm nay, không phải 6h thứ Năm
    # nhắc ở giữa đoạn (bản cũ mang tất ⇒ 3/254 việc lệch ngày, có việc lệch 6 ngày).
    carry = None     # ngày NÊU RÕ ở câu trước
    carry_near = False   # ngày đó có phải từ tương đối gần không
    # "MAI đau bụng, 4h chiều đi khám" — chữ "mai" nằm trong câu trạng thái đã
    # bị cắt, nhưng việc phía sau vẫn là của ngày mai.
    for con in constraints:
        if con.get("date") and _CARRY_RX.search(con.get("source") or ""):
            carry, carry_near = datetime.fromisoformat(con["date"]).date(), True
            break
    prev_title = None    # tiêu đề việc trước (để nhận ra câu nhắc lại)
    prev_day = None      # NGÀY THỰC của việc trước (dù câu đó không nêu ngày)
    carry_h = None   # giờ đã resolve ở câu trước (dùng để quyết định kế thừa buổi)
    carry_ph = None  # buổi của câu trước ("…8h30 và …9h" → 9h = 21:00)
    prev_due = None
    for info in infos:
        if not info:
            continue
        c, t, tm, r, rm = info
        span = re.search(r"¤(\d+)¤", c)
        minutes = int(span.group(1)) if span else None
        c = re.sub(r"\s*¤\d+¤", " ", c).strip()
        day, dm = _extract_date(c, now)
        title = _clean_title(c, [tm, dm, rm])
        if day is not None:
            carry, carry_near = day, bool(_CARRY_RX.search(c))
        repeat_title = bool(title) and title == prev_title
        # Ngày dùng cho câu này: ngày nêu rõ > ngày tương đối gần của câu trước >
        # NGÀY THỰC của việc trước khi câu này nhắc lại đúng tiêu đề đó. Không có
        # nhánh thứ ba thì "Đọc sách thứ 6 tối 10h. Đọc sách lúc 11h tối" lấy hạn
        # của câu nêu ngày từ tận đầu đoạn (lệch 7 ngày).
        use_day = (day or (carry if carry_near else None)
                   or (prev_day if repeat_title else None))
        hh = t[0] if t else None
        due = None
        # Giờ này do người dùng NÓI RA hay do luật tự điền? UI hỏi lại chỉ khi
        # là "default" — hỏi "mấy giờ?" trong khi người ta đã gõ "7h" thì phiền.
        #   clock  — có mốc giờ rõ ("7h30", "14:00", "2pm")
        #   period — chỉ nêu buổi ("sáng", "tối") → luật lấy giờ mặc định của buổi
        #   default— không nêu gì, luật điền 18:00
        time_source = "default"
        if t:
            # Chuỗi khớp được (tm) có mốc giờ thật không? "7h30" có, "sáng" không
            # — "sáng" chỉ làm luật lấy 08:00 mặc định của buổi, chưa phải người
            # dùng chốt giờ.
            time_source = "clock" if (tm and HAS_CLOCK_RX.search(tm)) else "period"
        if t:
            # Giờ lõm (không nêu buổi) sau câu buổi tối/trưa/chiều → kế thừa
            # buổi khi vẫn đi tiếp về phía sau; buổi sáng/"ngủ" và câu có ngày
            # riêng thì không kế thừa
            if (dm is None and t[3] is None and carry_ph in ("trua", "toi", "dem", "khuya")
                    and 1 <= hh <= 11 and carry_h is not None and hh + 12 >= carry_h):
                hh += 12
            d = use_day or now.date()
            if t[2]:
                d += timedelta(days=1)
            # defensive: validate hour/minute
            if 0 <= hh <= 23 and 0 <= t[1] <= 59:
                due = datetime(d.year, d.month, d.day, hh, t[1], tzinfo=VN_TZ)
        elif day:
            due = datetime(day.year, day.month, day.day, 18, 0, tzinfo=VN_TZ)
        else:
            # Không có giờ lẫn ngày → vẫn phải có thời hạn (backend bắt buộc):
            # mặc định 18:00 ngày kế thừa / hôm nay
            d = use_day or now.date()
            due = datetime(d.year, d.month, d.day, 18, 0, tzinfo=VN_TZ)
        today = now.date()
        if due and t and t[3] is None and time_source == "clock" and due.date() == today:
            midnight = datetime(today.year, today.month, today.day, tzinfo=VN_TZ) + timedelta(days=1)
            if hh == 12 and (_COUNTDOWN_RX.search(c) or (due <= now and now.hour >= 17)):
                due = midnight.replace(minute=t[1])
            # Đang tối mà nói "9h" (hoặc "lát nữa 9h") là 21:00, không phải 9h sáng mai
            elif (1 <= hh <= 11 and due <= now < due + timedelta(hours=12)
                    and (_NEAR_RX.search(c) or (not day_plan and (hh <= 6 or now.hour >= 17)))):
                due += timedelta(hours=12)
        elif due and due <= now and due.date() == today:
            # "tối nay" gõ lúc 20h: buổi chưa hết thì lấy mốc nửa giờ kế tiếp
            soon = now.replace(second=0, microsecond=0) + timedelta(minutes=15)
            soon += timedelta(minutes=-soon.minute % 30)
            if time_source == "period" and now.hour < _PERIOD_END.get(hh, 0):
                due = soon
            # Việc không giờ nối sau việc tối nay → gợi ý 1 tiếng sau việc đó
            elif (time_source == "default" and prev_due and prev_due > now
                    and prev_due.date() == today):
                due = prev_due + timedelta(hours=1)
        # Giờ đã lùi qua quá khứ mà câu chỉ nêu ngày TƯƠNG ĐỐI ("hôm nay 8h",
        # "sáng nay 8h", "today 9:15am") → dời sang hôm sau ("sau đó 9h" gõ lúc
        # 17h → 9h ngày mai). Bản trước chỉ dồn khi câu KHÔNG nêu ngày, nên mọi
        # câu "hôm nay …" trả hạn quá khứ; backend từ chối (dueAt phải lớn hơn
        # hiện tại) ⇒ người dùng mất việc vừa nhập. Chỉ tôn trọng quá khứ khi
        # người dùng gõ ngày đủ năm ("05/09/2025").
        if due and due <= now and not (dm and _NUM_DATE_RX.search(dm)):
            due += timedelta(days=1)
        # Cập nhật mang ngày/buỗi cho câu sau
        if day is not None:
            carry_ph = t[3] if t else None
            carry_h = (hh + t[1] / 60) if t else None
        elif t:
            if t[3] is not None:
                carry_ph = t[3]
            carry_h = hh + t[1] / 60
        off = r if r is not None else glob_off
        rems = []
        if off is not None and due:
            rems = [{"remindAt": (due + timedelta(minutes=off)).isoformat()}]
        n = _norm(c)
        pri = next((p for k, p in _PRI if k in n), "MEDIUM")
        # Soi chỉ dấu LẶP trên câu ĐÃ BỎ từ của tiêu đề: "Họp daily standup …
        # hàng tháng" phải là MONTHLY, không phải DAILY vì chữ "daily" trong tên
        # việc (trước đây 26/254 việc bị đổi thành lặp hàng ngày — và với gói FREE
        # "không tạo được việc lặp lại" thì việc đó còn bị backend từ chối).
        n_body = _drop_words(n, _norm(title).split()) if title else n
        rep = next((p for k, p in _REP if k in n_body), "NONE")
        # Lịch lặp theo thứ: chỉ có ý nghĩa khi việc thật sự lặp hằng tuần
        # (giống parser phía web) — "Họp team thứ 2 9h" đơn lẻ vẫn là việc một lần.
        rep_days = _extract_repeat_days(c) if rep == "WEEKLY" else []
        cat = next((v for k, v in _CAT.items() if _word_in(k, n)), None)
        if not title:
            continue
        prev_title, prev_day = title, (due.date() if due else None)
        prev_due = due
        tasks.append({"title": title, "description": "", "dueAt": due.isoformat() if due else None,
                      "priority": pri, "repeatType": rep, "repeatDays": rep_days,
                      "reminders": rems, "categoryName": cat,
                      "timeSource": time_source})
        if minutes and due:
            end = due + timedelta(minutes=minutes)
            tasks[-1]["durationMin"] = minutes
            tasks[-1]["description"] = f"Khung giờ: {due:%H:%M} – {end:%H:%M}"
    if wants_plan and movable_day:
        _fill_free_slots(tasks, now)
    if with_constraints:
        # Ràng buộc không tự nêu ngày ("trưa mệt quá") thì hiểu theo NGÀY ĐANG
        # NÓI TỚI trong câu, không phải hôm nay: "ngày mai có lịch tiếp khách
        # mà trưa mệt quá" là mệt vào trưa MAI.
        day0 = tasks[0]["dueAt"][:10] if tasks and tasks[0].get("dueAt") else now.date().isoformat()
        for c in constraints:
            if not c.get("date"):
                c["date"] = day0
        return tasks[:20], constraints[:5]
    return tasks[:20]


def model_parse(text):
    import torch
    from torch import no_grad
    now = datetime.now(VN_TZ)
    wd = ["thứ Hai", "thứ Ba", "thứ Tư", "thứ Năm",
          "thứ Sáu", "thứ Bảy", "Chủ nhật"][now.weekday()]
    ctx = (f"Hôm nay là {wd}, ngày {now.day:02d}/{now.month:02d}/{now.year}. ")
    src = _tok("parse: " + ctx + text[:2000], return_tensors="pt",
               truncation=True, max_length=320)
    device = next(_model.parameters()).device
    src = {k: v.to(device) for k, v in src.items()}

    gen_kw = dict(max_new_tokens=MAX_NEW_TOKENS, do_sample=False)
    if NUM_BEAMS > 1:
        gen_kw["num_beams"] = NUM_BEAMS
    if NO_REPEAT_NGRAM > 0:
        gen_kw["no_repeat_ngram_size"] = NO_REPEAT_NGRAM
    with no_grad():
        out = _model.generate(**src, **gen_kw)
    raw = _tok.decode(out[0], skip_special_tokens=True)

    # Fallback: nếu raw không bắt đầu bằng '{' thì ép tiền tố '{"tasks": ['.
    # Phải CHÈN decoder_start_token_id (0) lên trước, nếu không toàn bộ chuỗi bị
    # lệch 1 vị trí so với lúc train ⇒ model sinh rác.
    if not raw.lstrip().startswith('{'):
        pre = [ _model.config.decoder_start_token_id ] + _tok(
            '{"tasks": [', add_special_tokens=False)['input_ids']
        forced = torch.tensor([pre]).to(device)
        with no_grad():
            out = _model.generate(**src, decoder_input_ids=forced,
                                  num_beams=1, max_new_tokens=MAX_NEW_TOKENS)
        raw = _tok.decode(out[0], skip_special_tokens=True)
    try:
        data = json.loads(raw[raw.index("{"):raw.rindex("}") + 1])
        if isinstance(data, dict):
            tasks = data.get("tasks", [])
            # Bộ dữ liệu từ bản này trở đi có thêm `constraints` (câu kể trạng
            # thái). Checkpoint cũ không sinh trường đó → rỗng, không sao.
            cons = data.get("constraints", [])
        else:
            tasks, cons = data, []
        return (tasks if isinstance(tasks, list) else [],
                cons if isinstance(cons, list) else [])
    except Exception:
        return [], []


# ── FastAPI app ────────────────────────────────────────────────
try:
    from contextlib import asynccontextmanager

    from fastapi import FastAPI, HTTPException
    from pydantic import BaseModel

    @asynccontextmanager
    async def lifespan(_app):
        # Nạp Qwen vào RAM ở LUỒNG NỀN: server phải nhận request được ngay,
        # không đứng chờ 10–15 giây nạp model. Dùng lifespan chứ không dùng
        # @app.on_event("startup") (FastAPI đã bỏ dần).
        threading.Thread(target=llm.warmup, daemon=True).start()
        yield

    app = FastAPI(title="MN-Qronx AI riêng", lifespan=lifespan)

    class ParseIn(BaseModel):
        text: str
        # Câu ngay TRƯỚC đó và tên các việc đang soạn dở — để model hiểu "nó",
        # "việc đó". Không có cũng chạy bình thường.
        prev: str | None = None
        draft: list[str] | None = None
        # false = CHỈ chạy parser luật. Web gửi cờ này khi tự phân tích lúc
        # người dùng đang gõ: cần trả lời tức thì, không chờ model vài giây.
        useAi: bool | None = None

    @app.get("/health")
    def health():
        # "finetuned" phải nói THẬT là model đã nạp được chưa. Trước đây chỉ
        # kiểm tra thư mục tồn tại nên luôn báo true kể cả khi model không dùng.
        loaded = try_load_model()
        dur = try_load_duration_model()
        return {"status": "ok", "model": MODEL_VERSION,
                "finetuned": bool(loaded),
                "engine": "model+rule" if loaded else "rule-only",
                "checkpoint": CKPT,
                "checkpoint_present": os.path.isdir(CKPT),
                # Lớp 2: model đoán thời lượng (xem train_duration.py)
                "durationModel": bool(dur),
                "durationCheckpoint": DURATION_CKPT,
                # Lớp hiểu ý câu: Ollama có chạy không, model đã pull chưa
                "llm": llm.health()}

    class AnalyzeIn(BaseModel):
        """Đầu vào lớp 2: câu người dùng gõ + lịch đang bận của chính họ.

        `busy`     — khối có giờ bắt đầu/kết thúc thật (tiết học trong TKB, sự
                     kiện lịch ngoài): [{title, startAt, endAt, kind, id}]
        `existing` — việc đã có trong app, chỉ có dueAt: [{title, dueAt, id,
                     priority, durationMin?}] — thời lượng do lớp 2 ước lượng.
        Backend là chỗ DUY NHẤT biết hai danh sách này (nó có DB); AI riêng
        không giữ dữ liệu người dùng nên phải nhận kèm theo mỗi lượt gọi.
        """
        text: str
        now: str | None = None
        # Tên việc do backend đưa sẵn (đường cũ, khi bên ngoài đã tách câu).
        # Vẫn đi qua suggest_split: tên không có thật trong câu thì bỏ. Có
        # trường này thì KHÔNG gọi model cục bộ.
        titles: list[str] | None = None
        # Ngữ cảnh hội thoại + cờ chỉ-dùng-luật cho lớp hiểu ý (giống ParseIn)
        prev: str | None = None
        draft: list[str] | None = None
        useAi: bool | None = None
        busy: list[dict] | None = None
        existing: list[dict] | None = None

    class CheckIn(BaseModel):
        """Chấm lại lịch cho bản nháp ĐÃ CÓ việc (người dùng vừa đổi giờ)."""
        tasks: list[dict]
        now: str | None = None
        busy: list[dict] | None = None
        existing: list[dict] | None = None
        constraints: list[dict] | None = None

    @app.post("/check")
    def check_endpoint(body: CheckIn):
        return analyze_schedule(body.tasks[:20], busy=body.busy, existing=body.existing,
                                now=body.now, constraints=body.constraints)

    def _blank(engine="-rulebased"):
        return {"tasks": [], "constraints": [], "model": MODEL_VERSION + engine,
                "splitSuggestion": None, "intent": None, "reply": "", "target": "",
                "confirm": ""}

    def parse_pipeline(text, prev="", draft=(), use_llm=True):
        """Lớp 1 dùng chung cho /parse và /analyze — LUẬT TRƯỚC, MODEL SAU.

        1. Câu xã giao ("chào", "cảm ơn") → câu viết sẵn, 0 token, không gọi gì.
        2. Parser luật chạy LUÔN: vài mili-giây, không bao giờ crash.
        3. Luật đã chắc (`llm.needs_ai` = False) → trả ngay, không gọi model.
        4. Còn lại hỏi Qwen để biết Ý của câu (8 loại) và câu có mấy việc —
           trừ khi người gọi bảo `use_llm=False` (web xem trước lúc đang gõ).
        5. Qwen tắt / chậm / trả rác → kết quả luật, nhưng bỏ câu hỏi và lời
           chào để không tạo việc rác.

        Model KHÔNG BAO GIỜ tự viết ngày giờ: tên việc nó đưa chỉ dùng để biết
        câu có mấy việc, rồi `suggest_split` đọc lại CHÍNH CHỮ người dùng gõ.

        → dict: tasks, constraints, model, splitSuggestion, intent, reply,
                target, confirm
        """
        now = datetime.now(VN_TZ)

        canned = llm.local_reply(text)
        if canned:
            return {**_blank("-canned"), "intent": "chat", "reply": canned}

        tasks, cons = rule_parse(text, now=now, with_constraints=True)
        base = {**_blank(), "constraints": cons}

        # "bạn huỷ việc dùm tôi được không" là HỎI app làm được gì, không phải
        # lệnh — đừng biến cả câu thành một việc. Chặn trước khi hỏi model.
        if llm.asks_about_app(text, tasks):
            return {**base, "intent": "chat", "reply": llm.CAN_DO_REPLY}

        def careful():
            """KHÔNG có model xác nhận thì luật phải thận trọng: không gì cũng
            tạo việc. Dùng chung cho cả ba đường không hỏi được model — tắt
            model, người gọi bảo chỉ dùng luật, và model hỏng giữa chừng."""
            safe = llm.drop_junk(text, tasks)
            if not safe:
                return {**base, "intent": "unclear",
                        "reply": llm.NOT_A_TASK_REPLY if llm.looks_like_question(text)
                        else llm.NO_TASK_REPLY}
            return {**base, "tasks": safe, "intent": "task",
                    "confirm": llm.CONFIRM_REPLY if llm.looks_doubtful(text, safe) else ""}

        if not use_llm or not llm.LLM_ENABLED:
            return careful()
        if not llm.needs_ai(text, tasks):
            # needs_ai đã soi rồi: câu này chắc chắn là việc, có giờ nói rõ
            return {**base, "tasks": tasks, "intent": "task"}

        u = llm.understand(text, prev=prev, draft=draft)

        # Câu kể việc mà model 0.5B gán nhầm thành hỏi/ngoài lề ⇒ nghe luật,
        # đừng để model vứt mất việc của người dùng (xem llm.told_a_task).
        if u and u["kind"] in ("ask", "unclear", "off_topic") and llm.told_a_task(text, tasks):
            u = {**u, "kind": "task"}

        if u is None:   # Ollama tắt / chậm / trả rác
            return careful()

        llm_base = {**base, "model": MODEL_VERSION + "-llm"}

        if u["kind"] != "task":
            # "ask"/"edit"/"done"/"delete": chỉ backend mới trả lời được (nó có
            # CSDL) → để reply rỗng, gửi kèm `intent` và `target`.
            # "off_topic": LUÔN dùng câu viết sẵn, không dùng chữ model viết.
            reply = {"off_topic": llm.OFF_TOPIC_REPLY,
                     "chat": u["reply"] or llm.HELP_REPLY,
                     "unclear": u["reply"] or llm.NO_TASK_REPLY}.get(u["kind"], "")
            return {**llm_base, "intent": u["kind"], "target": u["target"], "reply": reply}

        if not tasks:
            return {**llm_base, "intent": "unclear", "reply": llm.NO_TASK_REPLY}

        # Nhiều tên hơn số việc luật đọc ra ⇒ ĐỀ XUẤT tách (người dùng bấm mới
        # áp — xem ghi chú ở suggest_split).
        split = suggest_split(text, now, tasks, [{"title": t} for t in u["titles"]])
        if split:
            return {**llm_base, "tasks": tasks, "splitSuggestion": split, "intent": "task"}

        # Cùng số việc: chỉ làm gọn tiêu đề ("Hello họp nhóm" → "Họp nhóm")
        return {**llm_base, "tasks": llm.refine_titles(tasks, u["titles"]) or tasks,
                "intent": "task"}

    @app.post("/analyze")
    def analyze_endpoint(body: AnalyzeIn):
        """Phân tích câu → việc, rồi CHẤM vào lịch: đụng chỗ nào, dời đi đâu.

        Không bao giờ ném lỗi vì phần gỡ xung đột: nếu lớp 2 hỏng thì vẫn trả
        danh sách việc (người dùng tạo được như thường), chỉ thiếu gợi ý.
        """
        text = (body.text or "").strip()[:2000]
        if not text:
            raise HTTPException(400, "Vui lòng nhập nội dung công việc")
        try_load_duration_model()  # cắm model thời lượng cho lớp 2 (nếu có)
        if body.titles:
            # Đường cũ: bên ngoài đã tách câu sẵn, chỉ nhờ luật đọc lại giờ/ngày
            when = datetime.now(VN_TZ)
            tasks, cons = rule_parse(text, now=when, with_constraints=True)
            split = suggest_split(text, when, tasks, [{"title": x} for x in body.titles[:10]])
            res = {**_blank("-assisted" if split else "-rulebased"), "tasks": tasks,
                   "constraints": cons, "splitSuggestion": split,
                   "intent": "task" if tasks else None}
        else:
            res = parse_pipeline(text, prev=body.prev or "", draft=body.draft or [],
                                 use_llm=body.useAi is not False)
        out = {"tasks": res["tasks"], "model": res["model"], "intent": res["intent"],
               "reply": res["reply"], "target": res["target"]}
        if res["confirm"]:
            out["confirm"] = res["confirm"]
        if res["splitSuggestion"]:
            out["splitSuggestion"] = res["splitSuggestion"]
        try:
            out.update(analyze_schedule(res["tasks"], busy=body.busy, existing=body.existing,
                                        now=body.now, constraints=res["constraints"]))
        except Exception as exc:  # lớp 2 hỏng không được làm chết lớp 1
            out["analysisError"] = str(exc)[:200]
        return out

    @app.post("/parse")
    def parse(body: ParseIn):
        text = (body.text or "").strip()[:2000]
        if not text:
            raise HTTPException(400, "Vui lòng nhập nội dung công việc")
        res = parse_pipeline(text, prev=body.prev or "", draft=body.draft or [],
                             use_llm=body.useAi is not False)
        out = {k: res[k] for k in ("tasks", "constraints", "model", "intent", "reply", "target")}
        if res["confirm"]:
            out["confirm"] = res["confirm"]
        if res["splitSuggestion"]:
            out["splitSuggestion"] = res["splitSuggestion"]
        return out
except ImportError:  # thiếu fastapi khi chỉ train
    app = None


if __name__ == "__main__":
    # Chạy khi phát triển: `python serve.py` (đúng như ai/README.md mục 2).
    # Khi deploy thì dùng `uvicorn serve:app --host 0.0.0.0 --port $PORT`.
    if app is None:
        raise SystemExit("Thiếu fastapi/uvicorn — cài: pip install fastapi uvicorn")
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=int(os.environ.get("PORT", "8000")))
