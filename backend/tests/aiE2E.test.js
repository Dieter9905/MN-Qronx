import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import * as groq from '../src/services/groqService.js'
import { startServer, stopServer, api, register, login, prisma } from './setup.js'
import config from '../src/config/index.js'

/**
 * Đầu-cuối THẬT: DB → backend → AI riêng (không mock fetch). Cần AI service
 * đang chạy nên mặc định bị bỏ qua:
 *
 *   (cd ../ai && uvicorn serve:app --port 8123) &
 *   AI_E2E_URL=http://127.0.0.1:8123 npx vitest run tests/aiE2E.test.js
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

  // Groq giả: fetch tiêm riêng cho service, không đụng fetch của test
  const useAi = (body) => {
    const create = vi.fn(async () => ({
      ok: true,
      json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(body) } }] }),
    }))
    config.groq.apiKey = 'test-key'
    groq.setFetch(create)
    return create
  }

  it('Groq: chưa cho phép thì không câu nào rời máy chủ', async () => {
    const create = useAi({ kind: 'off_topic', titles: [], reply: '' })
    const res = await api('POST', '/ai/analyze', { token, body: { text: 'thủ đô nước Pháp là gì' } })
    expect(res.status).toBe(200)
    expect(create).not.toHaveBeenCalled()
  })

  it('Groq: câu ngoài lề bị từ chối bằng câu viết sẵn, không tạo việc', async () => {
    useAi({ kind: 'off_topic', titles: [], reply: 'Paris' })
    const res = await api('POST', '/ai/analyze', { token, body: { text: 'thủ đô nước Pháp là gì', allowExternal: true } })
    expect(res.data.data.tasks).toEqual([])
    expect(res.data.data.reply).toBe(groq.OFF_TOPIC_REPLY)
  })

  it('Groq: tên việc đề xuất thành gợi ý tách, giờ do luật đọc', async () => {
    useAi({ kind: 'task', titles: ['Đi ăn', 'Đi chơi'], reply: '' })
    const res = await api('POST', '/ai/analyze', { token, body: { text: 'mai đi ăn lúc 7h tối đi chơi với bạn', allowExternal: true } })
    const d = res.data.data
    expect(d.tasks).toHaveLength(1)
    expect(d.splitSuggestion.map((t) => t.title)).toEqual(['Đi ăn', 'Đi chơi với bạn'])
    expect(vnClock(d.splitSuggestion[0].dueAt)).toBe('19:00')
  })

  it('Groq: tên việc bịa ra thì bỏ; chào hỏi không gọi gì', async () => {
    const create = useAi({ kind: 'task', titles: ['Mua vàng', 'Bán nhà'], reply: '' })
    const res = await api('POST', '/ai/analyze', { token, body: { text: 'mai đi ăn lúc 7h tối đi chơi với bạn', allowExternal: true } })
    expect(res.data.data.splitSuggestion).toEqual([])
    const hi = await api('POST', '/ai/analyze', { token, body: { text: 'chào bạn', allowExternal: true } })
    expect(hi.data.data.reply).toBeTruthy()
    expect(create).toHaveBeenCalledTimes(1)
    config.groq.apiKey = ''
  })

  const say = async (body) => (await api('POST', '/ai/analyze', { token, body })).data.data

  it('hỏi lịch: trả lời từ DB, không tạo việc, không gọi Groq', async () => {
    const create = useAi({ kind: 'off_topic', titles: [], target: '', reply: '' })
    const d = await say({ text: 'mai tôi có việc gì?', allowExternal: true })
    expect(d.tasks).toEqual([])
    expect(d.reply).toContain('Gửi email báo giá')
    expect(d.reply).toContain('Công nghệ phần mềm')
    expect(create).not.toHaveBeenCalled()
  })

  it('đang soạn việc: “đổi sang 10h” là sửa, không sinh việc mới', async () => {
    const d = await say({ text: 'đổi sang 10h sáng mai', draft: ['Họp team'] })
    expect(d.tasks).toEqual([])
    expect(d.intent).toBe('edit')
    expect(vnClock(d.change.dueAt)).toBe('10:00')
    const r = await say({ text: 'nhắc trước 30 phút', draft: ['Họp team'] })
    expect(r.change.reminderOffsets).toEqual([-30])
  })

  it('không có AI: câu hỏi không thành việc; câu mơ hồ thì hỏi lại', async () => {
    const q = await say({ text: 'thủ đô nước Pháp là gì' })
    expect(q.tasks).toEqual([])
    expect(q.reply).toBeTruthy()
    const vague = await say({ text: 'con mèo nhà tôi' })
    expect(vague.confirm).toBeTruthy()
    expect(vague.source).toBe('rules')
  })

  it('Groq hiểu ý: hỏi lại khi chưa rõ, chuyển ý xoá cho web xác nhận', async () => {
    useAi({ kind: 'unclear', titles: [], target: '', reply: 'Bạn muốn tôi dời việc nào?' })
    const u = await say({ text: 'hôm nay chán quá chẳng muốn gì', allowExternal: true })
    expect(u).toMatchObject({ tasks: [], intent: 'unclear', source: 'ai', reply: 'Bạn muốn tôi dời việc nào?' })
    useAi({ kind: 'delete', titles: [], target: 'gửi email', reply: '' })
    const x = await say({ text: 'thôi khỏi gửi email nữa', allowExternal: true })
    expect(x).toMatchObject({ tasks: [], intent: 'delete', target: 'gửi email' })
    config.groq.apiKey = ''
  })

  it('kể nhiều việc rồi nhờ chia giờ: AI đoán “hỏi lịch” cũng vẫn ra việc', async () => {
    useAi({ kind: 'ask', titles: [], target: '', reply: '' })
    const d = await say({
      text: 'mai 9h đi đón bạn mà còn phải nộp báo cáo rồi 11h họp nhóm chia thời gian sao cho hợp lý để tôi làm',
      allowExternal: true,
    })
    expect(d.tasks.length).toBeGreaterThanOrEqual(2)
    config.groq.apiKey = ''
  })

  it('chặn khi chưa đăng nhập hoặc thiếu dữ liệu', async () => {
    expect((await api('POST', '/ai/check', { body: { tasks: [] } })).status).toBe(401)
    expect((await api('POST', '/ai/check', { token, body: { tasks: [] } })).status).toBe(400)
    expect((await api('POST', '/ai/analyze', { token, body: { text: '  ' } })).status).toBe(400)
  })
})
