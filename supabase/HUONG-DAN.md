# Bật máy chủ cộng đồng miễn phí (khoảng 5 phút)

1. Vào https://supabase.com, đăng ký và bấm **New project**. Chọn vùng **Southeast Asia (Singapore)** cho nhanh.
2. Mở **SQL Editor**, dán toàn bộ nội dung file `supabase/schema.sql`, bấm **Run**. Chỉ chạy một lần. Sau đó làm tương tự với `supabase/nang-cap-2.sql`, rồi `supabase/nang-cap-3.sql`.
3. Mở **Project Settings > API Keys** (và **Data API**), lấy hai thứ:
   - **Project URL**, dạng `https://xxxx.supabase.co`
   - Khóa **publishable** (hoặc **anon**). Không lấy khóa *secret* / *service_role*.
4. Dán vào `src/config.js`, rồi build lại app.

## Email xác nhận
Mặc định, người đăng ký phải bấm link trong email. Email có sẵn của Supabase gửi được rất ít mỗi giờ.
Nhóm nhỏ có thể tắt ở **Authentication > Sign In / Providers > Email > Confirm email**. **Phải tắt mục này thì mới đăng ký bằng tên đăng nhập được.** Đổi lại, ai cũng có thể đăng ký bằng email không phải của mình.

## Lưu ý gói miễn phí
- Nếu cả tuần không ai dùng, project bị tạm dừng. Vào trang Supabase bấm **Restore** là chạy lại, dữ liệu còn nguyên.
- Kho ảnh khoảng 1 GB. App tự nén ảnh nên chứa được vài nghìn tấm.

## Quản lý bài bị báo cáo
Mở **Table Editor > reports** để xem, rồi xóa bài trong bảng `posts`.
