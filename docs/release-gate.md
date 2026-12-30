# Cổng kiểm trước khi đưa web lên mạng (Release Gate)

Tài liệu này định nghĩa các phép kiểm bắt buộc để trả lời câu hỏi của chị Linh: **"Dựa vào đâu mà bảo là ổn?"** trước khi đưa `starter-booking-app` vào sử dụng.

- **Lệnh chạy duy nhất:** `npm run gate`
- **Nguyên tắc an toàn:** Toàn bộ phép kiểm chạy trên cổng mạng ngẫu nhiên (`127.0.0.1`) và cơ sở dữ liệu tạm trong thư mục `os.tmpdir()` (qua biến môi trường `DB_PATH`), **tuyệt đối không đụng vào `server/data.db` thật**.
- **Quyết định:** Chỉ khi **100% phép kiểm đạt** mới được phép đưa lên mạng; nếu có bất kỳ phép kiểm nào trượt thì kết luận **"Chưa cho lên"**.

---

## Danh sách phép kiểm

| Mã | Phép kiểm | Lý do cần kiểm | Cách chạy | Thế nào là đạt |
|---|---|---|---|---|
| **G1** | **Máy chủ không tắt vì dữ liệu hỏng** | Người dùng hoặc client lỗi có thể gửi JSON vỡ, kiểu dữ liệu sai (`null`, mảng, chuỗi), URL mã hóa lỗi (`/%E0%A4%A`), hoặc tham số lọc sai. Nếu server crash thì toàn bộ công ty mất dịch vụ. | Gửi JSON hỏng, kiểu dữ liệu sai, URL lỗi và tham số sai tới `/api/bookings`, `/api/bookings/:id/cancel`, `/api/bookings/:id/reschedule`, `/api/rooms`, sau đó gọi `/api/health`. | Server trả mã `400` với JSON lỗi hợp lệ cho mọi đầu vào hỏng và `/api/health` vẫn trả `200 { ok: true }`. |
| **G2** | **Dữ liệu quá lớn bị từ chối** | Kẻ xấu hoặc lỗi vòng lặp có thể gửi payload hàng megabyte hoặc chuỗi `title`/`owner` dài hàng chục nghìn ký tự làm tràn RAM, chậm SQLite hoặc vỡ giao diện thẻ. | Gửi body JSON > 64 KB tới `POST /api/bookings`, `PATCH .../cancel`, `PATCH .../reschedule`; gửi `owner` > 100 ký tự hoặc `title` > 200 ký tự tới `POST /api/bookings`. | Body > 64 KB bị từ chối với HTTP `413` (ngắt đọc sớm, không buffer hết); `owner`/`title` quá dài bị từ chối với HTTP `400` và thông báo tiếng Việt; server vẫn sống (`/api/health` trả `200`). |
| **G3** | **Kết quả không phụ thuộc múi giờ máy chủ** | Máy chủ triển khai (cloud/VPS/container) thường chạy ở `UTC` hoặc múi giờ khác (`America/New_York`, `Asia/Tokyo`), trong khi nhân viên công ty ở Việt Nam (`UTC+7`). Nếu lệch múi giờ, hệ thống sẽ cho hủy nhầm lịch đang họp hoặc chặn nhầm lịch chưa bắt đầu. | Khởi động các tiến trình server độc lập với `TZ=UTC`, `TZ=America/New_York`, `TZ=Asia/Tokyo`, kiểm tra logic `getCurrentLocalDateTime()` và gọi API hủy/đổi giờ cùng một thời điểm thực tế. | Mọi múi giờ máy chủ cho cùng ngày/giờ Việt Nam (`UTC+7`) và cùng mã trạng thái API (`200` hoặc `409`) cho cùng một lịch đặt. |
| **G4** | **Dữ liệu người dùng không bị mất khi hủy hoặc sửa** | Khi nhân viên hủy lịch hoặc đổi giờ, lịch sử đặt phòng (tên người đặt, tiêu đề, phòng, ngày) phải được giữ lại để đối chiếu; nếu thao tác đổi giờ bị từ chối (trùng giờ / giờ sai) thì lịch gốc không được mất hay biến dạng. | Tạo lịch, kiểm tra `GET /api/bookings`, thực hiện: (a) đổi giờ lỗi (`400`/`409`) rồi kiểm tra lại dữ liệu gốc; (b) đổi giờ hợp lệ (`200`) rồi kiểm tra các trường khác còn nguyên; (c) hủy lịch (`200`) rồi kiểm tra bản ghi vẫn tồn tại với `status: 'cancelled'`. | Không mất bản ghi sau khi hủy; các trường `owner`, `title`, `roomId`, `date` giữ nguyên sau khi đổi giờ hoặc hủy; đổi giờ thất bại giữ nguyên `startTime`/`endTime` ban đầu. |
| **G5** | **Giao diện build sạch và API cốt lõi hoạt động** | Đảm bảo mã frontend không lỗi cú pháp/đóng gói và các API chính (`GET /api/rooms`, `POST /api/bookings`) hoạt động thông suốt trên DB sạch. | Chạy `npm run build` và gọi `GET /api/rooms`, `POST /api/bookings` trên DB tạm. | `vite build` thoát mã `0`; API trả `200`/`201` đúng cấu trúc. |
