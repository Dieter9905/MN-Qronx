import config from '../config/index.js'

// AI riêng của MN-Qronx (self-hosted, xem thư mục `ai/` ở root repo).
// Backend chỉ làm proxy mỏng: gửi text → POST {inferUrl}/analyze → sanitize output.
// Không còn phụ thuộc gateway AI thuê ngoài — kể cả lớp hiểu Ý của câu, giờ do
// ai/llm.py (Qwen2.5 chạy cục bộ qua Ollama) đảm nhiệm.
const analyzeUrl = () => `${config.ai.inferUrl}/analyze`
const checkUrl = () => `${config.ai.inferUrl}/check`

const VALID_PRIORITY = ['LOW', 'MEDIUM', 'HIGH', 'URGENT']
const VALID_REPEAT = ['NONE', 'DAILY', 'WEEKLY', 'MONTHLY']
// Một câu chỉ rơi vào đúng MỘT loại ý — xem bảng trong ai/README.md mục 1
const VALID_INTENT = ['task', 'ask', 'edit', 'done', 'delete', 'unclear', 'chat', 'off_topic']
// Những ý mà backend phải tự xử (nó có CSDL): AI trả `reply` rỗng là ĐÚNG, không
// phải là "AI không hiểu gì" — nên không được coi là rỗng mà ném AI_EMPTY.
const ACTIONABLE_INTENT = ['ask', 'edit', 'done', 'delete']

/**
 * Phân tích + CHẤM LỊCH: ngoài danh sách việc còn trả xung đột và cách gỡ.
 * `context` = {busy, existing} do aiScheduleContextService gom từ DB — AI riêng
 * không có database nên phải nhận kèm mỗi lượt.
 */
export async function analyzeTasks(text, context = {}) {
  const data = await callAi(analyzeUrl(), {
    text: String(text).slice(0, 2000),
    now: new Date().toISOString(),
    busy: Array.isArray(context.busy) ? context.busy.slice(0, 500) : [],
    existing: Array.isArray(context.existing) ? context.existing.slice(0, 500) : [],
    // Ngữ cảnh hội thoại: câu gõ ngay trước và tên việc đang soạn dở, để lớp
    // hiểu ý biết "nó", "việc đó" là cái nào.
    prev: String(context.prev || '').slice(0, 200),
    draft: (Array.isArray(context.draft) ? context.draft : []).map((t) => String(t).slice(0, 200)).slice(0, 10),
    // false = chỉ chạy parser luật (web xem trước lúc người dùng đang gõ)
    useAi: context.useAi !== false,
  })
  const tasks = sanitizeTasks(Array.isArray(data?.tasks) ? data.tasks : [])
  const intent = VALID_INTENT.includes(data?.intent) ? data.intent : null
  const reply = sanitizeReply(data?.reply)
  // Rỗng THẬT SỰ: không việc nào, không câu trả lời, mà cũng không phải ý nào
  // backend tự xử được. Chỉ lúc đó mới là lỗi.
  if (!tasks.length && !reply && !ACTIONABLE_INTENT.includes(intent)) {
    const e = new Error('AI không nhận diện được công việc nào')
    e.code = 'AI_EMPTY'
    throw e
  }
  // Phần gợi ý chỉ là TRỢ GIÚP: hỏng thì vẫn trả việc, không ném lỗi
  // Model đề xuất tách câu chạy liền — người dùng bấm mới áp (xem ai/serve.py)
  const split = sanitizeTasks(Array.isArray(data?.splitSuggestion) ? data.splitSuggestion : [])
  return {
    tasks,
    intent,
    reply,
    // Tên việc mà câu muốn đổi / báo xong / xoá ("nó", "việc đó" → chuỗi rỗng)
    target: intent && ACTIONABLE_INTENT.includes(intent) ? String(data?.target || '').trim().slice(0, 200) : '',
    // Câu luật đọc ra việc nhưng không có giờ lẫn động từ → hỏi lại trước khi ghi
    confirm: sanitizeReply(data?.confirm),
    // Ai đã quyết: '…-llm' = có hỏi model, còn lại là luật / câu viết sẵn
    model: String(data?.model || '').slice(0, 100),
    splitSuggestion: split.length > tasks.length ? split : [],
    conflicts: sanitizeConflicts(data?.conflicts),
    suggestions: sanitizeSuggestions(data?.suggestions, tasks.length),
    constraints: sanitizeConstraints(data?.constraints),
    restSuggestions: sanitizeRest(data?.restSuggestions),
    analysis: sanitizeAnalysis(data?.analysis),
  }
}

/**
 * Câu chữ do AI viết đi THẲNG ra màn hình người dùng: cắt ngắn, gỡ khối code và
 * link. Model có bị dụ dỗ thì cũng chỉ lọt được vài chục chữ thường.
 */
function sanitizeReply(value) {
  return String(value || '')
    .replace(/```[\s\S]*?(```|$)|`|https?:\/\/\S+/g, '')
    .trim()
    .slice(0, 300)
}

/**
 * Chấm lại lịch cho bản nháp đã sửa giờ (không tách câu lại, không tốn lượt AI).
 * @param {Array} tasks       [{title, dueAt}]
 * @param {Array} constraints ràng buộc nhận được từ lượt analyze trước
 */
export async function checkSchedule(tasks, constraints, context = {}) {
  const rows = (Array.isArray(tasks) ? tasks : []).slice(0, 20).map((t) => ({
    title: String(t?.title || '').slice(0, 200),
    dueAt: validDate(t?.dueAt) ? new Date(t.dueAt).toISOString() : null,
    ...(Number.isInteger(t?.durationMin) && t.durationMin > 0 ? { durationMin: t.durationMin } : {}),
  }))
  const data = await callAi(checkUrl(), {
    tasks: rows,
    now: new Date().toISOString(),
    busy: Array.isArray(context.busy) ? context.busy.slice(0, 500) : [],
    existing: Array.isArray(context.existing) ? context.existing.slice(0, 500) : [],
    constraints: sanitizeConstraints(constraints).map((c) => ({
      kind: c.kind, when: c.when, date: c.startAt, source: c.source,
    })),
  })
  return {
    conflicts: sanitizeConflicts(data?.conflicts),
    suggestions: sanitizeSuggestions(data?.suggestions, rows.length),
  }
}

/** Gọi AI riêng: timeout 25s, lỗi mạng/HTTP đổi thành mã lỗi app hiểu được. */
async function callAi(url, payload) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 25000)

  let res
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(config.ai.apiKey ? { Authorization: `Bearer ${config.ai.apiKey}` } : {}),
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    })
  } catch (err) {
    if (err.name === 'AbortError') {
      const e = new Error('AI phản hồi quá chậm, vui lòng thử lại')
      e.code = 'AI_TIMEOUT'
      throw e
    }
    const e = new Error('Không kết nối được AI riêng (kiểm tra AI_INFER_URL)')
    e.code = 'AI_NETWORK'
    throw e
  } finally {
    clearTimeout(timeout)
  }

  if (!res.ok) {
    const body = await res.text().catch(() => '')
    const e = new Error(`AI riêng lỗi (${res.status})`)
    e.code = 'AI_HTTP'
    e.detail = body.slice(0, 300)
    throw e
  }

  let data = null
  try {
    data = await res.json()
  } catch {
    const e = new Error('AI riêng trả dữ liệu không hợp lệ')
    e.code = 'AI_BAD_RESPONSE'
    throw e
  }

  return data
}

/**
 * Làm sạch mảng công việc từ AI riêng theo đúng cấu trúc form tạo việc:
 * title*, description, dueAt*, priority, repeatType + repeatDays,
 * reminders (≤ thời hạn, tối đa 5), categoryName.
 */
function sanitizeTasks(list) {
  return list
    .map((t) => {
      if (!t || typeof t !== 'object') return null
      const title = String(t.title || '').trim()
      if (!title) return null

      const dueAt = validDate(t.dueAt) ? new Date(t.dueAt).toISOString() : null

      const priority = VALID_PRIORITY.includes(String(t.priority || '').toUpperCase())
        ? String(t.priority).toUpperCase()
        : 'MEDIUM'

      let repeatType = VALID_REPEAT.includes(String(t.repeatType || '').toUpperCase())
        ? String(t.repeatType).toUpperCase()
        : 'NONE'

      let repeatDays = []
      if (repeatType === 'WEEKLY') {
        repeatDays = (Array.isArray(t.repeatDays) ? t.repeatDays : [])
          .map((d) => parseInt(d, 10))
          .filter((d) => Number.isInteger(d) && d >= 1 && d <= 7)
        repeatDays = [...new Set(repeatDays)].sort((a, b) => a - b)
        if (!repeatDays.length) repeatType = 'NONE'
      }

      const reminders = (Array.isArray(t.reminders) ? t.reminders : [])
        .map((r) => (r && validDate(r.remindAt) ? new Date(r.remindAt).toISOString() : null))
        .filter((iso) => iso !== null)
        .filter((iso) => !dueAt || new Date(iso) <= new Date(dueAt)) // nhắc nhở ≤ thời hạn
        .map((iso) => ({ remindAt: iso }))
        .slice(0, 5)

      return {
        title,
        description: String(t.description || '').trim(),
        dueAt,
        priority,
        repeatType,
        repeatDays,
        reminders,
        categoryName: t.categoryName ? String(t.categoryName).trim() : null,
        // Độ dài khi người dùng nói rõ khung giờ ("từ 8h đến 10h")
        ...(Number.isInteger(t.durationMin) && t.durationMin > 0 && t.durationMin <= 1440
          ? { durationMin: t.durationMin }
          : {}),
        // Giờ này do người dùng nói ra hay luật tự điền — trợ lý hội thoại chỉ
        // hỏi lại "mấy giờ?" khi là 'default' (xem src/lib/taskDialogue.js).
        timeSource: ['clock', 'period', 'default'].includes(t.timeSource) ? t.timeSource : null,
      }
    })
    .filter(Boolean)
    .slice(0, 20) // an toàn: tối đa 20 công việc / lần
}

// ─── Làm sạch phần gợi ý lịch (lớp 2 của AI) ─────────────────────────
// Giữ ĐÚNG những trường UI dùng, đúng kiểu, và chặn số lượng: dữ liệu này đi
// thẳng ra màn hình nên không được tin AI trả về cái gì cũng nhận.
const VALID_CONFLICT_KIND = ['class', 'event', 'task', 'new', 'busy']
const VALID_SUGGESTION_KIND = ['shift_later', 'shift_earlier', 'next_day']

function sanitizeConflicts(list) {
  return (Array.isArray(list) ? list : [])
    .map((c) => {
      const taskIndex = Number.parseInt(c?.taskIndex, 10)
      const w = c?.with
      if (!Number.isInteger(taskIndex) || taskIndex < 0 || !w) return null
      if (!validDate(w.startAt) || !validDate(w.endAt)) return null
      return {
        taskIndex,
        overlapMinutes: Math.max(0, Math.round(Number(c.overlapMinutes) || 0)),
        severity: c.severity === 'high' ? 'high' : 'medium',
        with: {
          title: String(w.title || '').slice(0, 200),
          kind: VALID_CONFLICT_KIND.includes(w.kind) ? w.kind : 'busy',
          startAt: new Date(w.startAt).toISOString(),
          endAt: new Date(w.endAt).toISOString(),
          durationMin: Math.max(0, Math.round(Number(w.durationMin) || 0)),
          durationSource: String(w.durationSource || 'default').slice(0, 20),
          id: Number.isInteger(w.id) ? w.id : null,
          taskIndex: Number.isInteger(w.taskIndex) ? w.taskIndex : null,
        },
      }
    })
    .filter(Boolean)
    .slice(0, 40)
}

function sanitizeSuggestions(list, taskCount) {
  return (Array.isArray(list) ? list : [])
    .map((s) => {
      const taskIndex = Number.parseInt(s?.taskIndex, 10)
      if (!Number.isInteger(taskIndex) || taskIndex < 0 || taskIndex >= taskCount) return null
      if (!VALID_SUGGESTION_KIND.includes(s?.kind) || !validDate(s?.dueAt)) return null
      const dueAt = new Date(s.dueAt)
      // Đề xuất rơi vào quá khứ thì bấm vào là backend từ chối tạo việc —
      // thà bỏ hẳn còn hơn để người dùng bấm xong ăn lỗi 400.
      if (dueAt <= new Date()) return null
      return {
        taskIndex,
        kind: s.kind,
        dueAt: dueAt.toISOString(),
        shiftMinutes: Math.round(Number(s.shiftMinutes) || 0),
        label: String(s.label || '').slice(0, 120),
      }
    })
    .filter(Boolean)
    .slice(0, 12)
}

// Ràng buộc trạng thái người dùng tự kể ("trưa mệt quá") — AI trả lại để UI
// nói rõ nó đã nghe thấy gì; chữ `source` là CHÍNH LỜI NGƯỜI DÙNG nên vẫn cắt
// độ dài phòng model bịa ra một đoạn dài.
const VALID_CONSTRAINT_KIND = ['low_energy', 'sick', 'unavailable', 'travel']
const VALID_WHEN = ['sang', 'trua', 'chieu', 'toi', 'ca_ngay']

function sanitizeConstraints(list) {
  return (Array.isArray(list) ? list : [])
    .map((c) => {
      if (!c || !VALID_CONSTRAINT_KIND.includes(c.kind)) return null
      if (!validDate(c.startAt) || !validDate(c.endAt)) return null
      return {
        kind: c.kind,
        when: VALID_WHEN.includes(c.when) ? c.when : 'ca_ngay',
        hard: Boolean(c.hard),
        startAt: new Date(c.startAt).toISOString(),
        endAt: new Date(c.endAt).toISOString(),
        source: String(c.source || '').slice(0, 200),
      }
    })
    .filter(Boolean)
    .slice(0, 10)
}

function sanitizeRest(list) {
  return (Array.isArray(list) ? list : [])
    .map((r) => {
      if (!r || !validDate(r.startAt) || !validDate(r.endAt)) return null
      const startAt = new Date(r.startAt)
      // Khối nghỉ cũng tạo thành công việc thật nếu người dùng bấm "Thêm" →
      // quá khứ là backend từ chối, bỏ luôn cho khỏi bấm hụt.
      if (startAt <= new Date()) return null
      return {
        title: String(r.title || 'Nghỉ ngơi').slice(0, 100),
        startAt: startAt.toISOString(),
        endAt: new Date(r.endAt).toISOString(),
        durationMin: Math.max(0, Math.round(Number(r.durationMin) || 0)),
        reason: String(r.reason || '').slice(0, 200),
        label: String(r.label || '').slice(0, 120),
      }
    })
    .filter(Boolean)
    .slice(0, 3)
}

function sanitizeAnalysis(a) {
  if (!a || typeof a !== 'object') return { summary: '', dayLoad: [] }
  return {
    summary: String(a.summary || '').slice(0, 300),
    dayLoad: (Array.isArray(a.dayLoad) ? a.dayLoad : [])
      .filter((d) => d && /^\d{4}-\d{2}-\d{2}$/.test(String(d.date)))
      .map((d) => ({
        date: String(d.date),
        count: Math.max(0, Math.round(Number(d.count) || 0)),
        level: d.level === 'warn' ? 'warn' : 'ok',
      }))
      .slice(0, 14),
    busyCount: Math.max(0, Math.round(Number(a.busyCount) || 0)),
    newCount: Math.max(0, Math.round(Number(a.newCount) || 0)),
    softConstraints: Math.max(0, Math.round(Number(a.softConstraints) || 0)),
  }
}

function validDate(v) {
  if (!v) return false
  const d = new Date(v)
  return !Number.isNaN(d.getTime())
}

export default { analyzeTasks, checkSchedule }
