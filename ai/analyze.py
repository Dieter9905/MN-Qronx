"""Lớp 2 của AI riêng: phân tích lịch và ĐỀ XUẤT cách gỡ xung đột.

Lớp 1 (`serve.rule_parse` + model fine-tune) chỉ trả lời "câu này gồm những
việc nào, mấy giờ". Lớp 2 ở đây trả lời câu hỏi tiếp theo mà người dùng thật
sự hỏi: *"xếp vào lịch của tôi có đụng gì không, nếu đụng thì dời đi đâu"*.

Phân vai giữa GIẢI THUẬT và MÔ HÌNH (cố ý tách hẳn, xem ai/TRAINING.md):

  · Giải thuật (file này) — phần KHÔNG được sai và không cần học: quy việc về
    khoảng thời gian [bắt đầu, kết thúc), giao nhau khoảng (interval overlap),
    tìm khe trống gần nhất, đếm tải mỗi ngày. Chạy < 1 ms, không cần GPU,
    không bao giờ "bịa".
  · Mô hình (sau khi train) — phần ĐOÁN: một việc kéo dài bao lâu, và trong
    các cách gỡ thì người dùng hay chọn cách nào. Chừng nào chưa có checkpoint
    thì hai chỗ đó dùng bảng từ khoá + thứ tự ưu tiên mặc định bên dưới; khi
    có model chỉ việc thay `estimate_duration` / `rank_suggestions` qua
    `set_ml_hooks()` — phần giải thuật không đổi một dòng.

Vào:  text (câu người dùng gõ) + lịch bận sẵn có (tiết học, việc cũ).
Ra :  {tasks, blocks, conflicts, suggestions, analysis}.
"""
import re
import unicodedata
from datetime import datetime, timedelta, timezone

VN_TZ = timezone(timedelta(hours=7))

# Khung giờ được phép xếp việc khi dời: ngoài khoảng này là lúc ngủ, dời vào
# đó thì đề xuất vô dụng (và người dùng mất niềm tin vào mọi đề xuất sau).
DAY_START_HOUR = 6
DAY_END_HOUR = 23
# Dời thì làm tròn lên bội số 5 phút — "09:17" đọc như máy nói, "09:20" đọc
# như người xếp lịch.
SHIFT_GRID_MIN = 5
# Khe nghỉ tối thiểu giữa hai việc liền nhau: dí sát 0 phút là lịch trên giấy
# chứ không chạy được ngoài đời (còn đi lại, dọn dẹp).
GAP_MIN = 10
# Ngày có từng này việc trở lên thì cảnh báo quá tải (khớp ngưỡng đang dùng ở
# web: src/services/aiService.js#detectScheduleWarnings).
BUSY_DAY_COUNT = 5

DEFAULT_DURATION_MIN = 30

# Bảng từ khoá → thời lượng (phút). Đây là "giải thuật" tạm thời cho một đại
# lượng vốn nên học từ dữ liệu: khi có đủ lịch sử (việc tạo lúc nào, hoàn thành
# lúc nào) thì model đoán sẽ sát hơn hẳn bảng cứng này.
# Thứ tự QUAN TRỌNG: khớp từ trên xuống, dòng đầu thắng.
_DURATION_RULES = [
    (r"(?<!\w)(ngu|nghi trua|nghi ngoi)(?!\w)", 60),
    (r"(?<!\w)(uong thuoc|uong vitamin|xit mui|nho mat)(?!\w)", 5),
    (r"(?<!\w)(goi dien|call|nhan tin|gui email|tra loi email|thanh toan|dong tien|chuyen khoan)(?!\w)", 15),
    (r"(?<!\w)(standup|diem danh|check in|checkin)(?!\w)", 20),
    (r"(?<!\w)(hop|meeting|phong van|interview|review|1:1)(?!\w)", 60),
    (r"(?<!\w)(gym|the duc|chay bo|yoga|boi|da bong|bong da|cau long|tennis)(?!\w)", 90),
    (r"(?<!\w)(hoc|on tap|on thi|lam bai tap|bai tap|seminar|lab|thuc hanh|tiet)(?!\w)", 120),
    (r"(?<!\w)(thi|kiem tra giua ky|kiem tra cuoi ky)(?!\w)", 90),
    (r"(?<!\w)(kham benh|kham rang|benh vien|bac si|tiem)(?!\w)", 60),
    (r"(?<!\w)(an sang|an trua|an toi|nau an|com)(?!\w)", 45),
    (r"(?<!\w)(di cho|sieu thi|mua sam|mua)(?!\w)", 45),
    (r"(?<!\w)(don nha|giat do|rua bat|do rac)(?!\w)", 30),
    (r"(?<!\w)(doc sach|viet bao cao|bao cao|code|lam viec|deadline|du an)(?!\w)", 60),
    (r"(?<!\w)(di lam|ca lam|truc|lam them)(?!\w)", 240),
]

# Chỗ cắm model: `set_ml_hooks` được serve.py gọi khi nạp được checkpoint.
# Giữ dạng hàm chứ không phải `if model:` rải khắp nơi để phần giải thuật
# kiểm thử được độc lập (ai/test_analyze.py chạy không cần torch).
_ml_duration = None
_ml_rank = None


def set_ml_hooks(duration_fn=None, rank_fn=None):
    """Cắm model vào hai chỗ 'đoán'. Truyền None để gỡ, quay về bảng từ khoá."""
    global _ml_duration, _ml_rank
    _ml_duration = duration_fn
    _ml_rank = rank_fn


def _norm(s):
    s = unicodedata.normalize("NFD", str(s or "").lower())
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    return s.replace("đ", "d")


def estimate_duration(title, given=None):
    """Thời lượng (phút) của một việc → (số phút, nguồn).

    nguồn: "given" (người dùng/DB đã ghi rõ) > "model" (checkpoint đoán) >
    "keyword" (bảng trên) > "default".
    """
    if given:
        try:
            v = int(given)
            if 1 <= v <= 24 * 60:
                return v, "given"
        except (TypeError, ValueError):
            pass
    if _ml_duration is not None:
        try:
            v = int(_ml_duration(title))
            if 1 <= v <= 24 * 60:
                return v, "model"
        except Exception:
            pass  # model hỏng thì rơi về bảng từ khoá, không làm chết request
    n = _norm(title)
    for pat, minutes in _DURATION_RULES:
        if re.search(pat, n):
            return minutes, "keyword"
    return DEFAULT_DURATION_MIN, "default"


# ── Khoảng thời gian ────────────────────────────────────────────────
def _parse_dt(value):
    """ISO string / datetime → datetime có múi giờ VN. Không đọc được → None."""
    if value is None:
        return None
    if isinstance(value, datetime):
        dt = value
    else:
        s = str(value).strip().replace("Z", "+00:00")
        try:
            dt = datetime.fromisoformat(s)
        except ValueError:
            return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=VN_TZ)
    return dt.astimezone(VN_TZ)


def _overlap_minutes(a_start, a_end, b_start, b_end):
    """Số phút hai khoảng giao nhau (0 nếu rời nhau). Chạm mép = 0."""
    lo = max(a_start, b_start)
    hi = min(a_end, b_end)
    return max(0.0, (hi - lo).total_seconds() / 60.0)


def _round_up(dt, minutes=SHIFT_GRID_MIN):
    extra = (dt.minute % minutes)
    if extra or dt.second or dt.microsecond:
        dt = dt.replace(second=0, microsecond=0) + timedelta(minutes=minutes - extra)
    return dt.replace(second=0, microsecond=0)


def _day_window(day):
    """[06:00, 23:00) của ngày đó — biên cho mọi đề xuất dời trong ngày."""
    start = day.replace(hour=DAY_START_HOUR, minute=0, second=0, microsecond=0)
    end = day.replace(hour=DAY_END_HOUR, minute=0, second=0, microsecond=0)
    return start, end


def _fits(start, minutes, busy, ignore=None):
    """Khe [start, start+minutes) có trống không (chừa GAP_MIN hai đầu)?"""
    end = start + timedelta(minutes=minutes)
    pad = timedelta(minutes=GAP_MIN)
    for b in busy:
        if ignore is not None and b is ignore:
            continue
        if _overlap_minutes(start - pad, end + pad, b["start"], b["end"]) > 0:
            return False
    return True


def _next_free(start, minutes, busy, ignore=None, limit=None):
    """Khe trống SỚM NHẤT ≥ start xếp vừa `minutes`. Hết ngày → None.

    Cách làm: nhảy tới mép phải của khối đang chắn rồi thử lại — O(số khối²)
    nhưng số khối một ngày chỉ vài chục, rẻ hơn hẳn quét từng 5 phút.
    """
    limit = limit or _day_window(start)[1]
    cur = _round_up(start)
    for _ in range(64):  # chặn vòng lặp vô hạn nếu dữ liệu lịch bị chồng chéo lạ
        if cur + timedelta(minutes=minutes) > limit:
            return None
        blocker = None
        pad = timedelta(minutes=GAP_MIN)
        for b in busy:
            if ignore is not None and b is ignore:
                continue
            if _overlap_minutes(cur - pad, cur + timedelta(minutes=minutes) + pad, b["start"], b["end"]) > 0:
                if blocker is None or b["end"] > blocker["end"]:
                    blocker = b
        if blocker is None:
            return cur
        cur = _round_up(blocker["end"] + pad)
    return None


def _prev_free(start, minutes, busy, ignore=None, floor=None):
    """Khe trống MUỘN NHẤT kết thúc ≤ start (lùi về sáng). Không có → None."""
    floor = floor or _day_window(start)[0]
    cur = start
    for _ in range(64):
        cand = cur - timedelta(minutes=minutes)
        if cand < floor:
            return None
        cand = cand.replace(second=0, microsecond=0)
        cand -= timedelta(minutes=cand.minute % SHIFT_GRID_MIN)
        if _fits(cand, minutes, busy, ignore=ignore):
            return cand
        pad = timedelta(minutes=GAP_MIN)
        blocker = None
        for b in busy:
            if ignore is not None and b is ignore:
                continue
            if _overlap_minutes(cand - pad, cand + timedelta(minutes=minutes) + pad, b["start"], b["end"]) > 0:
                if blocker is None or b["start"] < blocker["start"]:
                    blocker = b
        if blocker is None:
            return None
        cur = blocker["start"] - pad
    return None


# ── Ràng buộc trạng thái (lớp 1 trả về `constraints`) ───────────────
# Hai mức, cố ý khác nhau:
#   CỨNG (unavailable, travel) — người dùng BẬN, xếp việc vào là sai → biến
#     thành khối bận như tiết học, tham gia bắt xung đột và chặn khe trống.
#   MỀM (low_energy, sick) — người dùng RẢNH nhưng cạn pin → KHÔNG chặn, chỉ
#     trừ điểm khi xếp hạng cách gỡ, và đề xuất chèn một khối nghỉ.
# Phân biệt này quan trọng: coi "mệt" là bận thì app sẽ từ chối xếp việc vào
# cả buổi chiều — người dùng chỉ muốn được gợi ý khôn hơn, không phải bị cấm.
HARD_KINDS = {"unavailable", "travel"}
SOFT_KINDS = {"low_energy", "sick"}

# Buổi → khung giờ. "ca_ngay" lấy trọn khung làm việc trong ngày.
PERIOD_WINDOWS = {
    "sang": (6, 11), "trua": (11, 13.5), "chieu": (13.5, 18),
    "toi": (18, 23), "ca_ngay": (DAY_START_HOUR, DAY_END_HOUR),
}
# Nghỉ bù bao lâu: thiếu ngủ thì một giấc ngắn, ốm thì nghỉ dài hơn.
REST_MINUTES = {"low_energy": 60, "sick": 120}
REST_TITLE = {"low_energy": "Ngủ bù", "sick": "Nghỉ ngơi"}
# Trừ điểm khi một đề xuất rơi vào khung đang cạn pin. Đơn vị quy ra "phút
# dời" để cộng chung thang với shiftMinutes trong rank_suggestions.
SOFT_PENALTY_MIN = 600
# Việc nặng xếp sau giờ này trong ngày cạn pin cũng bị trừ điểm: thức khuya
# làm việc khi đã thiếu ngủ là đúng thứ app nên can.
LATE_HOUR = 21


def _hhmm_on(day, hour_float):
    h = int(hour_float)
    return day.replace(hour=h, minute=int(round((hour_float - h) * 60)),
                       second=0, microsecond=0)


def _constraint_windows(constraints, now):
    """[{kind, hard, start, end, source}] — mỗi ràng buộc thành một khung giờ."""
    out = []
    for c in constraints or []:
        kind = str((c or {}).get("kind") or "")
        if kind not in HARD_KINDS and kind not in SOFT_KINDS:
            continue
        when = c.get("when") if c.get("when") in PERIOD_WINDOWS else "ca_ngay"
        day = _parse_dt(c.get("date")) or now
        day = day.replace(hour=0, minute=0, second=0, microsecond=0)
        last = _parse_dt(c.get("endDate")) or day
        last = last.replace(hour=0, minute=0, second=0, microsecond=0)
        # Đi công tác nhiều ngày: trải từng ngày, chặn tối đa 14 ngày để một
        # ràng buộc gõ nhầm (endDate 2030) không sinh hàng nghìn khối.
        d = day
        for _ in range(14):
            lo, hi = PERIOD_WINDOWS[when]
            out.append({
                "kind": kind, "hard": kind in HARD_KINDS,
                "start": _hhmm_on(d, lo), "end": _hhmm_on(d, hi),
                "source": str(c.get("source") or "")[:200], "when": when,
            })
            if d >= last:
                break
            d += timedelta(days=1)
    return out


_CONSTRAINT_BUSY_LABEL = {
    "unavailable": "Bạn báo bận",
    "travel": "Bạn báo đi công tác",
}


def _rest_suggestion(soft, busy, now):
    """Đề xuất chèn một khối nghỉ trong khung đang cạn pin (nếu còn chỗ).

    Mỗi ngày chỉ một đề xuất, và ưu tiên khung CỤ THỂ ("trưa mệt") hơn khung
    cả ngày — "thiếu ngủ" + "trưa mệt quá" trong cùng một câu mà đẻ ra hai lời
    mời ngủ thì đọc như máy hỏng.
    """
    best = {}
    for w in soft:
        key = w["start"].date()
        cur = best.get(key)
        if cur is None or (cur["when"] == "ca_ngay" and w["when"] != "ca_ngay"):
            best[key] = w
    out = []
    for w in sorted(best.values(), key=lambda x: x["start"]):
        if w["end"] <= now:
            continue  # khung đã trôi qua, nghỉ bù vào đó là vô nghĩa
        minutes = REST_MINUTES.get(w["kind"], 60)
        start = _next_free(max(w["start"], now), minutes, busy, limit=w["end"])
        if not start:
            continue
        out.append({
            "title": REST_TITLE.get(w["kind"], "Nghỉ ngơi"),
            "startAt": start.isoformat(),
            "endAt": (start + timedelta(minutes=minutes)).isoformat(),
            "durationMin": minutes,
            "reason": w["source"] or ("Bạn báo mệt" if w["kind"] == "low_energy" else "Bạn báo ốm"),
            "label": f"Chèn “{REST_TITLE.get(w['kind'], 'Nghỉ ngơi')}” {_hm(start)}"
                     f"–{_hm(start + timedelta(minutes=minutes))}",
        })
    return out[:2]


def _soft_penalty(dt, minutes, soft):
    """Điểm phạt của một mốc giờ: rơi vào khung cạn pin hoặc quá khuya.

    "Mệt cả ngày" KHÔNG phạt cả ngày — phạt hết mọi khung thì đề xuất nào cũng
    đẩy sang hôm sau, app thành ra vô dụng đúng ngày người ta cần nó nhất. Câu
    nói cả ngày chỉ dùng để chặn việc xếp thêm vào buổi khuya, cộng với việc mở
    thêm lựa chọn "để sáng mai".
    """
    pen = 0
    end = dt + timedelta(minutes=minutes)
    for w in soft:
        if w["when"] != "ca_ngay" and _overlap_minutes(dt, end, w["start"], w["end"]) > 0:
            pen += SOFT_PENALTY_MIN
        if dt.date() == w["start"].date() and dt.hour >= LATE_HOUR:
            pen += SOFT_PENALTY_MIN // 2
    return pen


_WD = ["Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy", "Chủ nhật"]


def _hm(dt):
    return dt.strftime("%H:%M")


def _day_label(dt, now):
    diff = (dt.date() - now.date()).days
    if diff == 0:
        return "hôm nay"
    if diff == 1:
        return "ngày mai"
    if diff == -1:
        return "hôm qua"
    return f"{_WD[dt.weekday()]} {dt.day}/{dt.month}"


# ── Xây danh sách khối bận ──────────────────────────────────────────
def _busy_from_payload(busy_in, existing_in):
    """Gộp hai nguồn lịch bận của người dùng thành một danh sách khoảng.

    · busy  = khối có GIỜ BẮT ĐẦU VÀ KẾT THÚC thật (tiết học trong TKB, sự kiện
      lịch ngoài) → dùng nguyên, không đoán.
    · existing = việc đã có trong app; Task chỉ lưu `dueAt` (một mốc) nên phải
      ước lượng thời lượng — đây đúng là chỗ model sẽ thay bảng từ khoá.
    """
    blocks = []
    for b in busy_in or []:
        start = _parse_dt(b.get("startAt"))
        end = _parse_dt(b.get("endAt"))
        if not start:
            continue
        if not end or end <= start:
            minutes, src = estimate_duration(b.get("title"), b.get("durationMin"))
            end = start + timedelta(minutes=minutes)
        else:
            src = "given"
        blocks.append({
            "title": str(b.get("title") or "Lịch bận"),
            "kind": b.get("kind") or "busy",
            "start": start, "end": end, "durationSource": src,
            "id": b.get("id"),
        })
    for t in existing_in or []:
        start = _parse_dt(t.get("dueAt"))
        if not start:
            continue
        minutes, src = estimate_duration(t.get("title"), t.get("durationMin"))
        blocks.append({
            "title": str(t.get("title") or "Công việc"),
            "kind": "task",
            "start": start, "end": start + timedelta(minutes=minutes),
            "durationSource": src, "id": t.get("id"),
            "priority": t.get("priority"),
        })
    blocks.sort(key=lambda b: b["start"])
    return blocks


def _out_block(b):
    return {
        "title": b["title"], "kind": b["kind"],
        "startAt": b["start"].isoformat(), "endAt": b["end"].isoformat(),
        "durationMin": int(round((b["end"] - b["start"]).total_seconds() / 60)),
        "durationSource": b.get("durationSource", "default"),
        "id": b.get("id"),
    }


# ── Đề xuất gỡ xung đột ─────────────────────────────────────────────
# Thứ tự mặc định khi chưa có model: dời muộn hơn trong ngày → lùi sớm hơn →
# giữ giờ nhưng sang hôm sau. Lý do xếp vậy: dời muộn giữ được "đúng ngày đó"
# và ít phá phần lịch còn lại nhất; đổi NGÀY là thay đổi lớn nhất nên để cuối.
_KIND_ORDER = {"shift_later": 0, "shift_earlier": 1, "next_morning": 2, "next_day": 3}


def rank_suggestions(suggestions, context=None):
    """Xếp hạng các cách gỡ. Có model thì nhường model; không thì chấm điểm:

        điểm = phạt năng lượng  +  kiểu dời × 1 phút  +  |số phút dời|

    Phạt năng lượng đứng TRƯỚC thứ tự kiểu, nên khi người dùng báo mệt thì
    "để sáng mai" vượt lên trên "dời muộn 55 phút" — đúng cái người ta cần
    nghe, thay vì cái gần nhất về mặt số học.
    """
    if _ml_rank is not None:
        try:
            return list(_ml_rank(suggestions, context))
        except Exception:
            pass
    return sorted(suggestions, key=lambda s: (s.get("penalty", 0),
                                              _KIND_ORDER.get(s["kind"], 9),
                                              abs(s["shiftMinutes"])))


def _suggest_for(block, busy, now, max_items=3, soft=()):
    """Sinh tối đa `max_items` cách gỡ cho một việc đang đụng lịch."""
    minutes = int(round((block["end"] - block["start"]).total_seconds() / 60))
    out = []

    later = _next_free(block["start"], minutes, busy, ignore=block)
    if later and later != block["start"]:
        out.append({
            "kind": "shift_later",
            "dueAt": later.isoformat(),
            "shiftMinutes": int(round((later - block["start"]).total_seconds() / 60)),
            "label": f"Dời sang {_hm(later)} {_day_label(later, now)}",
        })

    earlier = _prev_free(block["start"], minutes, busy, ignore=block)
    # Đã qua giờ rồi thì lùi sớm hơn là đề xuất chết — bỏ.
    if earlier and earlier > now:
        out.append({
            "kind": "shift_earlier",
            "dueAt": earlier.isoformat(),
            "shiftMinutes": int(round((earlier - block["start"]).total_seconds() / 60)),
            "label": f"Làm sớm hơn, {_hm(earlier)} {_day_label(earlier, now)}",
        })

    # Sáng hôm sau — chỉ đề xuất khi hôm nay cạn pin hoặc giờ gốc đã quá khuya;
    # bình thường thì dời cả nửa ngày là quá đà.
    if soft or block["start"].hour >= LATE_HOUR:
        morning = _hhmm_on(block["start"] + timedelta(days=1), 7)
        slot = _next_free(morning, minutes, busy, ignore=block,
                          limit=_hhmm_on(block["start"] + timedelta(days=1), 11))
        if slot:
            out.append({
                "kind": "next_morning",
                "dueAt": slot.isoformat(),
                "shiftMinutes": int(round((slot - block["start"]).total_seconds() / 60)),
                "label": f"Để {_hm(slot)} {_day_label(slot, now)} cho tỉnh táo",
            })

    nxt = block["start"] + timedelta(days=1)
    if _fits(nxt, minutes, busy, ignore=block):
        out.append({
            "kind": "next_day",
            "dueAt": nxt.isoformat(),
            "shiftMinutes": 24 * 60,
            "label": f"Giữ {_hm(nxt)} nhưng chuyển sang {_day_label(nxt, now)}",
        })
    else:
        free_next = _next_free(_day_window(nxt)[0], minutes, busy, ignore=block,
                               limit=_day_window(nxt)[1])
        if free_next:
            out.append({
                "kind": "next_day",
                "dueAt": free_next.isoformat(),
                "shiftMinutes": int(round((free_next - block["start"]).total_seconds() / 60)),
                "label": f"Chuyển sang {_day_label(free_next, now)} lúc {_hm(free_next)}",
            })

    for sgt in out:
        sgt["penalty"] = _soft_penalty(_parse_dt(sgt["dueAt"]), minutes, soft)
    ranked = rank_suggestions(out, context={"title": block["title"], "soft": list(soft)})
    for sgt in ranked:
        sgt.pop("penalty", None)  # điểm nội bộ, không đẩy ra API
    return ranked[:max_items]


_SOFT_NOTE = {"low_energy": "đang thiếu ngủ/mệt", "sick": "đang ốm"}


def _soft_note(soft):
    kinds = []
    for w in soft:
        note = _SOFT_NOTE.get(w["kind"])
        if note and note not in kinds:
            kinds.append(note)
    when = soft[0]["when"]
    when_txt = {"sang": "buổi sáng", "trua": "buổi trưa", "chieu": "buổi chiều",
                "toi": "buổi tối", "ca_ngay": "cả ngày"}.get(when, "")
    return (f"Bạn báo {' và '.join(kinds)} ({when_txt} "
            f"{soft[0]['start'].strftime('%d/%m')}) — đã ưu tiên khung giờ khác.")


def analyze(tasks, busy=None, existing=None, now=None, constraints=None):
    """Chấm lịch cho danh sách việc VỪA PHÂN TÍCH, trả xung đột + cách gỡ.

    `tasks` là output của lớp 1 (rule_parse/model). Hàm này không đụng gì tới
    việc tách câu — nhờ vậy test được riêng, và đổi lớp 1 không làm hỏng lớp 2.
    """
    now = _parse_dt(now) or datetime.now(VN_TZ)
    busy_blocks = _busy_from_payload(busy, existing)

    # Ràng buộc trạng thái: loại CỨNG nhập hẳn vào danh sách khối bận (nên nó
    # bắt xung đột y như tiết học), loại MỀM chỉ dùng để chấm điểm.
    windows = _constraint_windows(constraints, now)
    soft = [w for w in windows if not w["hard"]]
    for w in windows:
        if w["hard"]:
            busy_blocks.append({
                "title": w["source"] or _CONSTRAINT_BUSY_LABEL.get(w["kind"], "Bạn báo bận"),
                "kind": "constraint", "start": w["start"], "end": w["end"],
                "durationSource": "given", "id": None,
            })
    busy_blocks.sort(key=lambda b: b["start"])

    new_blocks = []
    for i, t in enumerate(tasks or []):
        start = _parse_dt(t.get("dueAt"))
        if not start:
            continue
        minutes, src = estimate_duration(t.get("title"), t.get("durationMin"))
        new_blocks.append({
            "index": i, "title": str(t.get("title") or "Công việc"), "kind": "new",
            "start": start, "end": start + timedelta(minutes=minutes),
            "durationSource": src, "priority": t.get("priority"),
            "fixed": t.get("timeSource") == "clock",
        })

    # Khi tìm khe trống phải coi CẢ các việc mới khác là bận, nếu không hai
    # việc vừa tạo lại được đề xuất dời vào đúng một chỗ.
    all_blocks = busy_blocks + new_blocks

    conflicts = []
    for nb in new_blocks:
        for other in all_blocks:
            if other is nb:
                continue
            # Cặp nào cũng chỉ báo một lần, và báo vào việc nên dời: việc người
            # dùng chưa chốt giờ, không phải việc họ đã nói rõ "9h"
            if other.get("kind") == "new" and (other["fixed"], other["index"]) < (nb["fixed"], nb["index"]):
                continue
            ov = _overlap_minutes(nb["start"], nb["end"], other["start"], other["end"])
            if ov <= 0:
                continue
            shorter = min((nb["end"] - nb["start"]).total_seconds() / 60,
                          (other["end"] - other["start"]).total_seconds() / 60)
            conflicts.append({
                "taskIndex": nb["index"],
                "overlapMinutes": int(round(ov)),
                # Đụng quá nửa việc ngắn hơn = coi như trùng hẳn, phải gỡ;
                # mép nhau vài phút thì chỉ nhắc.
                "severity": "high" if shorter and ov >= shorter * 0.5 else "medium",
                "with": {**_out_block(other),
                         **({"taskIndex": other["index"]} if other.get("kind") == "new" else {})},
            })

    suggestions = []
    for nb in new_blocks:
        if not any(c["taskIndex"] == nb["index"] for c in conflicts):
            continue
        for s in _suggest_for(nb, all_blocks, now, soft=soft):
            suggestions.append({"taskIndex": nb["index"], **s})

    # Tải mỗi ngày: việc cũ + việc mới, chỉ tính từ hôm nay trở đi.
    day_count = {}
    for b in all_blocks:
        if b["start"].date() < now.date():
            continue
        key = b["start"].date().isoformat()
        day_count[key] = day_count.get(key, 0) + 1
    day_load = [
        {"date": k, "count": v, "level": "warn" if v >= BUSY_DAY_COUNT else "ok"}
        for k, v in sorted(day_count.items()) if v >= BUSY_DAY_COUNT
    ]

    rest = _rest_suggestion(soft, all_blocks, now)

    high = sum(1 for c in conflicts if c["severity"] == "high")
    if conflicts:
        summary = (f"Có {len(conflicts)} chỗ đụng lịch"
                   + (f" ({high} chỗ trùng hẳn)" if high else "")
                   + ". Bấm một đề xuất bên dưới để dời giờ trước khi tạo.")
    elif day_load:
        summary = f"Lịch không đụng nhau, nhưng {day_load[0]['date']} đã có {day_load[0]['count']} việc."
    else:
        summary = "Lịch trống ở các khung giờ này — tạo được ngay."
    if soft:
        # Nói lại ĐÚNG điều người dùng vừa kể, để họ thấy máy có nghe
        summary += " " + _soft_note(soft)

    return {
        "blocks": [dict(_out_block(b), taskIndex=b["index"]) for b in new_blocks],
        "conflicts": conflicts,
        "suggestions": suggestions,
        "restSuggestions": rest,
        "constraints": [
            {"kind": w["kind"], "when": w["when"], "hard": w["hard"],
             "startAt": w["start"].isoformat(), "endAt": w["end"].isoformat(),
             "source": w["source"]}
            for w in windows
        ][:10],
        "analysis": {"dayLoad": day_load, "summary": summary,
                     "busyCount": len(busy_blocks), "newCount": len(new_blocks),
                     "softConstraints": len(soft)},
    }
