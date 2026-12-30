# Bài 15: Cổng kiểm trước khi đưa web lên mạng (Release Gate)

Tài liệu thiết kế cổng kiểm chi tiết nằm tại [`docs/release-gate.md`](docs/release-gate.md). Lệnh chạy duy nhất: `npm run gate` (dùng DB tạm trong `os.tmpdir()`, không chạm `server/data.db`).

---

## 1. Kết quả chạy cổng kiểm lần đầu và các lần sửa

| Phép kiểm | Lần chạy đầu (`4963ee8`) | Nguyên nhân trượt | Commit sửa (mỗi lỗi 1 commit) | Kết quả sau sửa (`c6cbae4`) |
|---|---|---|---|---|
| **G1:** Máy chủ không tắt vì dữ liệu hỏng | **Trượt** (`200 !== 400`) | `PATCH /api/bookings/1/cancel` với body `null` (hoặc `[]`, `"text"`, `123`) không bị từ chối `400` mà vẫn hủy lịch | `8c77aeb` (`fix(gate-g1): reject non-object JSON payloads with 400`) | **Đạt** |
| **G2:** Dữ liệu quá lớn bị từ chối | **Trượt** (`201 !== 413`) | Chưa giới hạn kích thước request body (> 64 KB) và chưa giới hạn độ dài `owner` (> 100) / `title` (> 200) | `c6cbae4` (`fix(gate-g2): enforce 64KB body limit and field length limits`) | **Đạt** |
| **G3:** Kết quả không phụ thuộc múi giờ máy chủ | **Đạt** | — | — | **Đạt** |
| **G4:** Dữ liệu người dùng không bị mất khi hủy hoặc sửa | **Đạt** | — | — | **Đạt** |
| **G5:** Giao diện build sạch và API cốt lõi hoạt động | **Đạt** | — | — | **Đạt** |

Bằng chứng chạy lệnh:
- Lần chạy đầu (trượt G1, G2): [`evidence/gate-initial-fail.txt`](evidence/gate-initial-fail.txt)
- Sau khi sửa đủ 2 commit (đạt 5/5): [`evidence/gate-after-fix.txt`](evidence/gate-after-fix.txt)
- Toàn bộ test suite (`npm test`, 40/40 pass): [`evidence/test-after-gate-fix.txt`](evidence/test-after-gate-fix.txt)

---

## 2. Chứng minh cổng bắt được lỗi (cố tình làm hỏng trên nhánh nháp)

- **Nhánh nháp:** `draft/break-gate-demo` (commit `3127b05`).
- **Thay đổi cố tình:** Đổi câu lệnh hủy lịch trong `server/index.js` từ `UPDATE bookings SET status = 'cancelled' WHERE id = ?` sang `DELETE FROM bookings WHERE id = ?` (gây mất dữ liệu người dùng khi hủy).
- **Kết quả chạy `npm run gate` trên nhánh nháp:** Cổng **chặn lại ngay lập tức** (exit code `1`), phép kiểm **G4 trượt** với lỗi `AssertionError: Booking must not be deleted on cancel`.
- **Bằng chứng:** [`evidence/gate-caught-breakage.txt`](evidence/gate-caught-breakage.txt).

---

## 3. Rủi ro còn lại và quyết định phát hành

| # | Rủi ro còn lại | Mức độ | Biện pháp giảm thiểu / Hướng xử lý |
|---|---|---|---|
| 1 | **Không có đăng nhập / phân quyền:** Bất kỳ ai truy cập web đều có thể xem, hủy hoặc đổi giờ lịch của `Nam` hay người khác qua API. | Cao | Do `AGENTS.md` quy định giai đoạn này chưa có màn đăng nhập, chỉ nên chạy trong mạng nội bộ (VPN/LAN công ty), chưa mở công khai ra Internet cho tới khi bổ sung xác thực. |
| 2 | **Chưa có rate limiting & HTTPS trực tiếp trên Node server:** Dễ bị spam request tạo lịch hàng loạt hoặc nghe lén nếu không đặt sau reverse proxy. | Trung bình | Đặt sau Nginx/Caddy (TLS + rate limit theo IP) khi triển khai cho công ty. |
| 3 | **`GET /api/rooms` chưa validate định dạng `date`:** Truyền `?date=bad-date` vẫn trả `200` với `bookedSlots: []`. | Thấp | Ghi nhận để bổ sung validate `YYYY-MM-DD` ở vòng sau nếu cần. |
| 4 | **Chưa có test E2E trình duyệt tự động:** Cổng kiểm hiện tại kiểm build Vite + API + logic múi giờ, chưa bấm UI thật trên trình duyệt trong CI. | Thấp | Chạy kiểm tra thủ công nhanh 3 màn hình (`Đặt phòng`, `Phòng họp`, `Lịch của tôi`) trên trình duyệt trước khi mở cho toàn công ty. |

### Quyết định phát hành
- **Quyết định:** **Đạt cổng kiểm kỹ thuật (5/5 phép kiểm đạt) — Cho phép đưa lên thử nghiệm nội bộ công ty (LAN/VPN) có điều kiện.**
- **Điều kiện đi kèm:** Không mở thẳng ra Internet công cộng khi chưa có đăng nhập; chạy sau reverse proxy có HTTPS và giới hạn tần suất (rate limit).
