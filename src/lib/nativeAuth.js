import { API_BASE_URL } from '../services/apiClient'
import { setSession } from '../services/session'

// ─── Đăng nhập Google trong vỏ Capacitor ─────────────────────────────
//
// Google chặn đăng nhập trong WebView nhúng (app trông như "WebView", Google
// trả lỗi "trình duyệt này có thể không an toàn") — buộc phải mở bằng trình
// duyệt ngoài thật (Custom Tab qua @capacitor/browser). Sau khi xong, backend
// không redirect về https://mn-qronx.id.vn nữa (đó là trang web, không phải
// app) mà về custom scheme vn.mnqronx.app://oauth-callback — Android nhận
// link này và mở lại app qua intent-filter (xem AndroidManifest), Capacitor
// bắn sự kiện appUrlOpen, handleOAuthDeepLink xử lý y như OAuthCallbackPage
// vẫn làm cho web.

let listenerPromise = null

export async function startGoogleLogin() {
  if (!window.Capacitor?.isNativePlatform?.()) {
    window.location.href = `${API_BASE_URL}/auth/google`
    return
  }
  const { Browser } = await import('@capacitor/browser')
  await Browser.open({ url: `${API_BASE_URL}/auth/google?platform=app` })
}

/** Gọi một lần lúc app khởi động (xem main.jsx) — không làm gì trên web/desktop. */
export function registerOAuthDeepLinkListener({ navigate, refresh }) {
  if (!window.Capacitor?.isNativePlatform?.() || listenerPromise) return
  listenerPromise = (async () => {
    const [{ App }, { Browser }] = await Promise.all([
      import('@capacitor/app'),
      import('@capacitor/browser'),
    ])
    App.addListener('appUrlOpen', async ({ url }) => {
      if (!url || !url.startsWith('vn.mnqronx.app://oauth-callback')) return
      try {
        await Browser.close()
      } catch {
        /* có thể đã tự đóng */
      }

      const params = new URL(url).searchParams
      const error = params.get('error')
      const accessToken = params.get('accessToken')
      const refreshToken = params.get('refreshToken')

      if (error || !accessToken || !refreshToken) {
        navigate(`/login?error=${error || 'google'}`, { replace: true })
        return
      }

      setSession({ accessToken, refreshToken, user: null })
      let user = null
      for (let attempt = 0; attempt < 2 && !user; attempt += 1) {
        try {
          user = await refresh()
        } catch {
          /* đường truyền chập chờn — thử lại */
        }
        if (!user && attempt === 0) await new Promise((r) => setTimeout(r, 600))
      }
      navigate(user ? (user.role === 'ADMIN' ? '/admin' : '/app') : '/login?error=google', { replace: true })
    })
  })()
}
