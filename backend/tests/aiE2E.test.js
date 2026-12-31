import { describe, it, expect, beforeAll, afterAll } from 'vitest'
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

  it('chặn khi chưa đăng nhập hoặc thiếu dữ liệu', async () => {
    expect((await api('POST', '/ai/check', { body: { tasks: [] } })).status).toBe(401)
    expect((await api('POST', '/ai/check', { token, body: { tasks: [] } })).status).toBe(400)
    expect((await api('POST', '/ai/analyze', { token, body: { text: '  ' } })).status).toBe(400)
  })
})
