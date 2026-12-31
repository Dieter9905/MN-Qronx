// ─── Hội thoại theo khe trống (slot filling) ──────────────────────────
// Trợ lý hỏi lại đúng những gì còn thiếu, mỗi câu hỏi kèm vài nút bấm sẵn —
// thay vì nhận một cục rồi tạo đại.
//
// CỐ Ý KHÔNG dùng model sinh ngôn ngữ: mọi câu hỏi ở đây đều suy ra từ dữ kiện
// mà lớp 1 (tách việc) và lớp 2 (xung đột lịch) đã tính được. Nhờ vậy trợ lý
// không bao giờ bịa ra một giờ hay một việc không có thật, chạy dưới 1 ms, và
// không gửi dữ liệu đi đâu. Model (nếu có) chỉ làm phần hiểu câu ở lớp 1.
//
// File này là HÀM THUẦN, không import React/DOM → test được bằng node và dùng
// lại được ở cả web lẫn app.

// Gợi ý giờ khi người dùng không nói giờ. Bám theo buổi quen thuộc của người
// Việt, không phải chia đều trong ngày.
const HOUR_CHIPS = [
  { label: '7h sáng', hour: 7 },
  { label: '9h sáng', hour: 9 },
  { label: '14h', hour: 14 },
  { label: '19h tối', hour: 19 },
  { label: '21h tối', hour: 21 },
  { label: '22h tối', hour: 22 },
]

export const QUESTION = {
  SPLIT: 'SPLIT',         // model nghĩ câu này gồm nhiều việc hơn
  TIME: 'TIME',           // việc chưa có giờ rõ ràng
  CONFLICT: 'CONFLICT',   // việc đụng lịch, chọn cách dời
  REST: 'REST',           // người dùng kể mệt/ốm → mời chèn khối nghỉ
  CONFIRM: 'CONFIRM',     // không còn gì thiếu → chốt tạo
}

const pad = (n) => String(n).padStart(2, '0')

const hhmm = (iso) => {
  const d = new Date(iso)
  return isNaN(d) ? '' : `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const dayLabel = (iso, now = new Date()) => {
  const d = new Date(iso)
  if (isNaN(d)) return ''
  const diff = Math.round(
    (new Date(d.getFullYear(), d.getMonth(), d.getDate()) -
      new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000
  )
  if (diff === 0) return 'hôm nay'
  if (diff === 1) return 'ngày mai'
  return d.toLocaleDateString('vi-VN', { weekday: 'short', day: 'numeric', month: 'numeric' })
}

/** Đặt lại giờ (giữ nguyên ngày) → ISO. */
export function setHour(iso, hour, minute = 0) {
  const d = new Date(iso)
  if (isNaN(d)) return iso
  d.setHours(hour, minute, 0, 0)
  return d.toISOString()
}

const KIND_LABEL = {
  class: 'tiết học',
  event: 'sự kiện lịch ngoài',
  task: 'việc đã có',
  new: 'việc cũng vừa tạo',
  constraint: 'khung bạn báo bận',
}

/**
 * Câu hỏi TIẾP THEO cho bản nháp hiện tại, hoặc null khi không còn gì để hỏi.
 *
 * Thứ tự cố ý: giờ trước, xung đột sau. Hỏi "dời đi đâu" trong khi việc còn
 * chưa có giờ thì câu hỏi vô nghĩa — mà sửa giờ xong thì xung đột cũng có thể
 * tự hết, đỡ được một lượt hỏi.
 *
 * @param {object} draft - {tasks, conflicts, suggestions, restSuggestions}
 * @param {object} answered - những khe đã hỏi rồi (để không hỏi lại)
 */
export function nextQuestion(draft, answered = {}, now = new Date()) {
  const tasks = draft?.tasks || []
  if (!tasks.length) return null

  // 0. Câu có vẻ gộp nhiều việc → hỏi trước hết, vì tách xong thì giờ và xung
  //    đột của từng việc đều khác
  const split = draft?.splitSuggestion || []
  if (split.length > tasks.length && !answered.split) {
    return {
      type: QUESTION.SPLIT,
      key: 'split',
      text: `Câu này có vẻ gồm ${split.length} việc: ${split.map((t) => `“${t.title}”`).join(', ')}. Tách ra nhé?`,
      options: [
        { label: `Tách ${split.length} việc`, value: { split: true } },
        { label: 'Giữ nguyên', value: { keep: true } },
      ],
    }
  }

  // 1. Việc nào chưa có giờ rõ ràng
  for (let i = 0; i < tasks.length; i++) {
    const t = tasks[i]
    if (answered[`time:${i}`]) continue
    if (t.timeSource && t.timeSource !== 'default') continue
    if (!t.timeSource && t.dueAt) continue // nguồn khác không gửi cờ → tin là đã có giờ
    return {
      type: QUESTION.TIME,
      taskIndex: i,
      key: `time:${i}`,
      text: `“${t.title}” mấy giờ?`,
      options: [
        // việc của hôm nay thì không mời giờ đã trôi qua
        ...HOUR_CHIPS.filter((c) => !(new Date(setHour(t.dueAt, c.hour)) <= now))
          .slice(0, 4)
          .map((c) => ({ label: c.label, value: { hour: c.hour } })),
        { label: `Để ${hhmm(t.dueAt) || '18:00'}`, value: { keep: true } },
      ],
    }
  }

  // 2. Việc nào đang đụng lịch — gom các cách gỡ của chính việc đó
  const conflicts = draft?.conflicts || []
  for (const c of conflicts) {
    const key = `conflict:${c.taskIndex}`
    if (answered[key]) continue
    const t = tasks[c.taskIndex]
    if (!t) continue
    const sugs = (draft?.suggestions || []).filter((s) => s.taskIndex === c.taskIndex)
    return {
      type: QUESTION.CONFLICT,
      taskIndex: c.taskIndex,
      key,
      text:
        `“${t.title}” (${hhmm(t.dueAt)} ${dayLabel(t.dueAt, now)}) đụng ` +
        `${KIND_LABEL[c.with.kind] || 'lịch'} “${c.with.title}” ` +
        `(${hhmm(c.with.startAt)}–${hhmm(c.with.endAt)}), trùng ${c.overlapMinutes} phút. Dời sang?`,
      options: [
        ...sugs.map((s) => ({ label: s.label, value: { dueAt: s.dueAt } })),
        { label: 'Giữ nguyên', value: { keep: true } },
      ],
    }
  }

  // 3. Người dùng kể mệt/ốm → mời chèn khối nghỉ (hỏi sau cùng: đây là thêm
  //    việc mới, không phải sửa việc họ đã nói)
  const rests = draft?.restSuggestions || []
  for (let i = 0; i < rests.length; i++) {
    const key = `rest:${i}`
    if (answered[key]) continue
    const r = rests[i]
    return {
      type: QUESTION.REST,
      restIndex: i,
      key,
      text: `Bạn nói “${r.reason}”. Chèn “${r.title}” ${hhmm(r.startAt)}–${hhmm(r.endAt)} nhé?`,
      options: [
        { label: 'Thêm', value: { add: true } },
        { label: 'Bỏ qua', value: { skip: true } },
      ],
    }
  }

  // 4. Hết thứ phải hỏi → chốt
  return {
    type: QUESTION.CONFIRM,
    key: 'confirm',
    text:
      tasks.length === 1
        ? `Tạo “${tasks[0].title}” lúc ${hhmm(tasks[0].dueAt)} ${dayLabel(tasks[0].dueAt, now)}?`
        : `Tạo ${tasks.length} việc?`,
    options: [
      { label: 'Tạo', value: { create: true } },
      { label: 'Huỷ', value: { cancel: true } },
    ],
  }
}

/**
 * Áp câu trả lời vào bản nháp → {draft, answered} mới (không sửa đối tượng cũ).
 * Trả thêm `done`/`cancelled` khi người dùng chốt ở câu CONFIRM.
 */
export function applyAnswer(draft, question, value, answered = {}) {
  const next = {
    tasks: [...(draft?.tasks || [])],
    conflicts: [...(draft?.conflicts || [])],
    suggestions: [...(draft?.suggestions || [])],
    restSuggestions: [...(draft?.restSuggestions || [])],
    splitSuggestion: draft?.splitSuggestion || [],
  }
  const seen = { ...answered, [question.key]: true }

  if (question.type === QUESTION.SPLIT) {
    if (value?.split) {
      next.tasks = [...(draft.splitSuggestion || [])]
      next.conflicts = [] // tính trên việc đã gộp, hết giá trị
      next.suggestions = []
    }
    return { draft: next, answered: seen }
  }

  if (question.type === QUESTION.TIME) {
    const t = next.tasks[question.taskIndex]
    if (t && value?.hour != null) {
      next.tasks[question.taskIndex] = {
        ...t,
        dueAt: setHour(t.dueAt || new Date().toISOString(), value.hour, value.minute || 0),
        timeSource: 'clock',
      }
      // Giờ đổi thì mọi kết luận xung đột cũ của việc này hết hiệu lực — bỏ đi
      // thay vì giữ lại rồi hỏi một câu dựa trên giờ cũ.
      next.conflicts = next.conflicts.filter((c) => c.taskIndex !== question.taskIndex)
      next.suggestions = next.suggestions.filter((s) => s.taskIndex !== question.taskIndex)
      next.staleSince = question.taskIndex
    } else if (t) {
      next.tasks[question.taskIndex] = { ...t, timeSource: 'clock' } // giữ giờ mặc định
    }
    return { draft: next, answered: seen }
  }

  if (question.type === QUESTION.CONFLICT) {
    const t = next.tasks[question.taskIndex]
    if (t && value?.dueAt) {
      next.tasks[question.taskIndex] = { ...t, dueAt: value.dueAt }
    }
    next.conflicts = next.conflicts.filter((c) => c.taskIndex !== question.taskIndex)
    next.suggestions = next.suggestions.filter((s) => s.taskIndex !== question.taskIndex)
    return { draft: next, answered: seen, resolved: value?.dueAt ? question.taskIndex : null }
  }

  if (question.type === QUESTION.REST) {
    const r = next.restSuggestions[question.restIndex]
    if (r && value?.add) {
      next.tasks = [
        ...next.tasks,
        {
          title: r.title, description: r.reason, dueAt: r.startAt,
          priority: 'LOW', repeatType: 'NONE', repeatDays: [], reminders: [],
          categoryName: null, timeSource: 'clock',
        },
      ]
    }
    return { draft: next, answered: seen }
  }

  if (question.type === QUESTION.CONFIRM) {
    return { draft: next, answered: seen, done: !!value?.create, cancelled: !!value?.cancel }
  }

  return { draft: next, answered: seen }
}

/** Số câu còn phải hỏi (để UI hiện "còn 2 câu nữa"). */
export function pendingCount(draft, answered = {}, now = new Date()) {
  let n = 0
  let state = { draft, answered: { ...answered } }
  for (let i = 0; i < 20; i++) {
    const q = nextQuestion(state.draft, state.answered, now)
    if (!q || q.type === QUESTION.CONFIRM) break
    n += 1
    state = applyAnswer(state.draft, q, { keep: true }, state.answered)
  }
  return n
}

export default { QUESTION, nextQuestion, applyAnswer, pendingCount, setHour }
