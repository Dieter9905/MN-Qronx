"""Test hồi quy cho lớp 2 (analyze.py) — xung đột lịch + đề xuất gỡ.

    cd ai && python test_analyze.py

Không cần torch, không cần HTTP: lớp 2 cố ý tách khỏi serve.py để chạy được
trên máy không có GPU và trong CI.
"""
import sys
from datetime import datetime, timedelta

from analyze import VN_TZ, analyze, estimate_duration, set_ml_hooks

for _stream in (sys.stdout, sys.stderr):
    if hasattr(_stream, "reconfigure"):
        try:
            _stream.reconfigure(encoding="utf-8", errors="replace")
        except (ValueError, OSError):
            pass

FAILED = []
NOW = datetime(2026, 6, 1, 7, 0, tzinfo=VN_TZ)  # Thứ Hai 01/06/2026, 07:00


def check(name, cond, detail=""):
    if cond:
        print(f"  ✓ {name}")
    else:
        print(f"  ✗ {name} {('- ' + detail) if detail else ''}")
        FAILED.append(name)


def at(hour, minute=0, day=1):
    return datetime(2026, 6, day, hour, minute, tzinfo=VN_TZ).isoformat()


def task(title, hour, minute=0, day=1, **kw):
    return {"title": title, "dueAt": at(hour, minute, day), "priority": "MEDIUM", **kw}


print("1. Thời lượng: bảng từ khoá, giá trị cho sẵn, rồi mặc định")
check("'Họp team' = 60 phút (từ khoá)", estimate_duration("Họp team") == (60, "keyword"),
      str(estimate_duration("Họp team")))
check("'Tập gym' = 90 phút", estimate_duration("Tập gym")[0] == 90, str(estimate_duration("Tập gym")))
check("'Uống thuốc xổ giun' = 5 phút", estimate_duration("Uống thuốc xổ giun")[0] == 5,
      str(estimate_duration("Uống thuốc xổ giun")))
check("việc lạ → mặc định 30 phút", estimate_duration("Xyz abc") == (30, "default"),
      str(estimate_duration("Xyz abc")))
check("giá trị cho sẵn thắng bảng từ khoá", estimate_duration("Họp team", 15) == (15, "given"),
      str(estimate_duration("Họp team", 15)))

print("2. Đụng tiết học trong thời khoá biểu")
busy = [{"title": "Công nghệ phần mềm", "kind": "class",
         "startAt": at(8, 0), "endAt": at(9, 45)}]
r = analyze([task("Họp team", 9, 0)], busy=busy, now=NOW)
check("báo đúng 1 xung đột", len(r["conflicts"]) == 1, str(r["conflicts"]))
check("đụng 45 phút, mức high",
      r["conflicts"] and r["conflicts"][0]["overlapMinutes"] == 45
      and r["conflicts"][0]["severity"] == "high", str(r["conflicts"][:1]))
check("có đề xuất dời", bool(r["suggestions"]), str(r["suggestions"]))
later = next((s for s in r["suggestions"] if s["kind"] == "shift_later"), None)
check("dời muộn hơn rơi vào sau giờ tan tiết (09:45 + nghỉ 10')",
      later is not None and later["dueAt"] == at(9, 55), str(later))

print("3. Lịch trống thì không bịa ra xung đột")
r = analyze([task("Đọc sách", 20, 0)], busy=busy, now=NOW)
check("không có xung đột", r["conflicts"] == [], str(r["conflicts"]))
check("không có đề xuất", r["suggestions"] == [], str(r["suggestions"]))
check("tóm tắt báo lịch trống", "trống" in r["analysis"]["summary"], r["analysis"]["summary"])

print("4. Hai việc MỚI trong cùng một câu đụng nhau")
r = analyze([task("Họp team", 14, 0), task("Phỏng vấn ứng viên", 14, 30)], now=NOW)
check("cặp việc mới chỉ báo MỘT lần", len(r["conflicts"]) == 1, str(r["conflicts"]))
check("ghi rõ việc kia cũng là việc mới (taskIndex)",
      r["conflicts"] and r["conflicts"][0]["with"].get("taskIndex") == 1, str(r["conflicts"][:1]))

print("5. Đụng việc CŨ đã có trong app (chỉ có dueAt, thời lượng tự đoán)")
r = analyze([task("Tập gym", 18, 0)],
            existing=[{"title": "Họp team", "dueAt": at(18, 30), "id": 7}], now=NOW)
check("phát hiện đụng việc cũ", len(r["conflicts"]) == 1, str(r["conflicts"]))
check("giữ id việc cũ để UI trỏ tới được",
      r["conflicts"] and r["conflicts"][0]["with"]["id"] == 7, str(r["conflicts"][:1]))
check("thời lượng việc cũ ghi rõ là đoán theo từ khoá",
      r["conflicts"] and r["conflicts"][0]["with"]["durationSource"] == "keyword",
      str(r["conflicts"][:1]))

print("6. Không đề xuất giờ đã trôi qua")
r = analyze([task("Họp team", 7, 0)],
            busy=[{"title": "Lớp sáng", "kind": "class", "startAt": at(6, 30), "endAt": at(8, 0)}],
            now=NOW)
early = [s for s in r["suggestions"] if s["kind"] == "shift_earlier"]
check("không có đề xuất 'làm sớm hơn' lùi về quá khứ", early == [], str(early))

print("7. Kín cả ngày → đề xuất chuyển sang ngày hôm sau")
full = [{"title": f"Tiết {i}", "kind": "class",
         "startAt": at(6 + i, 0), "endAt": at(7 + i, 0)} for i in range(17)]
r = analyze([task("Họp team", 9, 0)], busy=full, now=NOW)
kinds = {s["kind"] for s in r["suggestions"]}
check("có lối thoát sang ngày khác", "next_day" in kinds, str(r["suggestions"]))

print("8. Cảnh báo ngày quá tải")
many = [{"title": f"Việc {i}", "dueAt": at(8 + i, 0, day=2)} for i in range(6)]
r = analyze([task("Việc mới", 21, 0, day=2)], existing=many, now=NOW)
check("ngày 02/06 bị gắn cờ quá tải",
      any(d["date"] == "2026-06-02" and d["level"] == "warn" for d in r["analysis"]["dayLoad"]),
      str(r["analysis"]["dayLoad"]))

print("9. Chỗ cắm ML: thay được hàm đoán thời lượng mà giải thuật không đổi")
set_ml_hooks(duration_fn=lambda title: 180)
try:
    r = analyze([task("Việc lạ hoắc", 9, 0)],
                busy=[{"title": "Lớp", "kind": "class", "startAt": at(11, 0), "endAt": at(12, 0)}],
                now=NOW)
    check("model đoán 180' → việc kéo dài tới 12:00 nên đụng lớp 11:00",
          len(r["conflicts"]) == 1 and r["blocks"][0]["durationSource"] == "model",
          str(r["blocks"]) + str(r["conflicts"]))
finally:
    set_ml_hooks(None, None)
check("gỡ hook thì quay lại bảng từ khoá", estimate_duration("Họp team") == (60, "keyword"),
      str(estimate_duration("Họp team")))

print("10. Dữ liệu rác không làm chết lớp 2")
r = analyze([{"title": "Không có giờ", "dueAt": None}, task("Họp team", 10, 0)],
            busy=[{"title": "Hỏng", "startAt": "không-phải-ngày"}], now=NOW)
check("bỏ qua việc không có giờ, vẫn chấm được việc còn lại",
      len(r["blocks"]) == 1 and r["blocks"][0]["taskIndex"] == 1, str(r["blocks"]))

print("11. Ràng buộc CỨNG (bận/công tác) chặn khung giờ như tiết học")
con = [{"kind": "unavailable", "when": "chieu", "date": "2026-06-01", "source": "chiều bận đột xuất"}]
r = analyze([task("Họp team", 15, 0)], now=NOW, constraints=con)
check("việc chiều bị báo đụng", len(r["conflicts"]) == 1, str(r["conflicts"]))
check("ghi rõ đây là ràng buộc người dùng tự khai",
      r["conflicts"] and r["conflicts"][0]["with"]["kind"] == "constraint", str(r["conflicts"][:1]))
check("đề xuất không rơi lại vào khung bận",
      all(not ("T13:" in s["dueAt"] or "T14:" in s["dueAt"] or "T15:" in s["dueAt"]
               or "T16:" in s["dueAt"] or "T17:" in s["dueAt"])
          for s in r["suggestions"] if s["dueAt"][:10] == "2026-06-01"),
      str(r["suggestions"]))

print("12. Ràng buộc MỀM (mệt/ốm) không chặn, chỉ đổi thứ tự đề xuất")
soft = [{"kind": "low_energy", "when": "trua", "date": "2026-06-01", "source": "trưa mệt quá"}]
r = analyze([task("Họp team", 12, 0)], now=NOW, constraints=soft)
check("không biến 'mệt' thành xung đột cứng", r["conflicts"] == [], str(r["conflicts"]))
r2 = analyze([task("Họp team", 9, 0)],
             busy=[{"title": "Lớp", "kind": "class", "startAt": at(8, 30), "endAt": at(12, 30)}],
             now=NOW, constraints=soft)
first = r2["suggestions"][0] if r2["suggestions"] else None
check("đề xuất đầu tiên KHÔNG rơi vào khung trưa đang mệt",
      first is not None and not (11 <= int(first["dueAt"][11:13]) < 14), str(first))

print("13. Đề xuất chèn khối nghỉ — mỗi ngày đúng một lần")
r = analyze([task("Họp team", 9, 0)], now=NOW, constraints=[
    {"kind": "low_energy", "when": "trua", "date": "2026-06-01", "source": "trưa mệt quá"},
    {"kind": "low_energy", "when": "ca_ngay", "date": "2026-06-01", "source": "bị thiếu ngủ"},
])
check("đúng 1 đề xuất nghỉ cho ngày đó", len(r["restSuggestions"]) == 1, str(r["restSuggestions"]))
check("chọn khung cụ thể (trưa) chứ không phải cả ngày",
      r["restSuggestions"] and r["restSuggestions"][0]["startAt"][11:13] in ("11", "12"),
      str(r["restSuggestions"]))
check("tóm tắt nhắc lại đúng điều người dùng kể",
      "thiếu ngủ" in r["analysis"]["summary"], r["analysis"]["summary"])

print("14. 'Mệt cả ngày' không được phạt sạch mọi khung trong ngày")
r = analyze([task("Họp team", 9, 0)],
            busy=[{"title": "Lớp", "kind": "class", "startAt": at(8, 30), "endAt": at(10, 0)}],
            now=NOW,
            constraints=[{"kind": "low_energy", "when": "ca_ngay", "date": "2026-06-01",
                          "source": "hôm nay thiếu ngủ"}])
first = r["suggestions"][0] if r["suggestions"] else None
check("vẫn ưu tiên dời trong NGÀY, không đẩy hết sang hôm sau",
      first is not None and first["dueAt"][:10] == "2026-06-01", str(first))
check("nhưng có mở thêm lối 'để sáng mai'",
      any(s["kind"] == "next_morning" for s in r["suggestions"]), str(r["suggestions"]))

print("15. Việc khuya trong ngày cạn pin bị đẩy xuống dưới")
r = analyze([task("Viết báo cáo", 22, 0)],
            existing=[{"title": "Họp team", "dueAt": at(22, 15)}],
            now=NOW,
            constraints=[{"kind": "low_energy", "when": "ca_ngay", "date": "2026-06-01",
                          "source": "hôm nay thiếu ngủ"}])
first = r["suggestions"][0] if r["suggestions"] else None
check("đề xuất đầu là sáng hôm sau, không phải 23h cùng ngày",
      first is not None and first["kind"] == "next_morning", str(r["suggestions"]))

print("16. Đi công tác nhiều ngày chặn trọn các ngày đó")
r = analyze([task("Họp team", 9, 0, day=3)], now=NOW, constraints=[
    {"kind": "travel", "when": "ca_ngay", "date": "2026-06-02", "endDate": "2026-06-04",
     "source": "đi công tác 3 ngày"}])
check("việc rơi vào giữa chuyến công tác bị báo đụng",
      len(r["conflicts"]) == 1 and r["conflicts"][0]["with"]["kind"] == "constraint",
      str(r["conflicts"]))

print("17. Ràng buộc rác không làm chết lớp 2")
r = analyze([task("Họp team", 9, 0)], now=NOW, constraints=[
    {"kind": "không-biết-là-gì"}, {}, None,
    {"kind": "sick", "when": "xyz", "date": "ngày-hỏng", "source": "x"}])
check("bỏ ràng buộc sai kiểu, vẫn chạy", isinstance(r["conflicts"], list), str(r)[:120])

print("18. Hai việc mới đụng nhau thì dời việc chưa chốt giờ")
r = analyze([task("Đi đón bạn", 21, 0, timeSource="clock"),
             task("Nộp báo cáo", 20, 30, timeSource="period")], now=NOW)
check("xung đột báo vào 'Nộp báo cáo', không bắt dời giờ đã nói rõ",
      [c["taskIndex"] for c in r["conflicts"]] == [1], str(r["conflicts"]))

print()
if FAILED:
    print(f"❌ {len(FAILED)} kiểm tra KHÔNG đạt: " + "; ".join(FAILED))
    sys.exit(1)
print("✅ Tất cả kiểm tra lớp phân tích lịch đều đạt")
