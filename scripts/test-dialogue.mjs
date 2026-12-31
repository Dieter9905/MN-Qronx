import { QUESTION, nextQuestion, applyAnswer, pendingCount } from '../src/lib/taskDialogue.js'

let failed = 0
const check = (name, cond, detail = '') => {
  if (cond) console.log('  ✓ ' + name)
  else { console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); failed++ }
}
const NOW = new Date('2026-12-31T09:00:00+07:00')
const iso = (h, m = 0, day = 1) => new Date(2027, 0, day, h, m).toISOString()

console.log('1. Thiếu giờ thì hỏi giờ trước')
let draft = {
  tasks: [{ title: 'Làm báo cáo', dueAt: iso(18), timeSource: 'default' }],
  conflicts: [], suggestions: [], restSuggestions: [],
}
let q = nextQuestion(draft, {}, NOW)
check('hỏi đúng loại TIME', q.type === QUESTION.TIME, q.type)
check('nhắc đúng tên việc', q.text.includes('Làm báo cáo'), q.text)
check('có nút giữ giờ mặc định', q.options.some((o) => o.label.includes('18:00')), JSON.stringify(q.options))

let r = applyAnswer(draft, q, { hour: 14 }, {})
check('chọn 14h thì dueAt đổi', new Date(r.draft.tasks[0].dueAt).getHours() === 14, r.draft.tasks[0].dueAt)
check('đánh dấu đã chốt giờ', r.draft.tasks[0].timeSource === 'clock')
check('không hỏi lại câu đó', nextQuestion(r.draft, r.answered, NOW).type === QUESTION.CONFIRM)

console.log('2. Việc đã nói giờ thì KHÔNG hỏi')
draft = { tasks: [{ title: 'Họp team', dueAt: iso(9), timeSource: 'clock' }], conflicts: [], suggestions: [] }
check('nhảy thẳng tới chốt', nextQuestion(draft, {}, NOW).type === QUESTION.CONFIRM)

console.log('3. Đụng lịch thì hỏi cách dời, kèm đúng các đề xuất của việc đó')
draft = {
  tasks: [{ title: 'Họp team', dueAt: iso(9), timeSource: 'clock' },
          { title: 'Tập gym', dueAt: iso(18), timeSource: 'clock' }],
  conflicts: [{ taskIndex: 0, overlapMinutes: 45, severity: 'high',
                with: { title: 'Giải tích 2', kind: 'class', startAt: iso(8), endAt: iso(9, 45) } }],
  suggestions: [{ taskIndex: 0, kind: 'shift_later', dueAt: iso(9, 55), label: 'Dời sang 09:55 ngày mai' },
                { taskIndex: 1, kind: 'shift_later', dueAt: iso(19), label: 'Dời sang 19:00' }],
  restSuggestions: [],
}
q = nextQuestion(draft, {}, NOW)
check('hỏi đúng loại CONFLICT', q.type === QUESTION.CONFLICT, q.type)
check('nói rõ đụng tiết học nào và bao nhiêu phút',
  q.text.includes('Giải tích 2') && q.text.includes('45 phút'), q.text)
check('chỉ đưa đề xuất của việc đang hỏi',
  q.options.length === 2 && q.options[0].label === 'Dời sang 09:55 ngày mai', JSON.stringify(q.options))
r = applyAnswer(draft, q, { dueAt: iso(9, 55) }, {})
check('nhận đề xuất thì giờ đổi theo', new Date(r.draft.tasks[0].dueAt).getHours() === 9 &&
  new Date(r.draft.tasks[0].dueAt).getMinutes() === 55)
check('xung đột của việc đó biến mất', r.draft.conflicts.length === 0)
check('"Giữ nguyên" vẫn xoá câu hỏi, không lặp vô hạn',
  applyAnswer(draft, q, { keep: true }, {}).draft.conflicts.length === 0)

console.log('4. Sửa giờ xong thì bỏ kết luận xung đột cũ (tính trên giờ cũ)')
draft = {
  tasks: [{ title: 'Làm báo cáo', dueAt: iso(18), timeSource: 'default' }],
  conflicts: [{ taskIndex: 0, overlapMinutes: 30, severity: 'high',
                with: { title: 'Ăn tối', kind: 'task', startAt: iso(18), endAt: iso(19) } }],
  suggestions: [{ taskIndex: 0, kind: 'shift_later', dueAt: iso(19, 10), label: 'Dời sang 19:10' }],
  restSuggestions: [],
}
q = nextQuestion(draft, {}, NOW)
check('vẫn hỏi GIỜ trước, không hỏi xung đột', q.type === QUESTION.TIME, q.type)
r = applyAnswer(draft, q, { hour: 9 }, {})
check('xung đột cũ bị bỏ đi', r.draft.conflicts.length === 0 && r.draft.suggestions.length === 0)
check('báo cho UI biết cần chấm lại lịch', r.draft.staleSince === 0)

console.log('5. Kể mệt → mời chèn khối nghỉ, hỏi sau cùng')
draft = {
  tasks: [{ title: 'Tiếp khách', dueAt: iso(11), timeSource: 'clock' }],
  conflicts: [], suggestions: [],
  restSuggestions: [{ title: 'Ngủ bù', startAt: iso(12, 30), endAt: iso(13, 30),
                      durationMin: 60, reason: 'trưa mệt quá' }],
}
q = nextQuestion(draft, {}, NOW)
check('hỏi loại REST', q.type === QUESTION.REST, q.type)
check('nhắc lại đúng lời người dùng', q.text.includes('trưa mệt quá'), q.text)
r = applyAnswer(draft, q, { add: true }, {})
check('bấm Thêm thì sinh việc nghỉ, ưu tiên LOW',
  r.draft.tasks.length === 2 && r.draft.tasks[1].title === 'Ngủ bù' && r.draft.tasks[1].priority === 'LOW')
check('bấm Bỏ qua thì không thêm gì',
  applyAnswer(draft, q, { skip: true }, {}).draft.tasks.length === 1)

console.log('6. Chốt tạo')
draft = { tasks: [{ title: 'Họp team', dueAt: iso(9), timeSource: 'clock' }], conflicts: [], suggestions: [] }
q = nextQuestion(draft, {}, NOW)
check('câu chốt nêu tên + giờ', q.text.includes('Họp team') && q.text.includes('09:00'), q.text)
check('bấm Tạo → done', applyAnswer(draft, q, { create: true }, {}).done === true)
check('bấm Huỷ → cancelled', applyAnswer(draft, q, { cancel: true }, {}).cancelled === true)

console.log('7. Đếm số câu còn phải hỏi')
draft = {
  tasks: [{ title: 'A', dueAt: iso(18), timeSource: 'default' },
          { title: 'B', dueAt: iso(9), timeSource: 'clock' }],
  conflicts: [{ taskIndex: 1, overlapMinutes: 20, severity: 'medium',
                with: { title: 'X', kind: 'task', startAt: iso(9), endAt: iso(9, 30) } }],
  suggestions: [], restSuggestions: [],
}
check('đếm đúng 2 câu (1 giờ + 1 xung đột)', pendingCount(draft, {}, NOW) === 2, String(pendingCount(draft, {}, NOW)))

console.log('9. Model đề xuất tách: hỏi trước, bấm mới tách')
draft = {
  tasks: [{ title: 'Đi ăn đi chơi', dueAt: iso(18), timeSource: 'default' }],
  splitSuggestion: [{ title: 'Đi ăn', dueAt: iso(19), timeSource: 'clock' },
                    { title: 'Đi chơi', dueAt: iso(21), timeSource: 'clock' }],
  conflicts: [], suggestions: [], restSuggestions: [],
}
q = nextQuestion(draft, {}, NOW)
check('hỏi tách trước khi hỏi giờ', q.type === QUESTION.SPLIT, q.type)
r = applyAnswer(draft, q, { split: true }, {})
check('bấm Tách thì thành 2 việc', r.draft.tasks.length === 2)
check('không hỏi tách lần nữa', nextQuestion(r.draft, r.answered, NOW).type === QUESTION.CONFIRM)
r = applyAnswer(draft, q, { keep: true }, {})
check('giữ nguyên thì hỏi giờ như thường',
  r.draft.tasks.length === 1 && nextQuestion(r.draft, r.answered, NOW).type === QUESTION.TIME)

console.log('10. Đang tối thì không mời giờ đã qua')
const EVE = new Date(2026, 11, 31, 20, 0)
q = nextQuestion({
  tasks: [{ title: 'Đi chơi', dueAt: new Date(2026, 11, 31, 22, 0).toISOString(), timeSource: 'default' }],
}, {}, EVE)
check('chỉ còn 21h, 22h và giờ gợi ý',
  q.options.map((o) => o.label).join('|') === '21h tối|22h tối|Để 22:00', JSON.stringify(q.options))

console.log('8. Không có việc nào thì không hỏi gì')
check('trả null', nextQuestion({ tasks: [] }, {}, NOW) === null)

console.log()
if (failed) { console.log(`❌ ${failed} kiểm tra KHÔNG đạt`); process.exit(1) }
console.log('✅ Tất cả kiểm tra hội thoại theo khe trống đều đạt')
