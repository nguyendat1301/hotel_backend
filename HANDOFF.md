# HANDOFF — Chatbot đặt phòng và thanh toán

## 1. Mục tiêu

- Chatbot đặt phòng: đã hoàn thành phần xác thực dữ liệu, đề xuất booking và luồng xác nhận đề xuất theo các quyết định đã chốt.
- Thanh toán: đang vá luồng ghi nhận payment để khách không tự đánh dấu đã trả tiền. Chưa tích hợp cổng thanh toán thật.

## 2. Trạng thái từng bước

| Mục | Trạng thái hiện tại | File chính đã sửa |
|---|---|---|
| Chatbot đặt phòng | Đã xong | `services/chatbotService.js`, `services/chatbotBookingService.js`, `services/chatbotProposalStore.js`, `services/aiBookingDraftService.js`, `repositories/chatbotRepository.js`, `repositories/aiBookingDraftRepository.js`, `controllers/aiBookingDraftController.js`, `routes/aiBookingDraftRoutes.js`, `tests/chatbotBookingDraft.test.js`, `tests/aiBookingDraftService.test.js` |
| Thanh toán 1: migration 004, rollback, thử trên DB bản sao | Migration `004`, `005`, `006` đã áp dụng trên `hotel_test`; DB chính `hotel` chưa chạy migration | `migrations/004_payment_confirmation.sql`, `migrations/005_payments_created_at.sql`, `migrations/006_payment_legacy_status.sql`, `migrations/rollback/004_payment_confirmation.sql`, `migrations/rollback/005_payments_created_at.sql`, `migrations/rollback/006_payment_legacy_status.sql`, `scripts/test-payment-migration-copy.js`, `scripts/test-payment-migrations-005-006-copy.js`, `scripts/migrate.js` |
| Thanh toán 2: chỉ cộng payment `PAID` | Đã xong | `repositories/paymentRepository.js`, `repositories/bookingRepository.js`, `repositories/dashboardRepository.js`, `tests/dashboardRepository.test.js` |
| Thanh toán 3: suy ra trạng thái payment của booking | Đã xong | `services/bookingService.js`, `tests/booking.test.js` |
| Thanh toán 4: số tiền do server tính; payment mới `PENDING` | Đã xong | `utils/paymentAmounts.js`, `services/bookingService.js`, `services/aiBookingDraftService.js`, `services/chatbotBookingService.js`, `controllers/bookingController.js`, test backend liên quan |
| Thanh toán 4b: hướng dẫn chuyển khoản & QR sau khi tạo đơn | Đợt 1 (backend + test, commit `1fc3459`, `7790051`) và Đợt 2 (frontend, commit `d8f4cc5` + chỉnh nhỏ chờ duyệt) đã xong | `utils/paymentInstructions.js`, `.env.example`, `routes/bookingRoutes.js`, `controllers/bookingController.js`, `services/bookingService.js`, `repositories/bookingRepository.js`, `tests/booking.test.js`, `hotel-admin/src/services/bookingService.jsx`, `hotel-admin/src/utils/clipboard.js`, `hotel-admin/src/components/BookingPages/Pay.jsx`, `hotel-admin/src/components/BookingPages/BookingTable.jsx`, `hotel-admin/src/components/ChatbotWidget.jsx`, `hotel-admin/src/pages/BookingPage.jsx`, `hotel-admin/src/pages/MyBookings.jsx` |
| Thanh toán 5: pay-full admin-only | Đã xong | `routes/bookingRoutes.js`, `services/bookingService.js`, `controllers/bookingController.js`, `repositories/paymentRepository.js`, `tests/booking.test.js` |
| Thanh toán 6 và bổ sung A/B: admin xác nhận/từ chối, danh sách payments, UI admin, pay-full làm payment chờ thành FAILED | Đã xong trong code và test mock | `routes/bookingRoutes.js`, `controllers/bookingController.js`, `services/bookingService.js`, `repositories/paymentRepository.js`, `repositories/bookingRepository.js`, `hotel-admin/src/services/bookingService.jsx`, `hotel-admin/src/pages/Admin/Bookings.jsx`, `hotel-admin/src/components/BookingPages/BookingTable.jsx`, `hotel-admin/src/pages/MyBookings.jsx`, `tests/booking.test.js`, `tests/dashboardRepository.test.js` |
| Thanh toán 7: job hủy UNPAID quá hạn, giới hạn đơn UNPAID mỗi khách | Đã xong và kiểm chứng trên `hotel_test`: `scripts/test-unpaid-job-copy.js` đạt cả 6 kịch bản (a)–(f); đã bổ sung `UNPAID_JOB_DRY_RUN` và nâng mặc định `UNPAID_HOLD_HOURS=48` | `server.js`, `services/bookingService.js`, `controllers/bookingController.js`, `repositories/bookingRepository.js`, `repositories/paymentRepository.js`, `.env.example`, `scripts/test-unpaid-job-copy.js`, `hotel-admin/src/pages/MyBookings.jsx`, `tests/booking.test.js`, `tests/dashboardRepository.test.js` |
| Thanh toán 8: khi hủy không đặt phòng thành `available` | Đã xong, commit `f5d2a96`: chỉ `checked_out` mới trả phòng về `available`; hủy đơn không đụng `room.status`. Quy tắc chuyển trạng thái đã chặn sẵn `checked_in -> cancelled` (chỉ `booked -> checked_in/cancelled`, `checked_in -> checked_out`), có test `rejects invalid transitions...` | `services/bookingService.js`, `tests/booking.test.js` |
| Thanh toán 9: bắt lỗi lời gọi email không await trong createBooking | Đã xong, commit `7ae1e6b`: lời gọi gửi email bọc trong `Promise.resolve().then(...).catch(...)` (bắt cả rejection lẫn lỗi đồng bộ), có test | `services/bookingService.js`, `tests/booking.test.js` |
| Thanh toán 10: lỗi nghiệp vụ createBooking trả 400/409 phù hợp | Đã xong, commit `6655776`: gắn `statusCode` (400/404/409) cho mọi lỗi nghiệp vụ trong `createBooking` (kể cả `roomId` không nguyên dương và khách thiếu `full_name`/`email` trả 400; phòng không tồn tại trả 404 — lưu ý `aiBookingDraftService.createDraft` giữ nguyên 409 theo quyết định); chuẩn hóa `sendControllerError` cho toàn bộ handler `bookingController` (ẩn chi tiết lỗi 500 và log stack) | `services/bookingService.js`, `controllers/bookingController.js`, `tests/booking.test.js` |

### Hạn giữ chỗ mặc định (`UNPAID_HOLD_HOURS=48`)

- Mặc định trong `.env.example` đã được đặt `UNPAID_HOLD_HOURS=48` để đồng bộ với `PENDING_GRACE_HOURS=48` (do `createBooking` tạo sẵn payment `PENDING` ngay khi đặt nên hạn giữ chỗ thực tế của đơn là `max(UNPAID_HOLD_HOURS, PENDING_GRACE_HOURS) = 48` giờ).
- Migration `004`, `005`, `006` đã được áp dụng trên `hotel_test` và `scripts/test-unpaid-job-copy.js` đã chạy đạt trên `hotel_test` cho đủ 6 kịch bản `(a)`–`(f)`.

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

1. **Đợt 3 (Bước 4c — Email xác nhận):** sửa nhãn trạng thái trong `services/emailService.js` (không ghi `"ĐÃ ĐẶT CỌC 50%"` khi payment mới `PENDING`) và bổ sung hướng dẫn chuyển khoản dạng chữ.
2. **Kiểm thử tay toàn bộ luồng chính** (đặt phòng thường, chatbot confirm, hướng dẫn chuyển khoản + nút sao chép, hủy đơn, admin xác nhận/từ chối/đối chiếu mã chuyển khoản).
3. **Triển khai lên DB `hotel` theo mục *Checklist triển khai lên DB `hotel`*** (sao lưu, migrate `004` → `005` → `006`, dry-run job, đối chiếu trước khi tắt dry-run).
4. **Giai đoạn B: VNPay Sandbox.** Tiêu chí: tạo giao dịch với provider/ref duy nhất; xác minh chữ ký IPN; đối chiếu số tiền, mã đơn, trạng thái và currency với dữ liệu server; chỉ một IPN hợp lệ chuyển `PENDING` sang `PAID`; IPN lặp hoặc transaction_ref trùng không ghi nhận hai lần; test chữ ký sai, sai tiền, sai booking, replay và retry. **Lưu ý đối soát tự động:** phải khớp nguyên cụm `LAKESIDE<id>` (có ranh giới từ / không theo sau bởi chữ số) vì `LAKESIDE1` là chuỗi con của `LAKESIDE12`. Chưa triển khai.

### Quyết định chủ dự án đã chốt cho mục 7 và hủy đơn

- **Job tự hủy đơn quá hạn:** Chỉ hủy đơn `BOOKED` quá `UNPAID_HOLD_HOURS` khi **không có payment `PAID`** và **không có payment `PENDING` nào được tạo trong 48 giờ gần đây** (hằng số cấu hình trong `.env`). Khi hủy, chuyển các payment `PENDING` của đơn thành `FAILED` trong cùng transaction. Không hủy đơn `checked_in`. Job không được đổi trạng thái phòng.
- **Quyền hủy đơn & trạng thái payment khi hủy:** Khách chỉ tự hủy được đơn chưa có payment `PAID` (nếu đã có `PAID` thì trả `409`, hướng dẫn liên hệ lễ tân). Admin hủy được mọi đơn (theo luồng chuyển trạng thái hợp lệ). Khi hủy, các payment `PENDING` chuyển thành `FAILED`, còn `PAID` giữ nguyên. Chưa làm luồng hoàn tiền.
- **Chính sách hoàn cọc & thống kê doanh thu:** Chính sách hoàn tiền cọc (`REFUNDED`) hiện chưa có. Lưu ý `dashboardRepository` (`getDashboardSummary` và `getBookingTrend`) đang lọc `WHERE LOWER(b.status) != 'cancelled'`, nên tiền `PAID` trên các đơn đã bị hủy hiện bị bỏ qua khi tính `collected_revenue`.

## 6. Rủi ro và điều chưa kiểm chứng

- Test backend dùng mock cho DB. Chưa chạy test tích hợp trên MySQL thật.
- Theo thông tin được cung cấp, `scripts/test-payment-migration-copy.js` đã chạy đạt trên DB `hotel_test`: áp dụng, xác nhận duplicate bị từ chối, rollback, áp dụng lại. Source script có assertion cho bước chuyển `PARTIAL_PAID` sang `PAID`, nhưng kết quả được báo lại chưa xác nhận assertion đó; migration chưa chạy trên DB chính.
- Trạng thái migration 004 trên các DB khác **chưa kiểm chứng**. Script yêu cầu DB test kết thúc `_copy` hoặc `_test`, khác `DB_NAME`, migration 004 chưa áp dụng, có dòng `PARTIAL_PAID` cũ và ít nhất một booking.
- Job mục 7 có test mock và script tích hợp `scripts/test-unpaid-job-copy.js` (đã kiểm tra cú pháp và guard an toàn tên DB), nhưng chưa chạy trên MySQL bản sao thật hoặc triển khai nhiều instance.
- **Lệch schema tiềm ẩn giữa DB legacy (`hotel.sql`) và `000_core_schema.sql`:** trong bản dump `hotel.sql` / `hotel (1).sql`, bảng `payments` chưa có cột `created_at` (do bảng tồn tại trước `000_core_schema.sql` dùng `CREATE TABLE IF NOT EXISTS`, và `004_payment_confirmation.sql` chưa thêm cột này) và còn 3 dòng cũ có `payments.status = 'BOOKED'`. Vì `getUnpaidBookingsForCancellation` đang truy vấn `p.created_at`, cần kiểm tra `SHOW COLUMNS FROM payments LIKE 'created_at'` trên DB thực tế và bổ sung migration nếu thiếu trước khi chạy job trên bản sao của `hotel` hoặc production.
- Bước 4b (Đợt 1 + Đợt 2) đã gỡ nút `"Thanh toán ngay"` gọi `pay-full` ở `MyBookings.jsx` và gỡ toàn bộ ảnh QR ghi cứng trước khi tạo đơn ở `Pay.jsx` / `ChatbotWidget.jsx`.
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

Kết quả gần nhất đã quan sát (sau bước 4b đợt 1): 146 test, 142 pass, 0 fail, 4 skipped.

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

### Thử job hủy đơn UNPAID quá hạn trên DB bản sao

Chuẩn bị DB bản sao đã có đầy đủ schema (gồm migration `004_payment_confirmation.sql` và cột `payments.created_at`), tên kết thúc bằng `_copy` hoặc `_test` và khác `DB_NAME` trong `.env`:

```powershell
$env:UNPAID_JOB_TEST_DB_NAME = 'hotel_demo_copy'
node scripts/test-unpaid-job-copy.js
```

Script tự chèn dữ liệu thử cho 6 kịch bản `(a)`–`(f)` (đơn cũ không payment, đơn cũ có `PAID`, đơn cũ có `PENDING` < 48h, đơn cũ có `PENDING` > 48h chuyển `FAILED`, đơn `checked_in` giữ nguyên và không đụng `room.status`, chạy lần 2 liên tiếp hủy `0` đơn) rồi tự dọn sạch dữ liệu vừa tạo trong `finally`.

### Biến môi trường

Tên biến thấy trong `.env.example` hoặc script: `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `DB_CONNECTION_LIMIT`, `PORT_Server`, `FRONTEND_URL`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_EMBEDDING_MODEL`, `CHATBOT_MAX_RETRIES`, `CHATBOT_TIMEOUT_MS`, `DEPOSIT_PERCENT`, `UNPAID_HOLD_HOURS`, `PENDING_GRACE_HOURS`, `UNPAID_JOB_DRY_RUN`, `MAX_UNPAID_BOOKINGS_PER_USER`, `BANK_BIN`, `BANK_ACCOUNT_NO`, `BANK_ACCOUNT_NAME`, `PAYMENT_REF_PREFIX`, `SEPAY_PG_ENV`, `SEPAY_PG_MERCHANT_ID`, `SEPAY_PG_SECRET_KEY`, `SEPAY_PG_IPN_SECRET_KEY`, `SEPAY_PG_RETURN_URL`, `SEPAY_PG_EXPIRE_MINUTES`, `SEPAY_PG_IPN_ALLOWLIST`, `JWT_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `CLOUD_NAME`, `API_KEY`, `API_SECRET`, `EMAIL_USER`, `EMAIL_PASS`, `DEMO_ADMIN_EMAIL`, `DEMO_ADMIN_PASSWORD`, `PAYMENT_MIGRATION_TEST_DB_NAME`, `UNPAID_JOB_TEST_DB_NAME`.

Lưu ý Giai đoạn B (Cổng thanh toán SePay):
- SePay PG dùng **hai khóa độc lập**: `SEPAY_PG_SECRET_KEY` (ký form checkout tại **Cổng thanh toán → Cấu hình → Thông tin đơn vị**) và `SEPAY_PG_IPN_SECRET_KEY` (xác thực header `X-Secret-Key` tại **Cổng thanh toán → Cấu hình → IPN**).
- IPN chỉ ghi `PAID` khi đồng thời khớp `notification_type=ORDER_PAID`, `order.order_status=CAPTURED`, `order.order_currency=VND`, `transaction.transaction_status=APPROVED`, `transaction.transaction_type=PAYMENT`.
- Nguyên tắc bảo toàn tiền: IPN hợp lệ cho khoản `FAILED` quá hạn, đơn đã `cancelled`, hoặc làm `paid_amount > total_price` vẫn ghi `PAID` và log `[SEPAY_MANUAL_REFUND_REQUIRED]` (không PII) để lễ tân/admin đối soát hoàn tiền thủ công. Lưu ý: nếu hai phiên SePay đang chờ cùng lúc (ví dụ khách mở hai tab thanh toán) đều được thanh toán thành công, cả hai khoản đều có thể được ghi `PAID` và khoản thứ hai cần hoàn tiền thủ công (được ghi log `[SEPAY_MANUAL_REFUND_REQUIRED]`). Chưa làm nhãn hiển thị hoàn tiền thủ công trên bảng admin.
- Có thể giới hạn IP gọi IPN bằng `SEPAY_PG_IPN_ALLOWLIST` theo danh sách IP công khai tại `https://developer.sepay.vn/vi/dia-chi-ip` (không thay thế `X-Secret-Key`).

### Hướng dẫn chạy thử SePay Sandbox với `ngrok` & 4 kịch bản thử tay

1. **Cấu hình chạy thử cục bộ:**
   - Điền đủ 4 biến trong `hotel-back/.env`: `SEPAY_PG_ENV=sandbox`, `SEPAY_PG_MERCHANT_ID`, `SEPAY_PG_SECRET_KEY` (từ **Cổng thanh toán → Cấu hình → Thông tin đơn vị**), `SEPAY_PG_IPN_SECRET_KEY` (khóa tự đặt ở tab IPN), `SEPAY_PG_RETURN_URL=http://localhost:5173/payment/sepay-return`.
   - Khởi động backend (`PORT_Server=5000`), frontend (`localhost:5173`) và chạy `ngrok http 5000`.
   - Vào `my.sepay.vn` (bật **Test Mode**) → **Cổng thanh toán → Cấu hình → IPN**, chọn xác thực `SECRET_KEY` khớp `SEPAY_PG_IPN_SECRET_KEY`, điền IPN URL: `https://<domain>.ngrok-free.dev/api/payments/sepay/ipn`.
   - Lưu ý: gói `ngrok` miễn phí đổi domain mỗi lần khởi động lại → cần cập nhật lại IPN URL trên cổng Sandbox trước khi test. Theo dõi mọi request IPN đến máy tại `http://127.0.0.1:4040`.
2. **4 kịch bản thử tay bắt buộc:**
   - **Kịch bản 1 (Thành công):** Đặt phòng → mở modal hướng dẫn → bấm **Thanh toán qua SePay** → hoàn tất thanh toán trên trang Sandbox → kiểm tra `http://127.0.0.1:4040` thấy `POST /api/payments/sepay/ipn` trả `200 {"success":true}`, DB ghi `PAID` + `paid_at`, trang `/payment/sepay-return` hiển thị thành công và các dòng `PENDING` khác bị chuyển `FAILED` nếu đã đủ tiền.
   - **Kịch bản 2 (Replay IPN):** Trên giao diện inspect `http://127.0.0.1:4040`, bấm **Replay** đúng request IPN thành công vừa rồi → backend trả `200 {"success":true,"alreadyConfirmed":true}`, số tiền `PAID` trong DB không tăng thêm.
   - **Kịch bản 3 (Sai khóa `X-Secret-Key`):** Gửi thử `POST /api/payments/sepay/ipn` với header `X-Secret-Key` sai (hoặc rỗng) → backend trả `401`, DB không đổi, log không chứa giá trị khóa.
   - **Kịch bản 4 (Hủy ở trang SePay):** Tạo phiên thanh toán mới → bấm hủy ở trang `pay-sandbox.sepay.vn` → trình duyệt quay về `/payment/sepay-return` → trang gọi `/api/payments/sepay/result` và hiển thị đúng trạng thái trong DB (`PENDING`/`FAILED`), tuyệt đối không tự chuyển `PAID`.
3. **Việc còn lại:**
   - Thử tay end-to-end 4 kịch bản SePay Sandbox ở trên.
   - Đợt 4c: bổ sung hướng dẫn thanh toán vào email xác nhận đặt phòng.
   - Triển khai lên DB `hotel` theo mục **Checklist triển khai lên DB `hotel`** bên dưới.

Không ghi giá trị bí mật vào file bàn giao hoặc commit.

### Checklist triển khai lên DB `hotel`

> Chỉ thực hiện sau khi toàn bộ thử nghiệm trên `hotel_copy` đã đạt và chủ dự án chốt xong phương án hạn giữ chỗ.

1. **Sao lưu DB `hotel` trước khi chạm vào schema/dữ liệu:**
   - Dừng backend đang chạy (tránh ghi song song trong lúc backup/migrate).
   - Xuất bản sao lưu bằng `mysqldump --single-transaction --default-character-set=utf8mb4 --result-file=hotel_backup_YYYYMMDD_HHMM.sql hotel` (tuyệt đối không dùng `>` của PowerShell vì sẽ tạo file UTF-16).
   - Kiểm tra kích thước file backup khác 0 và cuối file có dòng `-- Dump completed`.
2. **Chạy migrate theo đúng thứ tự `004` → `005` → `006`:**
   - Chạy `npm run db:migrate` tại `hotel-back` (`scripts/migrate.js` tự sắp xếp và chạy tuần tự `004_payment_confirmation.sql`, `005_payments_created_at.sql`, `006_payment_legacy_status.sql`).
3. **Kiểm tra `schema_migrations` và dữ liệu sau migrate:**
   - `SELECT migration_name, applied_at FROM schema_migrations ORDER BY migration_name;` → phải có đủ `000` đến `006`.
   - `SHOW COLUMNS FROM payments LIKE 'created_at';` → kiểu `timestamp`, `Null = NO`, `Default = CURRENT_TIMESTAMP`, `Extra` không chứa `on update`.
   - `SELECT COUNT(*) FROM payments WHERE created_at IS NULL;` → phải bằng `0`.
   - `SELECT status, COUNT(*) FROM payments GROUP BY status;` → chỉ còn trong tập `PAID`, `PENDING`, `FAILED`, `REFUNDED`; kiểm tra `payments_status_backup_006` đã lưu đủ 3 dòng `BOOKED` cũ (`id` 6, 7, 19).
4. **Khởi động backend với `UNPAID_JOB_DRY_RUN=true`:**
   - Đặt `UNPAID_JOB_DRY_RUN=true` trong `.env` rồi khởi động server.
   - Đọc log `[unpaid-booking-job] DRY RUN: would cancel N booking(s): [...]`.
5. **Đối chiếu danh sách đơn dự kiến bị hủy trước khi tắt dry-run:**
   - Chạy truy vấn chỉ đọc xem các đơn trong danh sách `wouldCancelIds` cùng lịch sử `payments` của chúng (`SELECT b.id, b.status, b.created_at, p.id AS payment_id, p.status AS payment_status, p.amount FROM bookings b LEFT JOIN payments p ON p.booking_id = b.id WHERE b.id IN (...);`).
   - **Chỉ đặt `UNPAID_JOB_DRY_RUN=false` và khởi động lại khi xác nhận KHÔNG có đơn nào đã trả tiền nằm trong danh sách.**
6. **Kiểm thử tay các luồng chính:**
   - Đặt phòng thường (tài khoản đã có `customers` và tài khoản mới thiếu/đủ `phone`), xác nhận payment mới mang `PENDING` và đơn mang `UNPAID`.
   - Đặt phòng qua chatbot (đề xuất → tạo draft → xác nhận draft, kiểm tra form bổ sung `phone` cho tài khoản mới).
   - Trang `MyBookings`: đơn có `PAID` bị khóa nút Hủy; đơn chưa có `PAID` tự hủy được và payment `PENDING` chuyển `FAILED`.
   - Trang Admin: xác nhận / từ chối payment `PENDING`, `pay-full` hoạt động đúng và doanh thu dashboard chỉ tính `PAID`.
7. **Cách quay lại (Rollback / Khôi phục từ bản sao lưu):**
   - Dừng backend mới.
   - Phương án ưu tiên và đầy đủ nhất: **khôi phục toàn bộ DB `hotel` từ file sao lưu ở bước 1** qua `cmd /c` (không dùng `<` PowerShell):
     `cmd /c "\"C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe\" -u root -p --default-character-set=utf8mb4 hotel < hotel_backup_YYYYMMDD_HHMM.sql"`
   - Nếu chỉ cần rollback từng migration (không khôi phục toàn bộ DB): chạy lần lượt `migrations/rollback/006_payment_legacy_status.sql` → `005_payments_created_at.sql` → `004_payment_confirmation.sql`, rồi xóa 3 bản ghi tương ứng trong `schema_migrations` (lưu ý `004` rollback không khôi phục trạng thái `PARTIAL_PAID` cũ).
   - Chuyển mã nguồn về commit trước đợt triển khai và khởi động lại dịch vụ.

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
| `hotel-back` | `7790051` (sau `1fc3459`, `f9c0c20`, `0104146`) | `HANDOFF.md` (chờ duyệt) |
| `hotel-admin` | `d8f4cc5` (sau `8ef2e29`, `dc1da9a`) | `src/utils/clipboard.js`, `src/components/ChatbotWidget.jsx`, `src/pages/MyBookings.jsx` (chỉnh nhỏ 4b chờ duyệt) |

Các file frontend booking đã sửa trong phần thanh toán: `src/components/BookingPages/BookingTable.jsx`, `src/pages/Admin/Bookings.jsx`, `src/pages/MyBookings.jsx`, `src/services/bookingService.jsx`. `src/components/ChatbotWidget.jsx` có sửa trong các commit chatbot trước đó; ở giai đoạn thanh toán nó được kiểm tra về tỷ lệ cọc nhưng không sửa. `src/pages/BookingPage.jsx` cũng được kiểm tra về `payment_amount`, không sửa trong các bước thanh toán này.

Lưu ý về trạng thái patch/diff: các file `a.patch`, `thaydoi.patch` đã được gỡ khỏi git index (`git rm --cached`), và cả `*.patch` lẫn `*.diff` đã được thêm vào `.gitignore` ở cả hai repo. Không thêm `.env`, `*.patch` hoặc `*.diff` vào commit mới.
