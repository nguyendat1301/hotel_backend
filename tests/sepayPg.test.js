const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");

const db = require("../db");
const bookingRepository = require("../repositories/bookingRepository");
const paymentRepository = require("../repositories/paymentRepository");
const bookingService = require("../services/bookingService");
const sepayPgService = require("../services/sepayPgService");
const sepayPgController = require("../controllers/sepayPgController");
const sepayPgRoutes = require("../routes/sepayPgRoutes");
const csrfProtection = require("../middleware/csrf");
const { buildPaymentInstructions } = require("../utils/paymentInstructions");
const {
  SEPAY_PG_PROVIDER,
  SIGNED_FIELDS,
  isSepayPgConfigured,
  signCheckoutFields,
  generateInvoiceNumber,
  isValidInvoiceNumber,
  parseVndAmount,
  buildCheckoutPayload,
  verifyIpnSecretKey,
  isIpAllowed,
  isCompletedPaidIpn,
} = require("../utils/sepayPg");

const FAKE_ENV = {
  SEPAY_PG_ENV: "sandbox",
  SEPAY_PG_MERCHANT_ID: "TEST_MERCHANT_001",
  SEPAY_PG_SECRET_KEY: "test_merchant_secret_key_fake_value",
  SEPAY_PG_IPN_SECRET_KEY: "test_ipn_secret_key_fake_value",
  SEPAY_PG_RETURN_URL: "http://localhost:5173/payment/sepay-return",
  SEPAY_PG_EXPIRE_MINUTES: "15",
  SEPAY_PG_IPN_ALLOWLIST: "",
};

const ENV_KEYS = Object.keys(FAKE_ENV);

const buildValidPaidIpnPayload = ({
  invoiceNumber = "SP10ABCDEF1234567890",
  amount = "500000.00",
  notificationType = "ORDER_PAID",
  orderStatus = "CAPTURED",
  orderCurrency = "VND",
  transactionStatus = "APPROVED",
  transactionType = "PAYMENT",
  paymentMethod = "BANK_TRANSFER",
} = {}) => ({
  timestamp: 1757058220,
  notification_type: notificationType,
  order: {
    id: "e2c195be-c721-47eb-b323-99ab24e52d85",
    order_id: "SEPAYORD001",
    order_status: orderStatus,
    order_currency: orderCurrency,
    order_amount: amount,
    order_invoice_number: invoiceNumber,
    order_description: "Thanh toan don dat phong 10",
  },
  transaction: {
    id: "384c66dd-41e6-4316-a544-b4141682595c",
    payment_method: paymentMethod,
    transaction_id: "TXN99887766",
    transaction_type: transactionType,
    transaction_date: "2025-09-01 00:00:15",
    transaction_status: transactionStatus,
    transaction_amount: String(amount),
    transaction_currency: orderCurrency,
  },
});

const savedEnv = {};
const savedDbGetConnection = db.getConnection;
const savedDbQuery = db.query;
const savedRepoFns = {
  getBookingTotalById: bookingRepository.getBookingTotalById,
  getUnpaidBookingsForCancellation: bookingRepository.getUnpaidBookingsForCancellation,
  cancelBooking: bookingRepository.cancelBooking,
  getPaidAmountByBookingId: paymentRepository.getPaidAmountByBookingId,
  getPendingNonProviderAmountByBookingId:
    paymentRepository.getPendingNonProviderAmountByBookingId,
  failExpiredProviderPendingPaymentsByBookingId:
    paymentRepository.failExpiredProviderPendingPaymentsByBookingId,
  failExpiredProviderPendingPayments:
    paymentRepository.failExpiredProviderPendingPayments,
  createProviderPendingPayment: paymentRepository.createProviderPendingPayment,
  findPaymentByProviderAndRef: paymentRepository.findPaymentByProviderAndRef,
  getPaymentByProviderAndRefForUpdate:
    paymentRepository.getPaymentByProviderAndRefForUpdate,
  markProviderPaymentPaid: paymentRepository.markProviderPaymentPaid,
  failOtherPendingPaymentsByBookingId:
    paymentRepository.failOtherPendingPaymentsByBookingId,
  failPendingPaymentsByBookingId: paymentRepository.failPendingPaymentsByBookingId,
};

beforeEach(() => {
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    process.env[key] = FAKE_ENV[key];
  }
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = savedEnv[key];
    }
  }
  db.getConnection = savedDbGetConnection;
  db.query = savedDbQuery;
  bookingRepository.getBookingTotalById = savedRepoFns.getBookingTotalById;
  bookingRepository.getUnpaidBookingsForCancellation =
    savedRepoFns.getUnpaidBookingsForCancellation;
  bookingRepository.cancelBooking = savedRepoFns.cancelBooking;
  paymentRepository.getPaidAmountByBookingId = savedRepoFns.getPaidAmountByBookingId;
  paymentRepository.getPendingNonProviderAmountByBookingId =
    savedRepoFns.getPendingNonProviderAmountByBookingId;
  paymentRepository.failExpiredProviderPendingPaymentsByBookingId =
    savedRepoFns.failExpiredProviderPendingPaymentsByBookingId;
  paymentRepository.failExpiredProviderPendingPayments =
    savedRepoFns.failExpiredProviderPendingPayments;
  paymentRepository.createProviderPendingPayment =
    savedRepoFns.createProviderPendingPayment;
  paymentRepository.findPaymentByProviderAndRef =
    savedRepoFns.findPaymentByProviderAndRef;
  paymentRepository.getPaymentByProviderAndRefForUpdate =
    savedRepoFns.getPaymentByProviderAndRefForUpdate;
  paymentRepository.markProviderPaymentPaid = savedRepoFns.markProviderPaymentPaid;
  paymentRepository.failOtherPendingPaymentsByBookingId =
    savedRepoFns.failOtherPendingPaymentsByBookingId;
  paymentRepository.failPendingPaymentsByBookingId =
    savedRepoFns.failPendingPaymentsByBookingId;
});

describe("SePay PG utilities", () => {
  it("signs fields in exact documented order using base64(HMAC-SHA256) and skips empty/0 values", () => {
    const fields = {
      // Deliberately shuffled object key order to prove SIGNED_FIELDS order is enforced
      cancel_url: "https://example.test/cancel",
      order_invoice_number: "SP10ABCDEF1234567890",
      currency: "VND",
      merchant: "MERCHANT_123",
      order_amount: "100000",
      operation: "PURCHASE",
      order_description: "Thanh toan don dat phong 10",
      customer_id: "",
      payment_method: "0",
      success_url: "https://example.test/success",
      error_url: "https://example.test/error",
      ignored_extra_field: "should-not-be-signed",
    };

    const expectedString =
      "order_amount=100000,merchant=MERCHANT_123,currency=VND,operation=PURCHASE," +
      "order_description=Thanh toan don dat phong 10,order_invoice_number=SP10ABCDEF1234567890," +
      "success_url=https://example.test/success,error_url=https://example.test/error," +
      "cancel_url=https://example.test/cancel";
    const expectedSignature = crypto
      .createHmac("sha256", "sample_secret_123")
      .update(expectedString, "utf8")
      .digest("base64");

    assert.equal(signCheckoutFields(fields, "sample_secret_123"), expectedSignature);
    assert.deepEqual(SIGNED_FIELDS.slice(0, 4), [
      "order_amount",
      "merchant",
      "currency",
      "operation",
    ]);
  });

  it("generates alphanumeric unpredictable order_invoice_number with >= 12 random chars", () => {
    const first = generateInvoiceNumber(42);
    const second = generateInvoiceNumber(42);

    assert.match(first, /^SP42[A-F0-9]{16}$/);
    assert.match(second, /^SP42[A-F0-9]{16}$/);
    assert.notEqual(first, second);
    assert.ok(first.length <= 100);
    assert.equal(isValidInvoiceNumber(first), true);
    assert.equal(isValidInvoiceNumber("SP-42-INVALID"), false);
    assert.equal(isValidInvoiceNumber("short"), false);
  });

  it("parses order_amount strictly for VND integers and .00 strings only", () => {
    assert.equal(parseVndAmount(50000), 50000);
    assert.equal(parseVndAmount("50000"), 50000);
    assert.equal(parseVndAmount("50000.00"), 50000);
    assert.equal(parseVndAmount("  1250000.00  "), 1250000);

    for (const badValue of [
      0,
      "0",
      "0.00",
      -50000,
      "-50000",
      "-50000.00",
      50000.5,
      "50000.50",
      "50000.01",
      "50000.0",
      "50,000",
      "50000abc",
      "",
      "   ",
      NaN,
      Infinity,
      -Infinity,
      null,
      undefined,
      {},
      [],
    ]) {
      assert.equal(
        parseVndAmount(badValue),
        null,
        `Expected null for invalid amount: ${String(badValue)}`
      );
    }
  });

  it("verifies X-Secret-Key in constant time and fails closed on empty values", () => {
    assert.equal(verifyIpnSecretKey("secret-abc", "secret-abc"), true);
    assert.equal(verifyIpnSecretKey("secret-abd", "secret-abc"), false);
    assert.equal(verifyIpnSecretKey("short", "secret-abc"), false);
    assert.equal(verifyIpnSecretKey("", "secret-abc"), false);
    assert.equal(verifyIpnSecretKey("secret-abc", ""), false);
    assert.equal(verifyIpnSecretKey("", ""), false);
    assert.equal(verifyIpnSecretKey(null, "secret-abc"), false);
  });

  it("validates completed paid IPN status combination strictly", () => {
    assert.equal(isCompletedPaidIpn(buildValidPaidIpnPayload()), true);
    assert.equal(
      isCompletedPaidIpn(buildValidPaidIpnPayload({ notificationType: "TRANSACTION_VOID" })),
      false
    );
    assert.equal(
      isCompletedPaidIpn(buildValidPaidIpnPayload({ orderStatus: "CANCELLED" })),
      false
    );
    assert.equal(
      isCompletedPaidIpn(
        buildValidPaidIpnPayload({ orderStatus: "AUTHENTICATION_NOT_NEEDED" })
      ),
      false
    );
    assert.equal(
      isCompletedPaidIpn(buildValidPaidIpnPayload({ transactionStatus: "DECLINED" })),
      false
    );
    assert.equal(
      isCompletedPaidIpn(buildValidPaidIpnPayload({ transactionType: "REFUND" })),
      false
    );
    assert.equal(
      isCompletedPaidIpn(buildValidPaidIpnPayload({ orderCurrency: "USD" })),
      false
    );
  });

  it("checks optional IP allowlist and normalizes IPv4-mapped IPv6 addresses", () => {
    assert.equal(isIpAllowed("1.2.3.4", []), true);
    assert.equal(isIpAllowed("::ffff:172.236.138.20", ["172.236.138.20"]), true);
    assert.equal(isIpAllowed("10.0.0.1", ["172.236.138.20"]), false);
  });

  it("builds sandbox checkout payload without payment_method by default", () => {
    const payload = buildCheckoutPayload({
      bookingId: 15,
      amount: 500000,
      invoiceNumber: "SP15ABCDEF1234567890",
    });

    assert.equal(payload.checkoutUrl, "https://pay-sandbox.sepay.vn/v1/checkout/init");
    assert.equal(payload.fields.merchant, FAKE_ENV.SEPAY_PG_MERCHANT_ID);
    assert.equal(payload.fields.order_amount, "500000");
    assert.equal(payload.fields.currency, "VND");
    assert.equal(payload.fields.operation, "PURCHASE");
    assert.equal("payment_method" in payload.fields, false);
    assert.ok(payload.fields.signature.length > 20);
  });
});

describe("SePay PG checkout creation", () => {
  const createStubConnection = () => {
    const calls = [];
    return {
      calls,
      connection: {
        beginTransaction: async () => calls.push("begin"),
        commit: async () => calls.push("commit"),
        rollback: async () => calls.push("rollback"),
        release: () => calls.push("release"),
      },
    };
  };

  it("charges pending transfer deposit amount when present, otherwise remaining amount", async () => {
    const createdPayments = [];
    let expiredCleanupCalled = false;

    const { connection, calls } = createStubConnection();
    db.getConnection = async () => connection;
    bookingRepository.getBookingTotalById = async () => ({
      id: 10,
      total_price: 1000000,
      status: "BOOKED",
      owner_user_id: 42,
    });
    paymentRepository.getPaidAmountByBookingId = async () => 0;
    paymentRepository.failExpiredProviderPendingPaymentsByBookingId = async (
      _conn,
      args
    ) => {
      expiredCleanupCalled = true;
      assert.equal(args.bookingId, 10);
      assert.equal(args.provider, SEPAY_PG_PROVIDER);
      assert.equal(args.expireMinutes, 15);
      return 1;
    };
    paymentRepository.getPendingNonProviderAmountByBookingId = async () => 500000;
    paymentRepository.createProviderPendingPayment = async (_conn, args) => {
      createdPayments.push(args);
      return 99;
    };

    const depositSession = await sepayPgService.createCheckoutSession({
      bookingId: 10,
      user: { id: 42, role: "user" },
    });

    assert.equal(expiredCleanupCalled, true);
    assert.equal(depositSession.amount, 500000);
    assert.equal(depositSession.fields.order_amount, "500000");
    assert.equal("payment_method" in depositSession.fields, false);
    assert.equal(createdPayments[0].provider, SEPAY_PG_PROVIDER);
    assert.equal(createdPayments[0].transactionRef, depositSession.invoiceNumber);
    assert.deepEqual(calls, ["begin", "commit", "release"]);

    // When no pending manual transfer exists, charge remaining amount
    paymentRepository.getPaidAmountByBookingId = async () => 300000;
    paymentRepository.getPendingNonProviderAmountByBookingId = async () => 0;

    const remainingSession = await sepayPgService.createCheckoutSession({
      bookingId: 10,
      user: { id: 42, role: "user" },
    });

    assert.equal(remainingSession.amount, 700000);
    assert.equal(remainingSession.fields.order_amount, "700000");
  });

  it("rejects non-owner (404), cancelled booking (409), paid booking (409), and missing config (503)", async () => {
    const { connection } = createStubConnection();
    db.getConnection = async () => connection;

    // Non-owner -> 404
    bookingRepository.getBookingTotalById = async () => ({
      id: 10,
      total_price: 1000000,
      status: "BOOKED",
      owner_user_id: 99,
    });
    await assert.rejects(
      () => sepayPgService.createCheckoutSession({ bookingId: 10, user: { id: 42 } }),
      (err) => err.statusCode === 404
    );

    // Cancelled -> 409
    bookingRepository.getBookingTotalById = async () => ({
      id: 10,
      total_price: 1000000,
      status: "cancelled",
      owner_user_id: 42,
    });
    await assert.rejects(
      () => sepayPgService.createCheckoutSession({ bookingId: 10, user: { id: 42 } }),
      (err) => err.statusCode === 409
    );

    // Already paid -> 409
    bookingRepository.getBookingTotalById = async () => ({
      id: 10,
      total_price: 1000000,
      status: "BOOKED",
      owner_user_id: 42,
    });
    paymentRepository.getPaidAmountByBookingId = async () => 1000000;
    await assert.rejects(
      () => sepayPgService.createCheckoutSession({ bookingId: 10, user: { id: 42 } }),
      (err) => err.statusCode === 409
    );

    // Missing config -> 503
    process.env.SEPAY_PG_SECRET_KEY = "";
    await assert.rejects(
      () => sepayPgService.createCheckoutSession({ bookingId: 10, user: { id: 42 } }),
      (err) => err.statusCode === 503
    );

    // Missing ONLY SEPAY_PG_IPN_SECRET_KEY -> must block session creation (503) and disable sepay_enabled
    process.env.SEPAY_PG_SECRET_KEY = FAKE_ENV.SEPAY_PG_SECRET_KEY;
    process.env.SEPAY_PG_IPN_SECRET_KEY = "";
    let openedConnection = false;
    db.getConnection = async () => {
      openedConnection = true;
      return connection;
    };
    assert.equal(isSepayPgConfigured(), false);
    const instructionsWithoutIpnKey = buildPaymentInstructions({
      bookingId: 10,
      status: "BOOKED",
      totalPrice: 1000000,
      paidAmount: 0,
      pendingAmount: 500000,
    });
    assert.equal(instructionsWithoutIpnKey.sepay_enabled, false);
    await assert.rejects(
      () => sepayPgService.createCheckoutSession({ bookingId: 10, user: { id: 42 } }),
      (err) => err.statusCode === 503
    );
    assert.equal(openedConnection, false);
  });
});

describe("SePay PG IPN handling", () => {
  it("fails closed (503) when IPN secret is empty, rejects bad X-Secret-Key (401), and enforces IP allowlist (403)", async () => {
    process.env.SEPAY_PG_IPN_SECRET_KEY = "";
    const noConfig = await sepayPgService.handleIpn({
      secretKeyHeader: "",
      clientIp: "172.236.138.20",
      payload: buildValidPaidIpnPayload(),
    });
    assert.equal(noConfig.statusCode, 503);

    process.env.SEPAY_PG_IPN_SECRET_KEY = FAKE_ENV.SEPAY_PG_IPN_SECRET_KEY;
    const badSecret = await sepayPgService.handleIpn({
      secretKeyHeader: "wrong_secret_key",
      clientIp: "172.236.138.20",
      payload: buildValidPaidIpnPayload(),
    });
    assert.equal(badSecret.statusCode, 401);

    process.env.SEPAY_PG_IPN_ALLOWLIST = "172.236.138.20";
    const badIp = await sepayPgService.handleIpn({
      secretKeyHeader: FAKE_ENV.SEPAY_PG_IPN_SECRET_KEY,
      clientIp: "10.0.0.5",
      payload: buildValidPaidIpnPayload(),
    });
    assert.equal(badIp.statusCode, 403);
  });

  it("ignores non-paid events, invalid amounts, unknown invoices, and amount mismatches without marking PAID", async () => {
    let markPaidCalled = false;
    paymentRepository.markProviderPaymentPaid = async () => {
      markPaidCalled = true;
      return true;
    };

    const nonPaid = await sepayPgService.handleIpn({
      secretKeyHeader: FAKE_ENV.SEPAY_PG_IPN_SECRET_KEY,
      clientIp: "172.236.138.20",
      payload: buildValidPaidIpnPayload({
        notificationType: "TRANSACTION_VOID",
        orderStatus: "CANCELLED",
        transactionStatus: "DECLINED",
      }),
    });
    assert.equal(nonPaid.statusCode, 200);
    assert.equal(nonPaid.body.ignored, true);

    const badAmount = await sepayPgService.handleIpn({
      secretKeyHeader: FAKE_ENV.SEPAY_PG_IPN_SECRET_KEY,
      clientIp: "172.236.138.20",
      payload: buildValidPaidIpnPayload({ amount: "500000.50" }),
    });
    assert.equal(badAmount.statusCode, 200);
    assert.equal(badAmount.body.success, false);

    paymentRepository.findPaymentByProviderAndRef = async () => null;
    const unknownInvoice = await sepayPgService.handleIpn({
      secretKeyHeader: FAKE_ENV.SEPAY_PG_IPN_SECRET_KEY,
      clientIp: "172.236.138.20",
      payload: buildValidPaidIpnPayload(),
    });
    assert.equal(unknownInvoice.statusCode, 200);
    assert.equal(unknownInvoice.body.success, false);

    // Amount mismatch inside transaction
    paymentRepository.findPaymentByProviderAndRef = async () => ({
      id: 77,
      booking_id: 10,
      amount: 500000,
      status: "PENDING",
    });
    db.getConnection = async () => ({
      beginTransaction: async () => {},
      commit: async () => {},
      rollback: async () => {},
      release: () => {},
    });
    bookingRepository.getBookingTotalById = async () => ({
      id: 10,
      total_price: 500000,
      status: "BOOKED",
    });
    paymentRepository.getPaymentByProviderAndRefForUpdate = async () => ({
      id: 77,
      booking_id: 10,
      amount: 500000,
      status: "PENDING",
    });

    const mismatch = await sepayPgService.handleIpn({
      secretKeyHeader: FAKE_ENV.SEPAY_PG_IPN_SECRET_KEY,
      clientIp: "172.236.138.20",
      payload: buildValidPaidIpnPayload({ amount: "499000.00" }),
    });
    assert.equal(mismatch.statusCode, 200);
    assert.equal(mismatch.body.success, false);
    assert.equal(markPaidCalled, false);
  });

  it("locks booking before payment, marks PAID, fails other pending payments when fully paid, and handles concurrent IPNs idempotently", async () => {
    const lockOrder = [];
    let paymentStatus = "PENDING";
    let markPaidCount = 0;
    let failedOthersCount = 0;
    let lockQueue = Promise.resolve();

    paymentRepository.findPaymentByProviderAndRef = async () => ({
      id: 77,
      booking_id: 10,
      amount: 500000,
      status: paymentStatus,
    });

    db.getConnection = async () => {
      let releaseLock;
      return {
        beginTransaction: async () => {},
        commit: async () => releaseLock?.(),
        rollback: async () => releaseLock?.(),
        release: () => {},
        acquireBookingLock: async () => {
          const prev = lockQueue;
          lockQueue = new Promise((resolve) => {
            releaseLock = resolve;
          });
          await prev;
        },
      };
    };

    bookingRepository.getBookingTotalById = async (conn) => {
      await conn.acquireBookingLock();
      lockOrder.push("booking");
      return { id: 10, total_price: 500000, status: "BOOKED" };
    };
    paymentRepository.getPaymentByProviderAndRefForUpdate = async () => {
      lockOrder.push("payment");
      return { id: 77, booking_id: 10, amount: 500000, status: paymentStatus };
    };
    paymentRepository.markProviderPaymentPaid = async () => {
      if (paymentStatus === "PAID") return false;
      paymentStatus = "PAID";
      markPaidCount += 1;
      return true;
    };
    paymentRepository.getPaidAmountByBookingId = async () => 500000;
    paymentRepository.failOtherPendingPaymentsByBookingId = async () => {
      failedOthersCount += 1;
      return 1;
    };

    const [first, second] = await Promise.all([
      sepayPgService.handleIpn({
        secretKeyHeader: FAKE_ENV.SEPAY_PG_IPN_SECRET_KEY,
        clientIp: "172.236.138.20",
        payload: buildValidPaidIpnPayload({ amount: "500000.00" }),
      }),
      sepayPgService.handleIpn({
        secretKeyHeader: FAKE_ENV.SEPAY_PG_IPN_SECRET_KEY,
        clientIp: "172.236.138.20",
        payload: buildValidPaidIpnPayload({ amount: "500000.00" }),
      }),
    ]);

    assert.deepEqual(lockOrder.slice(0, 2), ["booking", "payment"]);
    assert.equal(markPaidCount, 1);
    assert.equal(failedOthersCount, 1);
    assert.equal(first.statusCode, 200);
    assert.equal(second.statusCode, 200);
    assert.equal(
      [first.body.alreadyConfirmed, second.body.alreadyConfirmed].filter(Boolean).length,
      1
    );
  });

  it("still records PAID and logs warning when IPN arrives for expired FAILED payment, cancelled booking, or overpayment", async () => {
    const warnings = [];
    const origWarn = console.warn;
    console.warn = (...args) => warnings.push(args.map(String).join(" "));

    try {
      paymentRepository.findPaymentByProviderAndRef = async () => ({
        id: 88,
        booking_id: 12,
        amount: 600000,
        status: "FAILED",
      });
      db.getConnection = async () => ({
        beginTransaction: async () => {},
        commit: async () => {},
        rollback: async () => {},
        release: () => {},
      });
      bookingRepository.getBookingTotalById = async () => ({
        id: 12,
        total_price: 500000,
        status: "cancelled",
      });
      paymentRepository.getPaymentByProviderAndRefForUpdate = async () => ({
        id: 88,
        booking_id: 12,
        amount: 600000,
        status: "FAILED",
      });
      let markedPaid = false;
      paymentRepository.markProviderPaymentPaid = async () => {
        markedPaid = true;
        return true;
      };
      paymentRepository.getPaidAmountByBookingId = async () => 600000;
      paymentRepository.failOtherPendingPaymentsByBookingId = async () => 0;

      const res = await sepayPgService.handleIpn({
        secretKeyHeader: FAKE_ENV.SEPAY_PG_IPN_SECRET_KEY,
        clientIp: "172.236.138.20",
        payload: buildValidPaidIpnPayload({
          invoiceNumber: "SP12ABCDEF1234567890",
          amount: "600000",
        }),
      });

      assert.equal(res.statusCode, 200);
      assert.equal(res.body.success, true);
      assert.equal(markedPaid, true);
      assert.ok(warnings.some((line) => line.includes("previously FAILED")));
      assert.ok(warnings.some((line) => line.includes("SEPAY_MANUAL_REFUND_REQUIRED")));
    } finally {
      console.warn = origWarn;
    }
  });
});

describe("SePay PG result endpoint, CSRF, payment-instructions, and unpaid job", () => {
  it("returns minimal non-PII status from DB only and rejects invalid or missing invoice", async () => {
    paymentRepository.findPaymentByProviderAndRef = async () => ({
      id: 77,
      booking_id: 10,
      amount: 500000,
      status: "PENDING",
      transaction_ref: "SP10ABCDEF1234567890",
      paid_at: null,
      customer_email: "hidden@example.test",
    });

    const result = await sepayPgService.getPaymentResultByInvoice("SP10ABCDEF1234567890");
    assert.deepEqual(result, {
      invoiceNumber: "SP10ABCDEF1234567890",
      bookingId: 10,
      paymentStatus: "PENDING",
      amount: 500000,
      paidAt: null,
    });
    assert.equal("customer_email" in result, false);

    await assert.rejects(
      () => sepayPgService.getPaymentResultByInvoice("bad-invoice!"),
      (err) => err.statusCode === 400
    );

    paymentRepository.findPaymentByProviderAndRef = async () => null;
    await assert.rejects(
      () => sepayPgService.getPaymentResultByInvoice("SP10ABCDEF1234567890"),
      (err) => err.statusCode === 404
    );
  });

  it("allows POST /api/payments/sepay/ipn without cookies past csrfProtection", () => {
    let nextCalled = false;
    const req = {
      method: "POST",
      originalUrl: "/api/payments/sepay/ipn",
      cookies: {},
      get: () => undefined,
    };
    const res = {
      status: () => {
        throw new Error("CSRF must not reject cookie-less IPN POST");
      },
    };
    csrfProtection(req, res, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, true);
  });

  it("excludes sepay_pg PENDING rows from payment-instructions pending_amount and exposes sepay_enabled", async () => {
    let capturedSql = "";
    db.query = async (sql) => {
      capturedSql = sql;
      return [[{ id: 10, status: "BOOKED", total_price: 1000000, owner_user_id: 42, paid_amount: 0, pending_amount: 500000 }], []];
    };

    await bookingRepository.getBookingPaymentSummaryById(10);
    assert.match(capturedSql, /COALESCE\(p\.provider,\s*''\)\s*<>\s*'sepay_pg'/);

    const instructions = buildPaymentInstructions({
      bookingId: 10,
      status: "BOOKED",
      totalPrice: 1000000,
      paidAmount: 0,
      pendingAmount: 500000,
    });
    assert.equal(instructions.sepay_enabled, true);

    process.env.SEPAY_PG_SECRET_KEY = "";
    const disabledInstructions = buildPaymentInstructions({
      bookingId: 10,
      status: "BOOKED",
      totalPrice: 1000000,
      paidAmount: 0,
      pendingAmount: 500000,
    });
    assert.equal(disabledInstructions.sepay_enabled, false);
  });

  it("marks expired sepay_pg PENDING payments FAILED before unpaid booking cancellation selects bookings", async () => {
    const order = [];
    db.getConnection = async () => ({
      beginTransaction: async () => {},
      commit: async () => {},
      rollback: async () => {},
      release: () => {},
    });
    paymentRepository.failExpiredProviderPendingPayments = async (_conn, args) => {
      order.push(`expire:${args.provider}:${args.expireMinutes}`);
      return 1;
    };
    bookingRepository.getUnpaidBookingsForCancellation = async () => {
      order.push("select-unpaid");
      return [];
    };

    const res = await bookingService.cancelExpiredUnpaidBookings();
    assert.deepEqual(res, { cancelledCount: 0 });
    assert.deepEqual(order, ["expire:sepay_pg:15", "select-unpaid"]);
  });

  it("controller handleIpn passes X-Secret-Key header and returns 200 without leaking secrets", async () => {
    paymentRepository.findPaymentByProviderAndRef = async () => null;
    const res = {
      statusCode: 200,
      body: null,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(data) {
        this.body = data;
        return this;
      },
    };
    const req = {
      get: (name) => (name === "X-Secret-Key" ? FAKE_ENV.SEPAY_PG_IPN_SECRET_KEY : ""),
      ip: "172.236.138.20",
      body: buildValidPaidIpnPayload(),
    };

    await sepayPgController.handleIpn(req, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, false);
  });

  it("mounts a broad rate limiter on POST /ipn and allows consecutive valid IPN calls", async () => {
    const ipnLayer = sepayPgRoutes.stack.find((layer) => layer.route?.path === "/ipn");
    assert.ok(ipnLayer, "POST /ipn route must exist");
    assert.equal(ipnLayer.route.stack.length, 2);

    const ipnLimiter = ipnLayer.route.stack[0].handle;
    const ipnHandler = ipnLayer.route.stack[1].handle;
    paymentRepository.findPaymentByProviderAndRef = async () => null;

    for (let i = 0; i < 5; i += 1) {
      let nextCalled = false;
      const headers = {};
      const req = {
        method: "POST",
        ip: "172.236.138.20",
        headers: { "x-secret-key": FAKE_ENV.SEPAY_PG_IPN_SECRET_KEY },
        get: (name) => (name === "X-Secret-Key" ? FAKE_ENV.SEPAY_PG_IPN_SECRET_KEY : ""),
        app: { get: () => false },
        body: buildValidPaidIpnPayload({ invoiceNumber: `SP10ABCDEF123456789${i}` }),
      };
      const res = {
        statusCode: 200,
        body: null,
        setHeader(k, v) { headers[k] = v; },
        getHeader(k) { return headers[k]; },
        status(code) { this.statusCode = code; return this; },
        json(data) { this.body = data; return this; },
      };

      await new Promise((resolve, reject) => {
        ipnLimiter(req, res, (err) => {
          if (err) return reject(err);
          nextCalled = true;
          resolve();
        });
      });
      assert.equal(nextCalled, true);

      await ipnHandler(req, res);
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.success, false);
    }
  });
});
