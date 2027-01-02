// ─── Câu trả lời VIẾT SẴN của trợ lý — 0 lượt, 0 lần gọi mạng ───────────────
//
// Hai lý do giữ lớp này ở backend thay vì để hẳn cho ai/llm.py:
//   1. Chào hỏi, cảm ơn KHÔNG được tốn lượt AI và không được chờ mạng.
//   2. Dịch vụ phân tích (ai/serve.py) sập thì "chào bạn" vẫn phải có người trả
//      lời, không được ra lỗi 503.
//
// ai/llm.py có một bộ y hệt (`local_reply`) cho đường gọi thẳng vào /parse.
// Sửa bên này thì sửa luôn bên đó — hai bộ CỐ Ý trùng nhau, không phải bỏ sót.

export const OFF_TOPIC_REPLY =
  'Mình chỉ giúp tạo và sắp xếp công việc, lịch nhắc thôi. Bạn gõ việc cần làm nhé, vd: “Mai 9h họp nhóm”.'

export const HELP_REPLY =
  'Bạn cứ gõ việc cần làm kèm giờ, vd: “Mai 7h tập gym, 2h chiều họp team”. Mình tách việc, báo trùng lịch và đặt nhắc.'

export const NO_TASK_REPLY =
  'Mình chưa thấy việc nào trong câu này. Bạn gõ việc kèm giờ, vd: “Mai 9h họp nhóm”.'

const LOCAL = [
  [/^(xin )?(chào|chao|hello|hi|hey|alo)( bạn| ban| bot| ad| nha| nhé)?$/i, 'Chào bạn! Hôm nay bạn cần nhắc việc gì?'],
  [/^(cảm ơn|cám ơn|cam on|thanks|thank you|tks)( bạn| nhiều| nhé| nha)*$/i, 'Không có gì. Cần nhắc gì cứ gõ nhé!'],
  [/^(tạm biệt|bye|bai|ngủ ngon)( bạn| nhé| nha)*$/i, 'Tạm biệt, chúc bạn một ngày gọn gàng!'],
  [/^(bạn (là ai|làm được gì|giúp được gì)|hướng dẫn|cách dùng|help)$/i, HELP_REPLY],
]

/** Câu xã giao → câu trả lời viết sẵn; null nếu không phải câu xã giao. */
export function localReply(text) {
  const t = String(text || '').trim().replace(/[\s.!?~]+$/g, '')
  if (t.length > 40) return null
  return LOCAL.find(([rx]) => rx.test(t))?.[1] ?? null
}

export default { localReply, OFF_TOPIC_REPLY, HELP_REPLY, NO_TASK_REPLY }
