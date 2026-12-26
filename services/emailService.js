const nodemailer = require("nodemailer");
const { formatDateOnly } = require("../utils/dateOnly");
const { buildPaymentInstructions } = require("../utils/paymentInstructions");
require("dotenv").config();

const transporter = nodemailer.createTransport({
  service: "gmail",
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS,
  },
});

const HTML_ESCAPE_MAP = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch]);

const formatVND = (amount) =>
  new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND" }).format(
    Number(amount) || 0
  );

const formatVietnamDateTime = (value) => {
  const date = value instanceof Date ? value : new Date(value || Date.now());
  const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;
  return new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(safeDate);
};

const resolvePaymentChannelLabel = ({ provider, paymentMethod } = {}) => {
  const normalizedProvider = String(provider || "").trim().toLowerCase();
  const normalizedMethod = String(paymentMethod || "").trim().toLowerCase();
  if (normalizedProvider === "sepay_pg" || normalizedMethod.startsWith("sepay")) {
    return "SePay";
  }
  if (normalizedMethod === "cash") {
    return "Tiền mặt";
  }
  return "Chuyển khoản";
};

const resolvePaymentBadge = (paymentStatus) => {
  const normalized = String(paymentStatus || "").trim().toUpperCase();
  if (normalized === "PAID") {
    return {
      status: "PAID",
      label: "ĐÃ THANH TOÁN ĐỦ",
      background: "#dcfce7",
      color: "#166534",
    };
  }
  if (normalized === "PARTIAL_PAID") {
    return {
      status: "PARTIAL_PAID",
      label: "ĐÃ THANH TOÁN MỘT PHẦN",
      background: "#fef3c7",
      color: "#92400e",
    };
  }
  return {
    status: "UNPAID",
    label: "CHỜ THANH TOÁN",
    background: "#fef3c7",
    color: "#92400e",
  };
};

const buildBookingConfirmationEmail = (bookingDetails = {}) => {
  const totalPrice = Number(bookingDetails.totalPrice) || 0;
  const badge = resolvePaymentBadge(bookingDetails.paymentStatus);

  const paidAmount =
    bookingDetails.paidAmount !== undefined && bookingDetails.paidAmount !== null
      ? Number(bookingDetails.paidAmount) || 0
      : badge.status === "PAID"
        ? totalPrice
        : 0;

  const pendingAmount =
    bookingDetails.pendingAmount !== undefined && bookingDetails.pendingAmount !== null
      ? Number(bookingDetails.pendingAmount) || 0
      : badge.status === "UNPAID"
        ? Math.max(0, totalPrice - paidAmount)
        : 0;

  const roomsList =
    Array.isArray(bookingDetails.rooms) && bookingDetails.rooms.length > 0
      ? bookingDetails.rooms
      : [
          {
            roomNumber: bookingDetails.roomNumber || "N/A",
            roomName: bookingDetails.roomName || "Tiêu chuẩn",
            guestCount: bookingDetails.guestCount || 1,
            pricePerNight: bookingDetails.pricePerNight || totalPrice,
            subtotal: totalPrice,
          },
        ];

  const roomsTableHtml = roomsList
    .map(
      (r) => `
        <tr style="border-bottom: 1px solid #eee;">
          <td style="padding: 10px; font-weight: bold; color: #2c3e50;">Phòng ${escapeHtml(r.roomNumber)}</td>
          <td style="padding: 10px; color: #555;">${escapeHtml(r.roomName || "Phòng")}</td>
          <td style="padding: 10px; text-align: center; color: #555;">${escapeHtml(r.guestCount)} khách</td>
          <td style="padding: 10px; text-align: right; color: #555;">${escapeHtml(formatVND(r.pricePerNight))}</td>
          <td style="padding: 10px; text-align: right; font-weight: bold; color: #2c3e50;">${escapeHtml(formatVND(r.subtotal))}</td>
        </tr>
      `
    )
    .join("");

  let paymentInstructionsHtml = "";
  if (badge.status === "UNPAID") {
    const instructions = buildPaymentInstructions({
      bookingId: bookingDetails.bookingId,
      status: bookingDetails.status || "booked",
      totalPrice,
      paidAmount,
      pendingAmount,
    });
    const transferAmount =
      instructions.pending_amount > 0
        ? instructions.pending_amount
        : instructions.remaining_amount;

    const bankDetailsHtml = instructions.bank_configured
      ? `
        <table style="width: 100%; border-collapse: collapse; margin: 12px 0; font-size: 13px;">
          <tr>
            <td style="padding: 6px 0; color: #64748b;">Ngân hàng:</td>
            <td style="padding: 6px 0; text-align: right; font-weight: 700; color: #0f172a;">${escapeHtml(instructions.bank_name)}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #64748b;">Số tài khoản:</td>
            <td style="padding: 6px 0; text-align: right; font-weight: 700; font-family: monospace; color: #0f172a;">${escapeHtml(instructions.account_no)}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #64748b;">Chủ tài khoản:</td>
            <td style="padding: 6px 0; text-align: right; font-weight: 700; color: #0f172a;">${escapeHtml(instructions.account_name)}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #64748b;">Số tiền cần chuyển:</td>
            <td style="padding: 6px 0; text-align: right; font-weight: 800; color: #ea580c;">${escapeHtml(formatVND(transferAmount))}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #64748b;">Nội dung chuyển khoản:</td>
            <td style="padding: 6px 0; text-align: right; font-weight: 800; font-family: monospace; color: #166534;">${escapeHtml(instructions.transfer_content)}</td>
          </tr>
        </table>
      `
      : `<p style="margin: 10px 0; color: #92400e; font-weight: 600;">Vui lòng liên hệ lễ tân để được hướng dẫn thông tin thanh toán.</p>`;

    paymentInstructionsHtml = `
      <div style="margin: 20px 0; padding: 18px; background-color: #fffbeb; border: 1px solid #fde68a; border-radius: 8px; font-size: 13px; color: #78350f;">
        <h3 style="margin: 0 0 8px 0; font-size: 15px; color: #92400e;">Hướng dẫn thanh toán</h3>
        <p style="margin: 0 0 8px 0;">
          Đơn đặt phòng của bạn đang ở trạng thái <strong>CHỜ THANH TOÁN</strong>. Vui lòng hoàn tất thanh toán trong vòng <strong>${escapeHtml(instructions.hold_hours)} giờ</strong> để giữ phòng.
        </p>
        ${bankDetailsHtml}
        <p style="margin: 8px 0 0 0; color: #1e40af; font-weight: 600;">
          Có thể thanh toán trực tuyến trong mục Đơn của tôi.
        </p>
      </div>
    `;
  } else if (badge.status === "PARTIAL_PAID") {
    const remaining = Math.max(0, totalPrice - paidAmount);
    paymentInstructionsHtml = `
      <div style="margin: 20px 0; padding: 16px; background-color: #fffbeb; border: 1px solid #fde68a; border-radius: 8px; font-size: 13px; color: #78350f;">
        <p style="margin: 0;">
          Đơn đặt phòng đã được xác nhận thanh toán một phần${remaining > 0 ? ` (còn lại <strong>${escapeHtml(formatVND(remaining))}</strong>)` : ""}. Quý khách có thể thanh toán phần còn lại tại quầy hoặc trực tuyến trong mục Đơn của tôi.
        </p>
      </div>
    `;
  }

  const safeBookingId = escapeHtml(bookingDetails.bookingId);
  const safeCustomerName = escapeHtml(bookingDetails.customerName || "quý khách");
  const safeCheckIn = escapeHtml(formatDateOnly(bookingDetails.checkInDate));
  const safeCheckOut = escapeHtml(formatDateOnly(bookingDetails.checkOutDate));

  return {
    subject: `🏨 Xác nhận đơn đặt phòng #${bookingDetails.bookingId} - LakeSide Hotel`,
    html: `
        <div style="font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; max-width: 650px; margin: 0 auto; background-color: #ffffff; border: 1px solid #e0e0e0; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 12px rgba(0,0,0,0.05);">
          <!-- Header -->
          <div style="background: linear-gradient(135deg, #1e3a8a 0%, #3b82f6 100%); padding: 32px 20px; text-align: center; color: #ffffff;">
            <h1 style="margin: 0; font-size: 24px; letter-spacing: 1px; font-weight: 800;">XÁC NHẬN ĐẶT PHÒNG</h1>
            <p style="opacity: 0.9; margin-top: 8px; font-size: 14px;">Cảm ơn bạn đã lựa chọn LakeSide Hotel</p>
          </div>

          <!-- Body -->
          <div style="padding: 30px; color: #334155; line-height: 1.6;">
            <p style="font-size: 16px;">Chào <strong>${safeCustomerName}</strong>,</p>
            <p>Đơn đặt phòng của bạn đã được hệ thống ghi nhận thành công. Dưới đây là thông tin chi tiết cho kỳ nghỉ sắp tới:</p>

            <!-- Order Overview Box -->
            <table style="width: 100%; border-collapse: collapse; margin: 20px 0; background-color: #f8fafc; border-radius: 8px; border: 1px solid #e2e8f0;">
              <tr>
                <td style="padding: 12px 16px; border-bottom: 1px solid #e2e8f0; color: #64748b; font-size: 14px;">Mã đơn hàng</td>
                <td style="padding: 12px 16px; border-bottom: 1px solid #e2e8f0; text-align: right; font-weight: bold; color: #1e3a8a; font-size: 15px;">#${safeBookingId}</td>
              </tr>
              <tr>
                <td style="padding: 12px 16px; border-bottom: 1px solid #e2e8f0; color: #64748b; font-size: 14px;">Thời gian lưu trú</td>
                <td style="padding: 12px 16px; border-bottom: 1px solid #e2e8f0; text-align: right; font-weight: 600; color: #0f172a;">
                  ${safeCheckIn} → ${safeCheckOut}
                </td>
              </tr>
              <tr>
                <td style="padding: 12px 16px; border-bottom: 1px solid #e2e8f0; color: #64748b; font-size: 14px;">Tổng số phòng</td>
                <td style="padding: 12px 16px; border-bottom: 1px solid #e2e8f0; text-align: right; font-weight: bold; color: #0f172a;">${escapeHtml(roomsList.length)} phòng</td>
              </tr>
              <tr>
                <td style="padding: 12px 16px; color: #64748b; font-size: 14px;">Trạng thái thanh toán</td>
                <td style="padding: 12px 16px; text-align: right;">
                  <span style="background-color: ${badge.background}; color: ${badge.color}; padding: 4px 12px; border-radius: 9999px; font-size: 12px; font-weight: bold; display: inline-block;">
                    ${escapeHtml(badge.label)}
                  </span>
                </td>
              </tr>
            </table>

            ${paymentInstructionsHtml}

            <!-- Room List Table -->
            <h3 style="color: #0f172a; margin-top: 25px; margin-bottom: 10px; font-size: 16px; font-weight: 700;">Danh sách phòng đặt</h3>
            <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px; font-size: 13px;">
              <thead>
                <tr style="background-color: #f1f5f9; text-align: left; color: #475569; font-weight: 600; text-transform: uppercase; font-size: 11px;">
                  <th style="padding: 10px;">Phòng</th>
                  <th style="padding: 10px;">Hạng phòng</th>
                  <th style="padding: 10px; text-align: center;">Khách</th>
                  <th style="padding: 10px; text-align: right;">Đơn giá</th>
                  <th style="padding: 10px; text-align: right;">Thành tiền</th>
                </tr>
              </thead>
              <tbody>
                ${roomsTableHtml}
              </tbody>
              <tfoot>
                <tr style="font-size: 16px; border-top: 2px solid #cbd5e1;">
                  <td colspan="4" style="padding: 15px 10px; font-weight: bold; color: #0f172a;">Tổng tiền đơn hàng:</td>
                  <td style="padding: 15px 10px; text-align: right; color: #ea580c; font-weight: 800;">
                    ${escapeHtml(formatVND(totalPrice))}
                  </td>
                </tr>
              </tfoot>
            </table>

            <div style="padding: 16px; border-left: 4px solid #3b82f6; background-color: #eff6ff; font-size: 13px; color: #1e40af; border-radius: 4px; margin-top: 20px;">
              <strong>Lưu ý nhận phòng:</strong> Quý khách vui lòng mang theo CMND/CCCD hoặc Hộ chiếu trùng khớp với thông tin đã đăng ký khi làm thủ tục nhận phòng. Giờ check-in tiêu chuẩn là 14:00, check-out là 12:00.
            </div>
          </div>

          <!-- Footer -->
          <div style="background-color: #f8fafc; padding: 20px; text-align: center; font-size: 12px; color: #94a3b8; border-top: 1px solid #e2e8f0;">
            <p style="margin: 4px 0;">Hotline hỗ trợ: <strong>0123 456 789</strong> | Email: <strong>support@lakesidehotel.vn</strong></p>
            <p style="margin: 4px 0;">Địa chỉ: 123 Đường Hồ Tây, Quận Tây Hồ, Hà Nội, Việt Nam</p>
          </div>
        </div>
      `,
  };
};

const buildPaymentReceiptEmail = (details = {}) => {
  const totalPrice = Math.max(0, Number(details.totalPrice) || 0);
  const amountReceived = Math.max(0, Number(details.amountReceived) || 0);
  const totalPaid = Math.max(0, Number(details.totalPaid) || 0);
  const remainingAmount =
    details.remainingAmount !== undefined && details.remainingAmount !== null
      ? Math.max(0, Number(details.remainingAmount) || 0)
      : Math.max(0, totalPrice - totalPaid);

  const isFullyPaid = remainingAmount <= 0;
  const badge = isFullyPaid
    ? { label: "ĐÃ THANH TOÁN ĐỦ", background: "#dcfce7", color: "#166534" }
    : { label: "ĐÃ THANH TOÁN MỘT PHẦN", background: "#fef3c7", color: "#92400e" };

  const channelLabel = resolvePaymentChannelLabel({
    provider: details.provider,
    paymentMethod: details.paymentMethod,
  });
  const paidAtText = formatVietnamDateTime(details.paidAt);

  const safeBookingId = escapeHtml(details.bookingId);
  const safeCustomerName = escapeHtml(details.customerName || "quý khách");

  const remainingNoticeHtml = !isFullyPaid
    ? `
      <div style="margin: 20px 0; padding: 16px; background-color: #fffbeb; border: 1px solid #fde68a; border-radius: 8px; font-size: 13px; color: #78350f;">
        <p style="margin: 0; font-weight: 600;">
          Bạn có thể thanh toán phần còn lại trong mục Đơn của tôi.
        </p>
      </div>
    `
    : "";

  return {
    subject: `🧾 Biên nhận thanh toán đơn đặt phòng #${details.bookingId} - LakeSide Hotel`,
    html: `
        <div style="font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; max-width: 650px; margin: 0 auto; background-color: #ffffff; border: 1px solid #e0e0e0; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 12px rgba(0,0,0,0.05);">
          <div style="background: linear-gradient(135deg, #1e3a8a 0%, #3b82f6 100%); padding: 32px 20px; text-align: center; color: #ffffff;">
            <h1 style="margin: 0; font-size: 24px; letter-spacing: 1px; font-weight: 800;">BIÊN NHẬN THANH TOÁN</h1>
            <p style="opacity: 0.9; margin-top: 8px; font-size: 14px;">Cảm ơn bạn đã lựa chọn LakeSide Hotel</p>
          </div>

          <div style="padding: 30px; color: #334155; line-height: 1.6;">
            <p style="font-size: 16px;">Chào <strong>${safeCustomerName}</strong>,</p>
            <p>Hệ thống đã ghi nhận khoản thanh toán cho đơn đặt phòng của bạn với thông tin chi tiết như sau:</p>

            <table style="width: 100%; border-collapse: collapse; margin: 20px 0; background-color: #f8fafc; border-radius: 8px; border: 1px solid #e2e8f0;">
              <tr>
                <td style="padding: 12px 16px; border-bottom: 1px solid #e2e8f0; color: #64748b; font-size: 14px;">Mã đơn hàng</td>
                <td style="padding: 12px 16px; border-bottom: 1px solid #e2e8f0; text-align: right; font-weight: bold; color: #1e3a8a; font-size: 15px;">#${safeBookingId}</td>
              </tr>
              <tr>
                <td style="padding: 12px 16px; border-bottom: 1px solid #e2e8f0; color: #64748b; font-size: 14px;">Số tiền vừa nhận</td>
                <td style="padding: 12px 16px; border-bottom: 1px solid #e2e8f0; text-align: right; font-weight: 800; color: #166534; font-size: 15px;">${escapeHtml(formatVND(amountReceived))}</td>
              </tr>
              <tr>
                <td style="padding: 12px 16px; border-bottom: 1px solid #e2e8f0; color: #64748b; font-size: 14px;">Kênh thanh toán</td>
                <td style="padding: 12px 16px; border-bottom: 1px solid #e2e8f0; text-align: right; font-weight: 600; color: #0f172a;">${escapeHtml(channelLabel)}</td>
              </tr>
              <tr>
                <td style="padding: 12px 16px; border-bottom: 1px solid #e2e8f0; color: #64748b; font-size: 14px;">Thời điểm ghi nhận (GMT+7)</td>
                <td style="padding: 12px 16px; border-bottom: 1px solid #e2e8f0; text-align: right; font-weight: 600; color: #0f172a;">${escapeHtml(paidAtText)}</td>
              </tr>
              <tr>
                <td style="padding: 12px 16px; border-bottom: 1px solid #e2e8f0; color: #64748b; font-size: 14px;">Tổng đã thanh toán</td>
                <td style="padding: 12px 16px; border-bottom: 1px solid #e2e8f0; text-align: right; font-weight: 700; color: #0f172a;">${escapeHtml(formatVND(totalPaid))}</td>
              </tr>
              <tr>
                <td style="padding: 12px 16px; border-bottom: 1px solid #e2e8f0; color: #64748b; font-size: 14px;">Còn lại</td>
                <td style="padding: 12px 16px; border-bottom: 1px solid #e2e8f0; text-align: right; font-weight: 700; color: #ea580c;">${escapeHtml(formatVND(remainingAmount))}</td>
              </tr>
              <tr>
                <td style="padding: 12px 16px; color: #64748b; font-size: 14px;">Trạng thái thanh toán</td>
                <td style="padding: 12px 16px; text-align: right;">
                  <span style="background-color: ${badge.background}; color: ${badge.color}; padding: 4px 12px; border-radius: 9999px; font-size: 12px; font-weight: bold; display: inline-block;">
                    ${escapeHtml(badge.label)}
                  </span>
                </td>
              </tr>
            </table>

            ${remainingNoticeHtml}
          </div>

          <div style="background-color: #f8fafc; padding: 20px; text-align: center; font-size: 12px; color: #94a3b8; border-top: 1px solid #e2e8f0;">
            <p style="margin: 4px 0;">Hotline hỗ trợ: <strong>0123 456 789</strong> | Email: <strong>support@lakesidehotel.vn</strong></p>
            <p style="margin: 4px 0;">Địa chỉ: 123 Đường Hồ Tây, Quận Tây Hồ, Hà Nội, Việt Nam</p>
          </div>
        </div>
      `,
  };
};

const sendPaymentReceipt = async (email, details) => {
  const recipient = String(email || "").trim();
  if (!recipient) return false;
  try {
    const { subject, html } = buildPaymentReceiptEmail(details);
    await transporter.sendMail({
      from: `"LakeSide Hotel" <${process.env.EMAIL_USER}>`,
      to: recipient,
      subject,
      html,
    });
    return true;
  } catch (error) {
    console.error("[payment-receipt] Error sending email:", error?.message || error);
    return false;
  }
};

const sendBookingConfirmation = async (email, bookingDetails) => {
  try {
    const { subject, html } = buildBookingConfirmationEmail(bookingDetails);
    const mailOptions = {
      from: `"LakeSide Hotel" <${process.env.EMAIL_USER}>`,
      to: email,
      subject,
      html,
    };

    await transporter.sendMail(mailOptions);
    return true;
  } catch (error) {
    console.error("Error sending email: ", error);
    return false;
  }
};

const sendResetPasswordEmail = async (to, resetLink) => {
  const safeResetLink = escapeHtml(resetLink);
  const htmlContent = `
    <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; border: 1px solid #f0f0f0;">
      <div style="background-color: #1a73e8; padding: 20px; text-align: center;">
        <h1 style="color: #ffffff; margin: 0; font-size: 24px;">Hệ Thống Hotel</h1>
      </div>
      
      <div style="padding: 30px; background-color: #ffffff;">
        <h2 style="color: #333;">Khôi phục mật khẩu</h2>
        <p>Xin chào,</p>
        <p>Chúng tôi nhận được yêu cầu đặt lại mật khẩu cho tài khoản của bạn. Vui lòng nhấn vào nút bên dưới để tiến hành thay đổi mật khẩu:</p>
        
        <div style="text-align: center; margin: 30px 0;">
          <a href="${safeResetLink}" 
             style="background-color: #1a73e8; color: white; padding: 12px 25px; text-decoration: none; border-radius: 5px; font-weight: bold; display: inline-block;">
             Đặt lại mật khẩu ngay
          </a>
        </div>
        
        <p style="font-size: 0.9em; color: #666;">
          Nếu nút trên không hoạt động, bạn có thể copy và dán đường dẫn này vào trình duyệt: <br>
          <a href="${safeResetLink}" style="color: #1a73e8;">${safeResetLink}</a>
        </p>
        
        <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;">
        
        <p style="font-size: 0.8em; color: #999;">
          Nếu bạn không yêu cầu thay đổi này, hãy bỏ qua email này. Tài khoản của bạn vẫn sẽ được bảo mật.
        </p>
      </div>
      
      <div style="background-color: #f8f9fa; padding: 15px; text-align: center; font-size: 12px; color: #777;">
        &copy; ${new Date().getFullYear()} Hotel System. All rights reserved. <br>
        Địa chỉ: 123 Đường ABC, Quận 1, TP. Hồ Chí Minh
      </div>
    </div>
  `;

  return transporter.sendMail({
    from: `"LakeSide Hotel" <${process.env.EMAIL_USER}>`,
    to,
    subject: "Yêu cầu khôi phục mật khẩu",
    html: htmlContent,
  });
};

module.exports = {
  escapeHtml,
  formatVietnamDateTime,
  resolvePaymentChannelLabel,
  buildBookingConfirmationEmail,
  buildPaymentReceiptEmail,
  sendBookingConfirmation,
  sendPaymentReceipt,
  sendResetPasswordEmail,
};
