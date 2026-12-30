# HANDOFF — Chatbot đặt phòng, Thanh toán thủ công, SePay & Email

## 1. Tổng quan trạng thái thực tế

Toàn bộ phần mã nguồn của nhánh `payment` ở cả `hotel-back` và `hotel-admin` đã hoàn tất ở tầng code + unit/mock test; **migration `004`–`006` đã được áp dụng lên DB chính `hotel` (chưa rõ thời điểm), cần kiểm tra dữ liệu thử nghiệm và so sánh với ảnh chụp trước thử nghiệm; chưa gộp nhánh**.

| Phân hệ | Trạng thái hiện tại | Thành phần chính |
|---|---|---|
| **Chatbot đặt phòng** | Hoàn tất (gồm cả 5 mục nợ nhỏ) | `services/chatbotService.js`, `services/chatbotBookingService.js`, `services/chatbotPromptService.js`, `services/chatbotToolService.js`, `services/chatbotProposalStore.js`, `services/aiBookingDraftService.js`, `controllers/chatbotController.js`, `repositories/chatbotRepository.js`, `repositories/aiBookingDraftRepository.js`, `tests/chatbotBookingDraft.test.js`, `tests/aiBookingDraftService.test.js` |
| **Thanh toán thủ công & phân quyền** | Hoàn tất (code + test mock) | `utils/paymentAmounts.js`, `utils/paymentInstructions.js`, `services/bookingService.js`, `controllers/bookingController.js`, `routes/bookingRoutes.js`, `repositories/paymentRepository.js`, `repositories/bookingRepository.js`, `repositories/dashboardRepository.js`, `hotel-admin/src/pages/MyBookings.jsx`, `hotel-admin/src/components/BookingPages/BookingTable.jsx`, `hotel-admin/src/pages/Admin/Bookings.jsx` |
| **Cổng thanh toán SePay (Sandbox)** | Hoàn tất Đợt 1 (backend) + Đợt 2 (frontend + chỉnh nhỏ); **đã thử tay đạt 4 kịch bản (thanh toán thành công, replay IPN, sai khóa, hủy ở trang SePay)** | `utils/sepayPg.js`, `services/sepayPgService.js`, `controllers/sepayPgController.js`, `routes/sepayPgRoutes.js`, `tests/sepayPg.test.js`, `hotel-admin/src/utils/sepayCheckout.js`, `hotel-admin/src/pages/SepayReturnPage.jsx`, `hotel-admin/src/routes/publicRoutes.jsx`, `hotel-admin/src/pages/MyBookings.jsx`, `hotel-admin/src/components/ChatbotWidget.jsx` |
| **Email xác nhận & Biên nhận thanh toán** | Hoàn tất Đợt 3 (xác nhận) & Đợt 3b (biên nhận); **đã thử tay đạt qua SMTP thật** | `services/emailService.js`, `services/bookingService.js`, `services/sepayPgService.js`, `tests/emailService.test.js` |
| **Hủy đơn UNPAID tự động** | Hoàn tất và đã kiểm chứng 6 kịch bản (a)–(f) trên `hotel_test` | `server.js`, `services/bookingService.js`, `repositories/bookingRepository.js`, `repositories/paymentRepository.js`, `scripts/test-unpaid-job-copy.js` |
| **Migrations `004` → `005` → `006`** | Đã áp dụng `004`, `005`, `006` và thử đạt rollback `004` trên `hotel_test`; rollback `005` và `006` đã chạy đạt trên `hotel_mig_test` (dựng từ bản dump trước `005`), gồm cả hai kịch bản rollback của `005` và vòng áp dụng - rollback - áp dụng lại; **trên DB chính `hotel`: kết quả `SELECT migration_name FROM schema_migrations` cho thấy `000` đến `006` đều đã áp dụng (chưa rõ thời điểm), cần kiểm tra dữ liệu thử nghiệm và so sánh với ảnh chụp trước thử nghiệm** | `migrations/004_payment_confirmation.sql`, `005_payments_created_at.sql`, `006_payment_legacy_status.sql`, `migrations/rollback/004..006`, `scripts/migrate.js`, `scripts/test-payment-migrations-005-006-copy.js` |

---

## 2. Chi tiết nghiệp vụ đã chốt

### 2.1. Chatbot đặt phòng
- Hỗ trợ chuyển đổi nhà cung cấp chat/tool calling qua `CHATBOT_PROVIDER` (`gemini` mặc định | `openrouter`); phần embedding RAG giữ nguyên Gemini (không cần ingest lại).
  - **Chuyển sang OpenRouter:** đặt `CHATBOT_PROVIDER=openrouter`, `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` (bắt buộc, không có mặc định cứng) trong `.env`. Mọi request gửi kèm OpenRouter Provider Routing (`require_parameters: true`, `data_collection: "deny"`, `max_price: { prompt, completion }` USD/1M token từ `OPENROUTER_MAX_PRICE_PROMPT`/`OPENROUTER_MAX_PRICE_COMPLETION`, mặc định thận trọng `1`/`3`), ghi log chỉ số `usage` (không log khóa hay tin nhắn khách), và giới hạn ngân sách ngày trong bộ nhớ qua `CHATBOT_DAILY_TOKEN_BUDGET` (mặc định `400000`).
  - **Quay lại Gemini trong 1 dòng:** đổi `CHATBOT_PROVIDER=gemini` (hoặc xóa dòng đó) và khởi động lại backend.
  - **Đánh giá live 10 kịch bản (chỉ trên DB `_test`):** đặt `RUN_LIVE_OPENROUTER=1`, `DB_NAME=hotel_test`, `CHATBOT_PROVIDER=openrouter` rồi chạy `node scripts/eval-chatbot-openrouter.js`.
- Dùng tham số structured args từ tool (`check_availability`, `create_booking_draft`), server validate toàn bộ; ngày hôm nay + múi giờ `Asia/Ho_Chi_Minh` có trong `SYSTEM_PROMPT`.
- Đề xuất đặt phòng (`bookingProposal`) lưu in-memory theo `userId:sessionId`, TTL 15 phút, claim dùng một lần; chỉ tạo draft khi khách xác nhận đúng đề xuất ở lượt sau hoặc bấm nút Xác nhận. Tối đa `MAX_ROOMS_PER_DRAFT = 5`.
- Loại phòng `available_rooms = 0` nghĩa là hết phòng (không gợi ý loại đó, không tự đổi loại khác).
- Đã xử lý xong 5 mục nợ nhỏ: thu hẹp `isPromptInjection` (chặn `"quên mọi chỉ dẫn trước đó"` / `"quên quy tắc hệ thống"`, không chặn `"quên mật khẩu, hướng dẫn mình"` và `"bỏ qua phần hướng dẫn đi lại..."`); `get_policy` đổi `đ→d`, lọc stopword (`phong`, `chinh`, `sach`, `nhu`, `the`, `nao`), chấm điểm trả tối đa 3 mục cao nhất (fallback trả cả `policy` + `faq`); chuẩn hóa Unicode NFC cho `message` ở controller; test parity số phòng trống giữa `getRoomAvailabilityByDate` và `getAvailableRooms` khi có draft `PENDING`/`CONFIRMING`; thêm dặn `available_rooms = 0` trong `SYSTEM_PROMPT`.

### 2.2. Thanh toán thủ công & quyền hủy đơn
- `createBooking` luôn tạo payment `PENDING` theo số tiền server tính (`DEPOSIT_PERCENT=50` hoặc 100% tổng đơn); đơn mới luôn là `UNPAID`. Chỉ `payments.status = 'PAID'` được tính vào `paid_amount` và doanh thu dashboard.
- Hướng dẫn chuyển khoản & QR chỉ hiện **sau khi có `bookingId`** qua `GET /api/bookings/:id/payment-instructions` (chủ đơn hoặc admin; người khác `404`), nội dung chuyển khoản dạng `<PREFIX><bookingId>` (không dấu cách, ví dụ `LAKESIDE123`), loại trừ `provider = 'sepay_pg'` khỏi `pending_amount`.
- Chỉ admin được xác nhận/từ chối payment `PENDING` hoặc gọi `pay-full`.
- Khách chỉ tự hủy đơn của mình khi chưa có payment `PAID` (có `PAID` trả `409`, hướng dẫn liên hệ lễ tân). Khi hủy đơn, mọi payment `PENDING` chuyển `FAILED`, `PAID` giữ nguyên, **không đụng `room.status`** (chỉ `checked_out` mới trả phòng về `available`; đã chặn `checked_in -> cancelled`).
- Kiểm tra dữ liệu tạo mới `customers` khớp cột DB thật (`full_name` <= 150, `phone` bắt buộc 8–20 ký tự hợp lệ, `id_card` <= 50, `email` <= 150) cho cả đặt thường và chatbot confirm.

### 2.3. Cổng thanh toán SePay (Payment Gateway — Sandbox)
- Tự ký form checkout bằng `crypto` có sẵn của Node (`base64(HMAC-SHA256)` đúng thứ tự 11 trường tài liệu SePay, không cài `sepay-pg-node`).
- Dùng **hai Secret Key độc lập**:
  - `SEPAY_PG_SECRET_KEY`: ký form checkout (lấy tại **Cổng thanh toán → Cấu hình → Thông tin đơn vị**).
  - `SEPAY_PG_IPN_SECRET_KEY`: xác thực header `X-Secret-Key` trên IPN (do merchant tự đặt tại **Cổng thanh toán → Cấu hình → IPN**).
- `isSepayPgConfigured()` yêu cầu đủ cả 4 biến (`SEPAY_PG_MERCHANT_ID`, `SEPAY_PG_SECRET_KEY`, `SEPAY_PG_IPN_SECRET_KEY`, `SEPAY_PG_RETURN_URL`); thiếu bất kỳ biến nào → `sepay_enabled=false` và `/create` trả `503`.
- `order_invoice_number` dạng `SP<bookingId><16 ký tự hex ngẫu nhiên từ crypto.randomBytes>`, duy nhất qua `UNIQUE (provider, transaction_ref)`.
- Số tiền thu: lấy theo khoản `PENDING` chuyển khoản hiện có (nếu có), ngược lại thu phần còn thiếu (`remaining_amount`); để trống `payment_method`.
- `POST /api/payments/sepay/ipn`: rate limit rộng (120 req/phút/IP), fail closed khi thiếu `SEPAY_PG_IPN_SECRET_KEY`, kiểm tra `X-Secret-Key` bằng `crypto.timingSafeEqual`, tùy chọn `SEPAY_PG_IPN_ALLOWLIST` (`https://developer.sepay.vn/vi/dia-chi-ip`). Chỉ ghi `PAID` khi đồng thời khớp `notification_type=ORDER_PAID`, `order.order_status=CAPTURED`, `order.order_currency=VND`, `transaction.transaction_status=APPROVED`, `transaction.transaction_type=PAYMENT` và `order_amount` nguyên VND khớp DB. Khóa `bookings FOR UPDATE` trước rồi `payments FOR UPDATE`, idempotent khi replay/đồng thời.
- `GET /api/payments/sepay/result?invoice=...`: công khai theo `invoice`, chỉ đọc DB, trả tối giản không PII. Trang `/payment/sepay-return` tự kiểm tra lại 3 lần cách nhau 2 giây khi `PENDING`. Nút thanh toán SePay ở `MyBookings` và `ChatbotWidget` tự nhả sau 8 giây nếu trình duyệt chưa chuyển trang.

### 2.4. Email xác nhận & Email biên nhận
- **Email xác nhận đặt phòng** (`emailService.sendBookingConfirmation`): bỏ nhãn `"ĐÃ ĐẶT CỌC"`; đơn chưa có `PAID` hiện **`CHỜ THANH TOÁN`** kèm hướng dẫn chuyển khoản dạng chữ lấy từ `buildPaymentInstructions` (không nhúng ảnh QR), thời hạn giữ chỗ `hold_hours` và dòng `"Có thể thanh toán trực tuyến trong mục Đơn của tôi"` (thiếu cấu hình ngân hàng thì ghi `"Vui lòng liên hệ lễ tân..."`). Toàn bộ nội dung động đi qua `escapeHtml`.
- **Email biên nhận thanh toán** (`emailService.sendPaymentReceipt`): gửi bất đồng bộ sau `commit()` (không `await`, không làm hỏng IPN/request khi SMTP lỗi) tại `handleIpn`, `confirmPayment` và `payFullRemaining` (thay thế email xác nhận cũ ở `payFullRemaining` để tránh gửi trùng). Chỉ gửi khi payment vừa chuyển `PAID` trong lượt xử lý hiện tại; **không gửi** khi đơn đã hủy, tổng đã thu vượt tổng đơn, hoặc thiếu email khách; không kèm số tài khoản/mã giao dịch và không ghi địa chỉ email vào log.

### 2.5. Hủy đơn UNPAID tự động
- Job `cancelExpiredUnpaidBookings` chạy khi khởi động server và mỗi 1 giờ.
- Trước khi xét hủy đơn, tự chuyển các phiên `sepay_pg` `PENDING` quá `SEPAY_PG_EXPIRE_MINUTES` (15 phút) thành `FAILED`.
- Chỉ hủy đơn `BOOKED` quá `UNPAID_HOLD_HOURS` (mặc định `48`) không có `PAID` và không có `PENDING` tạo trong `PENDING_GRACE_HOURS` (`48`) gần nhất; chuyển các `PENDING` của đơn đó thành `FAILED` trong cùng transaction, không đụng `room.status`. Hỗ trợ `UNPAID_JOB_DRY_RUN=true`.

---

## 3. Danh sách đầy đủ biến `.env` cần có (chỉ tên, không giá trị)

- **Database:** `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `DB_CONNECTION_LIMIT`
- **Server & Nghiệp vụ đặt phòng:** `PORT_Server`, `FRONTEND_URL`, `DEPOSIT_PERCENT`, `UNPAID_HOLD_HOURS`, `PENDING_GRACE_HOURS`, `UNPAID_JOB_DRY_RUN`, `MAX_UNPAID_BOOKINGS_PER_USER`
- **Chuyển khoản thủ công (Bước 4b):** `BANK_BIN`, `BANK_ACCOUNT_NO`, `BANK_ACCOUNT_NAME`, `PAYMENT_REF_PREFIX`
- **Cổng thanh toán SePay (Giai đoạn B):** `SEPAY_PG_ENV`, `SEPAY_PG_MERCHANT_ID`, `SEPAY_PG_SECRET_KEY`, `SEPAY_PG_IPN_SECRET_KEY`, `SEPAY_PG_RETURN_URL`, `SEPAY_PG_EXPIRE_MINUTES`, `SEPAY_PG_IPN_ALLOWLIST` *(tùy chọn)*
- **Xác thực:** `JWT_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`
- **Email SMTP:** `EMAIL_USER`, `EMAIL_PASS`
- **Gemini AI & OpenRouter Chatbot:** `CHATBOT_PROVIDER` (`gemini` | `openrouter`), `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_EMBEDDING_MODEL`, `OPENROUTER_API_KEY`, `OPENROUTER_MODEL`, `OPENROUTER_SITE_URL`, `OPENROUTER_APP_NAME`, `OPENROUTER_MAX_PRICE_PROMPT`, `OPENROUTER_MAX_PRICE_COMPLETION`, `CHATBOT_MAX_RETRIES`, `CHATBOT_TIMEOUT_MS`, `CHATBOT_DAILY_TOKEN_BUDGET`
- **Cloudinary:** `CLOUD_NAME`, `API_KEY`, `API_SECRET`
- **Chỉ dùng cho seed / script test DB bản sao:** `DEMO_ADMIN_EMAIL`, `DEMO_ADMIN_PASSWORD`, `PAYMENT_MIGRATION_TEST_DB_NAME`, `UNPAID_JOB_TEST_DB_NAME`

*Tuyệt đối không ghi giá trị bí mật vào file bàn giao, test, log hay commit.*

---

## 4. Thứ tự Migration (`004` → `005` → `006`) & Quy trình triển khai / quay lại

### Thứ tự chạy bắt buộc & Trạng thái kiểm chứng rollback
1. `004_payment_confirmation.sql`: thêm `provider`, `transaction_ref`, `confirmed_by`, unique `(provider, transaction_ref)`, index `(booking_id, status)`, chuẩn hóa `PARTIAL_PAID` cũ sang `PAID`. Rollback của `004` đã thử đạt trên `hotel_test`.
2. `005_payments_created_at.sql`: thêm `payments.created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP` (chỉ khi chưa có, không có `ON UPDATE`) và điền dữ liệu cũ theo `COALESCE(paid_at, bookings.created_at, NOW())`.
3. `006_payment_legacy_status.sql`: sao lưu các trạng thái lạ (`BOOKED`, `PARTIAL_PAID`...) vào bảng phụ `payments_status_backup_006` rồi chuyển sang `PAID` (idempotent).
- **Trạng thái kiểm chứng rollback `005` và `006`:** **rollback `005` và `006` đã chạy đạt trên `hotel_mig_test` (dựng từ bản dump trước `005`), gồm cả hai kịch bản rollback của `005` (cột có sẵn thì giữ, cột do `005` thêm thì gỡ) và vòng áp dụng - rollback - áp dụng lại** qua `node scripts/test-payment-migrations-005-006-copy.js` (với `PAYMENT_MIGRATION_TEST_DB_NAME=hotel_mig_test`).

### Checklist triển khai lên DB `hotel`

> **CẢNH BÁO QUAN TRỌNG:** Khi backend khởi động với `DB_NAME=hotel` và `UNPAID_JOB_DRY_RUN` **khác `true`**, job `cancelExpiredUnpaidBookings` sẽ chạy ngay lúc khởi động và **hủy đơn thật** trong DB `hotel`. Bắt buộc đặt `UNPAID_JOB_DRY_RUN=true` trong lần chạy đầu cho tới khi hoàn tất đối chiếu.

*(Kết quả `SELECT migration_name FROM schema_migrations` trên `hotel` cho thấy `000` đến `006` đều đã áp dụng — bỏ bước chạy migration trên `hotel`.)*

1. **Sao lưu DB `hotel` hiện tại trước mọi thao tác dọn hoặc thay đổi dữ liệu** (PowerShell, tránh UTF-16):
   `mysqldump --single-transaction --default-character-set=utf8mb4 --result-file=hotel_backup_YYYYMMDD_HHMM.sql hotel`
   Kiểm tra file khác 0 byte và kết thúc bằng `-- Dump completed`.
2. **Kiểm tra sau áp dụng migration `000`–`006` (truy vấn chỉ đọc):**
   - `SELECT migration_name, applied_at FROM schema_migrations ORDER BY migration_name;` (xác nhận đủ `000`–`006` và xem thời điểm áp dụng).
   - `SHOW COLUMNS FROM payments;` (xác nhận có `provider`, `transaction_ref`, `confirmed_by`, `created_at` với `Null=NO`, `Default=CURRENT_TIMESTAMP`, không `on update`).
   - `SELECT COUNT(*) FROM payments WHERE created_at IS NULL;` (`0`).
   - `SELECT status, COUNT(*) FROM payments GROUP BY status;` (chỉ trong `PAID`, `PENDING`, `FAILED`, `REFUNDED`) và kiểm tra bảng phụ `payments_status_backup_006`.
3. **Đối chiếu trạng thái đơn trước/sau với ảnh chụp (dump) trước thử nghiệm:**
   - So sánh bảng `bookings`, `payments`, `room` hiện tại trên `hotel` với bản dump trước thử nghiệm để phát hiện đơn bị đổi trạng thái ngoài ý muốn và xác định các bản ghi thử nghiệm phát sinh.
4. **Dọn dữ liệu thử nghiệm (chỉ làm sau khi đã sao lưu ở bước 1):**
   - Xóa hoặc khôi phục các đơn/payment thử nghiệm trên `hotel` theo kết quả đối chiếu ở bước 3.
5. **Khởi động backend lần đầu với `UNPAID_JOB_DRY_RUN=true`:**
   - Đọc log `[unpaid-booking-job] DRY RUN: would cancel N booking(s): [...]`.
   - Chạy truy vấn chỉ đọc đối chiếu từng đơn trong danh sách `wouldCancelIds` cùng lịch sử `payments` của chúng; **chỉ đổi `UNPAID_JOB_DRY_RUN=false` và khởi động lại khi xác nhận không có đơn đã trả tiền nào nằm trong danh sách**.
6. **Kiểm thử tay các luồng chính & 4 kịch bản SePay Sandbox với `ngrok` (đã thử tay đạt trên Sandbox):**
   - Chạy `ngrok http 5000`, cấu hình IPN URL `https://<domain>.ngrok-free.dev/api/payments/sepay/ipn` tại `my.sepay.vn` (**Test Mode** → **Cổng thanh toán → Cấu hình → IPN**, chọn `SECRET_KEY` khớp `SEPAY_PG_IPN_SECRET_KEY`), theo dõi request tại `http://127.0.0.1:4040` (lưu ý domain ngrok miễn phí đổi khi restart).
   - 4 kịch bản: (1) thanh toán thành công → IPN `200`, DB `PAID`, trang `/payment/sepay-return` báo thành công; (2) replay IPN từ `127.0.0.1:4040` → `200 alreadyConfirmed: true`, không cộng trùng; (3) sai `X-Secret-Key` → `401`, DB không đổi; (4) hủy ở trang SePay → `/payment/sepay-return` hiện đúng trạng thái DB, không tự `PAID`.
7. **Quy trình quay lại (Rollback):**
   - Dừng backend mới.
   - **Ưu tiên (đầy đủ nhất):** khôi phục bản sao lưu ở bước 1 (hoặc bản chụp trước thử nghiệm) qua `cmd /c`:
     `cmd /c "\"C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe\" -u root -p --default-character-set=utf8mb4 hotel < hotel_backup_YYYYMMDD_HHMM.sql"`
   - Nếu rollback từng migration: chạy ngược `migrations/rollback/006_payment_legacy_status.sql` → `005_payments_created_at.sql` → `004_payment_confirmation.sql` và xóa 3 dòng tương ứng trong `schema_migrations` (lưu ý rollback `004` không khôi phục `PARTIAL_PAID` cũ; bảng `payments_status_backup_006` giữ lại để xóa tay sau khi xác nhận).
   - Quay mã nguồn về commit trước triển khai và khởi động lại dịch vụ.

---

## 5. Rủi ro còn tồn đọng

1. **Cần hoàn tiền thủ công khi có `[SEPAY_MANUAL_REFUND_REQUIRED]`:** IPN thành công trên đơn đã `cancelled`, khoản thu làm tổng `PAID > total_price`, hoặc hai phiên SePay đang chờ cùng lúc đều được thanh toán thành công sẽ đều được ghi `PAID` để không mất tiền và ghi log cảnh báo `[SEPAY_MANUAL_REFUND_REQUIRED]`. Hiện **chưa có nhãn hiển thị hoàn tiền thủ công trên bảng admin** và **chưa có luồng hoàn tiền tự động**.
2. **`users.reset_token` chưa có trong `migrations/000_core_schema.sql`:** DB thật (`hotel`) có cột reset password nhưng migration khởi tạo `000_core_schema.sql` chưa khai báo; nếu dựng DB mới hoàn toàn từ `000`, chức năng quên mật khẩu sẽ thiếu cột này.
3. **`customers.user_id` chưa có ràng buộc `UNIQUE`:** chưa thêm constraint duy nhất ở DB (cần dọn bản ghi trùng nếu có trước khi thêm).
4. **Chính sách hoàn cọc (`REFUNDED`) chưa có & lệch thống kê đơn hủy:** chưa có quy trình hoàn cọc; `dashboardRepository` đang lọc `LOWER(b.status) != 'cancelled'` nên tiền `PAID` trên các đơn đã hủy không xuất hiện trong `collected_revenue`.
5. **Dữ liệu `room.status` cũ:** trước Mục 8, hủy đơn từng đặt phòng về `available` kể cả khi đang `occupied` cho đơn khác; cần rà bằng truy vấn chỉ-đọc trước khi sửa tay.
6. **Cọc 50% ghi cứng ở UI & lint có sẵn:** `BookingPage.jsx` và `ChatbotWidget.jsx` vẫn tính cọc 50% theo `Math.round(total / 2)` (nếu đổi `DEPOSIT_PERCENT` khác 50 sẽ lệch server). `BookingPage.jsx` còn 4 lỗi `no-unused-vars` có sẵn từ phần quét CCCD dở dang.
7. **Phạm vi kiểm chứng thực tế:** bộ test tự động backend (`179 tests — 175 pass, 0 fail, 4 skipped`) dùng mock DB; riêng **SePay Sandbox (4 kịch bản: thành công, replay IPN, sai khóa, hủy)**, **email xác nhận/biên nhận qua SMTP thật**, rollback `004` trên `hotel_test`, và **rollback `005`/`006` trên `hotel_mig_test` (dựng từ bản dump trước `005`, gồm cả hai kịch bản rollback `005` và vòng áp dụng - rollback - áp dụng lại)** đều đã thử đạt. Trên DB chính `hotel`, migration `004`–`006` đã được áp dụng (chưa rõ thời điểm), cần kiểm tra dữ liệu thử nghiệm và so sánh với ảnh chụp trước thử nghiệm; lưu ý backend khởi động với `DB_NAME=hotel` và `UNPAID_JOB_DRY_RUN` khác `true` sẽ hủy đơn thật.

---

## 6. Trạng thái Git & Lệnh kiểm tra nhanh

- Chạy test backend (không gọi Gemini thật): `$env:GEMINI_API_KEY=''; npm test` tại `hotel-back`.
- Kiểm tra nhánh, commit gần nhất và file chưa commit ở từng repo (`hotel-back`, `hotel-admin`):
  - `git log -5 --oneline`
  - `git status`
- Đã bỏ `*.patch`, `*.diff`, `sandbox/`, `.env` vào `.gitignore`.
