import { useState, useEffect, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { Plus, X, Lightning, Brain, CheckCircle, Sparkle, ListChecks, Crown, Lock, Warning, Moon } from '@phosphor-icons/react'
import { useLanguage } from '../context/LanguageContext'
import { useToast } from './common/Toast'
import { useAuth } from '../context/AuthContext'
import { isProPlan } from '../lib/constants'
import { createTask } from '../services/taskService'
import { getCategories } from '../services/categoryService'
import { parseNaturalLanguageTasks, suggestTaskBreakdown, fetchAIParseTasks, fetchAIAnalyze, fetchAICheck } from '../services/aiService'
import VoiceButton from './common/VoiceButton'
import { useScrollLock } from '../lib/useScrollLock'
import { RoomButton, RoomInput, RoomSelect, RoomTextarea } from './common/RoomUI'

// Chấm ưu tiên theo bảng màu phòng (Rain → Sage → Bell → Blush), không dùng
// slate/blue/rose của bản navy cũ vì chói trên nền giấy.
const PRIORITY_DOT = { LOW: 'bg-room-rain', MEDIUM: 'bg-room-sage', HIGH: 'bg-room-bell', URGENT: 'bg-room-blush' }
const PRIORITY_LABEL = { LOW: 'Thấp', MEDIUM: 'Trung bình', HIGH: 'Cao', URGENT: 'Khẩn cấp' }
// Loại lịch đang bị đụng — gọi đúng tên để người dùng biết nên nhường cái nào
const CONFLICT_KIND_LABEL = {
  class: 'tiết học',
  event: 'sự kiện lịch ngoài',
  task: 'việc đã có',
  new: 'việc cũng vừa tạo',
}
const formatClock = (iso) =>
  new Date(iso).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })

export default function QuickCapture({ onClose, onCreated }) {
  useScrollLock()
  const { lang } = useLanguage()
  const t = app_text[lang]
  const toast = useToast()
  const { user } = useAuth()
  const isPro = isProPlan(user?.plan)

  const [mode, setMode] = useState(isPro ? 'ai' : 'form') // 'ai' (Pro only) or 'form'
  const [inputText, setInputText] = useState('')
  const [parsedTasks, setParsedTasks] = useState([])
  // Lớp 2 của AI: chỗ đụng giờ với lịch thật + cách gỡ (xem ai/analyze.py).
  // Chỉ có khi gọi được backend; parser cục bộ không biết lịch nên để rỗng.
  const [conflicts, setConflicts] = useState([])
  const [suggestions, setSuggestions] = useState([])
  const [analysis, setAnalysis] = useState(null)
  // Lời mời chèn khối nghỉ khi người dùng kể là mệt/ốm (lớp 2 sinh ra)
  const [restSuggestions, setRestSuggestions] = useState([])
  // Câu trả lời khi nội dung không phải việc cần tạo
  const [notice, setNotice] = useState('')
  // Model nghĩ câu này gồm nhiều việc hơn — chỉ tách khi người dùng bấm
  const [splitSuggestion, setSplitSuggestion] = useState([])
  // Ràng buộc trạng thái của lượt phân tích — gửi lại khi chấm lại lịch
  const [constraints, setConstraints] = useState([])
  // Việc đã bấm nhận đề xuất dời giờ → hiện dấu "đã dời", không hỏi lại nữa
  const [resolved, setResolved] = useState({})
  const [parsing, setParsing] = useState(false)
  const [showBreakdown, setShowBreakdown] = useState(false)
  const [suggestedSubtasks, setSuggestedSubtasks] = useState([])
  // Chữ máy đang nghe dở (mic) — hiện ngay cạnh ô nhập
  const [voiceHint, setVoiceHint] = useState('')

  const [title, setTitle] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [priority, setPriority] = useState('MEDIUM')
  const [dueAt, setDueAt] = useState('')
  const [repeatType, setRepeatType] = useState('NONE')
  const [categories, setCategories] = useState([])
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    getCategories().then((res) => {
      if (res.success) setCategories(res.data)
    })
  }, [])

  // Nhận danh sách công việc từ AI → map categoryName sang categoryId + đồng bộ form khi 1 việc
  const applyParsedTasks = useCallback(
    (tasks) => {
      const normalized = tasks.map((tk) => {
        let categoryId = tk.categoryId ? String(tk.categoryId) : null
        if (!categoryId && tk.categoryName) {
          const found = categories.find((c) => c.name.toLowerCase().includes(String(tk.categoryName).toLowerCase()))
          if (found) categoryId = String(found.id)
        }
        return { ...tk, categoryId }
      })
      setParsedTasks(normalized)
      if (normalized.length === 1) {
        const first = normalized[0]
        setTitle(first.title)
        setPriority(first.priority || 'MEDIUM')
        setDueAt(first.dueAt || '')
        setRepeatType(first.repeatType || 'NONE')
        if (first.categoryId) setCategoryId(first.categoryId)
      }
    },
    [categories]
  )

  // Parse input text khi đổi — AI riêng qua backend, fallback parser cục bộ
  useEffect(() => {
    if (mode === 'ai' && inputText.trim()) {
      const timer = setTimeout(async () => {
        setParsing(true)
        setResolved({})
        setNotice('')
        try {
          // Đường chính: phân tích + chấm vào lịch thật (xung đột, cách gỡ)
          const res = await fetchAIAnalyze(inputText)
          if (res.reply && !res.tasks.length) {
            setParsedTasks([])
            setConflicts([])
            setSuggestions([])
            setRestSuggestions([])
            setSplitSuggestion([])
            setNotice(res.reply)
            setParsing(false)
            return
          }
          if (res.tasks.length) {
            applyParsedTasks(res.tasks)
            setConflicts(res.conflicts)
            setSuggestions(res.suggestions)
            setAnalysis(res.analysis)
            setRestSuggestions(res.restSuggestions)
            setConstraints(res.constraints)
            setSplitSuggestion(res.splitSuggestion)
            setParsing(false)
            return
          }
        } catch {
          // AI chưa deploy bản có /analyze, hoặc lỗi mạng → thử endpoint cũ
        }
        setConflicts([])
        setSuggestions([])
        setAnalysis(null)
        setRestSuggestions([])
        setSplitSuggestion([])
        try {
          const aiTasks = await fetchAIParseTasks(inputText)
          if (aiTasks.length) {
            applyParsedTasks(aiTasks)
            setParsing(false)
            return
          }
        } catch {
          // Lỗi mạng / chưa cấu hình AI / hết thời gian → dùng parser cục bộ
        }
        const result = parseNaturalLanguageTasks(inputText, categories)
        if (result.success) applyParsedTasks(result.tasks)
        else setParsedTasks([])
        setParsing(false)
      }, 600)
      return () => clearTimeout(timer)
    } else {
      setParsedTasks([])
      setConflicts([])
      setSuggestions([])
      setAnalysis(null)
      setRestSuggestions([])
      setSplitSuggestion([])
      setParsing(false)
    }
  }, [inputText, mode, categories, applyParsedTasks])

  // ── Nói: một đường vào CÙNG ô nhập ───────────────────────────
  // Chữ từ mic đổ vào `inputText`, rồi đi qua đúng bước phân tích + xem trước như
  // khi gõ tay. Nhờ vậy giọng nói không có luật riêng nào để lệch, và khách vẫn
  // đọc lại được trước khi tạo.
  const onVoiceText = (text) => setInputText((prev) => (prev ? `${prev} ${text}` : text))

  // Bấm một đề xuất → dời giờ việc đó ngay trong bản xem trước. Giờ đề xuất
  // do engine tính từ khe TRỐNG nên coi như xung đột của việc này đã gỡ xong;
  // không gọi lại AI để khỏi tốn thêm một lượt hạn mức của người dùng.
  const applySuggestion = async (sug) => {
    setParsedTasks((prev) =>
      prev.map((tk, i) => (i === sug.taskIndex ? { ...tk, dueAt: sug.dueAt } : tk))
    )
    if (parsedTasks.length === 1) setDueAt(toLocalInput(sug.dueAt))
    setConflicts((prev) => prev.filter((c) => c.taskIndex !== sug.taskIndex))
    setSuggestions((prev) => prev.filter((x) => x.taskIndex !== sug.taskIndex))
    setResolved((prev) => ({ ...prev, [sug.taskIndex]: sug.dueAt }))

    // Đề xuất của các việc còn lại được tính trên lịch CŨ — chấm lại, nếu không
    // hai việc có thể được mời dời vào đúng một khe.
    try {
      const next = parsedTasks.map((tk, i) => (i === sug.taskIndex ? { ...tk, dueAt: sug.dueAt } : tk))
      const res = await fetchAICheck(next, constraints)
      setConflicts(res.conflicts)
      setSuggestions(res.suggestions)
    } catch {
      // Không chấm lại được thì bỏ đề xuất cũ, giữ cảnh báo đụng lịch
      setSuggestions([])
    }
  }

  const applySplit = async () => {
    const next = splitSuggestion
    setSplitSuggestion([])
    applyParsedTasks(next)
    setResolved({})
    setConflicts([])
    setSuggestions([])
    setAnalysis(null)
    try {
      const res = await fetchAICheck(next, constraints)
      setConflicts(res.conflicts)
      setSuggestions(res.suggestions)
    } catch {
      toast.info('Chưa kiểm tra được trùng lịch cho các việc vừa tách')
    }
  }

  // "Thêm" khối nghỉ: biến lời mời thành một việc thật trong bản xem trước,
  // ưu tiên LOW vì đây là việc chăm sóc bản thân, không phải deadline.
  const addRestTask = (rest) => {
    setParsedTasks((prev) => [
      ...prev,
      { title: rest.title, description: rest.reason, dueAt: rest.startAt,
        priority: 'LOW', repeatType: 'NONE', repeatDays: [], reminders: [], categoryId: null },
    ])
    setRestSuggestions((prev) => prev.filter((x) => x !== rest))
  }

  const handleSuggestBreakdown = useCallback(() => {
    if (title) {
      const subtasks = suggestTaskBreakdown(title)
      setSuggestedSubtasks(subtasks)
      setShowBreakdown(true)
    }
  }, [title])

  const handleSubmit = async (e) => {
    e.preventDefault()

    // ── AI mode: tạo NHIỀU công việc cùng lúc ──
    if (mode === 'ai') {
      if (!parsedTasks.length) {
        toast.error('AI chưa nhận diện được công việc nào – thử lại với cách viết khác')
        return
      }
      setSaving(true)
      let created = 0
      const failed = []
      for (const tk of parsedTasks) {
        // Backend bắt buộc dueAt ở TƯƠNG LAI — kiểm tra trước, không gửi
        // request chắc chắn bị từ chối (trước đây lỗi bị nuốt im lặng nên
        // tạo N việc nhưng chỉ ra được 1–2 mà không báo gì).
        const due = tk.dueAt ? new Date(tk.dueAt) : null
        if (!due || isNaN(due.getTime())) {
          failed.push(`“${tk.title}” thiếu thời hạn`)
          continue
        }
        if (due.getTime() <= Date.now()) {
          failed.push(`“${tk.title}” đã ở quá khứ`)
          continue
        }
        const res = await createTask({
          title: tk.title,
          description: tk.description || '',
          categoryId: tk.categoryId || undefined,
          priority: tk.priority || 'MEDIUM',
          dueAt: tk.dueAt,
          repeatType: tk.repeatType || 'NONE',
          repeatDays: tk.repeatDays || [],
          reminders: tk.reminders || [],
          subtasks: parsedTasks.length === 1 ? suggestedSubtasks : [],
        })
        if (res.success) created += 1
        else failed.push(`“${tk.title}”: ${res.message || t.quickCaptureError}`)
      }
      setSaving(false)
      if (!created) {
        toast.error(failed[0] || t.quickCaptureError)
        return
      }
      if (failed.length) {
        // Tạo được nhưng thiếu việc → báo đúng số lượng + lý do, đừng để
        // người dùng tưởng đã tạo đủ
        toast.info(`Đã tạo ${created}/${parsedTasks.length} công việc. Bỏ qua: ${failed[0]}`)
      } else {
        toast.success(created > 1 ? `Đã tạo ${created} công việc` : t.quickCaptureSuccess)
      }
      onCreated?.()
      onClose()
      return
    }

    // ── Form mode: tạo 1 công việc ──
    if (!title.trim()) return
    // Thiếu thời hạn thì server trả 400 chung chung ("Thông tin đầu vào không hợp lệ")
    // → chặn tại đây để nói rõ đang thiếu ô nào.
    if (!dueAt) {
      toast.error('Chọn thời điểm đến hạn cho công việc')
      return
    }
    setSaving(true)
    // dueAt từ input datetime-local là giờ địa phương KHÔNG kèm múi giờ
    // (vd "2026-09-10T14:30") → phải chuyển sang ISO (UTC) trước khi gửi,
    // nếu không server (chạy theo UTC) sẽ hiểu lệch 7 giờ so với giờ VN.
    const dueAtIso = dueAt ? new Date(dueAt).toISOString() : undefined
    if (dueAtIso && new Date(dueAtIso) <= new Date()) {
      setSaving(false)
      toast.error('Thời điểm đến hạn phải lớn hơn thời điểm hiện tại')
      return
    }
    const res = await createTask({
      title: title.trim(),
      description: '',
      categoryId: categoryId || undefined,
      priority,
      dueAt: dueAtIso,
      repeatType,
      reminders: [],
      subtasks: [],
    })
    setSaving(false)
    if (!res.success) {
      toast.error(res.message || t.quickCaptureError)
      return
    }
    toast.success(t.quickCaptureSuccess)
    onCreated?.()
    onClose()
  }

  // input datetime-local cần "YYYY-MM-DDTHH:mm" theo GIỜ ĐỊA PHƯƠNG — cắt
  // thẳng chuỗi ISO (UTC) sẽ lệch 7 tiếng.
  const toLocalInput = (iso) => {
    const d = new Date(iso)
    if (isNaN(d.getTime())) return ''
    const pad = (n) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
  }

  const formatDateTime = (isoString) => {
    if (!isoString) return ''
    const date = new Date(isoString)
    return date.toLocaleString('vi-VN', {
      weekday: 'long',
      day: 'numeric',
      month: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  }

  const priorityOptions = [
    { value: 'LOW', label: '🟢 Low', color: 'text-emerald-600' },
    { value: 'MEDIUM', label: '🟡 Medium', color: 'text-amber-600' },
    { value: 'HIGH', label: '🟠 High', color: 'text-orange-600' },
    { value: 'URGENT', label: '🔴 Urgent', color: 'text-rose-600' },
  ]

  const repeatOptions = [
    { value: 'NONE', label: 'Không lặp' },
    { value: 'DAILY', label: 'Hàng ngày' },
    { value: 'WEEKLY', label: 'Hàng tuần' },
    { value: 'MONTHLY', label: 'Hàng tháng' },
  ]

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-room-ink/45 dark:bg-black/55 sm:items-center sm:p-4">
      <div className="relative w-full max-w-lg animate-slide-up">
        <div className="flex max-h-[92dvh] flex-col overflow-hidden rounded-t-3xl bg-room-paper shadow-[0_30px_60px_-25px_rgb(0_0_0/0.45)] ring-1 ring-room-acorn/25 dark:ring-room-acorn/45 sm:rounded-3xl">
          {/* Header */}
          <div className="flex shrink-0 items-center justify-between border-b border-room-acorn/15 bg-room-oat/55 px-5 py-4">
            <div className="flex items-center gap-2 text-room-ink">
              <Lightning size={18} weight="fill" className="text-room-bell" />
              <span className="font-bold">{t.quickCapture}</span>
            </div>
            <div className="flex items-center gap-2">
              {/* Mode toggle */}
              <div className="flex rounded-full bg-room-paper/70 p-0.5 ring-1 ring-inset ring-room-acorn/25 dark:ring-room-acorn/45">
                <button
                  type="button"
                  onClick={() => isPro && setMode('ai')}
                  disabled={!isPro}
                  title={isPro ? '' : 'Trợ lý AI chỉ dành cho gói Pro'}
                  className={`flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold transition ${
                    mode === 'ai' ? 'bg-room-acorn text-room-paper' : 'text-room-ink/65 hover:text-room-ink'
                  } ${!isPro ? 'cursor-not-allowed opacity-60' : ''}`}
                >
                  {isPro ? <Brain size={14} weight="bold" /> : <Lock size={14} weight="bold" />}
                  AI
                </button>
                <button
                  type="button"
                  onClick={() => setMode('form')}
                  className={`flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold transition ${
                    mode === 'form' ? 'bg-room-acorn text-room-paper' : 'text-room-ink/65 hover:text-room-ink'
                  }`}
                >                    <Sparkle size={14} weight="bold" />
                  Form
                </button>
              </div>
              <button
                onClick={onClose}
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-room-ink/60 transition hover:bg-room-oat/70 hover:text-room-ink"
              >
                <X size={16} weight="bold" />
              </button>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {/* Chưa phải Pro → mời nâng cấp để mở AI */}
          {!isPro && (
            <div className="p-5">
              <div className="rounded-2xl bg-room-oat/55 p-5 text-center text-room-ink ring-1 ring-room-acorn/25 dark:ring-room-acorn/45">
                <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-room-bell/30 text-room-bell ring-1 ring-inset ring-room-bell/40">
                  <Crown size={24} weight="fill" />
                </span>
                <p className="mt-3 text-base font-extrabold">Tạo công việc bằng AI – chỉ dành cho Pro</p>
                <p className="mx-auto mt-1 max-w-xs text-xs font-semibold leading-relaxed text-room-ink/70">
                  Nhập bằng lời tự nhiên, AI tự hiểu thời hạn, ưu tiên, nhắc nhở và gợi ý các bước thực hiện.
                </p>
                <Link to="/app/billing" onClick={onClose} className="mt-4 inline-block">
                  <RoomButton size="sm">Nâng cấp lên Pro</RoomButton>
                </Link>
              </div>
            </div>
          )}

          {/* AI Input Mode */}
          {mode === 'ai' && isPro && (
            <div className="p-5">
              {/* Natural language input */}
              <div className="relative">
                <div className="pointer-events-none absolute left-3 top-3 z-10 text-room-acorn">
                  <Brain size={20} weight="bold" />
                </div>
                <RoomTextarea
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  placeholder={t.aiPlaceholder}
                  rows={3}
                  autoFocus
                  onKeyDown={(e) => {
                    // Ctrl/Cmd + Enter → tạo ngay
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') handleSubmit(e)
                  }}
                  className="pl-10 font-semibold"
                />
              </div>

              {/* Nói: chữ đổ vào ô trên, nên khách luôn đọc lại được trước khi tạo
                  — giọng nói sai được vài chữ. */}
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <VoiceButton
                  onText={onVoiceText}
                  onInterim={setVoiceHint}
                  onError={(message) => toast.error(message)}
                  label={t.aiVoiceLabel}
                  room
                />
                <span className="flex-1 text-[11px] font-semibold leading-snug text-room-ink/65">
                  {t.aiVoiceHint}
                </span>
              </div>
              {voiceHint && (
                <p className="mt-2 truncate rounded-xl bg-room-blush/45 px-3 py-2 text-xs font-bold text-room-ink/85 ring-1 ring-inset ring-room-acorn/20 dark:ring-room-acorn/40">
                  🎙 {t.aiListening}: “{voiceHint}”
                </p>
              )}

              {/* Đang phân tích */}
              {parsing && parsedTasks.length === 0 && (
                <div className="mt-3 flex items-center gap-2 rounded-xl bg-room-oat/45 p-3 text-sm font-bold text-room-ink/80 ring-1 ring-room-acorn/20 dark:ring-room-acorn/40">
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-room-acorn/30 border-t-room-acorn" />
                  AI đang phân tích…
                </div>
              )}

              {notice && inputText.trim() && (
                <p className="mt-3 rounded-xl bg-room-oat/45 px-3 py-2 text-xs font-bold text-room-ink/80 ring-1 ring-inset ring-room-acorn/20">
                  {notice}
                </p>
              )}

              {/* Parsed preview — hỗ trợ nhiều công việc */}
              {parsedTasks.length > 0 && (
                <div className="mt-4 rounded-xl bg-room-oat/45 p-4 ring-1 ring-room-acorn/20 dark:ring-room-acorn/40">
                  <div className="flex items-center gap-2 text-sm font-bold text-room-ink">
                    <Sparkle size={16} weight="fill" className="text-room-bell" />
                    {t.aiParsed}
                    {parsedTasks.length > 1 && (
                      <span className="rounded-full bg-room-bell/25 px-2 py-0.5 text-[11px] font-extrabold text-room-ink/80 ring-1 ring-inset ring-room-bell/40">
                        {parsedTasks.length} công việc
                      </span>
                    )}
                  </div>

                  {analysis?.summary && (
                    <p className="mt-1.5 text-[11px] font-semibold leading-snug text-room-ink/65">
                      {Object.keys(resolved).length === 0
                        ? analysis.summary
                        : conflicts.length
                          ? `Còn ${conflicts.length} chỗ đụng lịch.`
                          : 'Đã gỡ hết chỗ đụng lịch.'}
                    </p>
                  )}

                  {splitSuggestion.length > parsedTasks.length && (
                    <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl bg-room-bell/20 px-3 py-2 ring-1 ring-inset ring-room-bell/40">
                      <span className="flex-1 text-[11px] font-bold text-room-ink/80">
                        Câu này có vẻ gồm {splitSuggestion.length} việc:{' '}
                        {splitSuggestion.map((x) => `“${x.title}”`).join(', ')}
                      </span>
                      <button
                        type="button"
                        onClick={applySplit}
                        className="cursor-pointer rounded-full bg-room-bell px-3 py-1 text-[11px] font-bold text-room-ink transition hover:brightness-[0.97]"
                      >
                        Tách ra
                      </button>
                    </div>
                  )}

                  <ul className="mt-3 space-y-2">
                    {parsedTasks.map((tk, i) => (
                      <li key={i} className="rounded-xl bg-room-paper p-3 ring-1 ring-room-acorn/20 dark:ring-room-acorn/40">
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-sm font-bold text-room-ink">📌 {tk.title}</p>
                          {tk.dueAt && (
                            <span className="shrink-0 text-xs font-bold text-room-acorn">
                              📅 {formatDateTime(tk.dueAt)}
                            </span>
                          )}
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-semibold text-room-ink/60">
                          <span className="inline-flex items-center gap-1.5">
                            <span className={`h-1.5 w-1.5 rounded-full ${PRIORITY_DOT[tk.priority] || 'bg-room-sage'}`} aria-hidden="true" />
                            {PRIORITY_LABEL[tk.priority] || tk.priority}
                          </span>
                          {tk.durationMin > 0 && tk.dueAt && (
                            <span>
                              🕒 {formatClock(tk.dueAt)}–{formatClock(new Date(new Date(tk.dueAt).getTime() + tk.durationMin * 60000))}
                            </span>
                          )}
                          {tk.reminders?.length > 0 && <span>🔔 {tk.reminders.length} nhắc nhở</span>}
                          {tk.repeatType !== 'NONE' && (
                            <span>🔄 {repeatOptions.find((r) => r.value === tk.repeatType)?.label}</span>
                          )}
                        </div>

                        {/* Đụng lịch: nói RÕ đụng cái gì, lúc nào, bao nhiêu phút —
                            "có xung đột" chung chung thì người dùng vẫn phải tự đi tra. */}
                        {conflicts
                          .filter((c) => c.taskIndex === i)
                          .map((c, ci) => (
                            <p
                              key={ci}
                              className={`mt-2 flex items-start gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-bold ${
                                c.severity === 'high'
                                  ? 'bg-room-blush/45 text-room-ink/85'
                                  : 'bg-room-bell/20 text-room-ink/80'
                              }`}
                            >
                              <Warning size={13} weight="fill" className="mt-px shrink-0 text-room-bell" />
                              <span>
                                Đụng {CONFLICT_KIND_LABEL[c.with.kind] || 'lịch'} “{c.with.title}”{' '}
                                ({formatClock(c.with.startAt)}–{formatClock(c.with.endAt)}) — trùng {c.overlapMinutes} phút
                              </span>
                            </p>
                          ))}

                        {suggestions.filter((sg) => sg.taskIndex === i).length > 0 && (
                          <div className="mt-2 flex flex-wrap items-center gap-1.5">
                            <span className="text-[11px] font-bold text-room-ink/60">Dời sang:</span>
                            {suggestions
                              .filter((sg) => sg.taskIndex === i)
                              .map((sg, si) => (
                                <button
                                  key={si}
                                  type="button"
                                  onClick={() => applySuggestion(sg)}
                                  className="cursor-pointer rounded-full bg-room-moss/60 px-2.5 py-1 text-[11px] font-bold text-room-ink/85 ring-1 ring-inset ring-room-acorn/20 transition hover:bg-room-moss dark:ring-room-acorn/40"
                                >
                                  {sg.label}
                                </button>
                              ))}
                          </div>
                        )}

                        {resolved[i] && (
                          <p className="mt-2 flex items-center gap-1.5 text-[11px] font-bold text-room-sage">
                            <CheckCircle size={13} weight="fill" />
                            Đã dời sang {formatDateTime(resolved[i])} — hết đụng lịch
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>

                  {/* Lời mời chèn khối nghỉ — chỉ hiện khi người dùng tự kể là mệt/ốm */}
                  {restSuggestions.map((rest, ri) => (
                    <div
                      key={ri}
                      className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-room-moss/55 px-3 py-2 ring-1 ring-inset ring-room-acorn/20 dark:ring-room-acorn/40"
                    >
                      <Moon size={14} weight="fill" className="shrink-0 text-room-sage" />
                      <span className="flex-1 text-[11px] font-bold text-room-ink/80">
                        {rest.label}
                        <span className="font-semibold text-room-ink/60"> — bạn vừa nói “{rest.reason}”</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => addRestTask(rest)}
                        className="cursor-pointer rounded-full bg-room-sage px-3 py-1 text-[11px] font-bold text-room-ink transition hover:brightness-[0.97]"
                      >
                        Thêm
                      </button>
                    </div>
                  ))}

                  {/* Suggest breakdown button — chỉ khi 1 công việc */}
                  {parsedTasks.length === 1 && (
                    <button
                      type="button"
                      onClick={handleSuggestBreakdown}
                      className="mt-3 flex cursor-pointer items-center gap-1.5 rounded-full bg-room-bell/25 px-3 py-1.5 text-xs font-bold text-room-ink/80 ring-1 ring-inset ring-room-bell/40 transition hover:bg-room-bell/35"
                    >
                      <ListChecks size={14} weight="bold" />
                      {t.aiSuggestBreakdown}
                    </button>
                  )}
                </div>
              )}

              {/* Suggested subtasks */}
              {showBreakdown && suggestedSubtasks.length > 0 && (
                <div className="mt-3 rounded-xl bg-room-moss/55 p-3 ring-1 ring-room-acorn/20 dark:ring-room-acorn/40">
                  <div className="flex items-center gap-2 text-sm font-bold text-room-ink">
                    <CheckCircle size={16} weight="fill" className="text-room-sage" />
                    {t.aiSuggestedSteps}
                  </div>
                  <ul className="mt-2 space-y-1">
                    {suggestedSubtasks.map((sub, i) => (
                      <li key={i} className="flex items-center gap-2 text-sm font-semibold text-room-ink/80">
                        <span className="h-1.5 w-1.5 rounded-full bg-room-sage" />
                        {sub.content}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* Form Input Mode */}
          {mode === 'form' && (
            <form onSubmit={handleSubmit} className="p-5">
              <div className="space-y-3">
                {/* Title */}
                <div>
                  <label className="mb-1 block text-xs font-bold text-room-ink/70">{t.quickCaptureTitle}</label>
                  <RoomInput
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder={t.quickCapturePlaceholder}
                    autoFocus
                    className="font-semibold"
                  />
                </div>

                {/* Category & Priority row */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-bold text-room-ink/70">{t.quickCaptureCategory}</label>
                    <RoomSelect
                      value={categoryId}
                      onChange={(e) => setCategoryId(e.target.value)}
                      className="font-semibold"
                    >
                      <option value="">—</option>
                      {categories.map((c) => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </RoomSelect>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-bold text-room-ink/70">{t.quickCapturePriority}</label>
                    <RoomSelect
                      value={priority}
                      onChange={(e) => setPriority(e.target.value)}
                      className="font-semibold"
                    >
                      {priorityOptions.map((opt) => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </RoomSelect>
                  </div>
                </div>

                {/* Due date */}
                <div>
                  <label className="mb-1 block text-xs font-bold text-room-ink/70">{t.quickCaptureDue}</label>
                  <RoomInput
                    type="datetime-local"
                    value={dueAt}
                    onChange={(e) => setDueAt(e.target.value)}
                    className="font-semibold"
                  />
                </div>

                {/* Repeat */}
                <div>
                  <label className="mb-1 block text-xs font-bold text-room-ink/70">Lặp lại</label>
                  <RoomSelect
                    value={repeatType}
                    onChange={(e) => setRepeatType(e.target.value)}
                    className="font-semibold"
                  >
                    {repeatOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </RoomSelect>
                </div>
              </div>

              {/* Actions */}
              <div className="mt-5 flex gap-3">
                <RoomButton variant="secondary" onClick={onClose} className="flex-1">
                  {t.quickCaptureCancel}
                </RoomButton>
                <RoomButton
                  type="submit"
                  icon={Plus}
                  loading={saving ? 'Đang lưu…' : false}
                  disabled={!title.trim()}
                  className="flex-1"
                >
                  {t.quickCaptureSave}
                </RoomButton>
              </div>
            </form>
          )}

          </div>

          {/* AI Mode Submit */}
          {mode === 'ai' && isPro && (
            <div className="shrink-0 border-t border-room-acorn/15 px-5 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-4">
              <div className="flex gap-3">
                <RoomButton variant="secondary" onClick={onClose} className="flex-1">
                  {t.quickCaptureCancel}
                </RoomButton>
                <RoomButton
                  onClick={handleSubmit}
                  icon={Brain}
                  loading={saving ? 'Đang tạo…' : false}
                  disabled={!inputText.trim()}
                  className="flex-1"
                >
                  {t.aiCreateTask}
                </RoomButton>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  )
}

// Inline i18n for QuickCapture
const app_text = {
  vi: {
    quickCapture: 'Tạo nhanh',
    quickCaptureTitle: 'Tiêu đề công việc',
    quickCapturePlaceholder: 'Nhập tên công việc…',
    quickCaptureCategory: 'Danh mục',
    quickCapturePriority: 'Ưu tiên',
    quickCaptureDue: 'Đến hạn',
    quickCaptureSave: 'Lưu',
    quickCaptureCancel: 'Hủy',
    quickCaptureSuccess: 'Đã tạo công việc!',
    quickCaptureError: 'Lỗi khi tạo công việc',
    aiPlaceholder: 'VD: "Sáng 7h tập gym. Chiều 2h họp team. Tối 8h đọc sách. Nhắc trước 10 phút mỗi cái" – AI tạo nhiều công việc cùng lúc',
    aiParsed: 'AI đã phân tích:',
    aiSuggestBreakdown: 'Gợi ý các bước thực hiện',
    aiSuggestedSteps: 'Các bước gợi ý:',
    aiCreateTask: 'Tạo bằng AI',
    aiVoiceLabel: 'Nói để tạo công việc',
    aiVoiceHint: 'Bấm micro rồi nói một câu — chữ hiện ra trong ô để bạn đọc lại trước khi tạo.',
    aiListening: 'Đang nghe',
  },
  en: {
    quickCapture: 'Quick Capture',
    quickCaptureTitle: 'Task Title',
    quickCapturePlaceholder: 'Enter task name…',
    quickCaptureCategory: 'Category',
    quickCapturePriority: 'Priority',
    quickCaptureDue: 'Due Date',
    quickCaptureSave: 'Save',
    quickCaptureCancel: 'Cancel',
    quickCaptureSuccess: 'Task created!',
    quickCaptureError: 'Error creating task',
    aiPlaceholder: 'e.g. "Gym at 7am. Team meeting at 2pm. Read at 8pm. Remind 10 min before each" – AI creates multiple tasks',
    aiParsed: 'AI parsed:',
    aiSuggestBreakdown: 'Suggest steps',
    aiSuggestedSteps: 'Suggested steps:',
    aiCreateTask: 'Create with AI',
    aiVoiceLabel: 'Speak to create a task',
    aiVoiceHint: 'Tap the mic and say one sentence — the text appears in the box so you can check it before saving.',
    aiListening: 'Listening',
  },
}
