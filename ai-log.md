# Nhật ký giao việc

## 1. Lời giao đã dùng

| Lần | Lời giao (chép nguyên văn) | Agent trả về gì | Bạn kiểm thế nào |
|---|---|---|---|
| 1 | Cùng AI viết `docs/release-gate.md`: mỗi phép kiểm có lý do, cách chạy, thế nào là đạt. | Tạo `docs/release-gate.md` gồm 5 phép kiểm (G1–G5) với lý do, cách chạy bằng `npm run gate`, tiêu chí đạt và nguyên tắc dùng DB tạm. | Đọc lại `docs/release-gate.md`, đối chiếu đủ 4 yêu cầu bắt buộc trong đề bài. |
| 2 | Viết phép kiểm thành test trong `tests/release-gate.test.js` và script `gate` trong `package.json`, chạy lần đầu để ghi cái nào trượt. | Tạo `tests/release-gate.test.js`, thêm `"gate"` vào `package.json`, commit `4963ee8` và chạy `npm run gate`. | Xem output `evidence/gate-initial-fail.txt`: G1 trượt (`PATCH .../cancel` với `null` trả `200` thay vì `400`), G2 trượt (body > 64 KB trả `201` thay vì `413`). |
| 3 | Sửa từng cái trượt, mỗi cái một commit (G1 trước, G2 sau). | Commit `8c77aeb` sửa G1 (từ chối JSON không phải plain object); commit `c6cbae4` sửa G2 (tách `readJsonBody` giới hạn 64 KB trả `413`, giới hạn `owner <= 100` và `title <= 200` trả `400`). | Chạy `npm run gate` sau từng commit; sau commit 2 đạt 5/5, `npm test` đạt 40/40 (`evidence/gate-after-fix.txt`, `evidence/test-after-gate-fix.txt`). |
| 4 | Cố tình làm hỏng một chỗ trên nhánh nháp `draft/break-gate-demo` để chứng minh cổng bắt được. | Trên nhánh `draft/break-gate-demo` (commit `3127b05`), đổi soft-cancel thành `DELETE FROM bookings WHERE id = ?` rồi chạy `npm run gate`. | Xác nhận cổng bắt được ngay: G4 trượt với `AssertionError: Booking must not be deleted on cancel`, lưu vào `evidence/gate-caught-breakage.txt`. |

## 2. Một chỗ agent làm lệch hoặc làm thiếu

- Lệch gì: Khi thử nghiệm nhánh nháp `draft/break-gate-demo` lần đầu, agent chạy song song lệnh `npm run gate` và `git checkout main` trong cùng một lượt nên lệnh kiểm tra chạy nhầm trên mã chưa chuyển/đã chuyển nhánh, làm G4 tưởng là pass.
- Phát hiện bằng cách nào: Đối chiếu lại log lệnh thấy `npm run gate` báo 5/5 pass dù commit `3127b05` đã đổi sang `DELETE FROM bookings`.
- Đã xử lý và kiểm lại ra sao: Chuyển sang `draft/break-gate-demo` tuần tự, chạy riêng `npm run gate` (G4 trượt đúng như kỳ vọng với exit code `1`), lưu bằng chứng vào `evidence/gate-caught-breakage.txt`, rồi mới chuyển về `main`.
