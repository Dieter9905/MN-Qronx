import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import config from '../src/config/index.js'
import { analyzeTasks } from '../src/services/aiService.js'
import { durationFromDescription } from '../src/services/aiScheduleContextService.js'

const parseTasks = async (text) => (await analyzeTasks(text)).tasks

/**
 * Backend chỉ là proxy mỏng tới AI tự host (xem thư mục ai/):
 * POST {AI_INFER_URL}/parse {text} → {tasks} rồi sanitize theo đúng cấu trúc form
 * tạo việc. Test ở đây giả lập fetch nên KHÔNG cần service AI chạy, không tốn mạng.
 */

const ORIGINAL_URL = config.ai.inferUrl
const ORIGINAL_KEY = config.ai.apiKey

/** Phản hồi giả của POST /parse */
const okResponse = (tasks) => ({
  ok: true,
  status: 200,
  json: async () => ({ tasks, model: 'test' }),
})

const errorResponse = (status, body = 'lỗi') => ({
  ok: false,
  status,
  text: async () => body,
})

const baseTask = (over = {}) => ({
  title: 'Họp team',
  description: '',
  dueAt: '2099-12-31T20:00:00.000+07:00',
  priority: 'HIGH',
  repeatType: 'NONE',
  repeatDays: [],
  reminders: [],
  categoryName: 'Công việc',
  ...over,
})

beforeEach(() => {
  config.ai.inferUrl = 'http://ai.test'
  config.ai.apiKey = ''
})

afterEach(() => {
  vi.unstubAllGlobals()
  config.ai.inferUrl = ORIGINAL_URL
  config.ai.apiKey = ORIGINAL_KEY
})

describe('khung giờ', () => {
  it('giữ durationMin và đọc lại được từ mô tả việc đã lưu', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => okResponse([baseTask({ durationMin: 240 })])))
    expect((await parseTasks('làm việc từ 5h đến 9h'))[0].durationMin).toBe(240)
    expect(durationFromDescription('Khung giờ: 05:00 – 09:00')).toBe(240)
    expect(durationFromDescription('Khung giờ: 22:00 – 06:00')).toBe(480)
    expect(durationFromDescription('ghi chú thường')).toBeNull()
  })
})

describe('analyzeTasks — gọi dịch vụ phân tích', () => {
  it('gửi đúng URL, method POST và cắt văn bản ở 2000 ký tự', async () => {
    const fetchMock = vi.fn(async () => okResponse([baseTask()]))
    vi.stubGlobal('fetch', fetchMock)

    await parseTasks('x'.repeat(5000))

    const [url, opts] = fetchMock.mock.calls[0]
    expect(url).toBe('http://ai.test/analyze')
    expect(opts.method).toBe('POST')
    expect(opts.headers['Content-Type']).toBe('application/json')
    expect(JSON.parse(opts.body).text).toHaveLength(2000)
  })

  it('ghép URL không bị "//analyze" (config đã bỏ dấu "/" cuối của AI_INFER_URL)', async () => {
    const fetchMock = vi.fn(async () => okResponse([baseTask()]))
    vi.stubGlobal('fetch', fetchMock)

    await parseTasks('họp team 14h')
    const url = fetchMock.mock.calls[0][0]
    expect(url.endsWith('/analyze')).toBe(true)
    expect(url).not.toMatch(/\/\/analyze$/)
  })

  it('gửi Authorization khi có AI_API_KEY', async () => {
    config.ai.apiKey = 'secret'
    const fetchMock = vi.fn(async () => okResponse([baseTask()]))
    vi.stubGlobal('fetch', fetchMock)

    await parseTasks('họp team 14h')
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer secret')
  })
})

describe('parseTasks — làm sạch dữ liệu AI trả về', () => {
  it('loại việc thiếu tiêu đề, đổi giá trị lạ về mặc định', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        okResponse([
          { title: '   ' },
          null,
          baseTask({ title: '  Đọc sách  ', priority: 'KHẨN', repeatType: 'HẰNG NGÀY', dueAt: 'không-phải-ngày' }),
        ])
      )
    )

    const tasks = await parseTasks('đọc sách')
    expect(tasks).toHaveLength(1)
    expect(tasks[0]).toMatchObject({ title: 'Đọc sách', priority: 'MEDIUM', repeatType: 'NONE', dueAt: null })
  })

  it('repeatType WEEKLY: chỉ nhận repeatDays 1–7, sắp xếp và bỏ trùng; rỗng → NONE', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        okResponse([
          baseTask({ repeatType: 'WEEKLY', repeatDays: [3, 1, 3, 9, 0, '2'] }),
          baseTask({ title: 'Việc sai', repeatType: 'WEEKLY', repeatDays: [] }),
        ])
      )
    )

    const [a, b] = await parseTasks('việc lặp tuần')
    expect(a.repeatType).toBe('WEEKLY')
    expect(a.repeatDays).toEqual([1, 2, 3])
    expect(b.repeatType).toBe('NONE')
  })

  it('nhắc nhở: bỏ mốc SAU thời hạn, tối đa 5 mốc', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        okResponse([
          baseTask({
            dueAt: '2099-12-31T20:00:00.000+07:00',
            reminders: [
              { remindAt: '2099-12-31T19:50:00.000+07:00' }, // trước hạn → giữ
              { remindAt: '2099-12-31T21:00:00.000+07:00' }, // SAU hạn → bỏ
              { remindAt: 'không-hợp-lệ' }, // bỏ
              { remindAt: '2099-12-31T19:40:00.000+07:00' },
              { remindAt: '2099-12-31T19:30:00.000+07:00' },
              { remindAt: '2099-12-31T19:20:00.000+07:00' },
              { remindAt: '2099-12-31T19:10:00.000+07:00' },
              { remindAt: '2099-12-31T19:00:00.000+07:00' },
            ],
          }),
        ])
      )
    )

    const [t] = await parseTasks('việc có nhiều nhắc nhở')
    expect(t.reminders).toHaveLength(5)
    for (const r of t.reminders) {
      expect(new Date(r.remindAt) <= new Date(t.dueAt)).toBe(true)
    }
  })

  it('giới hạn 20 công việc mỗi lần', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => okResponse(Array.from({ length: 25 }, (_, i) => baseTask({ title: `Việc ${i}` }))))
    )

    const tasks = await parseTasks('nhiều việc')
    expect(tasks).toHaveLength(20)
    expect(tasks[0].title).toBe('Việc 0')
  })
})

describe('parseTasks — báo lỗi rõ ràng cho app', () => {
  it('không kết nối được service → AI_NETWORK (kèm tên biến cần sửa)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('ECONNREFUSED')
      })
    )

    await expect(parseTasks('họp team')).rejects.toMatchObject({
      code: 'AI_NETWORK',
      message: expect.stringContaining('AI_INFER_URL'),
    })
  })

  it('service treo quá lâu → AI_TIMEOUT', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const err = new Error('The operation was aborted')
        err.name = 'AbortError'
        throw err
      })
    )

    await expect(parseTasks('họp team')).rejects.toMatchObject({
      code: 'AI_TIMEOUT',
      message: expect.stringContaining('quá chậm'),
    })
  })

  it('service trả HTTP lỗi → AI_HTTP kèm mã và đoạn chi tiết', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => errorResponse(500, 'model đang nạp')))

    await expect(parseTasks('họp team')).rejects.toMatchObject({
      code: 'AI_HTTP',
      message: expect.stringContaining('500'),
      detail: 'model đang nạp',
    })
  })

  it('trả về JSON hỏng → AI_BAD_RESPONSE', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => {
          throw new SyntaxError('Unexpected token')
        },
      }))
    )

    await expect(parseTasks('họp team')).rejects.toMatchObject({ code: 'AI_BAD_RESPONSE' })
  })

  it('không nhận diện được việc nào → AI_EMPTY', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => okResponse([])))

    await expect(parseTasks('   ')).rejects.toMatchObject({ code: 'AI_EMPTY' })
  })

  it('AI trả về toàn việc không hợp lệ → AI_EMPTY (không trả mảng rỗng im lặng)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => okResponse([{ title: '' }, null])))

    await expect(parseTasks('...')).rejects.toMatchObject({ code: 'AI_EMPTY' })
  })
})

// ─── Lớp 2: chấm lịch (POST /analyze) ────────────────────────────────
const analyzeResponse = (over = {}) => ({
  ok: true,
  status: 200,
  json: async () => ({
    tasks: [baseTask()],
    model: 'test',
    conflicts: [],
    suggestions: [],
    analysis: { summary: 'ok', dayLoad: [] },
    ...over,
  }),
})

const future = (hours) => new Date(Date.now() + hours * 3600000).toISOString()

describe('analyzeTasks — phân tích kèm xung đột lịch', () => {
  it('gọi /analyze và gửi kèm lịch bận lấy từ DB', async () => {
    const fetchMock = vi.fn(async () => analyzeResponse())
    vi.stubGlobal('fetch', fetchMock)

    await analyzeTasks('họp team 9h mai', {
      busy: [{ title: 'Tiết học', startAt: future(20), endAt: future(22), kind: 'class' }],
      existing: [{ id: 3, title: 'Đọc sách', dueAt: future(30) }],
    })

    const [url, opts] = fetchMock.mock.calls[0]
    expect(url).toBe('http://ai.test/analyze')
    const body = JSON.parse(opts.body)
    expect(body.busy).toHaveLength(1)
    expect(body.existing[0].id).toBe(3)
    expect(body.now).toBeTruthy()
  })

  it('giữ lại xung đột hợp lệ và chuẩn hoá mức độ', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => analyzeResponse({
      conflicts: [{
        taskIndex: 0, overlapMinutes: 45.4, severity: 'high',
        with: {
          title: 'Công nghệ phần mềm', kind: 'class',
          startAt: future(20), endAt: future(22),
          durationMin: 105, durationSource: 'given', id: 9,
        },
      }],
    })))

    const res = await analyzeTasks('họp team 9h mai')
    expect(res.conflicts).toHaveLength(1)
    expect(res.conflicts[0].overlapMinutes).toBe(45)
    expect(res.conflicts[0].with.kind).toBe('class')
    expect(res.conflicts[0].with.id).toBe(9)
  })

  it('bỏ xung đột thiếu mốc giờ và loại lịch lạ thì quy về "busy"', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => analyzeResponse({
      conflicts: [
        { taskIndex: 0, with: { title: 'Không có giờ' } },
        {
          taskIndex: 0, overlapMinutes: 10, severity: 'lạ',
          with: { title: 'X', kind: 'hacker', startAt: future(5), endAt: future(6) },
        },
      ],
    })))

    const res = await analyzeTasks('họp team')
    expect(res.conflicts).toHaveLength(1)
    expect(res.conflicts[0].with.kind).toBe('busy')
    expect(res.conflicts[0].severity).toBe('medium')
  })

  it('bỏ đề xuất rơi vào quá khứ hoặc trỏ sai việc (bấm vào sẽ ăn lỗi 400)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => analyzeResponse({
      suggestions: [
        { taskIndex: 0, kind: 'shift_later', dueAt: future(3), label: 'Dời sang 10:00', shiftMinutes: 60 },
        { taskIndex: 0, kind: 'shift_later', dueAt: '2020-01-01T09:00:00.000Z', label: 'Quá khứ' },
        { taskIndex: 5, kind: 'shift_later', dueAt: future(4), label: 'Việc không tồn tại' },
        { taskIndex: 0, kind: 'teleport', dueAt: future(4), label: 'Kiểu lạ' },
      ],
    })))

    const res = await analyzeTasks('họp team')
    expect(res.suggestions).toHaveLength(1)
    expect(res.suggestions[0].kind).toBe('shift_later')
  })

  it('AI không trả việc nào → báo AI_EMPTY như parse-tasks', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => analyzeResponse({ tasks: [] })))
    await expect(analyzeTasks('abc')).rejects.toMatchObject({ code: 'AI_EMPTY' })
  })

  it('giữ ràng buộc trạng thái hợp lệ, bỏ loại lạ', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => analyzeResponse({
      constraints: [
        { kind: 'low_energy', when: 'trua', hard: false,
          startAt: future(20), endAt: future(22), source: 'trưa mệt quá' },
        { kind: 'quá-vui', when: 'trua', startAt: future(20), endAt: future(22) },
        { kind: 'sick', when: 'xyz', startAt: 'hỏng', endAt: future(22) },
      ],
    })))

    const res = await analyzeTasks('mai tiếp khách mà trưa mệt quá')
    expect(res.constraints).toHaveLength(1)
    expect(res.constraints[0].kind).toBe('low_energy')
    expect(res.constraints[0].hard).toBe(false)
  })

  it('bỏ lời mời nghỉ rơi vào quá khứ (bấm Thêm sẽ ăn lỗi 400)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => analyzeResponse({
      restSuggestions: [
        { title: 'Ngủ bù', startAt: future(5), endAt: future(6), durationMin: 60,
          reason: 'trưa mệt quá', label: 'Chèn “Ngủ bù” 12:00–13:00' },
        { title: 'Ngủ bù', startAt: '2020-01-01T12:00:00.000Z', endAt: '2020-01-01T13:00:00.000Z' },
      ],
    })))

    const res = await analyzeTasks('trưa mệt quá')
    expect(res.restSuggestions).toHaveLength(1)
    expect(res.restSuggestions[0].title).toBe('Ngủ bù')
  })

  it('đề xuất tách chỉ giữ khi nhiều việc hơn kết quả chính', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => analyzeResponse({
      splitSuggestion: [baseTask({ title: 'Đi ăn' }), baseTask({ title: 'Đi chơi' })],
    })))
    expect((await analyzeTasks('đi ăn đi chơi')).splitSuggestion.map((t) => t.title))
      .toEqual(['Đi ăn', 'Đi chơi'])

    vi.stubGlobal('fetch', vi.fn(async () => analyzeResponse({ splitSuggestion: [baseTask()] })))
    expect((await analyzeTasks('họp team')).splitSuggestion).toEqual([])
  })

  it('phần phân tích hỏng/thiếu thì vẫn trả được danh sách việc', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true, status: 200,
      json: async () => ({ tasks: [baseTask()], analysisError: 'lỗi lớp 2' }),
    })))

    const res = await analyzeTasks('họp team')
    expect(res.tasks).toHaveLength(1)
    expect(res.conflicts).toEqual([])
    expect(res.analysis.summary).toBe('')
  })
})
