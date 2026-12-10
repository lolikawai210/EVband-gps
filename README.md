# MotoBand GPS (Capacitor - Hỗ trợ Android & iOS)

Ứng dụng đồng hồ đo tốc độ GPS & ghi lại cung đường phong cách **MotoBand**, xây dựng bằng **HTML / CSS / JS + Capacitor** (kiểu Cordova thế hệ mới) chạy được trên cả **Android** và **iOS**.

## Tính năng có sẵn
- **Đồng hồ tốc độ GPS (km/h)** dạng cung tròn thể thao + số lớn dễ nhìn.
- **Đo góc nghiêng vào cua (Lean Angle)**: đọc cảm biến nghiêng, lưu Max Trái / Max Phải, có nút `Đặt 0°` để cân chỉnh theo giá đỡ điện thoại.
- **Đo tăng tốc 0–60 km/h & 0–100 km/h** tự động khi xe đứng yên rồi vặn ga.
- **Thống kê chuyến đi**: `Max Speed`, `Avg Speed`, `Quãng đường (km)`, `Thời gian chạy thực tế` (tự tạm dừng khi dừng đèn đỏ `< 2 km/h`), `Độ cao (m)`.
- **Bản đồ lộ trình trực tiếp** (Leaflet + bản đồ nền tối), tự bám theo xe hoặc phóng to toàn màn hình.
- **Chế độ HUD**: lật gương để phản chiếu.
- **Chế độ Demo**: mô phỏng chạy đèo Hải Vân để test ngay trên máy tính mà không cần mang xe ra đường.
- **Lịch sử chuyến đi**: lưu vào `localStorage`, bấm **Xem lộ trình** để vẽ lại đường đã đi.

## Cách chạy thử ngay trên máy tính
```bash
npm run dev
```
Mở link localhost hiện ra trên trình duyệt, bấm nút **Demo** ở góc trên để xem đồng hồ tốc độ, góc nghiêng và bản đồ hoạt động.

## Build ra Android & iOS
Mỗi lần sửa code web, chạy lệnh đồng bộ:
```bash
npm run cap:sync
```

- **Mở project Android (Android Studio):**
  ```bash
  npx cap open android
  ```
- **Mở project iOS (cần macOS + Xcode):**
  ```bash
  npx cap open ios
  ```

## Build APK & IPA tự động bằng GitHub Actions
Dự án đã có sẵn file workflow tại `.github/workflows/build.yml`:
1. Tạo repo trên GitHub và đẩy code lên nhánh `main` (hoặc `master`).
2. Vào tab **Actions** trên GitHub để xem quá trình build (có thể bấm **Run workflow** để chạy thủ công).
3. Tải file kết quả trong mục **Artifacts**:
   - `motoband-android-debug-apk` (`app-debug.apk`): cài trực tiếp lên máy Android để test.
   - `motoband-ios-unsigned-ipa` (`motoband-unsigned.ipa`): bản iOS chưa ký; dùng công cụ như **Sideloadly** hoặc **AltStore** (ký bằng Apple ID miễn phí, hạn 7 ngày) để cài lên iPhone test. Nếu có tài khoản Apple Developer (99 USD/năm), có thể thêm chứng chỉ `.p12` + `.mobileprovision` vào GitHub Secrets để ký trực tiếp.

