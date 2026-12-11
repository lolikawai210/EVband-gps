<div align="center">

# EVband

**Đồng hồ GPS, ghi hành trình, bộ đàm và cộng đồng cho anh em chạy xe**

[![Phiên bản](https://img.shields.io/github/v/release/lolikawai210/EVband-gps?label=phi%C3%AAn%20b%E1%BA%A3n&color=ffcf00)](https://github.com/lolikawai210/EVband-gps/releases/latest)
[![Lượt tải](https://img.shields.io/github/downloads/lolikawai210/EVband-gps/total?label=l%C6%B0%E1%BB%A3t%20t%E1%BA%A3i&color=2b8cf0)](https://github.com/lolikawai210/EVband-gps/releases)
[![Build](https://github.com/lolikawai210/EVband-gps/actions/workflows/build.yml/badge.svg)](https://github.com/lolikawai210/EVband-gps/actions/workflows/build.yml)
[![Giấy phép MIT](https://img.shields.io/badge/gi%E1%BA%A5y%20ph%C3%A9p-MIT-43c59e)](LICENSE)
![Nền tảng](https://img.shields.io/badge/Android%20%7C%20iOS-1f1f1f)

[**Tải cho Android (APK)**](https://github.com/lolikawai210/EVband-gps/releases/latest/download/EVband.apk) · [**Tải cho iPhone (IPA)**](https://github.com/lolikawai210/EVband-gps/releases/latest/download/EVband.ipa)

<img src="docs/anh/dong-ho.png" width="23%" alt="Đồng hồ tốc độ" /> <img src="docs/anh/trang-chinh.png" width="23%" alt="Trang chính và bảng xếp hạng" /> <img src="docs/anh/ban-do-doan.png" width="23%" alt="Bản đồ đoàn" /> <img src="docs/anh/trang-ca-nhan.png" width="23%" alt="Trang cá nhân" />

<sub>Ảnh chụp với dữ liệu mẫu</sub>

</div>

## Mục lục
- [Tính năng](#tính-năng)
- [Cài đặt](#cài-đặt)
- [Gặp lỗi thường gặp](#gặp-lỗi-thường-gặp)
- [Quyền riêng tư](#quyền-riêng-tư)
- [Dành cho lập trình viên](#dành-cho-lập-trình-viên)
- [Góp ý và đóng góp](#góp-ý-và-đóng-góp)
- [Ủng hộ](#ủng-hộ)
- [Giấy phép](#giấy-phép)

## Tính năng

| | |
|---|---|
| **Đồng hồ GPS** | Tốc độ, quãng đường, độ cao, thời gian lái, góc nghiêng, 0–60, 0–100, 0–400 m, chế độ HUD phản chiếu lên kính |
| **Hành trình** | Ghi đường đi trên bản đồ, biểu đồ tổng kết, xuất ảnh, lịch sử chuyến đi |
| **Bộ đàm đoàn** | Nói chuyện qua 4G hoặc Wi-Fi nội bộ, phòng có ID và mật khẩu, mời bạn bè vào phòng |
| **Bản đồ đoàn** | Xem vị trí, tốc độ và khoảng cách từng người trong phòng |
| **Cộng đồng** | Đăng ảnh cho bạn bè hoặc mọi người, kết bạn bằng mã QR, nhắn tin |
| **Xếp hạng** | Chuyến xa nhất, chạy nhanh nhất, danh hiệu theo ODO, trang cá nhân ẩn/hiện từng thông số |

## Cài đặt

### Android (6.0 trở lên)
1. Tải [EVband.apk](https://github.com/lolikawai210/EVband-gps/releases/latest/download/EVband.apk) rồi mở file để cài.
2. Máy hỏi thì cho phép cài từ nguồn này.
3. Lần đầu mở app, chọn **Cho phép khi dùng ứng dụng** và bật **Vị trí chính xác**.

Có bản mới thì tải về cài đè, không cần gỡ bản cũ.

### iPhone (iOS 14 trở lên)
1. Tải [EVband.ipa](https://github.com/lolikawai210/EVband-gps/releases/latest/download/EVband.ipa).
2. Cài bằng **TrollStore**. Máy không có TrollStore thì ký lại bằng **Sideloadly** hoặc **AltStore**.

## Gặp lỗi thường gặp

| Lỗi | Cách xử lý |
|---|---|
| Không bắt GPS | Vào Cài đặt > Ứng dụng > EVband > Quyền > Vị trí, bật **Vị trí chính xác**, rồi ra chỗ thoáng |
| Đồng hồ kẹt ở 0 | Cập nhật lên [bản mới nhất](https://github.com/lolikawai210/EVband-gps/releases/latest) |
| Không cài đè được | Bản rất cũ dùng khóa ký khác: gỡ ra cài lại một lần, các lần sau cài đè bình thường. Gỡ app sẽ mất chuyến đi lưu trên máy |
| Không nghe được bộ đàm | Kiểm tra mọi người cùng ID và mật khẩu phòng, và đã bật loa |

Vẫn lỗi thì [báo lỗi tại đây](https://github.com/lolikawai210/EVband-gps/issues/new/choose).

## Quyền riêng tư
- Chuyến đi được lưu **trên máy bạn**. Không cần đăng nhập vẫn dùng được đồng hồ, bản đồ và bộ đàm.
- Khi đăng nhập, tên, xe và thông số hiện với người dùng khác. Bạn ẩn được từng thông số trong **Trang cá nhân**.
- Chia sẻ vị trí cho đoàn **mặc định tắt**. Nên đặt mật khẩu phòng, vì phòng không mật khẩu thì ai biết ID cũng vào được.

## Dành cho lập trình viên

Viết bằng HTML, CSS và JavaScript thuần, đóng gói bằng [Capacitor](https://capacitorjs.com), bản đồ [Leaflet](https://leafletjs.com), máy chủ [Supabase](https://supabase.com).

Cần Node.js 22.

```bash
git clone https://github.com/lolikawai210/EVband-gps.git
cd EVband-gps
npm install
npm run dev
```

Không có GPS? Mở tab **Tôi > Chạy thử (Demo đèo)**.

| Thư mục | Nội dung |
|---|---|
| `src/` | Mã nguồn app |
| `android/`, `ios/` | Dự án gốc của từng hệ máy |
| `supabase/` | Cơ sở dữ liệu và [hướng dẫn dựng máy chủ](supabase/HUONG-DAN.md) |
| `.github/workflows/` | Tự động build APK, IPA và đăng lên Releases |

## Góp ý và đóng góp
- [Báo lỗi hoặc đề xuất tính năng](https://github.com/lolikawai210/EVband-gps/issues/new/choose)
- [Hỏi đáp, tám chuyện](https://github.com/lolikawai210/EVband-gps/discussions)
- [Hướng dẫn đóng góp](CONTRIBUTING.md) · [Quy tắc ứng xử](CODE_OF_CONDUCT.md) · [Bảo mật](SECURITY.md)
- Email: [lethimaitrang2k7@gmail.com](mailto:lethimaitrang2k7@gmail.com)

## Ủng hộ
Nếu thấy app hữu ích, mời mình ly cà phê nhé.

<img src="src/assets/donate-qr.webp" width="260" alt="Mã VietQR ủng hộ, MB Bank 0964920358, NGUYEN HUU QUANG HUY" />

**MB Bank** · `0964920358` · NGUYEN HUU QUANG HUY

## Giấy phép
Phát hành theo [giấy phép MIT](LICENSE).

---

<div align="center"><sub>Lái xe an toàn, tuân thủ tốc độ. Đừng thao tác điện thoại khi đang chạy.</sub></div>
