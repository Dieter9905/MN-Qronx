import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { startServer, stopServer, api, register, login, prisma } from './setup.js'
import config from '../src/config/index.js'

/**
 * Đầu-cuối THẬT: DB → backend → AI riêng (không mock fetch). Cần AI service
 * đang chạy nên mặc định bị bỏ qua:
 *
 *   (cd ../ai && uvicorn serve:app --port 8123) &
 *   AI_E2E_URL=http://127.0.0.1:8123 npx vitest run tests/aiE2E.test.js
 *
 * Bộ này đo ĐƯỜNG DÂY (DB ↔ backend ↔ AI riêng) và chạy được dù Ollama có bật
 * hay không: ca nào cần hành vi chỉ-luật thì tự gửi `useAi: false`.
 * Bản thân lớp hiểu ý câu có hai bộ riêng trong `ai/`:
 *   · `python test_llm.py`       — Ollama giả, tất định, chạy được trên CI
 *   · `python test_llm_live.py`  — chấm điểm Qwen THẬT (cần Ollama + model)
 */
const AI_URL = process.env.AI_E2E_URL

// Ngày mai theo lịch VN, không phụ thuộc múi giờ máy chạy test
const tomorrow = () => new Date(Date.now() + 7 * 3600000 + 86400000)
const tomorrowIso = () => tomorrow().toISOString().slice(0, 10)
const vn = (hhmm) => new Date(`${tomorrowIso()}T${hhmm}:00+07:00`)
const vnClock = (iso) => new Date(new Date(iso).getTime() + 7 * 3600000).toISOString().slice(11, 16)

describe.skipIf(!AI_URL)('AI đầu-cuối: DB → backend → AI riêng', () => {
  let token
  let workspaceId
  const originalUrl = config.ai.inferUrl

  beforeAll(async () => {
    config.ai.inferUrl = AI_URL
    await startServer()
    const email = `ai_e2e_${Date.now()}@example.com`
    await register(email, 'Test@1234', 'AI E2E')
    token = (await login(email, 'Test@1234')).data.data.accessToken
    const { userId } = await prisma.user.findUnique({ where: { email }, select: { userId: true } })

    await prisma.user.update({ where: { userId }, data: { plan: 'PRO', planExpiresAt: null } }) // đủ lượt
    await prisma.task.create({ data: { userId, title: 'Gửi email báo giá', dueAt: vn('20:00') } })

    const ws = await prisma.workspace.create({
      data: { type: 'STUDENT', name: 'Lớp E2E', ownerId: userId,
              members: { create: { userId, role: 'OWNER' } } },
    })
    workspaceId = ws.workspaceId
    const weekDay = tomorrow().getUTCDay() === 0 ? 7 : tomorrow().getUTCDay()
    await prisma.schoolLink.create({
      data: { workspaceId, name: 'Trường E2E',
              slots: { create: { title: 'Công nghệ phần mềm', weekDay,
                                 startTime: '07:00', endTime: '09:00' } } },
    })
  }, 30000)

  afterAll(async () => {
    config.ai.inferUrl = originalUrl
    if (workspaceId) await prisma.workspace.delete({ where: { workspaceId } }) // cascade TKB
    await stopServer()
  })

  let analyzed

  it('/ai/analyze thấy đúng tiết học (giờ VN) và việc đã có trong DB', async () => {
    const res = await api('POST', '/ai/analyze', {
      token, body: { text: 'mai 8h họp team. mai 8h tối đọc sách. trưa mai mệt quá' },
    })
    expect(res.status).toBe(200)
    analyzed = res.data.data
    expect(analyzed.tasks.map((t) => t.title)).toEqual(['Họp team', 'Đọc sách'])
    expect(analyzed.tasks[0].timeSource).toBe('clock')

    const withKind = (k) => analyzed.conflicts.find((c) => c.with.kind === k)
    expect(withKind('class').with.title).toBe('Công nghệ phần mềm')
    expect(vnClock(withKind('class').with.startAt)).toBe('07:00')
    expect(withKind('task').with.title).toBe('Gửi email báo giá')
    expect(analyzed.constraints.map((c) => c.kind)).toContain('low_energy')
    expect(analyzed.suggestions.length).toBeGreaterThan(0)
    for (const s of analyzed.suggestions) expect(new Date(s.dueAt) > new Date()).toBe(true)
  })

  it('bấm một đề xuất rồi /ai/check: việc đó hết đụng', async () => {
    const sug = analyzed.suggestions.find((s) => s.taskIndex === 0 && s.kind === 'shift_later')
    const tasks = analyzed.tasks.map((t, i) => ({ title: t.title, dueAt: i === 0 ? sug.dueAt : t.dueAt }))
    const res = await api('POST', '/ai/check', {
      token, body: { tasks, constraints: analyzed.constraints },
    })
    expect(res.status).toBe(200)
    expect(res.data.data.conflicts.filter((c) => c.taskIndex === 0)).toEqual([])
  })

  it('/ai/check: đổi giờ vào đúng tiết học thì báo đụng lại', async () => {
    const res = await api('POST', '/ai/check', {
      token, body: { tasks: [{ title: 'Làm báo cáo', dueAt: vn('07:30').toISOString() }] },
    })
    expect(res.data.data.conflicts[0].with.title).toBe('Công nghệ phần mềm')
  })

  const say = async (body) => (await api('POST', '/ai/analyze', { token, body })).data.data

  it('chào hỏi: trả lời tại chỗ, không tốn lượt, không gọi AI riêng', async () => {
    const url = config.ai.inferUrl
    config.ai.inferUrl = 'http://127.0.0.1:1' // AI riêng "sập": vẫn phải trả lời
    try {
      const d = await say({ text: 'chào bạn' })
      expect(d).toMatchObject({ tasks: [], intent: 'chat' })
      expect(d.reply).toBeTruthy()
    } finally {
      config.ai.inferUrl = url
    }
  })

  it('hỏi lịch: trả lời từ DB, không tạo việc', async () => {
    const d = await say({ text: 'mai tôi có việc gì?' })
    expect(d.tasks).toEqual([])
    expect(d.intent).toBe('ask')
    expect(d.reply).toContain('Gửi email báo giá')
    expect(d.reply).toContain('Công nghệ phần mềm')
  })

  it('useAi:false → chỉ parser luật, không đụng tới model', async () => {
    const d = await say({ text: 'mai 7h tập gym gọi điện cho khách hàng', useAi: false })
    expect(d.source).toBe('rules')
    expect(d.model).toContain('-rulebased')
    expect(d.tasks.length).toBeGreaterThanOrEqual(1)
  })

  it('đang soạn việc: “đổi sang 10h” là sửa, không sinh việc mới', async () => {
    const d = await say({ text: 'đổi sang 10h sáng mai', draft: ['Họp team'] })
    expect(d.tasks).toEqual([])
    expect(d.intent).toBe('edit')
    expect(vnClock(d.change.dueAt)).toBe('10:00')
    const r = await say({ text: 'nhắc trước 30 phút', draft: ['Họp team'] })
    expect(r.change.reminderOffsets).toEqual([-30])
  })

  // useAi:false ⇒ ép đường CHỈ-LUẬT, nên ca này cho kết quả như nhau dù Ollama
  // có đang chạy hay không. Đừng bỏ cờ đó: có model thì model phân loại câu và
  // `confirm` không còn xuất hiện.
  it('nhớ câu hỏi đang treo: câu sau là CÂU TRẢ LỜI, không phải việc mới', async () => {
    // Trợ lý hỏi "đổi sang lúc nào?" rồi người dùng đáp "sang ngày mai đi".
    // Thiếu `awaiting` thì câu đáp tới như câu mới và bị ghi thành một việc —
    // đúng lỗi người dùng chụp màn hình gửi về (việc tên "Đi", 08:00 SA).
    const d = await say({ text: 'sang ngày mai đi', awaiting: { kind: 'edit', target: 'Họp team' } })
    expect(d.tasks).toEqual([])
    expect(d.intent).toBe('edit')
    expect(d.target).toBe('Họp team')
    // Chỉ nói NGÀY, không nói giờ ⇒ web đổi ngày và giữ nguyên giờ cũ
    expect(d.change.hasDate).toBe(true)
    expect(d.change.hasTime).toBe(false)
    expect(d.change.dueAt).toBeTruthy()
  })

  it('chỉ nói giờ thì hasTime, không có hasDate', async () => {
    const d = await say({ text: 'đổi sang 10h', awaiting: { kind: 'edit', target: 'Họp team' } })
    expect(d.intent).toBe('edit')
    expect(vnClock(d.change.dueAt)).toBe('10:00')
    expect(d.change.hasTime).toBe(true)
    expect(d.change.hasDate).toBe(false)
  })

  it('đang treo câu hỏi nhưng người dùng đổi chuyện: không ép thành câu trả lời', async () => {
    const d = await say({ text: 'chào bạn', awaiting: { kind: 'edit', target: 'Họp team' } })
    expect(d.intent).toBe('chat')
    expect(d.change).toBeUndefined()
  })

  it('chỉ có luật: câu hỏi không thành việc; câu mơ hồ thì hỏi lại', async () => {
    const q = await say({ text: 'thủ đô nước Pháp là gì', useAi: false })
    expect(q.tasks).toEqual([])
    expect(q.reply).toBeTruthy()
    const vague = await say({ text: 'con mèo nhà tôi', useAi: false })
    expect(vague.confirm).toBeTruthy()
    expect(vague.source).toBe('rules')
  })

  it('kể nhiều việc rồi nhờ chia giờ: vẫn ra việc, không thành câu hỏi', async () => {
    const d = await say({
      text: 'mai 9h đi đón bạn mà còn phải nộp báo cáo rồi 11h họp nhóm chia thời gian sao cho hợp lý để tôi làm',
    })
    expect(d.tasks.length).toBeGreaterThanOrEqual(2)
  })

  it('/ai/quota không còn quảng cáo AI thuê ngoài', async () => {
    const res = await api('GET', '/ai/quota', { token })
    expect(res.status).toBe(200)
    expect(res.data.data).not.toHaveProperty('externalAi')
  })

  it('chặn khi chưa đăng nhập hoặc thiếu dữ liệu', async () => {
    expect((await api('POST', '/ai/check', { body: { tasks: [] } })).status).toBe(401)
    expect((await api('POST', '/ai/check', { token, body: { tasks: [] } })).status).toBe(400)
    expect((await api('POST', '/ai/analyze', { token, body: { text: '  ' } })).status).toBe(400)
  })
})
