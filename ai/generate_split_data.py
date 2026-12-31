"""Dữ liệu dạy model ĐÚNG MỘT kỹ năng luật không làm được: tách câu chạy liền.

    python generate_split_data.py --train data/train_split.jsonl --eval data/eval_split.jsonl

Khác generate_data.py ở ba điểm (đều rút ra từ lỗi đo được trên v10):
  · tên việc ghép từ động từ × đối tượng × người, hàng nghìn tổ hợp — bộ cũ chỉ
    có 23 tên cố định nên model "chọn tên gần nhất" thay vì chép lại chữ người gõ
    ("8h đi chợ 9h nấu cơm" → "Đi siêu thị", "Mua sữa cho con");
  · tiêu đề LUÔN là đoạn chữ có thật trong câu;
  · nối việc bằng khoảng trắng, viết thường, có việc không kèm giờ.
"""
import argparse
import datetime as dt
import json
import os
import random
import sys

for _stream in (sys.stdout, sys.stderr):
    if hasattr(_stream, "reconfigure"):
        try:
            _stream.reconfigure(encoding="utf-8", errors="replace")
        except (ValueError, OSError):
            pass

WD = ["thứ Hai", "thứ Ba", "thứ Tư", "thứ Năm", "thứ Sáu", "thứ Bảy", "Chủ nhật"]

PEOPLE = ["mẹ", "ba", "bố", "vợ", "chồng", "con", "bé Na", "anh Nam", "chị Lan", "chị Mai",
          "em Huy", "sếp", "sếp Tuấn", "thầy Bảo", "cô Hương", "khách hàng", "khách",
          "ku Đạt", "thằng Khoa", "nhỏ Vy", "người yêu", "người iu", "ghệ", "bạn",
          "tụi bạn", "đồng nghiệp", "cả nhà", "gia đình", "đối tác", "bác sĩ", "nhóm"]

SUBJECTS = ["toán", "lý", "hóa", "văn", "tiếng anh", "tiếng nhật", "lịch sử", "triết",
            "giải tích", "lập trình web", "cơ sở dữ liệu", "vật lý"]

# (động từ, [đối tượng]) — đối tượng rỗng = động từ đứng một mình
ACTIONS = [
    ("đi", ["chợ", "siêu thị", "khám răng", "khám mắt", "gym", "bơi", "đám cưới", "nhậu",
            "làm", "học", "bộ", "chơi", "cắt tóc", "tiêm", "công chứng", "lễ", "cà phê"]),
    ("mua", ["sữa", "rau", "thuốc", "hoa", "quà", "vở cho con", "đồ", "bánh sinh nhật",
             "vé máy bay", "vé xem phim", "sách", "gạo", "đồ ăn", "áo mưa"]),
    ("gọi cho", PEOPLE), ("gọi điện cho", PEOPLE), ("nhắn tin cho", PEOPLE),
    ("gặp", PEOPLE), ("đón", ["con", "bé Na", "mẹ", "bạn ở sân bay", "khách ở ga", "em"]),
    ("nộp", ["báo cáo", "đồ án", "đơn xin nghỉ", "bài tập", "học phí", "hồ sơ", "tiểu luận",
             "đồ án môn web", "bảng điểm"]),
    ("đóng", ["tiền điện", "tiền nhà", "tiền mạng", "học phí", "bảo hiểm", "tiền nước"]),
    ("làm", ["báo cáo", "slide", "cơm", "bài tập", "hợp đồng", "đồ án", "việc nhà", "thêm"]),
    ("làm bài tập", SUBJECTS), ("ôn", SUBJECTS), ("học", SUBJECTS), ("học thêm", SUBJECTS),
    ("học", ["bài", "lái xe", "đàn", "nấu ăn"]),
    ("gửi", ["email", "báo giá", "hợp đồng", "báo cáo", "email báo giá", "hàng", "tiền cho mẹ"]),
    ("họp", ["team", "nhóm", "phụ huynh", "giao ban", "lớp", "khách hàng", "dự án"]),
    ("ăn", ["sáng", "trưa", "tối", "lẩu", "cưới", "sinh nhật"]),
    ("ghé", ["ngân hàng", "nhà sách", "bưu điện", "tiệm thuốc", "nhà ngoại", "công ty"]),
    ("tập", ["gym", "yoga", "thể dục", "đàn"]),
    ("đọc", ["sách", "tài liệu", "truyện cho con", "báo cáo"]),
    ("xem", ["phim", "bóng đá", "lại slide"]),
    ("uống", ["thuốc", "vitamin", "nước", "sữa"]),
    ("dọn", ["nhà", "phòng", "bàn làm việc"]),
    ("giặt", ["đồ", "chăn", "giày"]), ("rửa", ["bát", "xe", "chén"]),
    ("sửa", ["xe", "máy giặt", "bài", "báo cáo"]),
    ("nấu", ["cơm", "cơm cho cả nhà", "canh", "phở"]),
    ("tưới", ["cây"]), ("rút", ["tiền"]), ("đổ", ["rác", "xăng"]), ("trả", ["sách", "nợ", "đồ"]),
    ("review", ["code", "pull request", "tài liệu"]), ("deploy", ["web", "bản mới"]),
    ("đi ngủ", [""]), ("chạy bộ", [""]), ("đá banh", [""]), ("tắm cho chó", [""]),
    ("phỏng vấn", ["", "ứng viên"]), ("thi", ["cuối kỳ", "bằng lái", "giữa kỳ"]),
    ("cho", ["mèo ăn", "chó đi dạo", "con uống thuốc"]),
]
TAILS = ["với {p}", "cho {p}", "trước khi ngủ", "ở nhà", "ở công ty", "ở quán cà phê"]
# Cụm "việc + mục đích" là MỘT việc: đừng dạy model cắt ở đây
PURPOSE = [("đi siêu thị", "mua {x}"), ("ghé ngân hàng", "rút tiền"), ("ghé nhà sách", "mua vở"),
           ("đi chợ", "mua {x}"), ("qua nhà {p}", "lấy {x}"), ("học bài", "để nộp cho {p}"),
           ("làm báo cáo", "để nộp {p}"), ("mua {x}", "mà {p} dặn"), ("đi ăn", "với {p}"),
           ("ngồi đọc sách", "cho đỡ buồn"), ("lên trường", "nộp đơn"), ("ra tiệm", "sửa xe")]
THINGS = ["đồ", "rau", "sữa", "thuốc", "tài liệu", "quà", "sách", "hồ sơ"]

CONSTRAINTS = [("mệt quá", "low_energy"), ("thiếu ngủ", "low_energy"), ("buồn ngủ lắm", "low_energy"),
               ("kiệt sức rồi", "low_energy"), ("bị ốm", "sick"), ("đang sốt", "sick"),
               ("đau đầu quá", "sick"), ("bận đột xuất", "unavailable"), ("không rảnh", "unavailable"),
               ("đi công tác", "travel")]
WHEN = {"sáng": "sang", "trưa": "trua", "chiều": "chieu", "tối": "toi"}


def phrase(rng):
    """Một việc (chuỗi chữ thường, trừ tên riêng)."""
    r = rng.random()
    if r < 0.12:
        a, b = rng.choice(PURPOSE)
        return f"{a} {b}".format(x=rng.choice(THINGS), p=rng.choice(PEOPLE))
    verb, objs = rng.choice(ACTIONS)
    obj = rng.choice(objs)
    out = f"{verb} {obj}".strip()
    if rng.random() < 0.28 and not out.startswith(("gọi", "nhắn", "gặp", "đón")):
        out += " " + rng.choice(TAILS).format(p=rng.choice(PEOPLE))
    return out


def time_part(rng):
    """Cụm thời gian đứng TRƯỚC hoặc SAU việc, có thể rỗng."""
    bits = []
    if rng.random() < 0.3:
        bits.append(rng.choice(["mai", "ngày mai", "hôm nay", "tối nay", "chiều mai", "sáng mai",
                                "thứ 6", "chủ nhật", "tuần sau"]))
    r = rng.random()
    if r < 0.45:
        h = rng.randint(6, 22)
        clock = f"{h}h" + rng.choice(["", "", "", "30", "15"])
        if rng.random() < 0.3:
            part = "sáng" if h < 11 else "trưa" if h < 13 else "chiều" if h < 18 else "tối"
            clock = f"{h if h <= 12 else h - 12}{clock[len(str(h)):]} {part}"
        bits.append(("lúc " if rng.random() < 0.2 else "") + clock)
    elif r < 0.55 and not bits:
        bits.append(rng.choice(["sáng", "trưa", "chiều", "tối"]))
    return " ".join(bits)


def strip_marks(s):
    import unicodedata
    n = unicodedata.normalize("NFD", s)
    return "".join(c for c in n if unicodedata.category(c) != "Mn").replace("đ", "d").replace("Đ", "D")


def sample(rng):
    n = rng.choices([1, 2, 3, 4], weights=[0.34, 0.38, 0.20, 0.08])[0]
    time_first = rng.random() < 0.65
    body, titles, constraints = "", [], []
    for i in range(n):
        p, t = phrase(rng), time_part(rng)
        piece = f"{t} {p}".strip() if time_first else f"{p} {t}".strip()
        if i:
            body += rng.choices([" ", " rồi ", ", ", ". ", " xong ", " sau đó "],
                                weights=[0.55, 0.12, 0.14, 0.09, 0.05, 0.05])[0]
        body += piece
        titles.append(p[0].upper() + p[1:])
    if rng.random() < 0.15:
        text, kind = rng.choice(CONSTRAINTS)
        part = rng.choice(["", "sáng", "trưa", "chiều", "tối"])
        body += f", {(part + ' ') if part else ''}{text}"
        constraints.append({"kind": kind, "when": WHEN.get(part, "ca_ngay")})
    if rng.random() < 0.3:
        body = body[0].upper() + body[1:]
    if rng.random() < 0.12:  # gõ không dấu
        body, titles = strip_marks(body), [strip_marks(x) for x in titles]
    day = dt.date(2026, 1, 1) + dt.timedelta(days=rng.randrange(700))
    ctx = f"Hôm nay là {WD[day.weekday()]}, ngày {day.day:02d}/{day.month:02d}/{day.year}. "
    return {"input": ctx + body,
            "output": {"tasks": [{"title": x} for x in titles], "constraints": constraints}}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--train", default="data/train_split.jsonl")
    ap.add_argument("--eval", default="data/eval_split.jsonl")
    ap.add_argument("--n-train", type=int, default=16000)
    ap.add_argument("--n-eval", type=int, default=300)
    ap.add_argument("--seed", type=int, default=11)
    args = ap.parse_args()
    here = os.path.dirname(os.path.abspath(__file__))
    for path, n, seed in ((args.train, args.n_train, args.seed), (args.eval, args.n_eval, args.seed + 1)):
        rng = random.Random(seed)
        with open(os.path.join(here, path), "w", encoding="utf-8") as f:
            for _ in range(n):
                f.write(json.dumps(sample(rng), ensure_ascii=False) + "\n")
        print(f"{n} → {path}")


if __name__ == "__main__":
    main()
