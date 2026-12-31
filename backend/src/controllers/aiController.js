import * as aiService from '../services/aiService.js'
import * as aiQuotaService from '../services/aiQuotaService.js'
import * as groq from '../services/groqService.js'
import { buildScheduleContext, answerScheduleQuestion, SCHEDULE_QUESTION_RX } from '../services/aiScheduleContextService.js'
import ApiError from '../utils/ApiError.js'
import { success } from '../dto/response/apiResponse.js'

// Lỗi của dịch vụ phân tích (ai/serve.py) → HTTP status đúng bản chất.
// Trước đây mọi lỗi rơi vào errorHandler và thành 500 "Lỗi hệ thống", không cho
// biết AI chưa deploy / sai URL / quá tải — rất khó lần khi kiểm thử.
const AI_ERROR_STATUS = {
  AI_NETWORK: 503,
  AI_TIMEOUT: 504,
  AI_HTTP: 502,
  AI_BAD_RESPONSE: 502,
  AI_EMPTY: 422,
}

const NOT_A_TASK_REPLY =
  'Câu này giống câu hỏi hơn là việc cần làm nên mình không tạo việc. Mình chỉ giúp ghi việc, lịch nhắc và xem lịch của bạn.'
const CONFIRM_REPLY = 'Câu này không giống một việc cần làm. Bạn vẫn muốn ghi thành việc không?'
const EDIT_RX = /^\s*(đổi|dời|chuyển|sửa|hoãn|thôi|à)(?![\p{L}])/iu
const DATE_RX = /(?<![\p{L}])(mai|mốt|kia|nay|thứ|chủ nhật|ngày|tuần|tháng)(?![\p{L}])|\d{1,2}\/\d{1,2}/iu

/** Luật đọc câu; không ra việc nào thì null (câu hỏi, câu chỉ có giờ…). */
async function readByRules(text, context) {
  try {
    return await aiService.analyzeTasks(text, context)
  } catch (err) {
    if (err.code !== 'AI_EMPTY') throw err
    return null
  }
}

/** Giờ, nhắc, lặp mà câu sửa muốn đổi ở việc đang soạn — luật đọc, AI không tính giờ. */
async function readChange(text, rules) {
  const read = rules || (await readByRules(`Việc ${text}`, {}))
  const t = read?.tasks[0]
  if (!t) return null
  const change = {}
  if (t.timeSource !== 'default') change.dueAt = t.dueAt
  if (t.priority && t.priority !== 'MEDIUM') change.priority = t.priority
  if (t.repeatType && t.repeatType !== 'NONE') Object.assign(change, { repeatType: t.repeatType, repeatDays: t.repeatDays })
  if (t.reminders?.length) {
    const due = new Date(t.dueAt).getTime()
    change.reminderOffsets = t.reminders.map((r) => Math.round((new Date(r.remindAt).getTime() - due) / 60000))
  }
  return Object.keys(change).length ? { ...change, hasDate: DATE_RX.test(text) } : null
}

/**
 * POST /api/v1/ai/analyze
 * Hiểu một câu của người dùng rồi trả đúng MỘT trong các loại:
 *   tasks (kèm chấm lịch) · reply (hỏi lịch, hỏi lại, ngoài phạm vi) ·
 *   intent edit/done/delete (web thực hiện, có bấm xác nhận).
 *
 * `source`: 'ai' khi Groq là bên hiểu ý, 'rules' khi chỉ có luật.
 * Ngữ cảnh lịch lấy từ DB ở đây, không nhận từ client.
 */
export async function analyzeTasks(req, res, next) {
  try {
    const text = String(req.body?.text || '').trim()
    if (!text) throw ApiError.badRequest('Vui lòng nhập nội dung công việc')
    const draft = (Array.isArray(req.body?.draft) ? req.body.draft : []).map((t) => String(t).slice(0, 200)).slice(0, 10)
    const prev = String(req.body?.prev || '').slice(0, 200)
    const answer = (data) => success(res, 200, 'Thao tác thành công', { tasks: [], source: 'rules', ...data })

    // Chào hỏi, cảm ơn… trả lời tại chỗ: không tốn lượt, không gọi gì
    const canned = groq.localReply(text)
    if (canned) return answer({ reply: canned })

    const context = await buildScheduleContext(req.user.id)
    if (SCHEDULE_QUESTION_RX.test(text)) return answer({ intent: 'ask', reply: answerScheduleQuestion(text, context) })

    await aiQuotaService.assertQuota(req.user.id)
    let result = await readByRules(text, context)

    // Đang soạn dở mà câu chỉ nói chuyện sửa ("đổi sang 10h", "nhắc trước 30 phút")
    if (draft.length && (!result || EDIT_RX.test(text))) {
      const change = await readChange(text, result)
      if (change) return answer({ intent: 'edit', target: '', change })
    }

    // Câu chỉ rời máy chủ khi người dùng ĐÃ BẬT (allowExternal) và luật chưa chắc
    let u = null
    if (req.body?.allowExternal === true && groq.isEnabled() && groq.needsAi(text, result?.tasks)) {
      u = await groq.understand(text, { prev, draft })
    }
    // Luật đã đọc ra nhiều việc có giờ thì đó là câu kể việc, AI có lỡ coi là câu hỏi cũng không bỏ việc
    if (
      u && ['ask', 'unclear'].includes(u.kind) && !groq.looksLikeQuestion(text) &&
      result?.tasks.length >= 2 && result.tasks.some((t) => t.timeSource === 'clock')
    ) {
      u = { ...u, kind: 'task', titles: [] }
    }
    if (u && u.kind !== 'task') {
      const quota = await aiQuotaService.consumeQuota(req.user.id)
      const base = { source: 'ai', intent: u.kind, quota }
      if (u.kind === 'ask') return answer({ ...base, reply: answerScheduleQuestion(text, context) })
      if (u.kind === 'done' || u.kind === 'delete') return answer({ ...base, target: u.target })
      if (u.kind === 'edit') {
        const change = await readChange(text, result)
        if (change) return answer({ ...base, target: u.target, change })
        return answer({ ...base, reply: 'Bạn muốn đổi việc đó sang lúc nào?' })
      }
      return answer({ ...base, reply: u.kind === 'off_topic' || !u.reply ? groq.OFF_TOPIC_REPLY : u.reply })
    }
    if (u && result && u.titles.length > result.tasks.length) {
      result = await aiService.analyzeTasks(text, { ...context, titles: u.titles })
    }

    // Không có AI xác nhận đây là việc thì luật phải thận trọng: không gì cũng tạo
    if (!u && groq.looksLikeQuestion(text) && !result?.tasks.some((t) => t.timeSource === 'clock')) {
      return answer({ reply: NOT_A_TASK_REPLY })
    }
    if (!result) return answer({ reply: 'Mình chưa thấy việc nào trong câu này. Bạn gõ việc kèm giờ, vd: “Mai 9h họp nhóm”.' })
    const confirm = !u && groq.looksDoubtful(text, result.tasks) ? CONFIRM_REPLY : undefined

    const quota = await aiQuotaService.consumeQuota(req.user.id)
    success(res, 200, 'Phân tích thành công', { ...result, confirm, source: u ? 'ai' : 'rules', quota })
  } catch (err) {
    const status = AI_ERROR_STATUS[err.code]
    if (status) {
      const detail = err.detail ? ` — ${err.detail}` : ''
      return next(new ApiError(status, `${err.message}${detail}`))
    }
    next(err)
  }
}

/**
 * POST /api/v1/ai/check
 * Chấm lại xung đột khi người dùng đổi giờ trong bản nháp. KHÔNG trừ lượt AI:
 * đây là số học trên lịch, không phải một lượt phân tích câu.
 */
export async function checkSchedule(req, res, next) {
  try {
    const tasks = req.body?.tasks
    if (!Array.isArray(tasks) || !tasks.length) {
      throw ApiError.badRequest('Thiếu danh sách công việc')
    }
    const context = await buildScheduleContext(req.user.id)
    const result = await aiService.checkSchedule(tasks, req.body?.constraints, context)
    success(res, 200, 'Thao tác thành công', result)
  } catch (err) {
    const status = AI_ERROR_STATUS[err.code]
    if (status) return next(new ApiError(status, err.message))
    next(err)
  }
}

/**
 * GET /api/v1/ai/quota
 * Số lượt trợ lý AI còn lại hôm nay (để hiển thị trong khung chat).
 */
export async function getQuota(req, res) {
  const quota = await aiQuotaService.getQuota(req.user.id)
  // `externalAi` cho UI biết có cần hiện ô xin phép gửi câu ra ngoài hay không
  success(res, 200, 'Thao tác thành công', { ...quota, externalAi: groq.isEnabled() })
}

export default { analyzeTasks, checkSchedule, getQuota }