// ─── HTTP client dùng chung cho các adapter cổng trường ────────────────────
// Cookie jar tối giản (CAS/ASP.NET đặt phiên qua Set-Cookie, mỗi request phải
// gửi lại) + hàm theo dõi chuyển hướng thủ công. Điểm quan trọng: khi theo
// "location" của một chuyển hướng, URL tương đối phải được nối với URL của
// CHÍNH response đang xét (res.url) — KHÔNG phải một host cố định nào — nếu
// không request kế tiếp sẽ đi nhầm server (đã từng xảy ra ở adapter HCMUT: form
// CAS redirect sang sso.hcmut.edu.vn nhưng action tương đối lại bị nối nhầm vào
// app shell mybk.hcmut.edu.vn, khiến đăng nhập luôn thất bại dù đúng mật khẩu).

export function createCookieClient() {
  const jar = new Map()

  async function request(url, { method = 'GET', headers = {}, body, redirect = 'manual', timeoutMs = 15_000 } = {}) {
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ')
    const res = await fetch(url, {
      method,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) MN-Qronx/1.2',
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
      body,
      redirect,
      signal: AbortSignal.timeout(timeoutMs),
    })
    for (const raw of res.headers.getSetCookie?.() || []) {
      const pair = raw.split(';')[0]
      const i = pair.indexOf('=')
      if (i > 0) jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim())
    }
    return res
  }

  return request
}

/**
 * Gửi 1 request rồi tự theo "location" (redirect: 'manual') tối đa maxHops lần,
 * luôn resolve URL tương đối theo URL của response VỪA NHẬN (không phải base cố
 * định). Trả về response cuối cùng (không còn redirect hoặc hết lượt).
 */
export async function followRedirects(request, url, opts = {}, maxHops = 5) {
  let currentUrl = url
  let currentOpts = opts
  let res = await request(currentUrl, { ...currentOpts, redirect: 'manual' })

  for (let hop = 0; hop < maxHops; hop += 1) {
    if (![301, 302, 303, 307, 308].includes(res.status)) break
    const location = res.headers.get('location')
    if (!location) break
    currentUrl = new URL(location, res.url || currentUrl).href
    // Sau chuyển hướng đầu tiên, các lượt sau luôn là GET (đúng ngữ nghĩa HTTP
    // redirect cho 301/302/303; 307/308 lẽ ra giữ method/body nhưng cổng trường
    // trong thực tế hầu như không dùng 307/308 cho luồng đăng nhập).
    currentOpts = { headers: currentOpts.headers }
    res = await request(currentUrl, { ...currentOpts, method: 'GET', redirect: 'manual' })
  }
  return res
}

export default { createCookieClient, followRedirects }
