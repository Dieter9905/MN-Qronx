import * as aiService from '../services/aiService.js'
import * as aiQuotaService from '../services/aiQuotaService.js'
import { localReply, OFF_TOPIC_REPLY, NO_TASK_REPLY } from '../services/assistantReplyService.js'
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

const EDIT_RX = /^\s*(đổi|dời|chuyển|sửa|hoãn|thôi|à)(?![\p{L}])/iu
const DATE_RX = /(?<![\p{L}])(mai|mốt|kia|nay|thứ|chủ nhật|ngày|tuần|tháng)(?![\p{L}])|\d{1,2}\/\d{1,2}/iu

/** Hỏi dịch vụ AI; không ra việc NÀO và cũng không có câu trả lời thì null. */
async function readByRules(text, context) {
  try {
    return await aiService.analyzeTasks(text, context)
  } catch (err) {
    if (err.code !== 'AI_EMPTY') throw err
    return null
  }
}

/**
 * Giờ, nhắc, lặp mà câu sửa muốn đổi ở việc đang soạn — LUẬT đọc, AI không tính giờ.
 * Lượt trước có thể đã trả về `intent: 'edit'` mà `tasks` rỗng (AI chỉ nói "đây
 * là câu sửa"), nên phải đọc lại bằng luật thì mới lấy được mốc giờ trong câu.
 */
async function readChange(text, rules) {
  const read = rules?.tasks?.length ? rules : await readByRules(`Việc ${text}`, { useAi: false })
  const t = read?.tasks[0]
  if (!t) return null
  const change = {}
  // Người dùng có thể chỉ nói NGÀY ("sang ngày 4/1"), chỉ nói GIỜ ("đổi sang
  // 10h"), hoặc cả hai. Trả riêng hai cờ để web biết phần nào được thay, phần
  // nào giữ nguyên — trước đây chỉ nhận khi có GIỜ nên câu chỉ có ngày bị bỏ.
  const hasTime = t.timeSource !== 'default'
  const hasDate = DATE_RX.test(text)
  if (hasTime || hasDate) change.dueAt = t.dueAt
  if (t.priority && t.priority !== 'MEDIUM') change.priority = t.priority
  if (t.repeatType && t.repeatType !== 'NONE') Object.assign(change, { repeatType: t.repeatType, repeatDays: t.repeatDays })
  if (t.reminders?.length) {
    const due = new Date(t.dueAt).getTime()
    change.reminderOffsets = t.reminders.map((r) => Math.round((new Date(r.remindAt).getTime() - due) / 60000))
  }
  return Object.keys(change).length ? { ...change, hasDate, hasTime } : null
}

/**
 * POST /api/v1/ai/analyze
 * Hiểu một câu của người dùng rồi trả đúng MỘT trong các loại:
 *   tasks (kèm chấm lịch) · reply (hỏi lịch, hỏi lại, ngoài phạm vi) ·
 *   intent edit/done/delete (web thực hiện, có bấm xác nhận).
 *
 * Bên hiểu Ý của câu là AI RIÊNG (ai/llm.py — Qwen2.5 cục bộ qua Ollama), không
 * còn là dịch vụ thuê ngoài: không câu nào rời máy chủ nên cũng không còn ô xin
 * phép. `source`: 'ai' khi model đã được hỏi, 'rules' khi chỉ có parser luật.
 * Ngữ cảnh lịch lấy từ DB ở đây, không nhận từ client.
 */
export async function analyzeTasks(req, res, next) {
  try {
    const text = String(req.body?.text || '').trim()
    if (!text) throw ApiError.badRequest('Vui lòng nhập nội dung công việc')
    const draft = (Array.isArray(req.body?.draft) ? req.body.draft : []).map((t) => String(t).slice(0, 200)).slice(0, 10)
    const prev = String(req.body?.prev || '').slice(0, 200)
    // Web gửi useAi:false khi tự phân tích lúc người dùng đang gõ — cần trả lời
    // tức thì nên chỉ chạy parser luật, không chờ model vài giây.
    const useAi = req.body?.useAi !== false
    // Câu hỏi trợ lý ĐANG TREO từ lượt trước, do web gửi lại:
    //   { kind: 'edit', target: '<tên việc>' }
    // Thiếu nó thì câu trả lời ("sang ngày 4/1 đi") tới như một câu mới toanh và
    // bị hiểu thành việc cần ghi — đúng lỗi người dùng chụp màn hình gửi về.
    const awaiting = req.body?.awaiting
    const answer = (data) => success(res, 200, 'Thao tác thành công', { tasks: [], source: 'rules', ...data })

    // Chào hỏi, cảm ơn… trả lời tại chỗ: không tốn lượt, không gọi gì — và vẫn
    // trả lời được khi dịch vụ phân tích đang sập.
    // ĐANG CHỜ người dùng cho giờ/ngày của một việc: câu này là CÂU TRẢ LỜI,
    // không phải việc mới. Đọc bằng luật (model không bao giờ tính giờ).
    if (awaiting?.kind === 'edit') {
      const change = await readChange(text, null)
      if (change) {
        return answer({ intent: 'edit', target: String(awaiting.target || '').slice(0, 200), change })
      }
      // Không đọc ra mốc nào ⇒ người dùng đã đổi ý sang chuyện khác, xử như thường
    }

    const canned = localReply(text)
    if (canned) return answer({ intent: 'chat', reply: canned })

    const context = await buildScheduleContext(req.user.id)
    if (SCHEDULE_QUESTION_RX.test(text)) return answer({ intent: 'ask', reply: answerScheduleQuestion(text, context) })

    await aiQuotaService.assertQuota(req.user.id)
    const result = await readByRules(text, { ...context, prev, draft, useAi })
    // '…-llm' nghĩa là model ĐÃ được hỏi; '-rulebased'/'-canned' thì chưa
    const source = result?.model?.includes('-llm') ? 'ai' : 'rules'

    // Đang soạn dở mà câu chỉ nói chuyện sửa ("đổi sang 10h", "nhắc trước 30 phút").
    // Phải xét cả khi AI trả về MỘT CÂU mà không việc nào (`tasks` rỗng): "nhắc
    // trước 30 phút" tự nó không phải một việc, nhưng là lời sửa việc đang soạn.
    if (draft.length && (!result?.tasks.length || result.intent === 'edit' || EDIT_RX.test(text))) {
      const change = await readChange(text, result)
      if (change) return answer({ source, intent: 'edit', target: result?.target || '', change })
    }

    if (!result) return answer({ reply: NO_TASK_REPLY })

    // Ý không phải "ghi việc": mỗi loại một đường, AI không tự làm gì với CSDL
    if (result.intent && result.intent !== 'task') {
      const quota = await aiQuotaService.consumeQuota(req.user.id)
      const base = { source, intent: result.intent, quota }
      // Hỏi lịch thì CHỈ backend trả lời được: nó mới có database
      if (result.intent === 'ask') return answer({ ...base, reply: answerScheduleQuestion(text, context) })
      if (result.intent === 'done' || result.intent === 'delete') return answer({ ...base, target: result.target })
      if (result.intent === 'edit') {
        const change = await readChange(text, result)
        if (change) return answer({ ...base, target: result.target, change })
        // Không có mốc nào trong câu ⇒ HỎI LẠI, và nói cho web biết là đang chờ
        // trả lời, để lượt sau nó gửi kèm `awaiting` (xem ở trên).
        return answer({
          ...base,
          target: result.target,
          reply: 'Bạn muốn đổi việc đó sang lúc nào?',
          awaiting: { kind: 'edit', target: result.target },
        })
      }
      return answer({ ...base, reply: result.reply || OFF_TOPIC_REPLY })
    }

    // Ý là "ghi việc" nhưng không đọc ra việc nào → đưa câu gợi ý, đừng báo lỗi
    if (!result.tasks.length) return answer({ source, reply: result.reply || NO_TASK_REPLY })

    const quota = await aiQuotaService.consumeQuota(req.user.id)
    success(res, 200, 'Phân tích thành công', { ...result, source, quota })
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
  // Không còn `externalAi`: lớp hiểu ý chạy ngay trên máy chủ này nên không có
  // gì để xin phép. UI thấy thiếu trường thì tự ẩn ô đồng ý (mặc định false).
  success(res, 200, 'Thao tác thành công', quota)
}

export default { analyzeTasks, checkSchedule, getQuota }