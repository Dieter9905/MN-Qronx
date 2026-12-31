"""Câu CHƯA TỪNG dùng để sửa luật — đo khả năng tổng quát, không phải đo trí nhớ.

    cd ai && python test_holdout.py

`test_sentences.py` là rổ hồi quy: luật được vá cho tới khi xanh, nên con số
100 % ở đó chỉ nói "không tái phạm". File này viết một lần, chạy để BIẾT tỉ lệ
thật. Vá luật theo ca nào ở đây thì chuyển ca đó sang test_sentences.py, nếu
không con số sẽ tự đẹp dần mà chẳng nói lên điều gì.
"""
import sys
from datetime import datetime, timedelta

from serve import VN_TZ, rule_parse
from test_sentences import CASES, NOW, check_case

for _stream in (sys.stdout, sys.stderr):
    if hasattr(_stream, "reconfigure"):
        try:
            _stream.reconfigure(encoding="utf-8", errors="replace")
        except (ValueError, OSError):
            pass

HOLDOUT = [
    ("chiều mai 3h đi đón con", {"count": 1, "times": ["02/06 15:00"]}),
    ("mai 6h30 chạy bộ rồi 8h đi làm", {"count": 2, "times": ["02/06 06:30", "02/06 08:00"]}),
    ("tối nay 9h gọi điện cho mẹ", {"count": 1, "times": ["01/06 21:00"]}),
    ("thứ 7 đi đám cưới bạn Lan lúc 11h", {"count": 1, "times": ["06/06 11:00"]}),
    ("chủ nhật 8h đi nhà thờ", {"count": 1, "times": ["07/06 08:00"]}),
    ("mai nộp bài cho cô Hương trước 5h chiều", {"count": 1, "times": ["02/06 17:00"]}),
    ("10 phút nữa uống nước", {"count": 1, "times": ["01/06 09:10"]}),
    ("tháng sau gia hạn internet", {"count": 1, "times": ["01/07 18:00"]}),
    ("15/06 đóng học phí", {"count": 1, "times": ["15/06 18:00"]}),
    ("mai 2h chiều phỏng vấn, 4h đi gym, 7h tối ăn lẩu với nhóm",
     {"count": 3, "times": ["02/06 14:00", "02/06 16:00", "02/06 19:00"]}),
    ("sáng mai đi chợ, chiều dọn nhà, tối xem phim",
     {"count": 3, "times": ["02/06 08:00", "02/06 15:00", "02/06 20:00"]}),
    ("t2 hàng tuần họp giao ban 8h", {"count": 1, "repeat": ["WEEKLY"], "repeat_days": [[1]]}),
    ("mỗi ngày tập thể dục 6h sáng", {"count": 1, "repeat": ["DAILY"], "times": ["02/06 06:00"]}),
    ("nhắc tôi trước 15 phút họp team lúc 3h chiều", {"count": 1, "reminders": [1]}),
    ("mai thi cuối kỳ 7h30, quan trọng", {"count": 1, "priority": ["HIGH"]}),
    ("hôm nay mệt quá, 8h tối đọc sách thôi", {"count": 1, "cons": ["low_energy"]}),
    ("mai bị ốm, hoãn lịch khám răng sang thứ 5 10h", {"count": 1, "cons": ["sick"]}),
    ("chiều nay kẹt lịch, 7h tối mới gọi khách được", {"count": 1, "cons": ["unavailable"]}),
    ("tuần này đi công tác, thứ 6 17h gửi báo cáo", {"count": 1, "cons": ["travel"]}),
    ("mai đi học 7h sáng về ăn cơm lúc 12h trưa chiều đi làm thêm",
     {"count": 3, "times": ["02/06 07:00", "02/06 12:00", "02/06 15:00"]}),
    # không dấu
    ("mai 7h hop team, 9h gui email", {"count": 2, "times": ["02/06 07:00", "02/06 09:00"]}),
    ("toi nay 8h hoc tieng anh", {"count": 1, "times": ["01/06 20:00"]}),
    # tiếng lóng / tên riêng
    ("tối đi nhậu với tụi bạn", {"count": 1, "times": ["01/06 20:00"]}),
    ("trưa mai ăn với sếp Tuấn rồi cà phê với ghệ", {"count": 2}),
    ("5h chiều đá banh", {"count": 1, "times": ["01/06 17:00"]}),
]

# Giới hạn ĐÃ BIẾT của luật: chỗ ngắt chỉ suy ra được bằng ngữ nghĩa. Chạy để
# theo dõi (model phải gánh), không tính vào cổng đạt/không đạt.
KNOWN_LIMITS = [
    ("đi ăn lúc 7h tối đi chơi với bạn", {"count": 2}),
    ("đi siêu thị mua đồ ghé ngân hàng rút tiền", {"count": 2}),
]


def run(title, cases):
    ok = 0
    print(f"\n── {title} ──")
    for text, exp in cases:
        errs = check_case(text, exp)
        if errs:
            print(f"  ✗ {text}")
            for e in errs:
                print(f"      {e}")
        else:
            ok += 1
    print(f"  {ok}/{len(cases)} = {ok / len(cases) * 100:.1f} %")
    return ok


def invariants():
    """Chạy mọi câu ở nhiều thời điểm "bây giờ": không ngã, không ra hạn quá khứ."""
    texts = [c[0] for c in CASES + HOLDOUT + KNOWN_LIMITS]
    bad, runs = [], 0
    base = datetime(2026, 6, 1, 0, 0, tzinfo=VN_TZ)
    moments = [base + timedelta(hours=h, minutes=30) for h in range(0, 24, 3)]
    moments += [datetime(2026, 12, 31, 23, 50, tzinfo=VN_TZ),
                datetime(2028, 2, 29, 12, 0, tzinfo=VN_TZ)]
    for now in moments:
        for text in texts:
            runs += 1
            try:
                for t in rule_parse(text, now=now):
                    due = datetime.fromisoformat(t["dueAt"])
                    if not t["title"].strip():
                        bad.append((now, text, "tiêu đề rỗng"))
                    # ngày số / ngày gõ rõ được phép giữ nguyên; còn lại phải ở tương lai
                    if due <= now and "/" not in text:
                        bad.append((now, text, f"hạn quá khứ {t['dueAt'][:16]}"))
            except Exception as exc:
                bad.append((now, text, f"NGÃ {type(exc).__name__}: {exc}"))
    print(f"\n── Bất biến theo thời điểm: {runs} lượt ({len(moments)} mốc × {len(texts)} câu) ──")
    for now, text, why in bad[:15]:
        print(f"  ✗ [{now:%d/%m %H:%M}] {text[:50]} → {why}")
    print(f"  vi phạm: {len(bad)}")
    return len(bad), NOW


if __name__ == "__main__":
    ok = run("Câu chưa từng thấy", HOLDOUT)
    run("Giới hạn đã biết (không tính cổng)", KNOWN_LIMITS)
    nbad, _ = invariants()
    sys.exit(0 if ok == len(HOLDOUT) and not nbad else 1)
