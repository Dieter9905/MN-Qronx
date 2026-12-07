// Xin quyền native khi app chạy trong vỏ Capacitor (Android) — không đụng gì
// khi chạy trên trình duyệt thường hay app desktop (WebView2), vì
// window.Capacitor chỉ tồn tại trong vỏ Capacitor.
export async function requestNativePermissionsIfNeeded() {
  if (!window.Capacitor?.isNativePlatform?.()) return

  try {
    const { LocalNotifications } = await import('@capacitor/local-notifications')
    await LocalNotifications.requestPermissions()
  } catch (err) {
    console.warn('[native] Không xin được quyền thông báo cục bộ:', err?.message)
  }
}
