// ─── Adapter tổng quát: đăng nhập trực tiếp bằng form HTML thường ──────────
// Nhiều cổng quản lý đào tạo (qldt) VN dùng form HTML thường (kể cả ASP.NET
// WebForms với __VIEWSTATE/__EVENTVALIDATION) — adapter này tự đọc form đăng
// nhập trên trang do người dùng dán link, điền tài khoản/mật khẩu vào đúng
// field, theo dõi chuyển hướng rồi đọc bảng TKB bằng parser HTML có sẵn
// (parseTimetableHtml). KHÔNG hoạt động với cổng dùng JavaScript render form,
// CAPTCHA hay OTP/2FA — những trường hợp đó dùng adapter CUSTOM (cookie qua
// tiện ích mở rộng, người dùng tự đăng nhập trong trình duyệt) làm dự phòng.
import ApiError from '../../utils/ApiError.js'
import { isPublicHttpsUrl } from '../../utils/publicUrl.js'
import { createCookieClient, followRedirects } from './httpClient.js'
import { parseTimetableHtml, decodeEntities } from './htmlTimetable.js'
import { periodTableForHost } from './periodTables.js'

const TIMEOUT_MS = 20_000
const MAX_BYTES = 4 * 1024 * 1024
const SKIP_TYPES = new Set(['submit', 'button', 'reset', 'image', 'file'])

// Đọc thuộc tính của 1 thẻ mở (vd nội dung bên trong "<input ...>") — không
// quan tâm thứ tự thuộc tính, chấp nhận nháy đơn/kép hoặc thuộc tính boolean
// (như "checked", "required" không có giá trị).
function parseAttrs(openTag) {
  const attrs = {}
  const re = /([a-zA-Z0-9_-]+)\s*=\s*"([^"]*)"|([a-zA-Z0-9_-]+)\s*=\s*'([^']*)'|([a-zA-Z0-9_-]+)(?=[\s/>])/g
  let m
  while ((m = re.exec(openTag))) {
    if (m[1] !== undefined) attrs[m[1].toLowerCase()] = decodeEntities(m[2])
    else if (m[3] !== undefined) attrs[m[3].toLowerCase()] = decodeEntities(m[4])
    else if (m[5] !== undefined) attrs[m[5].toLowerCase()] = ''
  }
  return attrs
}

function findForms(html) {
  const forms = []
  const formRe = /<form\b([^>]*)>([\s\S]*?)<\/form>/gi
  let m
  while ((m = formRe.exec(html))) forms.push({ attrs: parseAttrs(m[1]), body: m[2] })
  return forms
}

function findInputs(formBody) {
  const inputs = []
  const inputRe = /<input\b([^>]*)\/?>/gi
  let m
  while ((m = inputRe.exec(formBody))) inputs.push(parseAttrs(m[1]))
  return inputs
}

const hasPasswordField = (inputs) => inputs.some((i) => (i.type || 'text').toLowerCase() === 'password')

/** Tìm form đăng nhập (chứa input password) trong trang HTML, gom sẵn mọi field (kể
 * cả hidden token như __VIEWSTATE) rồi trả { action, method, fields, usernameField, passwordField }. */
function findLoginForm(html, pageUrl) {
  for (const form of findForms(html)) {
    const inputs = findInputs(form.body)
    if (!hasPasswordField(inputs)) continue

    const fields = {}
    let usernameField = null
    let passwordField = null
    for (const input of inputs) {
      const name = input.name
      if (!name) continue
      const type = (input.type || 'text').toLowerCase()
      if (SKIP_TYPES.has(type)) continue
      if (type === 'password') {
        passwordField = name
        continue
      }
      if (type === 'checkbox' || type === 'radio') {
        if (input.checked !== undefined) fields[name] = input.value ?? 'on'
        continue
      }
      fields[name] = input.value ?? ''
      // input text/email đầu tiên không phải password = field tài khoản
      if (!usernameField && (type === 'text' || type === 'email')) usernameField = name
    }
    if (!passwordField) continue

    const action = form.attrs.action ? new URL(form.attrs.action, pageUrl).href : pageUrl
    const method = (form.attrs.method || 'post').toLowerCase()
    return { action, method, fields, usernameField, passwordField }
  }
  return null
}

const looksLikeLoginPage = (html) => findForms(html).some((f) => hasPasswordField(findInputs(f.body)))

export const meta = {
  code: 'GENERIC',
  name: 'Trường khác (đăng nhập trực tiếp)',
  portal: null,
  usernameLabel: 'Tài khoản đăng nhập cổng trường',
  usernamePlaceholder: 'vd: MSSV hoặc email trường',
  requiresLoginUrl: true,
  note: 'Thử đăng nhập bằng form đăng nhập thường của cổng trường. Nếu cổng trường dùng JavaScript/captcha/OTP, dùng cách "qua tiện ích mở rộng" bên dưới thay thế.',
}

/** Đăng nhập + lấy TKB bằng cách tự đọc form HTML. Trả { slots, studentId: null, studentName: null }. */
export async function fetchTimetable({ username, password, loginUrl, timetableUrl }) {
  if (!isPublicHttpsUrl(loginUrl)) {
    throw ApiError.badRequest('Link trang đăng nhập phải là https:// công khai của trường')
  }
  if (!isPublicHttpsUrl(timetableUrl)) {
    throw ApiError.badRequest('Link trang thời khoá biểu phải là https:// công khai của trường')
  }

  const request = createCookieClient()

  let loginHtml
  try {
    const loginRes = await request(loginUrl, { method: 'GET', timeoutMs: TIMEOUT_MS })
    loginHtml = await loginRes.text()
  } catch (err) {
    throw ApiError.badRequest(
      err?.name === 'TimeoutError' ? 'Trang đăng nhập phản hồi quá lâu — thử lại sau' : 'Không mở được trang đăng nhập của trường'
    )
  }

  const form = findLoginForm(loginHtml, loginUrl)
  if (!form) {
    throw ApiError.badRequest(
      'Không tìm thấy form đăng nhập (tài khoản/mật khẩu) trên trang này — kiểm tra lại link, hoặc cổng trường dùng JavaScript mà hệ thống chưa đọc được'
    )
  }

  const body = { ...form.fields }
  if (form.usernameField) body[form.usernameField] = username
  body[form.passwordField] = password

  let postRes
  try {
    postRes = await followRedirects(request, form.action, {
      method: form.method === 'get' ? 'GET' : 'POST',
      headers: form.method === 'get' ? {} : { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.method === 'get' ? undefined : new URLSearchParams(body).toString(),
      timeoutMs: TIMEOUT_MS,
    })
  } catch (err) {
    throw ApiError.badRequest(
      err?.name === 'TimeoutError' ? 'Cổng trường phản hồi quá lâu khi đăng nhập — thử lại sau' : 'Không kết nối được cổng trường để đăng nhập'
    )
  }

  const postHtml = await postRes.text()
  if (looksLikeLoginPage(postHtml)) {
    throw ApiError.badRequest(
      'Sai tài khoản/mật khẩu, hoặc cổng trường cần thêm bước xác thực (OTP/captcha) mà hệ thống chưa hỗ trợ — dùng cách "qua tiện ích mở rộng" bên dưới thay thế'
    )
  }

  let ttRes
  try {
    ttRes = await request(timetableUrl, { method: 'GET', timeoutMs: TIMEOUT_MS })
  } catch (err) {
    throw ApiError.badRequest(
      err?.name === 'TimeoutError' ? 'Trang thời khoá biểu phản hồi quá lâu — thử lại sau' : 'Không mở được trang thời khoá biểu'
    )
  }

  const finalUrl = ttRes.url || timetableUrl
  if (/login|signin|dang-nhap|dangnhap/i.test(finalUrl) && !/login|signin|dang-nhap|dangnhap/i.test(timetableUrl)) {
    throw ApiError.badRequest('Phiên đăng nhập không giữ được khi mở trang thời khoá biểu — kiểm tra lại link trang TKB')
  }
  if (ttRes.status === 401 || ttRes.status === 403) {
    throw ApiError.badRequest('Trường từ chối truy cập trang thời khoá biểu sau khi đăng nhập')
  }
  if (!ttRes.ok) throw ApiError.badRequest(`Trang thời khoá biểu trả lỗi HTTP ${ttRes.status}`)

  const buf = Buffer.from(await ttRes.arrayBuffer())
  if (buf.length > MAX_BYTES) throw ApiError.badRequest('Trang thời khoá biểu quá lớn để đọc an toàn')
  const ttHtml = buf.toString('utf8')

  if (looksLikeLoginPage(ttHtml)) {
    throw ApiError.badRequest('Trang thời khoá biểu lại hiện form đăng nhập — phiên không giữ được, kiểm tra lại link')
  }

  const periodTable = periodTableForHost(new URL(timetableUrl).hostname)
  const slots = parseTimetableHtml(ttHtml, periodTable)
  if (!slots.length) {
    throw ApiError.badRequest('Không đọc được bảng thời khoá biểu trên trang này — kiểm tra lại đúng trang TKB (có bảng Thứ/Tiết)')
  }

  return { slots, studentId: null, studentName: null }
}

export default { meta, fetchTimetable }
