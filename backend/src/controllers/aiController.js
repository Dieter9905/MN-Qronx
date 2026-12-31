import * as aiService from '../services/aiService.js'
import * as aiQuotaService from '../services/aiQuotaService.js'
import * as gemini from '../services/geminiService.js'
import { buildScheduleContext } from '../services/aiScheduleContextService.js'
import ApiError from '../utils/ApiError.js'
import { success } from '../dto/response/apiResponse.js'

// Lỗi của dịch vụ AI riêng (self-hosted) → HTTP status đúng bản chất.
// Trước đây mọi lỗi rơi vào errorHandler và thành 500 "Lỗi hệ thống", không cho
// biết AI chưa deploy / sai URL / quá tải — rất khó lần khi kiểm thử.
const AI_ERROR_STATUS = {
  AI_NETWORK: 503,
  AI_TIMEOUT: 504,
  AI_HTTP: 502,
  AI_BAD_RESPONSE: 502,
  AI_EMPTY: 422,
}

/**
 * POST /api/v1/ai/parse-tasks
 * Gửi đoạn văn tự nhiên tới AI riêng (AI_INFER_URL) → danh sách công việc (đã sanitize).
 *
 * Mọi gói đều dùng được, giới hạn số lượt mỗi ngày theo gói (xem aiQuotaService).
 * Lượt chỉ bị trừ KHI AI trả kết quả thành công, nên lỗi mạng không làm người
 * dùng mất lượt.
 */
export async function parseTasks(req, res, next) {
  try {
    const text = req.body?.text
    if (!text || !String(text).trim()) {
      throw ApiError.badRequest('Vui lòng nhập nội dung công việc')
    }

    await aiQuotaService.assertQuota(req.user.id)

    const tasks = await aiService.parseTasks(String(text))
    const quota = await aiQuotaService.consumeQuota(req.user.id)
    success(res, 200, 'Phân tích thành công', { tasks, quota })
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
 * POST /api/v1/ai/analyze
 * Như parse-tasks nhưng CHẤM thêm vào lịch thật của người dùng: trả kèm chỗ
 * đụng giờ (tiết học, sự kiện lịch ngoài, việc đã có) và các cách dời giờ.
 *
 * Ngữ cảnh lịch lấy từ DB ở đây chứ không phải client gửi lên: client gửi thì
 * vừa tốn băng thông vừa tin được người dùng sửa payload. AI riêng không có DB
 * nên bắt buộc backend phải gom hộ.
 */
export async function analyzeTasks(req, res, next) {
  try {
    const text = req.body?.text
    if (!text || !String(text).trim()) {
      throw ApiError.badRequest('Vui lòng nhập nội dung công việc')
    }

    // Chào hỏi, cảm ơn… trả lời tại chỗ: không tốn lượt, không gọi model nào
    const canned = gemini.localReply(text)
    if (canned) return success(res, 200, 'Thao tác thành công', { tasks: [], reply: canned })

    await aiQuotaService.assertQuota(req.user.id)

    const context = await buildScheduleContext(req.user.id)
    let result = null
    let ruleError = null
    try {
      result = await aiService.analyzeTasks(String(text), context)
    } catch (err) {
      if (err.code !== 'AI_EMPTY') throw err
      ruleError = err
    }

    // Câu chỉ rời máy chủ khi người dùng ĐÃ BẬT (allowExternal) và luật chưa đủ
    if (req.body?.allowExternal === true && gemini.isEnabled() && gemini.needsAi(String(text), result?.tasks)) {
      const u = await gemini.understand(String(text))
      if (u && u.kind !== 'task') {
        const quota = await aiQuotaService.consumeQuota(req.user.id)
        const reply = u.kind === 'chat' && u.reply ? u.reply : gemini.OFF_TOPIC_REPLY
        return success(res, 200, 'Thao tác thành công', { tasks: [], reply, quota })
      }
      if (u && result && u.titles.length > result.tasks.length) {
        result = await aiService.analyzeTasks(String(text), { ...context, titles: u.titles })
      }
    }
    if (!result) throw ruleError

    const quota = await aiQuotaService.consumeQuota(req.user.id)
    success(res, 200, 'Phân tích thành công', { ...result, quota })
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
  success(res, 200, 'Thao tác thành công', { ...quota, externalAi: gemini.isEnabled() })
}

export default { parseTasks, analyzeTasks, checkSchedule, getQuota }