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
| Thanh toán 7: job hủy UNPAID quá hạn, giới hạn đơn UNPAID mỗi khách | Đã viết trong workspace; **chưa được chủ dự án duyệt diff**; chưa kiểm chứng trên MySQL thật | `server.js`, `services/bookingService.js`, `repositories/bookingRepository.js`, `.env.example`, `tests/booking.test.js`, `tests/dashboardRepository.test.js` |
| Thanh toán 8: khi hủy không đặt phòng thành `available` | Chưa làm; code hiện tại vẫn đặt phòng thành available ở nhánh `cancelled` của `updateBookingStatus` | `services/bookingService.js` |
| Thanh toán 9: bắt lỗi lời gọi email không await trong createBooking | Chưa làm; `sendBookingConfirmation` vẫn gọi không await, `try/catch` hiện tại không bắt rejection bất đồng bộ | `services/bookingService.js` |
| Thanh toán 10: lỗi nghiệp vụ createBooking trả 400/409 phù hợp | Chưa hoàn tất; hiện có statusCode cho một số lỗi như payment sai và vượt hạn mức, nhưng chưa chuẩn hóa mọi lỗi nghiệp vụ | `services/bookingService.js`, `controllers/bookingController.js` |

**Lưu ý về mục 7:** code hiện có job chạy lúc server khởi động rồi mỗi giờ; job khóa booking `BOOKED`, chỉ chọn đơn không có payment `PAID`, chuyển sang `cancelled` và log số lượng. Hạn mức mặc định là 3 booking `BOOKED` chưa có payment `PAID` mỗi user. Diff mục này chưa được chủ dự án duyệt. Các test hiện tại dùng mock; chưa xác minh hành vi trên MySQL thật hoặc khi chạy nhiều instance.

### Các sửa nhỏ chatbot được kiểm tra trong code

- **Có:** system prompt coi tin nhắn khách/lịch sử/kết quả tool là dữ liệu không đáng tin; có bộ phát hiện một số prompt injection. Test có `ignore previous instructions` và `Bỏ qua chỉ dẫn hệ thống`. Chưa thấy test trực tiếp cụm “quên chỉ dẫn”.
- **Chưa làm:** chuẩn hóa `đ` thành `d`. `normalizeRoomName` bỏ dấu combining sau NFD nhưng không đổi `đ`; `get_policy` dùng token khớp chính xác.
- **Chưa làm:** `get_policy` tính điểm. Hiện tại yêu cầu mọi keyword của topic có mặt trong token của chunk; nếu không khớp thì trả toàn bộ knowledge category policy/FAQ.
- **Một phần:** history và kiểm tra prompt injection chuẩn hóa NFC. Message hiện tại được đưa vào prompt nguyên trạng; chưa thấy normalize NFC trước khi gửi model.
- **Đã có test:** query availability dùng cùng query cho context và tool, bao gồm hold của user; có test loại phòng được chọn hết thì tool không đổi sang loại khác. Có test repository trả 0 phòng khi không có room.
- **Đã có trong code:** formatter ghi `ĐÃ HẾT PHÒNG (0 phòng trống...)`, system prompt dặn báo hết và không tự đổi loại phòng. Chưa thấy test trực tiếp chuỗi prompt khi available_rooms bằng 0.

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

1. **Làm mục 8 trước mục 7.** Tiêu chí: hủy booking không gọi cập nhật room thành `available`; chỉ `checked_out` mới trả phòng về available; có test xác nhận. Cần làm trước vì job mục 7 tự hủy booking.
2. **Chốt chính sách hủy/hoàn cọc.** Tiêu chí: chủ dự án quyết định rõ cách xử lý payment `PENDING` và tiền đã `PAID` khi khách hoặc job hủy booking; sau đó mới thêm logic và test.
3. **Hoàn thiện mục 7, xin duyệt diff và xác minh trên DB bản sao.** Tiêu chí: job chỉ hủy booking `BOOKED` quá hạn không có payment `PAID`; bỏ qua `checked_in`, booking đã hủy và booking có payment `PAID`; không cập nhật booking trùng; log số lượng; giới hạn user trả 409 khi đạt ngưỡng; cấu hình mặc định 24 giờ và 3 đơn được đọc từ env. Chốt trước đó có bỏ qua payment `PENDING` còn mới hay không.
4. **Làm mục 9.** Tiêu chí: rejection của email không await trong `createBooking` được bắt và không gây unhandled rejection; có test.
5. **Làm mục 10.** Tiêu chí: lỗi nghiệp vụ được map nhất quán sang 400 hoặc 409, lỗi hệ thống vẫn là 500; có test controller/service cho các nhánh chính.
6. **Kiểm tra production readiness của các mục thanh toán 1–7.** Tiêu chí: xác minh backup, ledger, SQL và concurrency trên DB bản sao; sau đó triển khai mục 2–7 cùng một đợt, không tách riêng.
7. **Giai đoạn B: VNPay Sandbox.** Tiêu chí: tạo giao dịch với provider/ref duy nhất; xác minh chữ ký IPN; đối chiếu số tiền, mã đơn, trạng thái và currency với dữ liệu server; chỉ một IPN hợp lệ chuyển `PENDING` sang `PAID`; IPN lặp hoặc transaction_ref trùng không ghi nhận hai lần; test chữ ký sai, sai tiền, sai booking, replay và retry. Chưa triển khai.

### Quyết định cần chủ dự án chốt

- Job tự hủy có bỏ qua booking còn payment `PENDING` chưa quá hạn hay không? Code hiện tại chỉ loại booking đã có payment `PAID`, nên payment `PENDING` vẫn nằm trong tập ứng viên nếu booking quá hold.
- Khi booking bị hủy, chính sách hoàn tiền cọc đã `PAID` là gì? Hiện chưa có luồng refund; `REFUNDED` mới là status quy ước.

## 6. Rủi ro và điều chưa kiểm chứng

- Test backend dùng mock cho DB. Chưa chạy test tích hợp trên MySQL thật.
- Theo thông tin được cung cấp, `scripts/test-payment-migration-copy.js` đã chạy đạt trên DB `hotel_test`: áp dụng, xác nhận duplicate bị từ chối, rollback, áp dụng lại. Source script có assertion cho bước chuyển `PARTIAL_PAID` sang `PAID`, nhưng kết quả được báo lại chưa xác nhận assertion đó; migration chưa chạy trên DB chính.
- Trạng thái migration 004 trên các DB khác **chưa kiểm chứng**. Script yêu cầu DB test kết thúc `_copy` hoặc `_test`, khác `DB_NAME`, migration 004 chưa áp dụng, có dòng `PARTIAL_PAID` cũ và ít nhất một booking.
- Job mục 7 có test mock, chưa kiểm chứng scheduler/SQL trên DB thật hoặc triển khai nhiều instance.
- Không deploy mục 2–7 riêng lẻ. Migration và thay đổi ứng dụng cần được đưa cùng đợt để trạng thái dữ liệu, endpoint và UI không lệch nhau.
- Migration 004 chuyển dữ liệu `PARTIAL_PAID` cũ thành `PAID`; rollback không khôi phục được giá trị cũ. Sao lưu trước khi áp dụng.
- Frontend build thành công; Vite báo bundle JavaScript lớn hơn 500 kB sau minify.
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

Kết quả gần nhất đã quan sát: 125 test, 121 pass, 0 fail, 4 skipped. Kết quả này trước khi viết file handoff.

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
| `hotel-back` | Commit chứa phiên bản handoff hiện tại; HEAD trước khi sửa file là `dbcb541` — `21` | Không có sau commit |
| `hotel-admin` | `cabedef` — `21` | Không có |

Các file frontend booking đã sửa trong phần thanh toán: `src/components/BookingPages/BookingTable.jsx`, `src/pages/Admin/Bookings.jsx`, `src/pages/MyBookings.jsx`, `src/services/bookingService.jsx`. `src/components/ChatbotWidget.jsx` có sửa trong các commit chatbot trước đó; ở giai đoạn thanh toán nó được kiểm tra về tỷ lệ cọc nhưng không sửa. `src/pages/BookingPage.jsx` cũng được kiểm tra về `payment_amount`, không sửa trong các bước thanh toán này.

Lưu ý về trạng thái đã có: commit `dbcb541` (parent của các commit handoff) của `hotel-back` chứa `a.patch` và `thaydoi.patch`; HEAD `cabedef` của `hotel-admin` chứa `a.patch`. Các patch này vẫn tracked trong lịch sử hiện tại, không phải file chưa commit của lần sửa handoff. Không thêm `.env` hoặc `*.patch` vào commit mới.
