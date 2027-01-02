import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Brain, PaperPlaneTilt, Sparkle, Trash, Plus, CheckCircle } from '@phosphor-icons/react'
import { useToast } from './common/Toast'
import { createTask, getAllTasks, completeTask, deleteTask, rescheduleTask } from '../services/taskService'
import { TASK_COMMAND, detectTaskCommand, findTaskMatches, doneMessage, noMatchMessage, normalizeText } from '../lib/aiCommand'
import { loadChatMessages, saveChatMessages, clearChatMessages, lastMentionedFrom } from '../lib/chatHistory'
import { getCategories } from '../services/categoryService'
import { fetchAIAnalyze, fetchAICheck, suggestTaskBreakdown } from '../services/aiService'
import { QUESTION, nextQuestion, applyAnswer } from '../lib/taskDialogue'
import { PRIORITY, REPEAT_TYPE_LIST } from '../lib/constants'
import VoiceButton from './common/VoiceButton'

function toLocalInputValue(date) {
  if (!date) return ''
  const d = new Date(date)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const REMINDER_CHOICES = [
  { label: 'Đúng giờ', offset: 0 },
  { label: 'Trước 10p', offset: -10 },
  { label: 'Trước 30p', offset: -30 },
  { label: 'Trước 1h', offset: -60 },
]

const WELCOME_TEXT =
  'Chào bạn! Tôi ghi việc và xem lịch giúp bạn. Ví dụ: “Mai 7h tập gym, 2h chiều họp team”, “Mai tôi có việc gì?”, “đổi sang 10h”, “xóa việc Đi siêu thị”.'

const QUICK_REPLIES = [
  'Sáng 7h tập gym. Chiều 2h họp team. Tối 8h đọc sách',
  'Mai tôi có việc gì?',
  'Tuần này tôi có lịch gì?',
]

// Việc đang soạn mà câu nói tới: trùng nhiều chữ trong tên nhất, -1 = không rõ
function matchCard(hint, cards) {
  if (cards.length === 1) return 0
  const said = new Set(normalizeText(hint).split(' '))
  const scores = cards.map((c) => {
    const words = normalizeText(c.title).split(' ')
    return words.filter((w) => said.has(w)).length / words.length
  })
  const best = Math.max(...scores)
  return best >= 0.4 && scores.filter((x) => x === best).length === 1 ? scores.indexOf(best) : -1
}

function aiTaskToEditable(tk, categories) {
  let categoryId = tk.categoryId ? String(tk.categoryId) : ''
  if (!categoryId && tk.categoryName && categories.length) {
    const found = categories.find((c) => c.name.toLowerCase().includes(String(tk.categoryName).toLowerCase()))
    if (found) categoryId = String(found.id)
  }
  const dueLocal = tk.dueAt ? toLocalInputValue(tk.dueAt) : ''
  // reminders ISO -> offset phút so với dueAt (giữ đúng cấu trúc form: nhắc trước X)
  let offsets = []
  if (tk.dueAt && Array.isArray(tk.reminders)) {
    const due = new Date(tk.dueAt).getTime()
    offsets = tk.reminders
      .map((r) => Math.round((new Date(r.remindAt).getTime() - due) / 60000))
      .filter((n) => Number.isFinite(n) && n <= 0)
  }
  return {
    title: tk.title || '',
    description: tk.description || '',
    categoryId,
    priority: tk.priority || 'MEDIUM',
    dueAtLocal: dueLocal,
    repeatType: tk.repeatType || 'NONE',
    repeatDays: Array.isArray(tk.repeatDays) ? tk.repeatDays : [],
    reminderOffsets: [...new Set(offsets)].slice(0, 5),
    subtasks: [],
  }
}

function missingFields(t) {
  const miss = []
  if (!t.title?.trim()) miss.push('tiêu đề')
  if (!t.dueAtLocal) miss.push('thời hạn')
  return miss
}

export default function AiTaskChat({ onTasksCreated }) {
  const navigate = useNavigate()
  const toast = useToast()
  const [categories, setCategories] = useState([])
  // Hội thoại được khôi phục từ lần trước (lưu theo tài khoản) — F5 không mất
  const [messages, setMessages] = useState(() => loadChatMessages([{ id: 1, role: 'bot', text: WELCOME_TEXT }]))
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [creating, setCreating] = useState(false)
  // Ai hiểu câu gần nhất: 'ai' (model trên máy chủ) hay 'rules' (bộ luật)
  const [source, setSource] = useState(null)
  // Câu sửa chưa biết áp vào việc nào → chờ người dùng nói tên
  const pendingChangeRef = useRef(null)
  // Chữ máy đang nghe dở (mic) — hiện ngay dưới ô nhập để khách biết máy có nghe
  // được không, thay vì ngồi đoán.
  const [voiceHint, setVoiceHint] = useState('')
  const bottomRef = useRef(null)
  // Việc vừa được nhắc/tạo trong chat — dùng cho câu lệnh kiểu "hoàn thành việc đó"
  // Khôi phục "việc vừa nhắc" từ lịch sử đã lưu để câu "hoàn thành việc đó"
  // vẫn hiểu đúng sau khi tải lại trang
  const lastMentionedRef = useRef(lastMentionedFrom(messages))

  useEffect(() => {
    getCategories().then((res) => {
      if (res.success) setCategories(res.data || [])
    })
  }, [])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages, busy])

  // Lưu hội thoại mỗi khi có tin nhắn mới (khoá theo tài khoản)
  useEffect(() => {
    saveChatMessages(messages)
  }, [messages])

  // Id tin nhắn: đếm tăng dần từ id lớn nhất đang có (hội thoại cũ load từ
  // localStorage dùng id kiểu Date.now()). Không gọi Date.now()/Math.random()
  // trong thân component — react-hooks/purity cấm, và đếm thì ổn định hơn.
  const msgIdRef = useRef(1)
  useEffect(() => {
    msgIdRef.current = messages.reduce((mx, m) => Math.max(mx, Number(m.id) || 0), 0) + 1
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const pushMsg = (msg) => {
    const id = msgIdRef.current++
    setMessages((ms) => [...ms, { id, ...msg }])
    return id
  }

  // Hội thoại theo khe trống: mỗi thẻ việc giữ một bản nháp + những khe đã hỏi.
  // Để ở ref chứ không ở state vì nó chỉ là dữ liệu làm việc, không ảnh hưởng
  // render — và phải đọc được ngay trong cùng một lượt bấm nút.
  const dialogRef = useRef({})
  // Câu hỏi trợ lý vừa hỏi và đang chờ trả lời ({kind:'edit', target}).
  // Thiếu nó thì "sang ngày 4/1 đi" tới như một câu mới và bị ghi thành việc.
  const awaitingRef = useRef(null)

  const clearChat = () => {
    clearChatMessages()
    lastMentionedRef.current = null
    awaitingRef.current = null
    setMessages([{ id: Date.now(), role: 'bot', text: WELCOME_TEXT }])
    toast.success('Đã xoá hội thoại')
  }

  const lastPending = () => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'bot' && messages[i].tasks?.length && !messages[i].done) return messages[i]
    }
    return null
  }

  // --- Câu lệnh: "xóa việc …", "đánh dấu hoàn thành …" --------------------
  const runCommand = async (cmd, rawText) => {
    const shown = cmd.rawTarget || rawText
    if (cmd.deictic && !lastMentionedRef.current) {
      pushMsg({ role: 'bot', text: 'Tôi chưa biết bạn đang nói tới việc nào. Bạn gõ tên việc giúp tôi, ví dụ “xóa việc Đi siêu thị”.' })
      return
    }
    setBusy(true)
    // Lấy hết việc (duyệt nhiều trang): máy chủ chỉ trả tối đa 200 việc mỗi lần,
    // xin một phát pageSize lớn thì việc nằm ngoài cửa sổ sẽ không tìm thấy.
    const res = await getAllTasks()
    setBusy(false)
    if (!res.success) {
      pushMsg({ role: 'bot', text: `Tôi chưa đọc được danh sách công việc (${res.message || 'lỗi mạng'}). Bạn thử lại giúp tôi nhé.` })
      return
    }
    const tasks = res.data?.items || []
    const { candidates, confident } = findTaskMatches(cmd.target, tasks, {
      openOnly: cmd.intent !== TASK_COMMAND.DELETE,
      lastTask: lastMentionedRef.current,
    })
    if (!candidates.length) {
      pushMsg({ role: 'bot', text: noMatchMessage(cmd.intent, shown) })
      return
    }
    const when = cmd.dueAt
      ? new Date(cmd.dueAt).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
      : ''
    const verb =
      cmd.intent === TASK_COMMAND.DELETE ? 'xóa'
        : cmd.intent === TASK_COMMAND.RESCHEDULE ? `đổi sang ${when}`
          : 'đánh dấu hoàn thành'
    const text = confident
      ? cmd.intent === TASK_COMMAND.DELETE
        ? 'Bạn chắc muốn xóa việc này chứ? Xóa rồi không khôi phục được.'
        : cmd.intent === TASK_COMMAND.RESCHEDULE
          ? `Đổi việc này sang ${when} nhé? Bấm xác nhận giúp tôi.`
          : 'Tôi hiểu là bạn muốn đánh dấu hoàn thành việc này. Bấm xác nhận nhé.'
      : `Có ${candidates.length} việc khớp với “${shown}”. Bạn muốn ${verb} việc nào?`
    pushMsg({
      role: 'bot',
      text,
      command: {
        intent: cmd.intent,
        candidates: confident ? [candidates[0]] : candidates,
        resolved: false,
        ...(cmd.dueAt ? { dueAt: cmd.dueAt } : {}),
      },
    })
  }

  const executeCommand = async (msgId, task) => {
    const msg = messages.find((m) => m.id === msgId)
    const intent = msg?.command?.intent
    if (!intent) return
    setBusy(true)
    let res
    if (intent === TASK_COMMAND.DELETE) res = await deleteTask(task.id)
    else if (intent === TASK_COMMAND.RESCHEDULE) res = await rescheduleTask(task.id, msg.command.dueAt)
    else res = await completeTask(task.id)
    setBusy(false)
    if (!res.success) {
      const verb = intent === TASK_COMMAND.DELETE ? 'xóa' : intent === TASK_COMMAND.RESCHEDULE ? 'đổi giờ' : 'hoàn thành'
      toast.error(res.message || 'Không thực hiện được')
      pushMsg({ role: 'bot', text: `Không ${verb} được “${task.title}”: ${res.message || 'lỗi không rõ'}.` })
      return
    }
    setMessages((ms) =>
      ms.map((m) =>
        m.id === msgId
          // chỉ đánh dấu ĐÃ XỬ LÝ đúng thẻ được bấm; các thẻ còn lại vẫn bấm được
          ? { ...m, command: { ...m.command, resolvedIds: [...(m.command.resolvedIds || []), task.id] } }
          : m,
      ),
    )
    lastMentionedRef.current = task
    toast.success(doneMessage(intent, task))
    pushMsg({ role: 'bot', text: `${doneMessage(intent, task)} Bạn cần tôi làm gì nữa không?` })
    onTasksCreated?.()
  }

  const cancelCommand = (msgId) => {
    setMessages((ms) => ms.map((m) => (m.id === msgId ? { ...m, command: { ...m.command, cancelled: true } } : m)))
    pushMsg({ role: 'bot', text: 'Đã bỏ qua. Bạn muốn tôi làm gì khác không?' })
  }

  const showTasks = (res) => {
    const editable = res.tasks.map((t) => aiTaskToEditable(t, categories)).slice(0, 20)
    const msgId = pushMsg({
      role: 'bot',
      text: `Tôi tách được ${editable.length} công việc. Sửa trên thẻ, hoặc nói với tôi (vd “đổi sang 10h”).`,
      tasks: editable,
    })
    // Mở hội thoại theo khe trống cho chính thẻ vừa đẩy ra
    startDialogue(msgId, {
      tasks: res.tasks.slice(0, 20),
      splitSuggestion: res.splitSuggestion || [],
      conflicts: res.conflicts || [],
      suggestions: res.suggestions || [],
      restSuggestions: res.restSuggestions || [],
    }, res.constraints || [])
  }

  // Đổi giờ / ưu tiên / lặp / nhắc của một thẻ đang soạn theo lời nói
  const applyChange = (msg, index, change) => {
    const card = msg.tasks[index]
    const patch = {}
    if (change.dueAt) {
      const next = toLocalInputValue(change.dueAt)
      const cur = card.dueAtLocal
      // Người dùng nói gì thì đổi nấy, phần không nói thì GIỮ NGUYÊN:
      //   "đổi sang 10h"      → đổi giờ, giữ ngày
      //   "sang ngày 4/1 đi"  → đổi ngày, giữ giờ
      //   "10h ngày 4/1"      → đổi cả hai
      if (!cur || (change.hasDate && change.hasTime)) patch.dueAtLocal = next
      else if (change.hasDate) patch.dueAtLocal = next.slice(0, 11) + cur.slice(11)
      else patch.dueAtLocal = cur.slice(0, 11) + next.slice(11)
    }
    if (change.priority) patch.priority = change.priority
    if (change.repeatType) Object.assign(patch, { repeatType: change.repeatType, repeatDays: change.repeatDays || [] })
    if (change.reminderOffsets) patch.reminderOffsets = change.reminderOffsets.filter((x) => x <= 0).slice(0, 5)
    updateTask(msg.id, index, patch)
    delete dialogRef.current[msg.id]
    closeQuestions(msg.id, 'Đã đổi theo lời bạn')
    const due = patch.dueAtLocal
      ? ` sang ${new Date(patch.dueAtLocal).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'numeric' })}`
      : ''
    pushMsg({ role: 'bot', text: `Đã đổi “${card.title}”${due}. Còn gì cần sửa nữa không, hay bấm Tạo?` })
  }

  const askWhichCard = (msg, change) => {
    pendingChangeRef.current = change
    pushMsg({ role: 'bot', text: `Bạn muốn đổi việc nào? ${msg.tasks.map((t) => `“${t.title}”`).join(', ')}` })
  }

  const handleSend = async (rawText) => {
    const text = (rawText ?? input).trim()
    if (!text || busy || creating) return
    setInput('')
    const prev = [...messages].reverse().find((m) => m.role === 'user')?.text || ''
    pushMsg({ role: 'user', text })
    const pending = lastPending()

    // Câu hỏi trợ lý đang treo — lấy ra rồi xoá ngay, chỉ dùng cho ĐÚNG lượt này
    const awaiting = awaitingRef.current
    awaitingRef.current = null

    // Đang chờ tên việc cho câu sửa trước đó
    const waiting = pendingChangeRef.current
    pendingChangeRef.current = null
    if (waiting && pending) {
      const index = matchCard(text, pending.tasks)
      if (index >= 0) {
        applyChange(pending, index, waiting)
        return
      }
    }

    // Câu LỆNH ("xóa việc …", "đánh dấu hoàn thành …") thì thực hiện luôn
    const command = detectTaskCommand(text)
    if (command && !pending) {
      await runCommand(command, text)
      return
    }

    if (pending && /^(tạo hết( đi)?|tạo đi|ok|đồng ý|tạo|yes|tao het|tao di)$/i.test(text)) {
      await handleCreate(pending.id)
      return
    }

    setBusy(true)
    let res
    try {
      res = await fetchAIAnalyze(text, { draft: pending?.tasks.map((t) => t.title) || [], prev, awaiting })
    } catch (err) {
      pushMsg({ role: 'bot', text: `Tôi chưa đọc được câu này (${err.message}). Bạn gửi lại giúp nhé.` })
      return
    } finally {
      setBusy(false)
    }
    setSource(res.source)

    // Trợ lý vừa hỏi lại ⇒ nhớ để lượt sau biết đây là câu trả lời
    if (res.awaiting) awaitingRef.current = res.awaiting

    if (res.intent === 'edit' && res.change) {
      if (pending) {
        const index = matchCard(res.target || text, pending.tasks)
        if (index >= 0) applyChange(pending, index, res.change)
        else askWhichCard(pending, res.change)
        return
      }
      // Không có bản nháp nào ⇒ đang sửa một việc ĐÃ LƯU. Không tự sửa CSDL:
      // tìm việc khớp rồi đưa thẻ xác nhận, y như khi xoá.
      if (res.change.dueAt) {
        const target = normalizeText(res.target || awaiting?.target || '')
        await runCommand(
          { intent: TASK_COMMAND.RESCHEDULE, target, rawTarget: res.target || awaiting?.target,
            deictic: !target, dueAt: res.change.dueAt },
          text,
        )
        return
      }
    }
    // "xóa / xong": lệnh rõ chữ hoặc ý AI hiểu được — việc đang soạn thì bỏ khỏi bản nháp
    const intent = command?.intent
      || (res.intent === 'delete' ? TASK_COMMAND.DELETE : res.intent === 'done' ? TASK_COMMAND.COMPLETE : null)
    if (intent) {
      const target = command?.target || normalizeText(res.target)
      const index = intent === TASK_COMMAND.DELETE && pending && target ? matchCard(target, pending.tasks) : -1
      if (index >= 0 && normalizeText(pending.tasks[index].title).includes(target)) {
        const { title } = pending.tasks[index]
        removeTask(pending.id, index)
        pushMsg({ role: 'bot', text: `Đã bỏ “${title}” khỏi danh sách đang soạn.` })
        return
      }
      await runCommand(command || { intent, target, rawTarget: res.target, deictic: !target }, text)
      return
    }
    if (!res.tasks.length) {
      pushMsg({ role: 'bot', text: res.reply || 'Tôi chưa hiểu ý bạn. Bạn muốn ghi việc, đổi việc hay xem lịch?' })
      return
    }
    if (res.confirm) {
      pushMsg({ role: 'bot', text: res.confirm, maybe: res })
      return
    }
    showTasks(res)
  }

  const answerMaybe = (msg, yes) => {
    setMessages((ms) => ms.map((m) => (m.id === msg.id ? { ...m, maybe: undefined } : m)))
    if (yes) showTasks(msg.maybe)
    else pushMsg({ role: 'bot', text: 'Được, tôi không tạo. Bạn cần gì nữa không?' })
  }

  // ── Hội thoại theo khe trống ───────────────────────────────────
  // Thiếu gì hỏi nấy, mỗi câu kèm nút bấm sẵn. Câu hỏi KHÔNG do model sinh ra
  // mà suy từ dữ kiện lớp 1 + lớp 2 (xem src/lib/taskDialogue.js) — nhờ vậy
  // trợ lý không bao giờ hỏi về một việc hay một giờ không có thật.
  const startDialogue = (msgId, draft, constraints) => {
    const q = nextQuestion(draft, {})
    if (!q || q.type === QUESTION.CONFIRM) return // không thiếu gì thì đừng hỏi cho có
    dialogRef.current[msgId] = { draft, answered: {}, constraints }
    pushMsg({ role: 'bot', text: q.text, question: { ...q, forMsgId: msgId } })
  }

  // Đánh dấu đã trả lời/hết hiệu lực để nút không bấm lại được
  const closeQuestions = (msgId, label, key) =>
    setMessages((ms) =>
      ms.map((m) =>
        m.question && !m.question.chosen && m.question.forMsgId === msgId && (!key || m.question.key === key)
          ? { ...m, question: { ...m.question, chosen: label } }
          : m
      )
    )

  const answerQuestion = async (question, option) => {
    const msgId = question.forMsgId
    const state = dialogRef.current[msgId]
    const msg = messages.find((m) => m.id === msgId)
    if (!state || !msg || msg.done) {
      // Sau khi tải lại trang bản nháp không còn — nói ra, đừng im lặng
      closeQuestions(msgId, 'Hết hiệu lực')
      pushMsg({ role: 'bot', text: 'Câu hỏi này đã hết hiệu lực. Sửa trực tiếp trên thẻ việc rồi bấm Tạo nhé.' })
      return
    }

    // Thẻ việc là nguồn đúng: người dùng có thể vừa sửa tay tiêu đề/giờ
    const synced = {
      ...state.draft,
      tasks: state.draft.tasks.map((t, i) => {
        const card = msg.tasks?.[i]
        if (!card) return t
        const dueAt = card.dueAtLocal ? new Date(card.dueAtLocal).toISOString() : t.dueAt
        return { ...t, title: card.title, dueAt }
      }),
    }
    const { draft, answered, done } = applyAnswer(synced, question, option.value, state.answered)
    dialogRef.current[msgId] = { ...state, draft, answered }

    closeQuestions(msgId, option.label, question.key)
    pushMsg({ role: 'user', text: option.label })

    // Chỉ chép ngược ĐÚNG thẻ mà câu hỏi nói tới (hoặc thẻ nghỉ vừa thêm)
    const changed =
      question.type === QUESTION.REST
        ? option.value?.add ? draft.tasks.length - 1 : null
        : option.value?.hour != null || option.value?.dueAt ? question.taskIndex : null
    let cards = msg.tasks || []
    const didSplit = question.type === QUESTION.SPLIT && option.value?.split
    if (didSplit) {
      cards = draft.tasks.map((t) => aiTaskToEditable(t, categories))
      setMessages((ms) => ms.map((m) => (m.id === msgId ? { ...m, tasks: cards } : m)))
    }
    if (changed != null) {
      const t = draft.tasks[changed]
      const card = cards[changed] || aiTaskToEditable(t, categories)
      const next = { ...card, dueAtLocal: t.dueAt ? toLocalInputValue(t.dueAt) : card.dueAtLocal }
      cards = changed < cards.length ? cards.map((c, i) => (i === changed ? next : c)) : [...cards, next]
      setMessages((ms) => ms.map((m) => (m.id === msgId ? { ...m, tasks: cards } : m)))
    }

    // Giờ vừa đổi (chọn giờ HOẶC nhận đề xuất dời) → chấm lại trên giờ MỚI trước
    // khi hỏi tiếp. Không chấm lại thì đề xuất cho việc sau được tính từ lịch cũ:
    // đã gặp thật, hai việc cùng được mời dời sang đúng 15:10.
    if (didSplit || (changed != null && question.type !== QUESTION.REST)) {
      try {
        setBusy(true)
        const res = await fetchAICheck(draft.tasks, state.constraints)
        draft.conflicts = res.conflicts
        draft.suggestions = res.suggestions
      } catch {
        pushMsg({ role: 'bot', text: 'Tôi chưa kiểm tra lại được lịch cho giờ mới — bạn xem lại giúp nhé.' })
      } finally {
        setBusy(false)
      }
    }

    if (done) {
      await handleCreate(msgId)
      return
    }
    if (question.type === QUESTION.CONFIRM) return // bấm Huỷ

    const q = nextQuestion(draft, answered)
    if (!q) return
    pushMsg({ role: 'bot', text: q.text, question: { ...q, forMsgId: msgId } })
  }

  // ── Nói: một đường vào CÙNG một luồng xử lý ──────────────────
  // Chữ từ mic đi tiếp qua handleSend như khách gõ tay. Không làm đường riêng
  // cho giọng nói: đường riêng là một chỗ nữa để lệch hành vi (quên nhận câu
  // lệnh, quên xác nhận trước khi tạo).
  const onVoiceText = (text) => setInput((prev) => (prev ? `${prev} ${text}` : text))

  const updateTask = (msgId, idx, patch) => {
    setMessages((ms) => ms.map((m) => (m.id === msgId ? { ...m, tasks: m.tasks.map((t, i) => (i === idx ? { ...t, ...patch } : t)) } : m)))
  }

  const toggleReminder = (msgId, idx, offset) => {
    setMessages((ms) =>
      ms.map((m) => {
        if (m.id !== msgId) return m
        const tasks = m.tasks.map((t, i) => {
          if (i !== idx) return t
          const has = t.reminderOffsets.includes(offset)
          const next = has ? t.reminderOffsets.filter((x) => x !== offset) : [...t.reminderOffsets, offset].slice(0, 5)
          return { ...t, reminderOffsets: next }
        })
        return { ...m, tasks }
      })
    )
  }

  const suggestSubs = (msgId, idx, title) => {
    const subs = suggestTaskBreakdown(title || '').map((s) => ({ content: s.content }))
    if (!subs.length) {
      toast.error('Chưa gợi ý được việc con cho tiêu đề này')
      return
    }
    setMessages((ms) =>
      ms.map((m) => (m.id === msgId ? { ...m, tasks: m.tasks.map((t, i) => (i === idx ? { ...t, subtasks: subs } : t)) } : m))
    )
  }

  const removeTask = (msgId, idx) => {
    delete dialogRef.current[msgId]
    setMessages((ms) =>
      ms.map((m) =>
        m.question && !m.question.chosen && m.question.forMsgId === msgId
          ? { ...m, question: { ...m.question, chosen: 'Đã sửa trên thẻ' } }
          : m
      )
    )
    setMessages((ms) =>
      ms.map((m) => (m.id === msgId ? { ...m, tasks: m.tasks.filter((_, i) => i !== idx) } : m)).filter((m) => m.role !== 'bot' || !m.tasks || m.tasks.length > 0)
    )
  }

  const handleCreate = async (msgId) => {
    const msg = messages.find((m) => m.id === msgId)
    const tasks = msg?.tasks || []
    if (!tasks.length) return
    const invalid = tasks.findIndex((t) => !t.title.trim() || !t.dueAtLocal)
    if (invalid >= 0) {
      toast.error(`Việc ${invalid + 1} còn thiếu ${missingFields(tasks[invalid]).join(' + ')}`)
      return
    }
    setCreating(true)
    let created = 0
    let firstErr = ''
    for (const t of tasks) {
      const dueDate = new Date(t.dueAtLocal)
      if (dueDate <= new Date()) {
        if (!firstErr) firstErr = `“${t.title}” có thời hạn trong quá khứ`
        continue
      }
      const reminders = t.reminderOffsets.map((off) => ({
        remindAt: new Date(dueDate.getTime() + off * 60000).toISOString(),
      }))
      const res = await createTask({
        title: t.title.trim(),
        description: t.description?.trim() || '',
        categoryId: t.categoryId || undefined,
        priority: t.priority,
        dueAt: dueDate.toISOString(),
        repeatType: t.repeatType,
        repeatDays: t.repeatType === 'WEEKLY' ? t.repeatDays : [],
        reminders,
        subtasks: (t.subtasks || []).filter((s) => s.content?.trim()),
      })
      if (res.success) {
        created += 1
        if (res.data?.id) lastMentionedRef.current = { id: res.data.id, title: t.title }
      }
      else if (!firstErr) firstErr = res.message
    }
    setCreating(false)
    setMessages((ms) => ms.map((m) => (m.id === msgId ? { ...m, done: true } : m)))
    if (!created) {
      toast.error(firstErr || 'Tạo thất bại')
      pushMsg({ role: 'bot', text: `Tạo thất bại: ${firstErr || 'lỗi không rõ'}. Bạn sửa lại thời hạn rồi thử lại nhé.` })
      return
    }
    toast.success(created > 1 ? `Đã tạo ${created} công việc!` : 'Đã tạo công việc!')
    pushMsg({ role: 'bot', text: `Xong! Đã tạo ${created}/${tasks.length} công việc${firstErr ? `. Lỗi: ${firstErr}` : '.'} Bạn muốn tạo tiếp thì cứ gõ nhé.` })
    onTasksCreated?.()
  }

  return (
    <section className="overflow-hidden rounded-2xl bg-room-paper ring-1 ring-room-acorn/25 dark:ring-room-acorn/45">
      <div className="flex items-center justify-between border-b border-room-acorn/15 bg-room-oat/35 px-5 py-4">
        <h2 className="flex items-center gap-2 font-display font-bold text-room-ink">
          <span className="flex h-9 w-9 items-center justify-center rounded-2xl bg-room-oat/45 text-room-acorn ring-1 ring-inset ring-room-acorn/25 dark:ring-room-acorn/45">
            <Brain size={18} weight="duotone" />
          </span>
          Trợ lý – ghi việc & xem lịch
        </h2>
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-room-oat/70 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wider text-room-ink/65 ring-1 ring-inset ring-room-acorn/20 dark:ring-room-acorn/40">
            {source === 'ai' ? 'Trợ lý AI' : 'Bộ luật'}
          </span>
          {messages.length > 1 && (
            <button
              type="button"
              onClick={clearChat}
              title="Xoá hội thoại"
              aria-label="Xoá hội thoại"
              className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-room-ink/65 transition hover:bg-room-rain/40 hover:text-room-ink"
            >
              <Trash size={14} />
            </button>
          )}
        </div>
      </div>

      <div className="max-h-[480px] space-y-3 overflow-y-auto px-4 py-4">
        {messages.map((m) => (
          <div key={m.id} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div
              className={`max-w-[92%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
                m.role === 'user'
                  ? 'bg-room-acorn text-room-paper shadow-[0_14px_26px_-12px_rgb(0_0_0/0.30)]'
                  : 'bg-room-oat/40 text-room-ink/85 ring-1 ring-inset ring-room-acorn/20 dark:ring-room-acorn/40'
              }`}
            >
              <p className="whitespace-pre-wrap">{m.text}</p>
              {m.maybe && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {[['Ghi thành việc', true], ['Không', false]].map(([label, yes]) => (
                    <button
                      key={label}
                      type="button"
                      disabled={busy || creating}
                      onClick={() => answerMaybe(m, yes)}
                      className="cursor-pointer rounded-full bg-room-oat/55 px-3 py-1.5 text-[11px] font-bold text-room-ink/85 ring-1 ring-inset ring-room-acorn/25 transition hover:bg-room-oat dark:ring-room-acorn/45"
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
              {m.command && (
                <div className="mt-2.5 space-y-1.5">
                  {m.command.candidates.map(({ task }) => {
                    const legacyDone = m.command.resolved === true // bản hội thoại cũ trước bản per-card
                    const isDone = legacyDone || (m.command.resolvedIds || []).includes(task.id)
                    const doneLabel = legacyDone
                      ? 'Đã xong'
                      : m.command.intent === TASK_COMMAND.DELETE ? 'Đã xóa' : 'Đã hoàn thành'
                    return (
                      <div
                        key={task.id}
                        className="flex items-center justify-between gap-2 rounded-xl bg-room-paper px-3 py-2 ring-1 ring-room-acorn/20 dark:ring-room-acorn/40"
                      >
                        <button
                          type="button"
                          onClick={() => navigate(`/app/tasks/${task.id}`)}
                          title="Xem chi tiết công việc"
                          className="min-w-0 flex-1 cursor-pointer text-left"
                        >
                          <p className="truncate text-xs font-bold text-room-ink/90 group-hover:underline">
                            {task.title}
                          </p>
                          <p className="text-[11px] font-semibold text-room-ink/60">
                            {task.dueAt
                              ? new Date(task.dueAt).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
                              : 'Không có thời hạn'}
                            {task.status === 'COMPLETED' ? ' · đã xong' : ''}
                          </p>
                        </button>
                        {isDone ? (
                          <span className="shrink-0 rounded-full bg-room-sage/45 px-2 py-0.5 text-[11px] font-bold text-room-ink/80 ring-1 ring-inset ring-room-acorn/20 dark:ring-room-acorn/40">{doneLabel}</span>
                        ) : m.command.cancelled ? (
                          <span className="shrink-0 text-[11px] font-bold text-room-ink/60">Đã bỏ qua</span>
                        ) : m.command.expired ? (
                          <span className="shrink-0 text-[11px] font-bold text-room-bell">Hết hiệu lực</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => executeCommand(m.id, task)}
                            className={`shrink-0 cursor-pointer rounded-full px-3 py-1.5 text-[11px] font-bold transition ${
                              m.command.intent === TASK_COMMAND.DELETE
                                ? 'bg-room-rain text-room-ink hover:brightness-[0.97]'
                                : 'bg-room-sage text-room-ink hover:brightness-[0.97]'
                            }`}
                          >
                            {m.command.intent === TASK_COMMAND.DELETE ? 'Xóa' : 'Hoàn thành'}
                          </button>
                        )}
                      </div>
                    )
                  })}
                  {!m.command.cancelled && !m.command.expired && m.command.resolved !== true && (
                    <button
                      type="button"
                      onClick={() => cancelCommand(m.id)}
                      className="cursor-pointer rounded-full bg-room-oat/40 px-3 py-1.5 text-[11px] font-bold text-room-ink/65 ring-1 ring-inset ring-room-acorn/15 dark:ring-room-acorn/35 hover:bg-room-oat/60"
                    >
                      Bỏ qua
                    </button>
                  )}
                  {m.command.expired && (
                    <p className="text-[11px] font-semibold leading-relaxed text-room-bell">
                      Thẻ xác nhận hết hiệu lực sau khi tải lại trang — gõ lại lệnh nếu bạn vẫn muốn làm.
                    </p>
                  )}
                </div>
              )}
              {/* Câu hỏi của trợ lý: nút bấm sẵn, bấm xong khoá lại và hiện
                  lựa chọn đã chọn (hội thoại lưu xuống localStorage nên đọc
                  lại vẫn thấy mình đã trả lời gì) */}
              {m.question && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {m.question.chosen ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-room-sage/45 px-2.5 py-1 text-[11px] font-bold text-room-ink/80 ring-1 ring-inset ring-room-acorn/20 dark:ring-room-acorn/40">
                      <CheckCircle size={12} weight="fill" className="text-room-sage" />
                      {m.question.chosen}
                    </span>
                  ) : (
                    m.question.options.map((opt, oi) => (
                      <button
                        key={oi}
                        type="button"
                        disabled={busy || creating}
                        onClick={() => answerQuestion(m.question, opt)}
                        className="cursor-pointer rounded-full bg-room-oat/55 px-3 py-1.5 text-[11px] font-bold text-room-ink/85 ring-1 ring-inset ring-room-acorn/25 transition hover:bg-room-oat disabled:cursor-not-allowed disabled:opacity-60 dark:ring-room-acorn/45"
                      >
                        {opt.label}
                      </button>
                    ))
                  )}
                </div>
              )}
              {m.tasks?.length > 0 && (
                <div className="mt-3 space-y-2.5">
                  {m.tasks.map((t, i) => (
                    <div key={i} className="rounded-xl bg-room-paper p-3 text-left ring-1 ring-room-acorn/20 dark:ring-room-acorn/40">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-extrabold text-room-acorn">Việc {i + 1}{m.done ? ' · đã tạo' : ''}</span>
                        {!m.done && (
                          <button type="button" onClick={() => removeTask(m.id, i)} className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-room-ink/65 transition hover:bg-room-rain/40 hover:text-room-ink" aria-label="Xóa việc">
                            <Trash size={14} />
                          </button>
                        )}
                      </div>
                      <input
                        value={t.title}
                        disabled={m.done}
                        onChange={(e) => updateTask(m.id, i, { title: e.target.value })}
                        placeholder="Tiêu đề công việc *"
                        className="mt-1.5 h-10 w-full rounded-lg bg-room-oat/40 px-3 text-sm font-bold text-room-ink ring-1 ring-inset ring-room-acorn/20 dark:ring-room-acorn/40 transition focus:ring-2 focus:ring-room-acorn focus:outline-none"
                      />
                      <div className="mt-2 grid gap-2 sm:grid-cols-2">
                        <select
                          value={t.categoryId}
                          disabled={m.done}
                          onChange={(e) => updateTask(m.id, i, { categoryId: e.target.value })}
                          className="h-10 cursor-pointer rounded-lg bg-room-oat/40 px-2 text-xs font-semibold text-room-ink/75 ring-1 ring-inset ring-room-acorn/20 dark:ring-room-acorn/40"
                        >
                          <option value="">Không phân loại</option>
                          {categories.map((c) => (
                            <option key={c.id} value={c.id}>{c.name}</option>
                          ))}
                        </select>
                        <input
                          type="datetime-local"
                          value={t.dueAtLocal}
                          disabled={m.done}
                          onChange={(e) => updateTask(m.id, i, { dueAtLocal: e.target.value })}
                          className="h-10 rounded-lg bg-room-oat/40 px-2 text-xs font-semibold text-room-ink/75 ring-1 ring-inset ring-room-acorn/20 dark:ring-room-acorn/40"
                        />
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {['URGENT', 'HIGH', 'MEDIUM', 'LOW'].map((p) => (
                          <button
                            key={p}
                            type="button"
                            disabled={m.done}
                            onClick={() => updateTask(m.id, i, { priority: p })}
                            className={`rounded-full px-2.5 py-1 text-[11px] font-bold ring-1 ring-inset transition ${
                              t.priority === p
                                ? 'bg-room-acorn text-room-paper ring-room-acorn'
                                : 'bg-room-oat/40 text-room-ink/65 ring-room-acorn/20 dark:ring-room-acorn/40 hover:bg-room-oat/60'
                            }`}
                          >
                            {PRIORITY[p]?.label || p}
                          </button>
                        ))}
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <select
                          value={t.repeatType}
                          disabled={m.done}
                          onChange={(e) => updateTask(m.id, i, { repeatType: e.target.value })}
                          className="h-9 cursor-pointer rounded-lg bg-room-oat/40 px-2 text-[11px] font-bold text-room-ink/70 ring-1 ring-inset ring-room-acorn/20 dark:ring-room-acorn/40"
                        >
                          {REPEAT_TYPE_LIST.map((r) => (
                            <option key={r.value} value={r.value}>{r.label}</option>
                          ))}
                        </select>
                        {REMINDER_CHOICES.map((r) => (
                          <button
                            key={r.offset}
                            type="button"
                            disabled={m.done}
                            onClick={() => toggleReminder(m.id, i, r.offset)}
                            className={`rounded-full px-2.5 py-1 text-[11px] font-bold ring-1 ring-inset transition ${
                              t.reminderOffsets.includes(r.offset)
                                ? 'bg-room-bell text-room-ink ring-room-bell'
                                : 'bg-room-oat/40 text-room-ink/65 ring-room-acorn/20 dark:ring-room-acorn/40 hover:bg-room-oat/60'
                            }`}
                          >
                            {r.label}
                          </button>
                        ))}
                      </div>
                      {(t.subtasks?.length > 0) && (
                        <ul className="mt-2 space-y-1">
                          {t.subtasks.map((s, si) => (
                            <li key={si} className="flex items-center gap-1.5 text-xs font-semibold text-room-ink/70">
                              <CheckCircle size={13} className="text-room-sage" /> {s.content}
                            </li>
                          ))}
                        </ul>
                      )}
                      {!m.done && (
                        <button
                          type="button"
                          onClick={() => suggestSubs(m.id, i, t.title)}
                          className="mt-2 inline-flex cursor-pointer items-center gap-1 rounded-lg bg-room-bell/25 px-2.5 py-1 text-[11px] font-bold text-room-ink/80 ring-1 ring-inset ring-room-bell/40 transition hover:bg-room-bell/35"
                        >
                          <Sparkle size={12} weight="fill" className="text-room-bell" /> Gợi ý việc con
                        </button>
                      )}
                    </div>
                  ))}
                  {!m.done && (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => handleCreate(m.id)}
                        disabled={creating}
                        className="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-room-acorn py-2.5 text-sm font-bold text-room-paper shadow-[0_14px_26px_-12px_rgb(0_0_0/0.30)] transition hover:brightness-[0.96] disabled:opacity-50"
                      >
                        {creating ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-room-paper/40 border-t-room-paper" /> : <Plus size={15} weight="bold" />}
                        Tạo {m.tasks.length} công việc
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        ))}
        {busy && (
          <div className="flex justify-start">
            <div className="flex items-center gap-2 rounded-2xl bg-room-oat/40 px-3.5 py-2.5 text-sm font-bold text-room-acorn ring-1 ring-inset ring-room-acorn/20 dark:ring-room-acorn/40">
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-room-acorn/30 border-t-room-acorn" /> Đang đọc câu của bạn…
            </div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      <div className="border-t border-room-acorn/15 px-4 py-3">
        {/* Trạng thái nghe: nằm ngay trên ô nhập vì đó là chỗ mắt đang nhìn khi
            vừa bấm micro. */}
        {voiceHint && (
          <p className="mb-2 truncate rounded-xl bg-room-rain/40 px-3 py-2 text-xs font-semibold text-room-ink/70 ring-1 ring-inset ring-room-rain">
            🎙 Đang nghe: “{voiceHint}”
          </p>
        )}
        <div className="mb-2 flex flex-wrap gap-1.5">
          {QUICK_REPLIES.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => handleSend(q)}
              className="cursor-pointer rounded-full bg-room-oat/40 px-2.5 py-1 text-[11px] font-semibold text-room-ink/60 ring-1 ring-inset ring-room-acorn/15 dark:ring-room-acorn/35 transition hover:bg-room-oat/60 hover:text-room-ink"
            >
              {q.length > 42 ? q.slice(0, 42) + '…' : q}
            </button>
          ))}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            handleSend()
          }}
          className="flex gap-2"
        >
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Gõ việc cần làm, hoặc hỏi “mai tôi có gì?”"
            className="h-11 flex-1 rounded-xl bg-room-oat/40 px-3.5 text-sm font-semibold text-room-ink ring-1 ring-inset ring-room-acorn/20 dark:ring-room-acorn/40 transition placeholder:text-room-ink/60 focus:ring-2 focus:ring-room-acorn focus:outline-none"
          />
          <VoiceButton
            onText={onVoiceText}
            onInterim={setVoiceHint}
            onError={(message) => toast.error(message)}
            disabled={busy || creating}
          />
          <button
            type="submit"
            disabled={!input.trim() || busy || creating}
            aria-label="Gửi"
            className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full bg-room-acorn text-room-paper shadow-[0_14px_26px_-12px_rgb(0_0_0/0.30)] transition hover:brightness-[0.96] disabled:opacity-50"
          >
            <PaperPlaneTilt size={18} weight="fill" />
          </button>
        </form>
        <p className="mt-2 text-[11px] font-semibold text-room-ink/55">
          Trợ lý hiểu câu bằng model chạy ngay trên máy chủ của app — câu bạn gõ không gửi đi đâu cả.{' '}
          <a href="/privacy.html" target="_blank" rel="noreferrer" className="underline">Chi tiết</a>
        </p>
      </div>
    </section>
  )
}
