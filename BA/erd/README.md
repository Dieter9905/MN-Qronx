# ERD tổng MN-Qronx

Sơ đồ thực thể – quan hệ đầy đủ của schema Prisma đang chạy, dùng cho báo cáo và tra cứu nhanh.

| | |
|---|---|
| Nguồn sự thật | `backend/prisma/schema.prisma` |
| Quy mô | **34 model**, **39 khóa ngoại thật**, **2 quan hệ logic** |
| Khổ bản in | 841 × 569 mm (tỉ lệ 6800 × 4600 px) |
| Định dạng | PNG (báo cáo), SVG (sửa/zoom), PDF vector (in) |

## Tệp trong thư mục

| Tệp | Dùng để |
|---|---|
| `gen-erd.mjs` | Sinh SVG/HTML từ schema Prisma; có router A* tránh bảng và ghi chú |
| `erd-tong.svg` | Bản vector đầy đủ (có bóng đổ) |
| `erd-tong.html` | Mở bằng trình duyệt để xem/phóng to |
| `erd-tong-print.html` | Bản in không bóng đổ — dùng để xuất PDF vector |
| `erd-tong.pdf` | Bản in 1 trang, chữ vector, không ảnh raster |

Ảnh dùng trong báo cáo: `../images/erd-tong.png` (và `../images/erd-tong.svg`).

## Tái tạo

Yêu cầu Node.js 20+ và Chrome/Edge.

```powershell
# 1. Sinh SVG + HTML (đọc schema ở ../../backend/prisma/schema.prisma)
node BA\erd\gen-erd.mjs

# 2. Xuất PNG 6800×4600
& "C:\Program Files\Google\Chrome\Application\chrome.exe" `
  --headless=new --disable-gpu --no-sandbox --hide-scrollbars `
  --force-device-scale-factor=1 --window-size=6800,4600 `
  --screenshot="BA\images\erd-tong.png" `
  "file:///V:/MN-Qronx/BA/erd/erd-tong.html"

# 3. Xuất PDF vector (dùng bản không bóng đổ)
& "C:\Program Files\Google\Chrome\Application\chrome.exe" `
  --headless=new --disable-gpu --no-sandbox --no-pdf-header-footer `
  --print-to-pdf="BA\erd\erd-tong.pdf" `
  "file:///V:/MN-Qronx/BA/erd/erd-tong-print.html"
```

Có thể trỏ schema khác bằng biến môi trường, ví dụ:

```powershell
$env:ERD_SCHEMA = "D:\schema.prisma"; node BA\erd\gen-erd.mjs
```

## Quy ước vẽ

- Chia **7 nhóm nghiệp vụ**: Tài khoản & xác thực; Công việc & không gian; Lịch & trường học; Thiết bị & thông báo; Gói & thanh toán; Tăng trưởng; Hỗ trợ khách hàng.
- Ký hiệu crow’s foot: đầu “nhiều” nằm ở bảng giữ **khóa ngoại**, đầu “một” nằm ở bảng được tham chiếu.
- Đường vuông góc, bo góc nhẹ; màu đường theo nhóm của bảng con.
- `PK` / `FK` / `UK` là nhãn cột khóa; cột nghiệp vụ chỉ liệt kê các cột chính, không phải toàn bộ schema.
- Nét đứt + nhãn là **quan hệ logic không có FK**:
  - `EmailVerificationCode.email` khớp `User.email`;
  - `BillingEvent.orderId` khớp `PaymentOrder.orderId`.
- Cố ý **không** vẽ FK cho `User.referrerId` và `Task.turnAssigneeId` (xem ghi chú “BA QUAN HỆ KHÔNG KHÓA NGOẠI” trên sơ đồ).
- 5 bảng không có khóa ngoại: `Role`, `EmailVerificationCode`, `AppSetting`, `BillingEvent`, `BillingSetting`.

## Khi schema thay đổi

1. Cập nhật danh sách bảng/cột trong `gen-erd.mjs` (mục `T`) và danh sách quan hệ (mục `E`).
2. Chạy lại generator — script tự đối chiếu từng model/cột với `schema.prisma` và dừng nếu có tên sai.
3. Kiểm tra log: phải ra `34 model, 39 FK that` (hoặc số mới), không có `NO ROUTE`.
4. Xuất lại PNG/PDF theo lệnh trên; mở ảnh kiểm tra các vùng User, Task, Commerce, Notify.
