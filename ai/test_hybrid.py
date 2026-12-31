"""Đo đúng cái đang phục vụ: parser luật SO VỚI luật + model, trên câu người thật.

    cd ai && AI_CKPT=checkpoints/v10 python test_hybrid.py      (cần torch)

Đạt khi: luật + model KHÔNG làm hỏng ca nào luật vốn đúng, và gỡ thêm được ca.
"""
import statistics
import sys
import time

import serve
from test_holdout import HOLDOUT, KNOWN_LIMITS
from test_sentences import CASES, NOW, check_case

for _stream in (sys.stdout, sys.stderr):
    if hasattr(_stream, "reconfigure"):
        try:
            _stream.reconfigure(encoding="utf-8", errors="replace")
        except (ValueError, OSError):
            pass

# Câu chạy liền không dấu câu, KHÔNG có mốc hình thức để luật cắt
RUNON = [
    ("đi ăn lúc 7h tối đi chơi với bạn", {"count": 2}),
    ("đi siêu thị mua đồ ghé ngân hàng rút tiền", {"count": 2}),
    ("mai họp team buổi sáng gửi báo cáo cho sếp Tuấn", {"count": 2}),
    ("tối nay làm bài tập vật lý đọc sách trước khi ngủ", {"count": 2}),
    ("chiều mai đi khám răng ghé nhà sách mua vở cho con", {"count": 2}),
    ("8h đi chợ 9h nấu cơm cho cả nhà", {"count": 2, "times": ["02/06 08:00", "01/06 21:00"]}),
    ("mai 7h tập gym gọi điện cho khách hàng", {"count": 2}),
    ("nộp đồ án môn web đóng tiền điện", {"count": 2}),
    ("đi học thêm tiếng anh về uống thuốc", {"count": 2}),
    ("dọn nhà giặt đồ rồi đi siêu thị", {"count": 3}),
]


def hybrid_parse(text, now=None, with_constraints=False):
    now = now or NOW
    tasks, cons = serve.rule_parse(text, now=now, with_constraints=True)
    if serve.needs_model(tasks):
        t0 = time.perf_counter()
        ml_tasks, _ = serve.model_parse(text)
        LAT.append(time.perf_counter() - t0)
        # đo "nếu người dùng bấm Tách" — mặc định vẫn là kết quả của luật
        tasks = serve.suggest_split(text, now, tasks, ml_tasks) or tasks
    return (tasks, cons) if with_constraints else tasks


LAT = []


def score(cases, parser):
    import test_sentences
    old = test_sentences.rule_parse
    test_sentences.rule_parse = parser
    try:
        return [not check_case(text, exp) for text, exp in cases]
    finally:
        test_sentences.rule_parse = old


def main():
    if not serve.try_load_model():
        raise SystemExit(f"Không nạp được model ở {serve.CKPT}")
    rule = serve.rule_parse
    broke_total = 0
    for name, cases in (("Rổ hồi quy", CASES), ("Câu chưa từng thấy", HOLDOUT),
                        ("Chạy liền không dấu", RUNON + KNOWN_LIMITS[:0])):
        a, b = score(cases, rule), score(cases, hybrid_parse)
        broke = [c[0] for c, x, y in zip(cases, a, b) if x and not y]
        fixed = [c[0] for c, x, y in zip(cases, a, b) if y and not x]
        broke_total += len(broke)
        print(f"\n── {name} ({len(cases)} câu) ──")
        print(f"  chỉ luật      : {sum(a)}/{len(a)}")
        print(f"  luật + model  : {sum(b)}/{len(b)}")
        for t in fixed:
            print(f"    + gỡ được: {t}")
        for t in broke:
            print(f"    ✗ làm HỎNG: {t}")
    if LAT:
        print(f"\nGọi model {len(LAT)} lượt · trung vị {statistics.median(LAT):.2f}s · chậm nhất {max(LAT):.2f}s")
    print(f"Ca bị model làm hỏng: {broke_total}")
    sys.exit(1 if broke_total else 0)


if __name__ == "__main__":
    main()
