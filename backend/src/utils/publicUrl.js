// ─── Chặn SSRF cho URL do người dùng dán vào (lịch .ics / CSV / trang trường) ───
// Dùng chung cho mọi nơi nhận URL công khai từ người dùng: chỉ https, không host
// nội bộ/LAN — gộp lại một chỗ để tránh lặp regex và lệch nhau giữa các nơi gọi.
const PRIVATE_HOST_RE = /^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.|::1|\[?fd)/i

export function isPublicHttpsUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl))
    if (u.protocol !== 'https:') return false
    return !PRIVATE_HOST_RE.test(u.hostname)
  } catch {
    return false
  }
}

export default { isPublicHttpsUrl }
