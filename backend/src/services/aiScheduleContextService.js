import prisma from '../config/prisma.js'

// ─── Ngữ cảnh lịch gửi kèm cho AI riêng ───────────────────────────────
// AI riêng (ai/serve.py) KHÔNG có database và cố ý không giữ dữ liệu người
// dùng: nó chỉ nhận chữ. Muốn nó biết "9h mai bạn đang có tiết Công nghệ phần
// mềm" thì backend — nơi duy nhất có DB — phải gom lịch bận gửi kèm mỗi lượt.
//
// Ba nguồn bận, theo đúng mức độ chắc chắn:
//   1. ScheduleSlot — tiết học trong TKB: có giờ bắt đầu/kết thúc THẬT.
//   2. ExternalEvent — sự kiện lịch ngoài (.ics): cũng có đủ hai đầu giờ.
//   3. Task — việc trong app: CHỈ có dueAt, nên AI phải tự ước lượng độ dài
//      (xem ai/analyze.py#estimate_duration). Không gửi độ dài ở đây.

// Cửa sổ thời gian gom lịch: đủ rộng để bắt mọi câu kiểu "6 tháng nữa" nhưng
// vẫn chặn được truy vấn quét cả bảng. Việc/tiết ngoài khoảng này thì câu đang
// nhập gần như chắc chắn không đụng tới.
const WINDOW_BACK_DAYS = 1
const WINDOW_AHEAD_DAYS = 400
const MAX_TASKS = 300
const MAX_SLOT_DAYS = 60 // trải tiết học tối đa 60 ngày tới, đủ cho mọi câu thường gặp
const MAX_EVENTS = 300

// Giờ trong TKB ("07:30") là giờ VIỆT NAM. Máy chủ production chạy UTC nên
// KHÔNG được dùng setHours/getDay theo giờ máy — sẽ lệch mọi tiết học 7 tiếng
// và sai cả thứ trong khoảng 00:00–07:00.
const VN_OFFSET_MS = 7 * 3600000

/** Ngày + thứ (ISO 1..7, 1 = Thứ Hai) theo lịch Việt Nam của một mốc thời gian. */
function vnDay(date) {
  const v = new Date(date.getTime() + VN_OFFSET_MS)
  return { iso: v.toISOString().slice(0, 10), weekDay: v.getUTCDay() === 0 ? 7 : v.getUTCDay() }
}

/** "2026-06-02" + "07:30" → Date đúng 07:30 giờ VN. Sai định dạng → null. */
function atClock(isoDay, hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim())
  if (!m) return null
  const d = new Date(`${isoDay}T${m[1].padStart(2, '0')}:${m[2]}:00+07:00`)
  return Number.isNaN(d.getTime()) ? null : d
}

/** Task không có cột độ dài: đọc lại từ mô tả "Khung giờ: 08:00 – 10:00". */
export function durationFromDescription(description) {
  const m = /Khung giờ:\s*(\d{1,2}):(\d{2})\s*[–-]\s*(\d{1,2}):(\d{2})/.exec(description || '')
  if (!m) return null
  const minutes = Number(m[3]) * 60 + Number(m[4]) - (Number(m[1]) * 60 + Number(m[2]))
  return minutes > 0 ? minutes : minutes + 1440
}

/** Các không gian người dùng là thành viên (để lấy TKB của lớp họ đang học). */
async function memberWorkspaceIds(userId) {
  const rows = await prisma.workspaceMember.findMany({
    where: { userId },
    select: { workspaceId: true },
  })
  return rows.map((r) => r.workspaceId)
}

/**
 * Trải tiết học hằng tuần thành các khối giờ thật trong cửa sổ thời gian.
 * `dateOverride` ("2026-06-05") = tiết dời ngày: chỉ sinh đúng ngày đó, và
 * KHÔNG sinh theo thứ hằng tuần nữa — nếu không sẽ báo đụng ở cả hai chỗ.
 */
function expandSlots(slots, from, to) {
  const out = []
  const lastDay = new Date(Math.min(to.getTime(), from.getTime() + MAX_SLOT_DAYS * 86400000))
  for (let ms = from.getTime(); ms <= lastDay.getTime(); ms += 86400000) {
    const { iso, weekDay: wd } = vnDay(new Date(ms))
    for (const s of slots) {
      const matches = s.dateOverride ? s.dateOverride === iso : s.weekDay === wd
      if (!matches) continue
      const start = atClock(iso, s.startTime)
      const end = atClock(iso, s.endTime)
      if (!start || !end || end <= start) continue
      out.push({
        id: s.scheduleSlotId,
        title: s.title,
        kind: 'class',
        startAt: start.toISOString(),
        endAt: end.toISOString(),
      })
    }
  }
  return out
}

/**
 * Lịch bận của một người dùng để AI chấm xung đột.
 * @returns {Promise<{busy: Array, existing: Array}>}
 */
export async function buildScheduleContext(userId, now = new Date()) {
  const from = new Date(now.getTime() - WINDOW_BACK_DAYS * 86400000)
  const to = new Date(now.getTime() + WINDOW_AHEAD_DAYS * 86400000)

  const workspaceIds = await memberWorkspaceIds(userId)

  const [tasks, slots, events] = await Promise.all([
    prisma.task.findMany({
      where: {
        userId,
        deletedAt: null,
        status: { in: ['TODO', 'IN_PROGRESS'] },
        dueAt: { gte: from, lte: to },
      },
      select: { taskId: true, title: true, dueAt: true, priority: true, description: true },
      orderBy: { dueAt: 'asc' },
      take: MAX_TASKS,
    }),
    workspaceIds.length
      ? prisma.scheduleSlot.findMany({
          where: { schoolLink: { workspaceId: { in: workspaceIds } } },
          select: {
            scheduleSlotId: true, title: true, weekDay: true,
            startTime: true, endTime: true, dateOverride: true,
          },
        })
      : [],
    prisma.externalEvent.findMany({
      where: {
        calendar: { userId, isActive: true },
        startsAt: { gte: from, lte: to },
        allDay: false, // cả ngày thì không chặn một khung giờ cụ thể nào
      },
      select: { externalEventId: true, title: true, startsAt: true, endsAt: true },
      orderBy: { startsAt: 'asc' },
      take: MAX_EVENTS,
    }),
  ])

  const busy = [
    ...expandSlots(slots, from, to),
    ...events.map((e) => ({
      id: e.externalEventId,
      title: e.title,
      kind: 'event',
      startAt: e.startsAt.toISOString(),
      endAt: e.endsAt.toISOString(),
    })),
  ]

  const existing = tasks.map((t) => ({
    id: t.taskId,
    title: t.title,
    dueAt: t.dueAt.toISOString(),
    priority: t.priority,
    durationMin: durationFromDescription(t.description),
  }))

  return { busy, existing }
}

// ─── Câu HỎI về lịch: trả lời thẳng từ DB, không gửi lịch đi đâu ────────────
// "(rảnh|bận) … ngày nào / hôm nào": ĐO ĐƯỢC là Qwen-0.5B gán nhầm câu này
// thành off_topic rồi từ chối (xem ai/test_llm_live.py). Bắt ở đây thì backend
// trả lời thẳng từ DB: đúng hơn, miễn phí, và không phụ thuộc model.
export const SCHEDULE_QUESTION_RX =
  /(?<![\p{L}])(có (gì|việc gì|lịch gì|những việc gì|hẹn gì)|việc gì|lịch (gì|thế nào|ra sao)|(rảnh|bận) ((những|các|mấy) )?(không|ko|lúc nào|khi nào|giờ nào|ngày nào|hôm nào|buổi nào)|kín lịch|còn việc (gì|nào))(?![\p{L}])/iu

const WEEKDAY = { 2: 1, hai: 1, 3: 2, ba: 2, 4: 3, tư: 3, 5: 4, năm: 4, 6: 5, sáu: 5, 7: 6, bảy: 6 }

/** Khoảng ngày (giờ VN) mà câu hỏi nhắc tới; không nói gì thì là hôm nay. */
export function dayRange(text, now = new Date()) {
  const t = String(text || '').toLowerCase()
  const today = vnDay(now)
  const start = new Date(`${today.iso}T00:00:00+07:00`)
  const span = (offset, days, label) => ({
    from: new Date(start.getTime() + offset * 86400000),
    to: new Date(start.getTime() + (offset + days) * 86400000),
    label,
  })
  if (/tuần (sau|tới)/.test(t)) return span(8 - today.weekDay, 7, 'tuần sau')
  if (/tuần/.test(t)) return span(0, 8 - today.weekDay, 'từ nay đến hết tuần')
  if (/(?<![\p{L}])(ngày mốt|mốt|ngày kia)(?![\p{L}])/u.test(t)) return span(2, 1, 'ngày mốt')
  if (/(?<![\p{L}])mai(?![\p{L}])/u.test(t)) return span(1, 1, 'ngày mai')
  if (/chủ nhật|(?<![\p{L}])cn(?![\p{L}])/u.test(t)) return span(7 - today.weekDay, 1, 'Chủ nhật')
  const m = /(?:thứ|t)\s*([2-7]|hai|ba|tư|năm|sáu|bảy)(?![\p{L}\d])/u.exec(t)
  if (m) return span((WEEKDAY[m[1]] - today.weekDay + 7) % 7, 1, m[0])
  return span(0, 1, 'hôm nay')
}

export function answerScheduleQuestion(text, context, now = new Date()) {
  const { from, to, label } = dayRange(text, now)
  const pad = (n) => String(n).padStart(2, '0')
  const rows = [
    ...context.busy.map((b) => ({ title: b.title, at: new Date(b.startAt) })),
    ...context.existing.map((e) => ({ title: e.title, at: new Date(e.dueAt) })),
  ]
    .filter((r) => r.at >= from && r.at < to)
    .sort((a, b) => a.at - b.at)
  if (!rows.length) return `Bạn chưa ghi việc nào cho ${label}.`
  const multi = to - from > 86400000
  const lines = rows.slice(0, 15).map((r) => {
    const v = new Date(r.at.getTime() + VN_OFFSET_MS)
    const day = multi ? `${v.getUTCDate()}/${v.getUTCMonth() + 1} ` : ''
    return `• ${day}${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())} ${r.title}`
  })
  const more = rows.length > 15 ? `\n… và ${rows.length - 15} việc nữa` : ''
  return `Lịch ${label} của bạn (${rows.length} việc):\n${lines.join('\n')}${more}`
}

export default { buildScheduleContext, answerScheduleQuestion, dayRange }
