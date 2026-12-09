// ─── Bảng quy đổi "Tiết" → giờ cho cổng trường KHÔNG hiển thị giờ cụ thể ───
// Nhiều cổng chỉ ghi "Tiết: 7 - 11" chứ không có "13:00 - 15:30" trên lưới
// TKB — tra theo domain cổng trường (tên miền public GET lúc đọc TKB, không
// cần đăng nhập) để suy ra giờ thật. Thêm trường mới = thêm 1 mục ở đây,
// không đụng vào logic đọc bảng.
export const PERIOD_TABLES_BY_HOST = {
  // ĐH Nguyễn Tất Thành — theo "Quy định 02/QyĐ-NTT" 22/02/2022, công bố tại
  // phongdaotao.ntt.edu.vn/sinh-vien/tin-tuc/quy-dinh-thoi-gian-day-hoc-thi.html
  'ntt.edu.vn': [
    ['07:00', '07:50'], ['07:50', '08:40'], ['08:40', '09:30'],
    ['09:40', '10:30'], ['10:30', '11:20'], ['11:20', '12:10'],
    ['13:00', '13:50'], ['13:50', '14:40'], ['14:40', '15:30'],
    ['15:40', '16:30'], ['16:30', '17:20'], ['17:20', '18:10'],
    ['18:15', '19:05'], ['19:05', '19:55'], ['20:05', '20:55'],
    ['20:55', '21:45'],
  ],
}

/** Trả về bảng tiết→giờ khớp domain (hoặc subdomain của nó), null nếu chưa có. */
export function periodTableForHost(hostname) {
  const h = String(hostname || '').toLowerCase()
  for (const suffix of Object.keys(PERIOD_TABLES_BY_HOST)) {
    if (h === suffix || h.endsWith('.' + suffix)) return PERIOD_TABLES_BY_HOST[suffix]
  }
  return null
}

export default { PERIOD_TABLES_BY_HOST, periodTableForHost }
