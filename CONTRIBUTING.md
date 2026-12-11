# Đóng góp cho EVband

Cảm ơn bạn đã muốn góp sức.

## Báo lỗi, đề xuất
1. Tìm thử trong [Issues](https://github.com/lolikawai210/EVband-gps/issues) xem đã có ai báo chưa.
2. [Tạo issue mới](https://github.com/lolikawai210/EVband-gps/issues/new/choose) và chọn đúng mẫu. Lỗi GPS thì ghi rõ tên máy và phiên bản hệ điều hành.

## Gửi code
1. Fork kho này và tạo nhánh mới từ `main`.
2. Cài và chạy thử:
   ```bash
   npm install
   npm run dev
   ```
3. Trước khi gửi, chạy `npm run build` và chắc chắn không báo lỗi.
4. Mở Pull Request, nói rõ sửa gì và đã thử trên máy nào.

## Lưu ý
- Chữ trong app viết bằng tiếng Việt, ngắn gọn.
- Mỗi Pull Request chỉ làm một việc.
- Chữ do người dùng nhập phải qua hàm `esc()` trước khi chèn vào HTML.
- Đổi cơ sở dữ liệu thì thêm file SQL mới trong `supabase/`, không sửa file cũ.
- **Không đưa lên** mật khẩu, khóa ký hay khóa bí mật của máy chủ.

Khi tham gia, bạn đồng ý theo [Quy tắc ứng xử](CODE_OF_CONDUCT.md) và phát hành phần đóng góp theo [giấy phép MIT](LICENSE).
