"""Bộ câu viết TRƯỚC khi xem v11 trả gì — số đo thật về tách câu chạy liền.

    cd ai && AI_CKPT=checkpoints/v11 python test_runon_blind.py      (cần torch)

Hai nửa: câu PHẢI tách, và câu dài chỉ MỘT việc (cắt nhầm là tệ hơn không tách).
"""
import sys

import serve
from test_hybrid import LAT, hybrid_parse, score

for _stream in (sys.stdout, sys.stderr):
    if hasattr(_stream, "reconfigure"):
        try:
            _stream.reconfigure(encoding="utf-8", errors="replace")
        except (ValueError, OSError):
            pass

SPLIT = [
    ("lấy đồ giặt ủi ghé tiệm photo in tài liệu", 2),
    ("mai đưa mẹ đi tái khám mua thuốc nhỏ mắt cho ba", 2),
    ("tối đi đá cầu với xóm về tắm rồi học bài", 3),
    ("chuyển tiền cho chị Hai gọi hỏi thăm ngoại", 2),
    ("sáng tưới lan cho gà ăn", 2),
    ("chiều chở con đi học vẽ ra chợ mua cá", 2),
    ("soạn giáo án chấm bài cho lớp 10a", 2),
    ("mai gửi xe đi bảo dưỡng lấy giấy tờ ở phường", 2),
    ("nhớ sạc pin máy ảnh in vé máy bay", 2),
    ("tập thiền buổi sáng viết nhật ký trước khi ngủ", 2),
    ("đi đổ xăng rửa xe mua thẻ điện thoại", 3),
    ("tối nay gọi video cho bạn gái xem hết tập phim", 2),
    ("8h họp giao ban 10h đi công chứng giấy tờ", 2),
    ("mai thi lý thuyết lái xe đi nhậu mừng với tụi bạn", 2),
    ("cắt tóc xong ghé thăm thầy Bảo", 2),
]

SINGLE = [
    "mua quà sinh nhật cho đứa bạn thân học cấp ba",
    "nhắc ba uống thuốc huyết áp đúng giờ",
    "hoàn thành chương ba của khóa luận tốt nghiệp",
    "đi siêu thị mua đồ nấu lẩu cho cả nhà",
    "gửi email xin phép nghỉ học cho cô chủ nhiệm",
    "ôn lại toàn bộ đề cương môn triết học Mác",
    "đặt bàn ở quán nướng cho buổi liên hoan công ty",
    "chuẩn bị hồ sơ xin học bổng gửi phòng công tác sinh viên",
    "dọn lại góc học tập cho gọn gàng ngăn nắp",
    "gọi cho thợ tới sửa máy lạnh phòng ngủ",
    "làm bài tập nhóm môn phân tích thiết kế hệ thống",
    "đi ra ngân hàng làm lại thẻ ATM bị mất",
    "tìm hiểu cách nấu canh chua cá lóc miền Tây",
    "mang laptop ra tiệm thay bàn phím",
    "viết thiệp chúc mừng năm mới gửi khách hàng thân thiết",
]


def main():
    if not serve.try_load_model():
        raise SystemExit(f"Không nạp được model ở {serve.CKPT}")
    cases = [(t, {"count": n}) for t, n in SPLIT] + [(t, {"count": 1}) for t in SINGLE]
    a, b = score(cases, serve.rule_parse), score(cases, hybrid_parse)
    n = len(SPLIT)
    print(f"checkpoint: {serve.CKPT} · beams={serve.NUM_BEAMS}")
    print("Mặc định người dùng nhận kết quả của luật; model chỉ đề xuất tách.")
    print(f"CẦN TÁCH  ({n}): luật tự làm đúng {sum(a[:n])} · đúng nếu bấm Tách {sum(b[:n])}")
    extra = sum(1 for x, y in zip(a[n:], b[n:]) if x and not y)
    print(f"MỘT VIỆC  ({len(SINGLE)}): luật đúng {sum(a[n:])} · bị hỏi tách thừa {extra}")
    for (text, exp), old, new in zip(cases, a, b):
        if not new:
            got = [t["title"] for t in hybrid_parse(text)]
            print(f"  {'? hỏi thừa' if old else '· chưa gỡ'}  {text}  → {got}")
    print(f"gọi model {len(LAT)} lượt")


if __name__ == "__main__":
    main()
