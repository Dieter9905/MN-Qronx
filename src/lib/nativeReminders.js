import { getUpcomingReminders } from '../services/reminderService'

// ─── Báo nhắc nền cho app Android (Capacitor) ─────────────────────────
//
// Web dựa vào AlarmContext: poll /reminders/due mỗi chu kỳ trong khi app MỞ,
// hiện báo thức toàn màn hình — vẫn hoạt động y nguyên trong WebView khi app
// đang mở, không đụng tới. Lỗ hổng chỉ nằm ở lúc app ĐÓNG/chạy nền: không có
// JS nào đang chạy để poll, và Web Push (service worker) không chạy ổn định
// trong WebView Android. Giải pháp: lên lịch báo native TRƯỚC qua
// LocalNotifications — Android tự bắn đúng giờ bằng AlarmManager, không cần
// JS sống tới lúc đó. Không thay cho báo thức toàn màn hình + hoãn 3 lần khi
// app đang mở — đó vẫn là AlarmContext/AlarmOverlay cũ, không đụng.

let syncing = false

export async function syncNativeReminders() {
  if (!window.Capacitor?.isNativePlatform?.() || syncing) return
  syncing = true
  try {
    const { LocalNotifications } = await import('@capacitor/local-notifications')

    let perm = await LocalNotifications.checkPermissions()
    if (perm.display !== 'granted') {
      // Có thể xin quyền (main.jsx) đang chạy song song, chưa kịp xong lúc
      // sync lần đầu này — tự xin lại ở đây thay vì bỏ cuộc im lặng, nếu
      // không app sẽ không bao giờ lên lịch báo nào cho tới khi resume.
      perm = await LocalNotifications.requestPermissions()
      if (perm.display !== 'granted') return
    }

    const res = await getUpcomingReminders(14)
    if (!res.success) return

    const upcoming = (res.data || []).filter((r) => r.status === 'SCHEDULED' && r.remindAt && r.task?.title)

    // Dọn sạch rồi lên lịch lại từ danh sách mới nhất — đơn giản, không sợ
    // rác hay trùng lặp khi task đổi giờ/bị xoá/đã xong.
    const pending = await LocalNotifications.getPending()
    if (pending.notifications.length) {
      await LocalNotifications.cancel({ notifications: pending.notifications.map((n) => ({ id: n.id })) })
    }

    if (!upcoming.length) return

    await LocalNotifications.schedule({
      notifications: upcoming.map((r) => ({
        id: r.reminderId,
        title: 'Đến giờ: ' + r.task.title,
        body: 'MN-Qronx nhắc bạn công việc này đã đến hạn.',
        schedule: { at: new Date(r.remindAt), allowWhileIdle: true },
        channelId: 'reminders',
      })),
    })
  } catch (err) {
    console.warn('[native] Không đồng bộ được báo nhắc:', err?.message)
  } finally {
    syncing = false
  }
}

/** Gọi một lần lúc app khởi động (xem App.jsx) — tự đồng bộ lại mỗi khi app quay lại foreground. */
export function registerNativeReminderSync() {
  if (!window.Capacitor?.isNativePlatform?.()) return

  import('@capacitor/local-notifications').then(({ LocalNotifications }) =>
    // Kênh riêng, độ ưu tiên cao — không thì Android có thể lẳng lặng không
    // hiện heads-up cho kênh mặc định. Tạo lại nhiều lần vô hại (idempotent).
    LocalNotifications.createChannel({
      id: 'reminders',
      name: 'Nhắc việc đến hạn',
      description: 'Báo khi công việc tới giờ hẹn',
      importance: 5,
      visibility: 1,
      vibration: true,
    }).catch(() => {}),
  )

  syncNativeReminders()
  import('@capacitor/app').then(({ App }) => {
    App.addListener('appStateChange', ({ isActive }) => {
      if (isActive) syncNativeReminders()
    })
  })
}
