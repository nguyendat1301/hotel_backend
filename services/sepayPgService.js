const db = require("../db");
const bookingRepository = require("../repositories/bookingRepository");
const paymentRepository = require("../repositories/paymentRepository");
const emailService = require("./emailService");
const {
  SEPAY_PG_PROVIDER,
  getSepayPgConfig,
  isSepayPgConfigured,
  isSepayIpnConfigured,
  generateInvoiceNumber,
  isValidInvoiceNumber,
  parseVndAmount,
  buildCheckoutPayload,
  verifyIpnSecretKey,
  isIpAllowed,
  isCompletedPaidIpn,
} = require("../utils/sepayPg");

const createHttpError = (statusCode, message, code) => {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (code) err.code = code;
  return err;
};

const normalizeGatewayPaymentMethod = (rawMethod) => {
  const normalized = String(rawMethod || "").trim().toLowerCase();
  if (!normalized) return null;
  return `sepay_${normalized}`.slice(0, 50);
};

const createCheckoutSession = async ({ bookingId, user }) => {
  if (!isSepayPgConfigured()) {
    throw createHttpError(503, "Cổng thanh toán SePay hiện chưa được cấu hình");
  }

  const normalizedBookingId = Number(bookingId);
  if (!Number.isInteger(normalizedBookingId) || normalizedBookingId < 1) {
    throw createHttpError(400, "Mã đơn đặt phòng không hợp lệ");
  }

  const cfg = getSepayPgConfig();
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();

    const booking = await bookingRepository.getBookingTotalById(
      connection,
      normalizedBookingId
    );
    if (!booking || user?.id == null || Number(booking.owner_user_id) !== Number(user.id)) {
      await connection.rollback();
      throw createHttpError(404, "Không tìm thấy đơn đặt phòng");
    }

    if (String(booking.status || "").toLowerCase() === "cancelled") {
      await connection.rollback();
      throw createHttpError(409, "Đơn đặt phòng đã bị hủy");
    }

    const paidAmount = await paymentRepository.getPaidAmountByBookingId(
      connection,
      booking.id
    );
    const totalPrice = Math.round(Number(booking.total_price) || 0);
    const remainingAmount = Math.max(0, totalPrice - Math.round(paidAmount));
    if (remainingAmount <= 0) {
      await connection.rollback();
      throw createHttpError(409, "Đơn đặt phòng đã được thanh toán đủ");
    }

    await paymentRepository.failExpiredProviderPendingPaymentsByBookingId(connection, {
      bookingId: booking.id,
      provider: SEPAY_PG_PROVIDER,
      expireMinutes: cfg.expireMinutes,
    });

    const pendingTransferAmount =
      await paymentRepository.getPendingNonProviderAmountByBookingId(connection, {
        bookingId: booking.id,
        excludedProvider: SEPAY_PG_PROVIDER,
      });

    const chargeAmount =
      pendingTransferAmount > 0
        ? Math.min(Math.round(pendingTransferAmount), remainingAmount)
        : remainingAmount;

    let invoiceNumber = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const candidate = generateInvoiceNumber(booking.id);
      try {
        await paymentRepository.createProviderPendingPayment(connection, {
          bookingId: booking.id,
          amount: chargeAmount,
          provider: SEPAY_PG_PROVIDER,
          paymentMethod: "sepay",
          transactionRef: candidate,
        });
        invoiceNumber = candidate;
        break;
      } catch (err) {
        if (err?.code === "ER_DUP_ENTRY" && attempt < 2) {
          continue;
        }
        throw err;
      }
    }

    const { checkoutUrl, fields } = buildCheckoutPayload({
      bookingId: booking.id,
      amount: chargeAmount,
      invoiceNumber,
    });

    await connection.commit();
    return {
      checkoutUrl,
      fields,
      invoiceNumber,
      amount: chargeAmount,
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

const handleIpn = async ({ secretKeyHeader, clientIp, payload }) => {
  if (!isSepayIpnConfigured()) {
    return {
      statusCode: 503,
      body: { success: false, message: "SePay IPN is not configured" },
    };
  }

  const cfg = getSepayPgConfig();
  if (!verifyIpnSecretKey(secretKeyHeader, cfg.ipnSecretKey)) {
    return {
      statusCode: 401,
      body: { success: false, message: "Unauthorized" },
    };
  }

  if (!isIpAllowed(clientIp, cfg.ipAllowlist)) {
    return {
      statusCode: 403,
      body: { success: false, message: "Forbidden" },
    };
  }

  const invoiceNumber = String(payload?.order?.order_invoice_number || "").trim();
  const transactionId = String(payload?.transaction?.transaction_id || payload?.transaction?.id || "").trim();

  if (!isCompletedPaidIpn(payload)) {
    console.info("[sepay-ipn] Ignored non-paid event:", {
      notificationType: payload?.notification_type || null,
      orderStatus: payload?.order?.order_status || null,
      orderCurrency: payload?.order?.order_currency || null,
      transactionStatus: payload?.transaction?.transaction_status || null,
      transactionType: payload?.transaction?.transaction_type || null,
      invoiceNumber: invoiceNumber || null,
      transactionId: transactionId || null,
    });
    return {
      statusCode: 200,
      body: { success: true, ignored: true },
    };
  }

  if (!invoiceNumber) {
    console.warn("[sepay-ipn] Missing order_invoice_number:", {
      transactionId: transactionId || null,
    });
    return {
      statusCode: 200,
      body: { success: false, message: "Missing invoice number" },
    };
  }

  const receivedAmount = parseVndAmount(payload?.order?.order_amount);
  if (receivedAmount === null) {
    console.warn("[sepay-ipn] Invalid order_amount:", {
      invoiceNumber,
      transactionId: transactionId || null,
    });
    return {
      statusCode: 200,
      body: { success: false, message: "Invalid amount" },
    };
  }

  const existing = await paymentRepository.findPaymentByProviderAndRef(
    SEPAY_PG_PROVIDER,
    invoiceNumber
  );
  if (!existing) {
    console.warn("[sepay-ipn] Unmatched invoice:", {
      invoiceNumber,
      transactionId: transactionId || null,
      amount: receivedAmount,
    });
    return {
      statusCode: 200,
      body: { success: false, message: "Order not found" },
    };
  }

  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();

    // Lock booking first, then payment (matches lock ordering across the codebase)
    const booking = await bookingRepository.getBookingTotalById(
      connection,
      existing.booking_id
    );
    const payment = await paymentRepository.getPaymentByProviderAndRefForUpdate(
      connection,
      {
        provider: SEPAY_PG_PROVIDER,
        transactionRef: invoiceNumber,
      }
    );

    if (!booking || !payment) {
      await connection.rollback();
      return {
        statusCode: 200,
        body: { success: false, message: "Order not found" },
      };
    }

    const expectedAmount = parseVndAmount(payment.amount);
    if (expectedAmount === null || receivedAmount !== expectedAmount) {
      await connection.rollback();
      console.warn("[sepay-ipn] Amount mismatch:", {
        bookingId: booking.id,
        paymentId: payment.id,
        invoiceNumber,
        expectedAmount,
        receivedAmount,
      });
      return {
        statusCode: 200,
        body: { success: false, message: "Amount mismatch" },
      };
    }

    if (payment.status === "PAID") {
      await connection.rollback();
      return {
        statusCode: 200,
        body: { success: true, alreadyConfirmed: true },
      };
    }

    const wasFailed = payment.status === "FAILED";
    const updated = await paymentRepository.markProviderPaymentPaid(connection, {
      paymentId: payment.id,
      paymentMethod: normalizeGatewayPaymentMethod(payload?.transaction?.payment_method),
    });

    if (!updated) {
      await connection.rollback();
      return {
        statusCode: 200,
        body: { success: true, alreadyConfirmed: true },
      };
    }

    const paidAmount = await paymentRepository.getPaidAmountByBookingId(
      connection,
      booking.id
    );
    const totalPrice = Math.round(Number(booking.total_price) || 0);
    if (paidAmount >= totalPrice) {
      await paymentRepository.failOtherPendingPaymentsByBookingId(connection, {
        bookingId: booking.id,
        excludePaymentId: payment.id,
      });
    }

    await connection.commit();

    if (wasFailed) {
      console.warn("[sepay-ipn] Recorded PAID for previously FAILED payment:", {
        bookingId: booking.id,
        paymentId: payment.id,
        invoiceNumber,
        amount: receivedAmount,
      });
    }

    const isCancelledBooking = String(booking.status || "").toLowerCase() === "cancelled";
    const isOverpaid = paidAmount > totalPrice;
    if (isCancelledBooking || isOverpaid) {
      console.warn("[SEPAY_MANUAL_REFUND_REQUIRED]", {
        bookingId: booking.id,
        paymentId: payment.id,
        invoiceNumber,
        amount: receivedAmount,
        bookingStatus: booking.status,
        paidAmount,
        totalPrice,
      });
    } else if (booking.customer_email) {
      Promise.resolve()
        .then(() =>
          emailService.sendPaymentReceipt(booking.customer_email, {
            bookingId: booking.id,
            customerName: booking.customer_name,
            amountReceived: receivedAmount,
            provider: SEPAY_PG_PROVIDER,
            paymentMethod: normalizeGatewayPaymentMethod(payload?.transaction?.payment_method) || "sepay",
            paidAt: new Date(),
            totalPaid: paidAmount,
            totalPrice,
            remainingAmount: Math.max(0, totalPrice - paidAmount),
          })
        )
        .catch((emailErr) => {
          console.error(
            `[payment-receipt] Gửi email biên nhận thất bại cho đơn #${booking.id}:`,
            emailErr?.message || emailErr
          );
        });
    }

    return {
      statusCode: 200,
      body: { success: true },
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

const getPaymentResultByInvoice = async (invoiceNumber) => {
  const normalizedInvoice = String(invoiceNumber || "").trim();
  if (!isValidInvoiceNumber(normalizedInvoice)) {
    throw createHttpError(400, "Mã hóa đơn không hợp lệ");
  }

  const payment = await paymentRepository.findPaymentByProviderAndRef(
    SEPAY_PG_PROVIDER,
    normalizedInvoice
  );
  if (!payment) {
    throw createHttpError(404, "Không tìm thấy giao dịch thanh toán");
  }

  return {
    invoiceNumber: payment.transaction_ref,
    bookingId: payment.booking_id,
    paymentStatus: payment.status,
    amount: Math.round(Number(payment.amount) || 0),
    paidAt: payment.paid_at || null,
  };
};

module.exports = {
  createCheckoutSession,
  handleIpn,
  getPaymentResultByInvoice,
};
