"""Kiểm thử DIỆN RỘNG trên câu người thật gõ — chạy qua cả lớp 1 và lớp 2.

    cd ai && python test_sentences.py            # chấm toàn bộ
    cd ai && python test_sentences.py --verbose  # in cả những ca đạt

Khác `test_rules.py` (mỗi ca gắn với một lỗi cũ) và `test_analyze.py` (kiểm
từng hàm): file này đo **tỉ lệ đúng trên một rổ câu đa dạng**, đúng kiểu người
dùng gõ — có dấu, không dấu, thiếu dấu phẩy, tiếng lóng, tên riêng, câu kể
trạng thái, câu nhiều việc nối nhau.

Mốc "hôm nay" cố định (thứ Hai 01/06/2026, 09:00) để kết quả lặp lại được.
"""
import argparse
import sys
from datetime import datetime

from analyze import analyze
from serve import VN_TZ, rule_parse

for _stream in (sys.stdout, sys.stderr):
    if hasattr(_stream, "reconfigure"):
        try:
            _stream.reconfigure(encoding="utf-8", errors="replace")
        except (ValueError, OSError):
            pass

NOW = datetime(2026, 6, 1, 9, 0, tzinfo=VN_TZ)  # Thứ Hai 01/06/2026

# Mỗi ca: (câu, kỳ vọng)
#   titles : danh sách tiêu đề ĐÚNG THỨ TỰ (None = không kiểm tiêu đề)
#   times  : list "HH:MM" hoặc "DD/MM HH:MM" theo thứ tự việc
#   cons   : list kind của ràng buộc, theo thứ tự
CASES = [
    # ── Giờ nói thẳng ────────────────────────────────────────────
    ("Mai 7h họp team", {"titles": ["Họp team"], "times": ["02/06 07:00"]}),
    ("Họp team 14h30 chiều nay", {"titles": ["Họp team"], "times": ["01/06 14:30"]}),
    ("Tối 8h đọc sách", {"titles": ["Đọc sách"], "times": ["01/06 20:00"]}),
    ("Đi ngủ lúc 23h", {"titles": ["Đi ngủ"], "times": ["01/06 23:00"]}),
    ("Uống thuốc 7h sáng mai", {"times": ["02/06 07:00"]}),

    # ── Nhiều việc trong một câu ─────────────────────────────────
    ("Sáng 7h tập gym. Chiều 2h họp team. Tối 8h đọc sách",
     {"titles": ["Tập gym", "Họp team", "Đọc sách"],
      # 09:00 nên "7h" đã qua → dời sang mai (backend từ chối hạn quá khứ)
      "times": ["02/06 07:00", "01/06 14:00", "01/06 20:00"]}),
    ("Mai 8h họp, 10h gọi khách, 14h nộp báo cáo",
     {"times": ["02/06 08:00", "02/06 10:00", "02/06 14:00"]}),
    ("Đi chợ xong nấu cơm rồi dọn nhà",
     {"count": 3}),

    # ── Ngày tương đối ───────────────────────────────────────────
    ("Nhắc tôi 6 tháng nữa uống thuốc xổ giun",
     {"titles": ["Uống thuốc xổ giun"], "times": ["01/12 18:00"]}),
    ("2 tuần nữa khám răng", {"times": ["15/06 18:00"]}),
    ("Tuần sau đi siêu thị", {"times": ["08/06 18:00"]}),
    ("Sau 3 ngày nộp học phí", {"times": ["04/06 18:00"]}),
    ("Ba ngày nữa họp team 9h", {"times": ["04/06 09:00"]}),
    ("2 tiếng nữa gọi khách", {"times": ["01/06 11:00"]}),
    ("Thứ 6 tuần này nộp báo cáo 17h", {"times": ["05/06 17:00"]}),

    # ── Lặp lại + nhắc nhở ───────────────────────────────────────
    ("Uống thuốc hàng ngày 8h", {"repeat": ["DAILY"], "times": ["02/06 08:00"]}),
    ("Họp team thứ 2 9h hàng tuần", {"repeat": ["WEEKLY"], "repeat_days": [[1]]}),
    ("Tập gym t3 và t5 hàng tuần 6h sáng",
     {"titles": ["Tập gym"], "repeat": ["WEEKLY"], "repeat_days": [[2, 4]]}),
    ("Đóng tiền điện 20h, nhắc trước 1 giờ",
     {"titles": ["Đóng tiền điện"], "reminders": [1]}),
    ("Gửi email báo giá mai 9h, nhắc trước 30 phút, quan trọng",
     {"priority": ["HIGH"], "reminders": [1]}),

    # ── Quên dấu phẩy / câu chạy liền ────────────────────────────
    ("ngày mai tôi phải đi học lớp thầy Bảo lúc 7h sáng, trưa đi ăn với ku Đạt lúc 11h "
     "chiều làm báo cáo để nộp thầy Bảo xong tối còn đi chơi với người iu",
     {"count": 4, "times": ["02/06 07:00", "02/06 11:00", "02/06 15:00", "02/06 20:00"]}),
    ("Mai 8h họp khách hàng 10h30 review code",
     {"count": 2, "times": ["02/06 08:00", "02/06 10:30"]}),

    # ── Câu kể trạng thái (ràng buộc) ────────────────────────────
    ("Mai tiếp khách lúc 11h, trưa mệt quá bị thiếu ngủ",
     {"count": 1, "cons": ["low_energy"]}),
    ("Họp team 9h. Chiều bận đột xuất. Tối 8h đọc sách",
     {"count": 2, "cons": ["unavailable"]}),
    ("Mai đi công tác nên dời họp team sang thứ 6 9h",
     {"count": 1, "cons": ["travel"]}),
    ("Hôm nay bị sốt, chỉ uống thuốc lúc 20h thôi",
     {"count": 1, "cons": ["sick"], "times": ["01/06 20:00"]}),
    ("Họp 9h xong mệt quá", {"count": 1, "cons": ["low_energy"]}),

    # ── Ưu tiên / danh mục ───────────────────────────────────────
    ("Nộp đồ án môn Web mai 23h, khẩn cấp", {"priority": ["URGENT"]}),
    ("Đọc sách tối 9h, chưa gấp", {"priority": ["LOW"]}),
    ("Tập yoga mai 6h", {"category": ["Sức khỏe"]}),
    ("Họp daily standup mai 9h hàng tháng", {"repeat": ["MONTHLY"]}),

    # ── Tiếng Anh ────────────────────────────────────────────────
    ("Team meeting tomorrow at 9am", {"times": ["02/06 09:00"]}),
    ("Gym at 6am, remind me 30 minutes before", {"reminders": [1]}),

    # ── Biên dễ sai ──────────────────────────────────────────────
    ("Thứ 4 họp phụ huynh lúc 14h", {"titles": ["Họp phụ huynh"], "times": ["03/06 14:00"]}),
    ("Họp team hằng ngày 8h", {"times": ["02/06 08:00"], "repeat": ["DAILY"]}),
    ("Đọc sách ngày 13 tối 8h30, chưa gấp, báo thức đúng giờ",
     {"count": 1, "titles": ["Đọc sách"], "times": ["13/06 20:30"]}),
    ("Mua đồ mà sếp dặn lúc 15h", {"count": 1, "titles": ["Mua đồ mà sếp dặn"]}),
    ("Họp khách lúc 11h chiều", {"count": 1, "times": ["01/06 23:00"]}),
    ("Tập gym 2h chiều mai", {"titles": ["Tập gym"], "times": ["02/06 14:00"]}),
    ("Đi ăn với chị Mai tối mai", {"count": 1, "titles": ["Đi ăn với chị Mai"]}),
    ("mỗi ngày tập thể dục 6h sáng",
     {"titles": ["Tập thể dục"], "repeat": ["DAILY"], "times": ["02/06 06:00"]}),
    ("mai đi học 7h sáng về ăn cơm lúc 12h trưa chiều đi làm thêm",
     {"count": 3, "times": ["02/06 07:00", "02/06 12:00", "02/06 15:00"]}),
    ("Học từ 8h đến 10h sáng mai", {"count": 1}),
    ("Mai 8h đi chợ mua đồ lúc 10h", {"count": 1}),
    ("mai 10h kém 15 họp", {"count": 1, "times": ["02/06 09:45"]}),
    ("mai 7 giờ rưỡi đưa con đi học", {"count": 1, "times": ["02/06 07:30"]}),
    ("cuối tuần về quê", {"count": 1, "times": ["06/06 18:00"]}),
    ("cuối tháng đóng tiền nhà", {"count": 1, "times": ["30/06 18:00"]}),
    ("mỗi tối 10h uống sữa", {"count": 1, "repeat": ["DAILY"], "titles": ["Uống sữa"]}),
    ("dọn bàn làm việc 8h tối", {"count": 1, "cons": [], "titles": ["Dọn bàn làm việc"]}),
    ("mua 5 mét vải lúc 9h", {"count": 1, "cons": []}),
    ("mai 7h thi lý thuyết lái xe", {"count": 1, "titles": ["Thi lý thuyết lái xe"]}),
    ("con uống thuốc 8h tối", {"count": 1, "titles": ["Con uống thuốc"]}),
    ("gửi hồ sơ cho phòng công tác sinh viên", {"count": 1, "cons": []}),
    ("tập thiền buổi sáng mai", {"count": 1, "titles": ["Tập thiền"]}),
    ("nhắc tôi tầm giữa tháng 1 phải đóng tiền học môn Chuyên đề chuyên sâu 2  nha",
     {"count": 1, "titles": ["Đóng tiền học môn Chuyên đề chuyên sâu 2"], "times": ["15/01 18:00"]}),
    ("đầu tháng 7 đi khám răng nhé", {"titles": ["Đi khám răng"], "times": ["01/07 18:00"]}),
    ("cuối tháng 9 nộp đồ án", {"titles": ["Nộp đồ án"], "times": ["30/09 18:00"]}),
    ("giữa tháng này đóng tiền điện", {"titles": ["Đóng tiền điện"], "times": ["15/06 18:00"]}),
    ("đầu tháng sau gia hạn thẻ", {"titles": ["Gia hạn thẻ"], "times": ["01/07 18:00"]}),
    ("tầm giữa tuần gọi cho mẹ", {"titles": ["Gọi cho mẹ"], "times": ["03/06 18:00"]}),
    ("ngày 20 tháng 11 mua hoa tặng cô", {"titles": ["Mua hoa tặng cô"], "times": ["20/11 18:00"]}),
    ("2 tháng 9 lúc 8h đi chơi", {"titles": ["Đi chơi"], "times": ["02/09 08:00"]}),
    ("đóng tiền điện tháng 5", {"count": 1, "titles": ["Đóng tiền điện tháng 5"]}),
    ("ôn bài giữa tuần 3 của môn triết", {"count": 1}),
    ("mai làm việc trong khung giờ 5h tới 9h",
     {"titles": ["Làm việc"], "times": ["02/06 05:00"], "dur": [240]}),
    ("mai học từ 8h đến 10h30", {"titles": ["Học"], "times": ["02/06 08:00"], "dur": [150]}),
    ("họp 2h đến 4h chiều mai", {"titles": ["Họp"], "times": ["02/06 14:00"], "dur": [120]}),
    ("tối từ 8h đến 10h đọc sách", {"titles": ["Đọc sách"], "times": ["01/06 20:00"], "dur": [120]}),
    ("mai 14:00-16:00 đi làm thêm", {"titles": ["Đi làm thêm"], "times": ["02/06 14:00"], "dur": [120]}),
    ("trực từ 10h tối đến 6h sáng", {"titles": ["Trực"], "times": ["01/06 22:00"], "dur": [480]}),
    ("mai 11h đến 1h đi ăn cưới", {"titles": ["Đi ăn cưới"], "times": ["02/06 11:00"], "dur": [120]}),
    ("mai 8h học toán từ 9h đến 11h học lý", {"count": 2}),
    ("đi từ 5-10 phút", {"count": 1, "dur": [None]}),
    ("mai đau bụng nên nghỉ, 4h chiều đi khám",
     {"count": 1, "cons": ["sick"], "times": ["02/06 16:00"]}),
]

# Lịch bận dùng cho phần kiểm lớp 2 (tiết học sáng thứ Ba 02/06)
BUSY = [{"title": "Công nghệ phần mềm", "kind": "class",
         "startAt": "2026-06-02T07:00:00+07:00", "endAt": "2026-06-02T09:00:00+07:00"}]


def fmt(iso):
    d = datetime.fromisoformat(iso)
    return f"{d.day:02d}/{d.month:02d} {d.hour:02d}:{d.minute:02d}"


def check_case(text, exp):
    """Trả về list lỗi (rỗng = đạt)."""
    errs = []
    tasks, cons = rule_parse(text, now=NOW, with_constraints=True)

    if "count" in exp and len(tasks) != exp["count"]:
        errs.append(f"số việc {len(tasks)} ≠ {exp['count']}")
    if "titles" in exp:
        got = [t["title"] for t in tasks]
        if got[:len(exp["titles"])] != exp["titles"]:
            errs.append(f"tiêu đề {got} ≠ {exp['titles']}")
    if "times" in exp:
        got = [fmt(t["dueAt"]) for t in tasks]
        if got[:len(exp["times"])] != exp["times"]:
            errs.append(f"thời điểm {got} ≠ {exp['times']}")
    if "dur" in exp:
        got = [t.get("durationMin") for t in tasks]
        if got[:len(exp["dur"])] != exp["dur"]:
            errs.append(f"độ dài {got} ≠ {exp['dur']}")
    if "cons" in exp:
        got = [c["kind"] for c in cons]
        if got[:len(exp["cons"])] != exp["cons"] or (not exp["cons"] and got):
            errs.append(f"ràng buộc {got} ≠ {exp['cons']}")
    if "repeat" in exp:
        got = [t["repeatType"] for t in tasks]
        if got[:len(exp["repeat"])] != exp["repeat"]:
            errs.append(f"lặp {got} ≠ {exp['repeat']}")
    if "repeat_days" in exp:
        got = [t["repeatDays"] for t in tasks]
        if got[:len(exp["repeat_days"])] != exp["repeat_days"]:
            errs.append(f"ngày lặp {got} ≠ {exp['repeat_days']}")
    if "priority" in exp:
        got = [t["priority"] for t in tasks]
        if got[:len(exp["priority"])] != exp["priority"]:
            errs.append(f"ưu tiên {got} ≠ {exp['priority']}")
    if "category" in exp:
        got = [t["categoryName"] for t in tasks]
        if got[:len(exp["category"])] != exp["category"]:
            errs.append(f"danh mục {got} ≠ {exp['category']}")
    if "reminders" in exp:
        got = [len(t["reminders"]) for t in tasks]
        if got[:len(exp["reminders"])] != exp["reminders"]:
            errs.append(f"số nhắc {got} ≠ {exp['reminders']}")

    # Lớp 2 phải chạy trơn trên MỌI ca, không được ném lỗi và không được bịa
    try:
        res = analyze(tasks, busy=BUSY, existing=[], now=NOW, constraints=cons)
        for c in res["conflicts"]:
            if not (0 <= c["taskIndex"] < len(tasks)):
                errs.append(f"lớp 2 trả taskIndex sai: {c['taskIndex']}")
        for s in res["suggestions"]:
            if datetime.fromisoformat(s["dueAt"]) <= NOW:
                errs.append(f"lớp 2 đề xuất giờ quá khứ: {s['label']}")
    except Exception as exc:
        errs.append(f"lớp 2 NGÃ: {type(exc).__name__}: {exc}")

    return errs


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--verbose", action="store_true")
    args = ap.parse_args()

    passed, failed = 0, []
    for text, exp in CASES:
        errs = check_case(text, exp)
        if errs:
            failed.append((text, errs))
            print(f"  ✗ {text[:68]}")
            for e in errs:
                print(f"      {e}")
        else:
            passed += 1
            if args.verbose:
                print(f"  ✓ {text[:68]}")

    total = len(CASES)
    rate = passed / total * 100
    print(f"\n{passed}/{total} ca đạt = {rate:.1f} %")
    if failed:
        print(f"❌ {len(failed)} ca chưa đạt")
        sys.exit(1)
    print("✅ Toàn bộ rổ câu thật đều đạt")


if __name__ == "__main__":
    main()
