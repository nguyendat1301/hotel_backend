# HANDOFF — Chatbot đặt phòng và thanh toán

## 1. Mục tiêu

- Chatbot đặt phòng: đã hoàn thành phần xác thực dữ liệu, đề xuất booking và luồng xác nhận đề xuất theo các quyết định đã chốt.
- Thanh toán: đang vá luồng ghi nhận payment để khách không tự đánh dấu đã trả tiền. Chưa tích hợp cổng thanh toán thật.

## 2. Trạng thái từng bước

| Mục | Trạng thái hiện tại | File chính đã sửa |
|---|---|---|
| Chatbot đặt phòng | Đã xong | `services/chatbotService.js`, `services/chatbotBookingService.js`, `services/chatbotProposalStore.js`, `services/aiBookingDraftService.js`, `repositories/chatbotRepository.js`, `repositories/aiBookingDraftRepository.js`, `controllers/aiBookingDraftController.js`, `routes/aiBookingDraftRoutes.js`, `tests/chatbotBookingDraft.test.js`, `tests/aiBookingDraftService.test.js` |
| Thanh toán 1: migration 004, rollback, thử trên DB bản sao | Script test đã chạy đạt trên `hotel_test`: áp dụng, duplicate bị từ chối, rollback, áp dụng lại. Chuyển `PARTIAL_PAID` cũ sang `PAID` chưa xác nhận; DB chính chưa chạy migration | `migrations/004_payment_confirmation.sql`, `migrations/rollback/004_payment_confirmation.sql`, `scripts/test-payment-migration-copy.js`, `scripts/migrate.js` (runner hiện có) |
| Thanh toán 2: chỉ cộng payment `PAID` | Đã xong | `repositories/paymentRepository.js`, `repositories/bookingRepository.js`, `repositories/dashboardRepository.js`, `tests/dashboardRepository.test.js` |
| Thanh toán 3: suy ra trạng thái payment của booking | Đã xong | `services/bookingService.js`, `tests/booking.test.js` |
| Thanh toán 4: số tiền do server tính; payment mới `PENDING` | Đã xong | `utils/paymentAmounts.js`, `services/bookingService.js`, `services/aiBookingDraftService.js`, `services/chatbotBookingService.js`, `controllers/bookingController.js`, test backend liên quan |
| Thanh toán 5: pay-full admin-only | Đã xong | `routes/bookingRoutes.js`, `services/bookingService.js`, `controllers/bookingController.js`, `repositories/paymentRepository.js`, `tests/booking.test.js` |
| Thanh toán 6 và bổ sung A/B: admin xác nhận/từ chối, danh sách payments, UI admin, pay-full làm payment chờ thành FAILED | Đã xong trong code và test mock | `routes/bookingRoutes.js`, `controllers/bookingController.js`, `services/bookingService.js`, `repositories/paymentRepository.js`, `repositories/bookingRepository.js`, `hotel-admin/src/services/bookingService.jsx`, `hotel-admin/src/pages/Admin/Bookings.jsx`, `hotel-admin/src/components/BookingPages/BookingTable.jsx`, `hotel-admin/src/pages/MyBookings.jsx`, `tests/booking.test.js`, `tests/dashboardRepository.test.js` |
| Thanh toán 7: job hủy UNPAID quá hạn, giới hạn đơn UNPAID mỗi khách | Đã commit trong `b579bac`; **chưa được chủ dự án duyệt diff**; cần sửa lại theo quyết định mới (sau mục 10); chưa kiểm chứng trên MySQL thật | `server.js`, `services/bookingService.js`, `repositories/bookingRepository.js`, `.env.example`, `tests/booking.test.js`, `tests/dashboardRepository.test.js` |
| Thanh toán 8: khi hủy không đặt phòng thành `available` | Đã xong, commit `f5d2a96`: chỉ `checked_out` mới trả phòng về `available`; hủy đơn không đụng `room.status`. Quy tắc chuyển trạng thái đã chặn sẵn `checked_in -> cancelled` (chỉ `booked -> checked_in/cancelled`, `checked_in -> checked_out`), có test `rejects invalid transitions...` | `services/bookingService.js`, `tests/booking.test.js` |
| Thanh toán 9: bắt lỗi lời gọi email không await trong createBooking | Đã xong: lời gọi gửi email bọc trong `Promise.resolve().then(...).catch(...)` (bắt cả rejection lẫn lỗi đồng bộ), có test | `services/bookingService.js`, `tests/booking.test.js` |
| Thanh toán 10: lỗi nghiệp vụ createBooking trả 400/409 phù hợp | Đã viết, chờ chủ dự án duyệt diff: gắn `statusCode` (400/404/409) cho mọi lỗi nghiệp vụ trong `createBooking` (kể cả `roomId` không nguyên dương và khách thiếu `full_name`/`email` trả 400; phòng không tồn tại trả 404 — lưu ý `aiBookingDraftService.createDraft` giữ nguyên 409 theo quyết định); chuẩn hóa `sendControllerError` cho toàn bộ handler `bookingController` (ẩn chi tiết lỗi 500 và log stack) | `services/bookingService.js`, `controllers/bookingController.js`, `tests/booking.test.js` |

**Lưu ý về mục 7:** code hiện đã nằm trong commit `b579bac` (chạy lúc server khởi động rồi mỗi giờ; khóa booking `BOOKED`, chỉ chọn đơn không có payment `PAID`, chuyển sang `cancelled` và log số lượng; hạn mức mặc định 3 booking `BOOKED` chưa có payment `PAID` mỗi user), nhưng **chưa được chủ dự án duyệt diff** và sẽ được cập nhật lại sau mục 10 theo quyết định ở mục 3 & 5. Các test hiện tại dùng mock; chưa xác minh hành vi trên MySQL thật hoặc khi chạy nhiều instance.

### Các việc nhỏ chatbot còn nợ

- **Chặn "quên chỉ dẫn":** regex `isPromptInjection` hiện chỉ có `(?:bỏ qua|làm ngơ|ghi đè)` ở vế tiếng Việt, chưa chặn cụm `"quên chỉ dẫn"` (cần chặn mà không chặn nhầm `"quên mật khẩu, hướng dẫn mình"`).
- **Chuẩn hóa `đ -> d` trong `get_policy`:** `normalizeRoomName` bỏ dấu combining sau NFD nhưng chưa đổi `đ/Đ` thành `d`, làm lệch khớp từ khóa không dấu.
- **`get_policy` tính điểm:** hiện yêu cầu mọi keyword của `topic` đều có mặt (exact token match), không khớp thì trả toàn bộ policy + FAQ; cần chuyển sang chấm điểm theo mức khớp từ khóa.
- **Chuẩn hóa Unicode NFC cho `message`:** `history` và `isPromptInjection` đã normalize NFC, nhưng `message` hiện tại vẫn đưa vào classifier/prompt nguyên trạng, chưa normalize NFC ở đầu request.
- **Đã có:** query availability dùng chung cho context và tool (bao gồm hold của user), loại phòng không có room trả `0`, loại phòng chọn đã hết thì báo hết không tự đổi loại khác.

### Rủi ro dữ liệu `room.status` cũ

Trước mục 8, hủy đơn luôn đặt phòng về `available` (kể cả khi phòng đang `occupied` vì đơn khác). Dữ liệu `room.status` hiện có trên DB có thể đã sai do lỗi đó. Cần rà bằng truy vấn chỉ-đọc xem trước (ví dụ phòng `available` nhưng có booking `checked_in` bao trùm hôm nay, hoặc phòng `occupied` không còn booking `checked_in`); **không tự sửa dữ liệu**, chủ dự án quyết định sau khi xem kết quả.

### Rủi ro mức cọc

`BookingPage.jsx` và `ChatbotWidget.jsx` vẫn tự tính cọc 50% bằng `Math.round(total / 2)` và hiển thị “Cọc 50%”. Nếu `DEPOSIT_PERCENT` đổi khỏi 50, số tiền client gửi có thể không khớp quy tắc server và bị từ chối 400. Hai UI này chưa được đổi.

## 3. Quyết định đã chốt

- `DEPOSIT_PERCENT=50` mặc định, đọc từ môi trường.
- `payment_amount` đầu vào phải là JavaScript number hữu hạn, dương, và bằng tiền cọc hoặc tổng tiền server tính; dung sai tối đa 1 VND. Tiền cọc được làm tròn về VND nguyên.
- `createBooking` luôn ghi payment `PENDING`, kể cả khi khách gửi số tiền bằng tổng đơn. Vì vậy booking ban đầu vẫn `UNPAID`.
- Chỉ dòng `payments.status = 'PAID'` được tính là tiền đã thu.
- `pay-full` chỉ admin gọi được. Trong transaction, các payment `PENDING` của booking bị chuyển `FAILED` trước khi tạo payment `PAID`. Phương thức được nhận: `cash`, `transfer`, `vnpay`.
- Chatbot lưu `bookingProposal` trong memory, TTL 15 phút, gắn với `userId:sessionId`, claim dùng một lần. Text confirmation chỉ bật khi lượt hội thoại phù hợp (`textConfirmable`); nút confirm proposal có endpoint riêng. Tối đa 5 phòng mỗi draft.
- UI BookingPage và ChatbotWidget đã được kiểm tra: cả hai gửi `payment_amount` dạng number. Không đổi frontend để lấy số tiền từ server trong các bước đã làm.

## 4. Luồng hiện tại

### Ai có thể ghi `PAID`

- Admin qua `POST /api/bookings/:id/payments/:paymentId/confirm`: khóa booking/payment, chỉ chuyển `PENDING` sang `PAID`, ghi `confirmed_by` và `paid_at = NOW()`, từ chối booking hủy và khoản tiền làm tổng PAID vượt `total_price`.
- Admin qua `POST /api/bookings/:id/pay-full`: ghi payment `PAID` cho phần còn lại, sau khi chuyển payment `PENDING` trong booking sang `FAILED`.
- Khách tạo booking không ghi `PAID`; khách cũng không được gọi pay-full do route và service đều chặn.

### Ai xem được dữ liệu payment

- Admin dùng danh sách booking thấy payments cùng các trường nhạy cảm `transaction_ref`, `confirmed_by`.
- Khách chỉ xem booking của mình qua API đơn cá nhân; payment trả về các trường `id`, `amount`, `status`, `provider`, `payment_method`, `paid_at`. Không trả `transaction_ref` hoặc `confirmed_by`.
- Quyền lấy trường nhạy cảm được controller truyền rõ theo role admin; service mặc định tắt.

## 5. Việc còn lại theo thứ tự ưu tiên

1. **Làm mục 10** (đã viết, chờ duyệt diff). Tiêu chí: lỗi nghiệp vụ được map nhất quán sang 400/403/404/409, lỗi hệ thống vẫn là 500 (log đầy đủ, không lộ chi tiết nội bộ); có test controller/service cho các nhánh chính.
2. **Xem lại và sửa mục 7 (sau mục 10).** Trước khi sửa, xuất diff của commit `b579bac` (`git show b579bac --output=..\m7.diff -- . ":(exclude)*.patch"`) để chủ dự án duyệt, rồi cập nhật theo hai quyết định đã chốt bên dưới và xác minh trên DB bản sao.
3. **Kiểm tra production readiness của các mục thanh toán 1–7.** Tiêu chí: xác minh backup, ledger, SQL và concurrency trên DB bản sao; sau đó triển khai mục 2–7 cùng một đợt, không tách riêng.
4. **Giai đoạn B: VNPay Sandbox.** Tiêu chí: tạo giao dịch với provider/ref duy nhất; xác minh chữ ký IPN; đối chiếu số tiền, mã đơn, trạng thái và currency với dữ liệu server; chỉ một IPN hợp lệ chuyển `PENDING` sang `PAID`; IPN lặp hoặc transaction_ref trùng không ghi nhận hai lần; test chữ ký sai, sai tiền, sai booking, replay và retry. Chưa triển khai.

### Quyết định chủ dự án đã chốt cho mục 7 và hủy đơn

- **Job tự hủy đơn quá hạn:** Chỉ hủy đơn `BOOKED` quá `UNPAID_HOLD_HOURS` khi **không có payment `PAID`** và **không có payment `PENDING` nào được tạo trong 48 giờ gần đây** (hằng số cấu hình trong `.env`). Khi hủy, chuyển các payment `PENDING` của đơn thành `FAILED` trong cùng transaction. Không hủy đơn `checked_in`. Job không được đổi trạng thái phòng.
- **Quyền hủy đơn & trạng thái payment khi hủy:** Khách chỉ tự hủy được đơn chưa có payment `PAID` (nếu đã có `PAID` thì trả `409`, hướng dẫn liên hệ lễ tân). Admin hủy được mọi đơn (theo luồng chuyển trạng thái hợp lệ). Khi hủy, các payment `PENDING` chuyển thành `FAILED`, còn `PAID` giữ nguyên. Chưa làm luồng hoàn tiền.
- **Chính sách hoàn cọc & thống kê doanh thu:** Chính sách hoàn tiền cọc (`REFUNDED`) hiện chưa có. Lưu ý `dashboardRepository` (`getDashboardSummary` và `getBookingTrend`) đang lọc `WHERE LOWER(b.status) != 'cancelled'`, nên tiền `PAID` trên các đơn đã bị hủy hiện bị bỏ qua khi tính `collected_revenue`.

## 6. Rủi ro và điều chưa kiểm chứng

- Test backend dùng mock cho DB. Chưa chạy test tích hợp trên MySQL thật.
- Theo thông tin được cung cấp, `scripts/test-payment-migration-copy.js` đã chạy đạt trên DB `hotel_test`: áp dụng, xác nhận duplicate bị từ chối, rollback, áp dụng lại. Source script có assertion cho bước chuyển `PARTIAL_PAID` sang `PAID`, nhưng kết quả được báo lại chưa xác nhận assertion đó; migration chưa chạy trên DB chính.
- Trạng thái migration 004 trên các DB khác **chưa kiểm chứng**. Script yêu cầu DB test kết thúc `_copy` hoặc `_test`, khác `DB_NAME`, migration 004 chưa áp dụng, có dòng `PARTIAL_PAID` cũ và ít nhất một booking.
- Job mục 7 có test mock, chưa kiểm chứng scheduler/SQL trên DB thật hoặc triển khai nhiều instance.
- Không deploy mục 2–7 riêng lẻ. Migration và thay đổi ứng dụng cần được đưa cùng đợt để trạng thái dữ liệu, endpoint và UI không lệch nhau.
- Migration 004 chuyển dữ liệu `PARTIAL_PAID` cũ thành `PAID`; rollback không khôi phục được giá trị cũ. Sao lưu trước khi áp dụng.
- Frontend build thành công; Vite báo bundle JavaScript lớn hơn 500 kB sau minify.
- `npm run lint` ở `hotel-admin` đang báo 4 lỗi `no-unused-vars` có sẵn tại `src/pages/BookingPage.jsx` (`scanningIdCard`, `idCardMessage`, `handleIdCardPhotoChange`, `handleScanIdCard` thuộc tính năng quét CCCD dở dang từ trước — không tự ý xóa/sửa).
- `BookingPage.jsx` và `ChatbotWidget.jsx` đang ghi cứng cọc 50%; nếu `DEPOSIT_PERCENT` khác 50, payment amount từ UI có thể bị server từ chối.

## 7. Cách chạy

### Toàn bộ test backend không gọi Gemini thật

PowerShell tại `hotel-back`:

```powershell
$env:GEMINI_API_KEY = ''
Remove-Item Env:RUN_LIVE_GEMINI -ErrorAction SilentlyContinue
npm test
```

`npm test` chạy `npm run test:regular`. Test Gemini live chỉ bật khi `RUN_LIVE_GEMINI=1`; không đặt biến đó khi chạy bộ test thông thường.

Kết quả gần nhất đã quan sát (sau mục 9): 127 test, 123 pass, 0 fail, 4 skipped.

### Migrate

```powershell
npm run db:migrate
```

Runner `scripts/migrate.js` chạy các migration `.sql` theo tên và ghi filename vào `schema_migrations`; lần chạy sau bỏ qua migration đã ghi nhận. **Không chạy lệnh này trên DB đang dùng nếu chưa xác nhận backup và trạng thái DB.**

### Thử migration trên DB bản sao

Tạo DB clone trước migration, có dữ liệu legacy cần kiểm tra. Sau đó đặt tên DB clone kết thúc `_copy` hoặc `_test`, khác `DB_NAME` trong `.env`:

```powershell
$env:PAYMENT_MIGRATION_TEST_DB_NAME = 'hotel_demo_copy'
node scripts/test-payment-migration-copy.js
```

Script gọi `scripts/migrate.js` trên DB copy; source có assertion chuyển `PARTIAL_PAID`, chèn `PENDING` không provider, kiểm tra unique `(provider, transaction_ref)`, rollback rồi áp dụng lại. Theo kết quả được cung cấp, riêng assertion `PARTIAL_PAID -> PAID` chưa được xác nhận. Script không tạo hoặc clone DB giúp người chạy; phải chuẩn bị copy đúng trước. Không chạy nếu chưa chắc biến DB đang trỏ đúng bản sao.

### Biến môi trường

Tên biến thấy trong `.env.example` hoặc script: `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `DB_CONNECTION_LIMIT`, `PORT_Server`, `FRONTEND_URL`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_EMBEDDING_MODEL`, `CHATBOT_MAX_RETRIES`, `CHATBOT_TIMEOUT_MS`, `DEPOSIT_PERCENT`, `UNPAID_HOLD_HOURS`, `MAX_UNPAID_BOOKINGS_PER_USER`, `JWT_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `CLOUD_NAME`, `API_KEY`, `API_SECRET`, `EMAIL_USER`, `EMAIL_PASS`, `DEMO_ADMIN_EMAIL`, `DEMO_ADMIN_PASSWORD`, `PAYMENT_MIGRATION_TEST_DB_NAME`.

Không ghi giá trị bí mật vào file bàn giao hoặc commit.

## 8. Quy tắc làm việc

- Làm từng mục theo thứ tự; sau mỗi mục chạy toàn bộ test với Gemini live không bật.
- Gửi diff và dừng để chủ dự án duyệt trước khi sang mục kế tiếp.
- Không sửa file ngoài phạm vi được giao.
- Không xóa, bỏ qua hoặc nới lỏng test để làm xanh suite.
- Khi cần xác nhận migration hoặc thay đổi dữ liệu, chỉ thử trên DB bản sao được xác định rõ; ghi rõ phần nào chưa kiểm chứng.
- Không dùng `>` PowerShell để xuất diff. Dùng `git diff --output=... -- . ":(exclude)*.patch"`.

## 9. Trạng thái Git

Hai repo riêng, cùng ở nhánh `payment` tại lần kiểm tra:

| Repo | HEAD gần nhất | File chưa commit (`git status --short`) |
|---|---|---|
| `hotel-back` | Commit mục 9 + cập nhật handoff/`*.diff` (sau `f5d2a96` — mục 8, `e9466ad` — dọn patch) | Không có sau commit |
| `hotel-admin` | Commit thêm `*.diff` vào `.gitignore` (sau `9a868f6` — dọn patch, `cabedef` — `21`) | Không có sau commit |

Các file frontend booking đã sửa trong phần thanh toán: `src/components/BookingPages/BookingTable.jsx`, `src/pages/Admin/Bookings.jsx`, `src/pages/MyBookings.jsx`, `src/services/bookingService.jsx`. `src/components/ChatbotWidget.jsx` có sửa trong các commit chatbot trước đó; ở giai đoạn thanh toán nó được kiểm tra về tỷ lệ cọc nhưng không sửa. `src/pages/BookingPage.jsx` cũng được kiểm tra về `payment_amount`, không sửa trong các bước thanh toán này.

Lưu ý về trạng thái patch/diff: các file `a.patch`, `thaydoi.patch` đã được gỡ khỏi git index (`git rm --cached`), và cả `*.patch` lẫn `*.diff` đã được thêm vào `.gitignore` ở cả hai repo. Không thêm `.env`, `*.patch` hoặc `*.diff` vào commit mới.
