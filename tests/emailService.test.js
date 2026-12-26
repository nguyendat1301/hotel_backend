const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const db = require("../db");
const bookingRepository = require("../repositories/bookingRepository");
const paymentRepository = require("../repositories/paymentRepository");
const bookingService = require("../services/bookingService");
const sepayPgService = require("../services/sepayPgService");
const emailService = require("../services/emailService");
const {
  escapeHtml,
  buildBookingConfirmationEmail,
  buildPaymentReceiptEmail,
  sendPaymentReceipt,
} = emailService;

const ENV_KEYS = [
  "BANK_BIN",
  "BANK_ACCOUNT_NO",
  "BANK_ACCOUNT_NAME",
  "PAYMENT_REF_PREFIX",
  "UNPAID_HOLD_HOURS",
  "PENDING_GRACE_HOURS",
];

const savedEnv = {};

beforeEach(() => {
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
  }
  process.env.BANK_BIN = "MB";
  process.env.BANK_ACCOUNT_NO = "0000123456";
  process.env.BANK_ACCOUNT_NAME = "LAKESIDE HOTEL DEMO";
  process.env.PAYMENT_REF_PREFIX = "LAKESIDE";
  process.env.UNPAID_HOLD_HOURS = "48";
  process.env.PENDING_GRACE_HOURS = "48";
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = savedEnv[key];
    }
  }
});

const baseBooking = {
  bookingId: 123,
  customerName: "Nguyen Van A",
  checkInDate: "2026-12-26",
  checkOutDate: "2026-12-28",
  totalPrice: 2000000,
  rooms: [
    {
      roomNumber: "201",
      roomName: "Deluxe",
      guestCount: 2,
      pricePerNight: 1000000,
      subtotal: 2000000,
    },
  ],
};

describe("booking confirmation email (Đợt 3)", () => {
  it("renders CHỜ THANH TOÁN with plain-text bank transfer instructions (no QR image, no ĐÃ ĐẶT CỌC) for UNPAID bookings", () => {
    const { subject, html } = buildBookingConfirmationEmail({
      ...baseBooking,
      paymentStatus: "UNPAID",
      paidAmount: 0,
      pendingAmount: 1000000,
    });

    assert.match(subject, /#123/);
    assert.match(html, /CHỜ THANH TOÁN/);
    assert.doesNotMatch(html, /ĐÃ ĐẶT CỌC/i);
    assert.doesNotMatch(html, /<img\b/i);
    assert.doesNotMatch(html, /vietqr/i);

    assert.match(html, /MB Bank/);
    assert.match(html, /0000123456/);
    assert.match(html, /LAKESIDE HOTEL DEMO/);
    assert.match(html, /1\.000\.000/);
    assert.match(html, /LAKESIDE123/);
    assert.match(html, /48 giờ/);
    assert.match(html, /Có thể thanh toán trực tuyến trong mục Đơn của tôi/);
  });

  it("shows contact reception notice when bank config is missing for UNPAID bookings", () => {
    process.env.BANK_BIN = "";
    process.env.BANK_ACCOUNT_NO = "";
    process.env.BANK_ACCOUNT_NAME = "";

    const { html } = buildBookingConfirmationEmail({
      ...baseBooking,
      paymentStatus: "UNPAID",
      paidAmount: 0,
      pendingAmount: 1000000,
    });

    assert.match(html, /CHỜ THANH TOÁN/);
    assert.match(html, /Vui lòng liên hệ lễ tân/);
    assert.match(html, /48 giờ/);
    assert.match(html, /Có thể thanh toán trực tuyến trong mục Đơn của tôi/);
    assert.doesNotMatch(html, /<img\b/i);
    assert.doesNotMatch(html, /ĐÃ ĐẶT CỌC/i);
  });

  it("renders ĐÃ THANH TOÁN MỘT PHẦN without ĐÃ ĐẶT CỌC for PARTIAL_PAID bookings", () => {
    const { html } = buildBookingConfirmationEmail({
      ...baseBooking,
      paymentStatus: "PARTIAL_PAID",
      paidAmount: 1000000,
      pendingAmount: 0,
    });

    assert.match(html, /ĐÃ THANH TOÁN MỘT PHẦN/);
    assert.doesNotMatch(html, /ĐÃ ĐẶT CỌC/i);
    assert.doesNotMatch(html, /CHỜ THANH TOÁN/);
    assert.doesNotMatch(html, /<img\b/i);
  });

  it("renders ĐÃ THANH TOÁN ĐỦ without transfer instructions for PAID bookings", () => {
    const { html } = buildBookingConfirmationEmail({
      ...baseBooking,
      paymentStatus: "PAID",
      paidAmount: 2000000,
      pendingAmount: 0,
    });

    assert.match(html, /ĐÃ THANH TOÁN ĐỦ/);
    assert.doesNotMatch(html, /ĐÃ ĐẶT CỌC/i);
    assert.doesNotMatch(html, /CHỜ THANH TOÁN/);
    assert.doesNotMatch(html, /Hướng dẫn thanh toán/);
    assert.doesNotMatch(html, /0000123456/);
  });

  it("escapes HTML in dynamic fields so customer or room names cannot inject HTML", () => {
    assert.equal(
      escapeHtml(`<script>alert("x")</script> & 'test'`),
      "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;test&#39;"
    );

    const { html } = buildBookingConfirmationEmail({
      ...baseBooking,
      customerName: `<script>alert("xss")</script> & <b>Evil</b>`,
      paymentStatus: "UNPAID",
      paidAmount: 0,
      pendingAmount: 1000000,
      rooms: [
        {
          roomNumber: `101<img src=x>`,
          roomName: `<a href="javascript:alert(1)">VIP</a>`,
          guestCount: 2,
          pricePerNight: 1000000,
          subtotal: 2000000,
        },
      ],
    });

    assert.doesNotMatch(html, /<script>/i);
    assert.doesNotMatch(html, /<img\b/i);
    assert.doesNotMatch(html, /<a\b[^>]*javascript:/i);
    assert.match(html, /&lt;script&gt;alert\(&quot;xss&quot;\)&lt;\/script&gt;/);
    assert.match(html, /&lt;a href=&quot;javascript:alert\(1\)&quot;&gt;VIP&lt;\/a&gt;/);
  });
});

describe("payment receipt email (Đợt 3b)", () => {
  const savedDbGetConnection = db.getConnection;
  const savedFns = {
    getBookingTotalById: bookingRepository.getBookingTotalById,
    getPaidAmountByBookingId: paymentRepository.getPaidAmountByBookingId,
    getPaymentForUpdate: paymentRepository.getPaymentForUpdate,
    confirmPendingPayment: paymentRepository.confirmPendingPayment,
    failPendingPaymentsByBookingId: paymentRepository.failPendingPaymentsByBookingId,
    createPayment: paymentRepository.createPayment,
    findPaymentByProviderAndRef: paymentRepository.findPaymentByProviderAndRef,
    getPaymentByProviderAndRefForUpdate: paymentRepository.getPaymentByProviderAndRefForUpdate,
    markProviderPaymentPaid: paymentRepository.markProviderPaymentPaid,
    failOtherPendingPaymentsByBookingId: paymentRepository.failOtherPendingPaymentsByBookingId,
    sendPaymentReceipt: emailService.sendPaymentReceipt,
    sendBookingConfirmation: emailService.sendBookingConfirmation,
  };
  let savedIpnKey;

  beforeEach(() => {
    savedIpnKey = process.env.SEPAY_PG_IPN_SECRET_KEY;
    process.env.SEPAY_PG_IPN_SECRET_KEY = "fake_ipn_receipt_test_secret";
  });

  afterEach(() => {
    if (savedIpnKey === undefined) delete process.env.SEPAY_PG_IPN_SECRET_KEY;
    else process.env.SEPAY_PG_IPN_SECRET_KEY = savedIpnKey;
    db.getConnection = savedDbGetConnection;
    bookingRepository.getBookingTotalById = savedFns.getBookingTotalById;
    paymentRepository.getPaidAmountByBookingId = savedFns.getPaidAmountByBookingId;
    paymentRepository.getPaymentForUpdate = savedFns.getPaymentForUpdate;
    paymentRepository.confirmPendingPayment = savedFns.confirmPendingPayment;
    paymentRepository.failPendingPaymentsByBookingId = savedFns.failPendingPaymentsByBookingId;
    paymentRepository.createPayment = savedFns.createPayment;
    paymentRepository.findPaymentByProviderAndRef = savedFns.findPaymentByProviderAndRef;
    paymentRepository.getPaymentByProviderAndRefForUpdate =
      savedFns.getPaymentByProviderAndRefForUpdate;
    paymentRepository.markProviderPaymentPaid = savedFns.markProviderPaymentPaid;
    paymentRepository.failOtherPendingPaymentsByBookingId =
      savedFns.failOtherPendingPaymentsByBookingId;
    emailService.sendPaymentReceipt = savedFns.sendPaymentReceipt;
    emailService.sendBookingConfirmation = savedFns.sendBookingConfirmation;
  });

  it("renders PAID and PARTIAL_PAID receipts with Vietnam time, channel, HTML escaping, and no bank/transaction secrets", () => {
    const partial = buildPaymentReceiptEmail({
      bookingId: 55,
      customerName: `<script>alert("x")</script> & <b>Khách</b>`,
      amountReceived: 500000,
      provider: "sepay_pg",
      paymentMethod: "sepay_bank_transfer",
      paidAt: "2026-12-25T03:05:09.000Z", // 10:05:09 GMT+7
      totalPaid: 500000,
      totalPrice: 1500000,
      remainingAmount: 1000000,
    });

    assert.match(partial.subject, /#55/);
    assert.match(partial.html, /ĐÃ THANH TOÁN MỘT PHẦN/);
    assert.match(partial.html, /SePay/);
    assert.match(partial.html, /10:05:09/);
    assert.match(partial.html, /500\.000/);
    assert.match(partial.html, /1\.000\.000/);
    assert.match(partial.html, /Bạn có thể thanh toán phần còn lại trong mục Đơn của tôi/);
    assert.doesNotMatch(partial.html, /<script>/i);
    assert.match(partial.html, /&lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt;/);
    assert.doesNotMatch(partial.html, /0000123456|MB Bank|LAKESIDE55|SP55/);

    const full = buildPaymentReceiptEmail({
      bookingId: 56,
      customerName: "Tran B",
      amountReceived: 1000000,
      paymentMethod: "cash",
      paidAt: "2026-12-25T05:00:00.000Z",
      totalPaid: 1000000,
      totalPrice: 1000000,
      remainingAmount: 0,
    });
    assert.match(full.html, /ĐÃ THANH TOÁN ĐỦ/);
    assert.match(full.html, /Tiền mặt/);
    assert.doesNotMatch(full.html, /Bạn có thể thanh toán phần còn lại/);

    const transfer = buildPaymentReceiptEmail({
      bookingId: 57,
      customerName: "Le C",
      amountReceived: 500000,
      paymentMethod: "transfer",
      paidAt: "2026-12-25T05:00:00.000Z",
      totalPaid: 500000,
      totalPrice: 500000,
      remainingAmount: 0,
    });
    assert.match(transfer.html, /Chuyển khoản/);
  });

  it("skips sending receipt without throwing when email is missing", async () => {
    assert.equal(await sendPaymentReceipt("", { bookingId: 1 }), false);
    assert.equal(await sendPaymentReceipt(null, { bookingId: 1 }), false);
    assert.equal(await sendPaymentReceipt("   ", { bookingId: 1 }), false);
  });

  it("sends receipt once on SePay IPN success, skips on replay, skips on cancelled/overpaid, and isolates SMTP errors", async () => {
    const sentReceipts = [];
    emailService.sendPaymentReceipt = async (email, details) => {
      sentReceipts.push({ email, details });
      return true;
    };

    const makeIpnPayload = (invoiceNumber, amount) => ({
      timestamp: 1757058220,
      notification_type: "ORDER_PAID",
      order: {
        order_status: "CAPTURED",
        order_currency: "VND",
        order_amount: String(amount),
        order_invoice_number: invoiceNumber,
      },
      transaction: {
        transaction_id: "TXN1",
        payment_method: "BANK_TRANSFER",
        transaction_type: "PAYMENT",
        transaction_status: "APPROVED",
      },
    });

    let paymentStatus = "PENDING";
    db.getConnection = async () => ({
      beginTransaction: async () => {},
      commit: async () => {},
      rollback: async () => {},
      release: () => {},
    });
    paymentRepository.findPaymentByProviderAndRef = async () => ({
      id: 11,
      booking_id: 20,
      amount: 500000,
      status: paymentStatus,
    });
    bookingRepository.getBookingTotalById = async () => ({
      id: 20,
      total_price: 1000000,
      status: "BOOKED",
      customer_email: "guest@example.test",
      customer_name: "Guest A",
    });
    paymentRepository.getPaymentByProviderAndRefForUpdate = async () => ({
      id: 11,
      booking_id: 20,
      amount: 500000,
      status: paymentStatus,
    });
    paymentRepository.markProviderPaymentPaid = async () => {
      if (paymentStatus === "PAID") return false;
      paymentStatus = "PAID";
      return true;
    };
    paymentRepository.getPaidAmountByBookingId = async () => 500000;
    paymentRepository.failOtherPendingPaymentsByBookingId = async () => 0;

    // 1) First IPN -> sends receipt once
    const first = await sepayPgService.handleIpn({
      secretKeyHeader: "fake_ipn_receipt_test_secret",
      clientIp: "172.236.138.20",
      payload: makeIpnPayload("SP20ABCDEF1234567890", "500000.00"),
    });
    await new Promise((r) => setImmediate(r));
    assert.equal(first.statusCode, 200);
    assert.equal(sentReceipts.length, 1);
    assert.equal(sentReceipts[0].email, "guest@example.test");
    assert.equal(sentReceipts[0].details.amountReceived, 500000);
    assert.equal(sentReceipts[0].details.remainingAmount, 500000);

    // 2) Replay IPN -> does NOT send again
    const replay = await sepayPgService.handleIpn({
      secretKeyHeader: "fake_ipn_receipt_test_secret",
      clientIp: "172.236.138.20",
      payload: makeIpnPayload("SP20ABCDEF1234567890", "500000.00"),
    });
    await new Promise((r) => setImmediate(r));
    assert.equal(replay.statusCode, 200);
    assert.equal(replay.body.alreadyConfirmed, true);
    assert.equal(sentReceipts.length, 1);

    // 3) Cancelled booking OR overpayment -> does NOT send receipt
    const origWarn = console.warn;
    console.warn = () => {};
    try {
      for (const scenario of [
        { status: "cancelled", paidTotal: 500000, totalPrice: 1000000 },
        { status: "BOOKED", paidTotal: 1200000, totalPrice: 1000000 },
      ]) {
        paymentStatus = "PENDING";
        bookingRepository.getBookingTotalById = async () => ({
          id: 21,
          total_price: scenario.totalPrice,
          status: scenario.status,
          customer_email: "guest@example.test",
          customer_name: "Guest A",
        });
        paymentRepository.getPaidAmountByBookingId = async () => scenario.paidTotal;
        const res = await sepayPgService.handleIpn({
          secretKeyHeader: "fake_ipn_receipt_test_secret",
          clientIp: "172.236.138.20",
          payload: makeIpnPayload("SP21ABCDEF1234567890", "500000.00"),
        });
        await new Promise((r) => setImmediate(r));
        assert.equal(res.statusCode, 200);
        assert.equal(sentReceipts.length, 1);
      }
    } finally {
      console.warn = origWarn;
    }

    // 4) SMTP rejection does NOT fail IPN and never logs customer email
    paymentStatus = "PENDING";
    bookingRepository.getBookingTotalById = async () => ({
      id: 22,
      total_price: 500000,
      status: "BOOKED",
      customer_email: "private-customer@example.test",
      customer_name: "Guest B",
    });
    paymentRepository.getPaidAmountByBookingId = async () => 500000;
    emailService.sendPaymentReceipt = async () => {
      throw new Error("SMTP timeout");
    };
    const loggedErrors = [];
    const origError = console.error;
    console.error = (...args) => loggedErrors.push(args.join(" "));
    try {
      const res = await sepayPgService.handleIpn({
        secretKeyHeader: "fake_ipn_receipt_test_secret",
        clientIp: "172.236.138.20",
        payload: makeIpnPayload("SP22ABCDEF1234567890", "500000.00"),
      });
      await new Promise((r) => setImmediate(r));
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.success, true);
      assert.ok(loggedErrors.some((line) => line.includes("SMTP timeout")));
      assert.equal(
        loggedErrors.some((line) => line.includes("private-customer@example.test")),
        false
      );
    } finally {
      console.error = origError;
    }

    // 5) Missing email -> skips cleanly
    paymentStatus = "PENDING";
    let calledForNoEmail = false;
    emailService.sendPaymentReceipt = async () => {
      calledForNoEmail = true;
      return true;
    };
    bookingRepository.getBookingTotalById = async () => ({
      id: 23,
      total_price: 500000,
      status: "BOOKED",
      customer_email: "",
      customer_name: "Guest C",
    });
    const noEmailRes = await sepayPgService.handleIpn({
      secretKeyHeader: "fake_ipn_receipt_test_secret",
      clientIp: "172.236.138.20",
      payload: makeIpnPayload("SP23ABCDEF1234567890", "500000.00"),
    });
    await new Promise((r) => setImmediate(r));
    assert.equal(noEmailRes.statusCode, 200);
    assert.equal(calledForNoEmail, false);
  });

  it("sends payment receipt (not duplicate confirmation) in payFullRemaining and confirmPayment", async () => {
    const receipts = [];
    let confirmationCalls = 0;
    emailService.sendPaymentReceipt = async (email, details) => {
      receipts.push({ email, details });
      return true;
    };
    emailService.sendBookingConfirmation = async () => {
      confirmationCalls += 1;
      return true;
    };

    db.getConnection = async () => ({
      beginTransaction: async () => {},
      commit: async () => {},
      rollback: async () => {},
      release: () => {},
    });
    bookingRepository.getBookingTotalById = async () => ({
      id: 30,
      total_price: 1000000,
      status: "BOOKED",
      customer_email: "admin-paid@example.test",
      customer_name: "Admin Guest",
    });
    paymentRepository.getPaidAmountByBookingId = async () => 400000;
    paymentRepository.failPendingPaymentsByBookingId = async () => 1;
    paymentRepository.createPayment = async () => {};

    const payFullRes = await bookingService.payFullRemaining({
      id: 30,
      payment_method: "cash",
      user: { id: 1, role: "admin" },
    });
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(payFullRes, { paid_amount: 1000000, remaining_amount: 0 });
    assert.equal(confirmationCalls, 0);
    assert.equal(receipts.length, 1);
    assert.equal(receipts[0].details.amountReceived, 600000);
    assert.equal(receipts[0].details.remainingAmount, 0);

    // confirmPayment sends once and skips on repeat
    let status = "PENDING";
    paymentRepository.getPaymentForUpdate = async () => ({
      id: 91,
      booking_id: 30,
      amount: 500000,
      status,
      provider: null,
      payment_method: "transfer",
    });
    paymentRepository.getPaidAmountByBookingId = async () => 0;
    paymentRepository.confirmPendingPayment = async () => {
      status = "PAID";
      return true;
    };

    const firstConfirm = await bookingService.confirmPayment({
      id: 30,
      paymentId: 91,
      user: { id: 1, role: "admin" },
    });
    const secondConfirm = await bookingService.confirmPayment({
      id: 30,
      paymentId: 91,
      user: { id: 1, role: "admin" },
    });
    await new Promise((r) => setImmediate(r));

    assert.deepEqual(firstConfirm, { confirmed: true });
    assert.deepEqual(secondConfirm, { alreadyConfirmed: true });
    assert.equal(receipts.length, 2);
    assert.equal(receipts[1].details.amountReceived, 500000);
    assert.equal(receipts[1].details.remainingAmount, 500000);
  });
});
