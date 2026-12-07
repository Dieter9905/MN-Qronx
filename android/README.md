# MN-Qronx Android

Ứng dụng Android native (Java + ViewBinding + Material 3) cho hệ thống quản lý công việc
MN-Qronx. App gọi trực tiếp REST API của backend MN-Qronx, mặc định:

```
https://mn-qronx.id.vn/api/v1/
```

## Chức năng

- **Tài khoản**
  - Đăng nhập bằng email/mật khẩu, có nút **Dùng tài khoản demo** điền sẵn thông tin.
  - Đăng ký tài khoản mới, xác minh email bằng mã OTP 6 số.
  - Quên mật khẩu: gửi liên kết đặt lại, mở trang web đặt lại, hoặc dán token trong email.
  - Tự động refresh access token khi gặp 401; giữ đăng nhập giữa các lần mở app.
- **Trang chủ**
  - Lời chào, chuỗi ngày đăng nhập, thống kê Hôm nay / Quá hạn / Sắp tới / Hoàn thành.
  - Danh sách việc quá hạn, đánh dấu hoàn thành nhanh.
- **Công việc**
  - Tìm kiếm, lọc theo chip (Tất cả / Hôm nay / Sắp tới / Quá hạn / Hoàn thành).
  - Tạo, sửa, xóa mềm (thùng rác 30 ngày), hoàn thành / mở lại.
  - Chi tiết công việc: trạng thái, ưu tiên, hạn chót, lặp lại, nhắc nhở, ghi chú, việc con.
  - Tạo/sửa: tiêu đề, mô tả, hạn chót (ngày + giờ), ưu tiên, danh mục, lặp lại, nhắc nhở.
- **Danh mục**
  - Thêm, sửa tên/màu, ẩn/hiện danh mục; hiển thị số việc trong từng danh mục.
- **Hồ sơ**
  - Thông tin người dùng, điểm, chuỗi ngày, số việc hoàn thành.
  - Chọn không gian làm việc (cá nhân / nhóm).
  - Sao chép mã giới thiệu.
  - Đổi mật khẩu (thành công sẽ đăng xuất và yêu cầu đăng nhập lại).
  - Đổi địa chỉ máy chủ API ngay trong app (hữu ích khi chạy backend trong LAN).
  - Đăng xuất.

## Yêu cầu môi trường

| Thành phần | Phiên bản |
|---|---|
| JDK | 17 (khuyến nghị Temurin 17) |
| Gradle | 8.13 (dùng wrapper có sẵn) |
| Android Gradle Plugin | 8.13.0 |
| compileSdk / targetSdk | 36 |
| minSdk | 24 (Android 7.0) |
| Android Studio | Bản mới hỗ trợ AGP 8.13 (Ladybug trở lên) |

> **Quan trọng:** AGP 8.13 từ chối đường dẫn dự án chứa ký tự non-ASCII. Vì vậy dự án được đặt tại
> `V:\MN-Qronx\android` thay vì thư mục có dấu tiếng Việt. Nếu sao chép dự án, hãy giữ đường dẫn ASCII.

## Mở bằng Android Studio

1. `File > Open…`, chọn thư mục `V:\MN-Qronx\android`.
2. Chờ Gradle sync. Nếu báo sai JDK:
   `Settings > Build, Execution, Deployment > Build Tools > Gradle > Gradle JDK` → chọn JDK 17.
3. Chọn thiết bị (emulator hoặc điện thoại thật) rồi bấm **Run**.

Nếu mở lần đầu mà Android Studio hỏi SDK: trỏ tới `C:\Users\<user>\AppData\Local\Android\Sdk`
(hoặc SDK bạn đã cài) và chấp nhận cài SDK Platform 36.

## Cấu hình máy chủ API

Có 3 cách, theo thứ tự ưu tiên:

1. **Ngay trong app (không cần build lại)**
   - Ở màn **Đăng nhập**, bấm dòng `Máy chủ: …` ở cuối màn hình.
   - Hoặc vào **Hồ sơ → Máy chủ API**.
   - Nhập URL đầy đủ, **phải kết thúc bằng dấu `/`**, ví dụ:
     - Production: `https://mn-qronx.id.vn/api/v1/`
     - Backend LAN: `http://192.168.1.10:8081/api/v1/`
2. **Sửa mặc định trong `app/build.gradle`**
   ```groovy
   buildConfigField "String", "API_BASE_URL", "\"https://mn-qronx.id.vn/api/v1/\""
   ```
3. **Chạy backend trên máy tính cùng Wi-Fi**
   - Khởi động backend (mặc định cổng 8081), mở firewall cho cổng đó.
   - Dùng IP LAN của máy tính, ví dụ `http://192.168.1.10:8081/api/v1/`.
   - App đã bật `usesCleartextTraffic` và network security config cho phép HTTP khi test LAN.

Sau khi đổi máy chủ, nếu đang đăng nhập mà token không hợp lệ với server mới, app sẽ tự đăng xuất
về màn Đăng nhập.

## Build và cài đặt

### Dòng lệnh (Windows PowerShell)

```powershell
$env:JAVA_HOME = 'C:\Users\ADMIN\.jdks\temurin-17'
Set-Location V:\MN-Qronx\android
.\gradlew.bat assembleDebug

# Cài lên thiết bị/emulator đang kết nối
adb install -r app\build\outputs\apk\debug\app-debug.apk
```

APK đầu ra:

```
app\build\outputs\apk\debug\app-debug.apk
```

### Android Studio

`Build > Build Bundle(s) / APK(s) > Build APK(s)`, sau đó **Run** để cài trực tiếp.

### Cài lên điện thoại thật

1. Trên điện thoại: bật **Tùy chọn nhà phát triển → Gỡ lỗi USB**.
2. Cắm cáp, chấp nhận hộp thoại cấp quyền RSA.
3. Kiểm tra `adb devices` thấy thiết bị, rồi chạy lệnh cài ở trên (hoặc bấm Run trong Android Studio).

Bản `debug` ký bằng debug keystore nên cài trực tiếp được. Bản `release` hiện chưa cấu hình
signing config; nếu cần phát hành, tạo keystore và bổ sung `signingConfigs` trước khi build release.

## Tài khoản demo

Ở màn **Đăng nhập**, bấm **Dùng tài khoản demo** để điền sẵn email/mật khẩu của tài khoản demo,
sau đó bấm **Đăng nhập**. Thông tin đăng nhập demo được cấu hình trong `LoginActivity` và không
công bố trong tài liệu này.

> Tài khoản demo dùng chung và có thể bị người khác thay đổi dữ liệu. Không dùng để lưu thông tin thật.

## Kiến trúc mã nguồn

```
app/src/main/java/vn/mnqronx/app/
├── MNQronxApp.java              # Application, khởi tạo SessionManager
├── data/
│   ├── ApiClient.java           # Retrofit + OkHttp + AuthInterceptor + TokenAuthenticator
│   ├── ApiService.java          # Khai báo toàn bộ endpoint REST
│   ├── ApiUtils.java            # Bóc envelope {success, message, data, errors}
│   ├── AuthInterceptor.java     # Gắn Bearer token + header X-Workspace
│   ├── SessionManager.java      # SharedPreferences "mnqronx_session"
│   ├── TokenAuthenticator.java  # Tự refresh token khi 401
│   └── model/                   # POJO Gson (Task, Category, User, Workspace, …)
├── ui/
│   ├── MainActivity.java        # Bottom navigation: Trang chủ / Công việc / Danh mục / Hồ sơ
│   ├── auth/                    # Login, Register (OTP), ForgotPassword
│   ├── home/                    # Thống kê + việc quá hạn
│   ├── tasks/                   # Danh sách, chi tiết, tạo/sửa
│   ├── categories/              # Danh mục + adapter
│   └── profile/                 # Hồ sơ, đổi mật khẩu, workspace, server, logout
└── util/                        # DateUtils, UiUtils, AvatarLoader, ServerDialog
```

- Toàn bộ giao diện dùng **XML layout + ViewBinding**, không dùng Compose.
- Material 3 (`com.google.android.material:material:1.13.0`), RecyclerView, SwipeRefreshLayout.
- Retrofit 2.11 + Gson + OkHttp 4.12; Glide 4.16 cho avatar.
- Java 17, bật `coreLibraryDesugaring` để dùng `java.time` trên minSdk 24.

### Xác thực và phiên đăng nhập

- Đăng nhập trả `accessToken`, `refreshToken`, `user`; lưu trong `SharedPreferences` tên `mnqronx_session`.
- Mọi request gắn `Authorization: Bearer <accessToken>`.
- Header `X-Workspace` chỉ gửi khi workspace là `STUDENT` hoặc `TEAM`; workspace `PERSONAL` không gửi.
- Khi gặp `401`, `TokenAuthenticator` gọi `POST auth/refresh-token` một lần, lưu token mới và retry request.
  Nếu refresh thất bại, app xóa phiên và đưa về màn Đăng nhập.

## Phạm vi và giới hạn hiện tại

- **Không** tích hợp Google OAuth trong app Android; app dùng email/mật khẩu, OTP đăng ký và
  token đặt lại mật khẩu (dán tay hoặc mở web).
- **Chưa có** push notification/FCM hay thông báo cục bộ. Màn chi tiết chỉ hiển thị danh sách
  nhắc nhở đã đặt; backend/web chịu trách nhiệm gửi nhắc.
- Nhắc nhở chỉ đặt được khi **tạo** công việc. Khi sửa công việc, trường nhắc nhở bị khóa và
  giữ nguyên nhắc cũ để tránh ghi đè ngoài ý muốn.
- Xóa công việc là **xóa mềm**: vào thùng rác 30 ngày, có thể khôi phục từ web.
- Không có endpoint xóa danh mục; app chỉ thêm, sửa và ẩn/hiện danh mục.
- Giao diện tiếng Việt, định dạng ngày `vi-VN`.

## Xử lý sự cố

| Hiện tượng | Cách xử lý |
|---|---|
| Gradle sync lỗi `Unsupported class file major version` | Đặt Gradle JDK = 17 trong Android Studio |
| AGP báo lỗi đường dẫn / ký tự lạ | Chuyển dự án sang đường dẫn ASCII, ví dụ `V:\MN-Qronx\android` |
| App báo lỗi mạng, không đăng nhập được | Kiểm tra URL kết thúc bằng `/`; backend còn chạy; điện thoại cùng mạng LAN; thử mở URL bằng trình duyệt |
| Đổi sang backend LAN nhưng vẫn lỗi | Dùng đúng IP LAN (không dùng `localhost` trên điện thoại), mở firewall cổng backend |
| `adb devices` không thấy điện thoại | Bật Gỡ lỗi USB, đổi cáp, chấp nhận RSA, cài driver USB (Windows) |
| Đăng nhập demo thất bại | Tài khoản demo có thể đã bị đổi mật khẩu; liên hệ quản trị backend |

## Phiên bản

- `versionName`: 1.0.0 (`versionCode` 1)
- Package: `vn.mnqronx.app`
