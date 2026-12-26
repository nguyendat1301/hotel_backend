const crypto = require("crypto");

const SEPAY_PG_PROVIDER = "sepay_pg";

const CHECKOUT_URLS = {
  sandbox: "https://pay-sandbox.sepay.vn/v1/checkout/init",
  production: "https://pay.sepay.vn/v1/checkout/init",
};

// Exact documented order from developer.sepay.vn/vi/cong-thanh-toan/API/don-hang/form-thanh-toan#xac-thuc-chu-ky
// Do NOT sort alphabetically; SePay verifies fields in this exact sequence.
const SIGNED_FIELDS = [
  "order_amount",
  "merchant",
  "currency",
  "operation",
  "order_description",
  "order_invoice_number",
  "customer_id",
  "payment_method",
  "success_url",
  "error_url",
  "cancel_url",
];

const INVOICE_NUMBER_REGEX = /^[A-Za-z0-9]{14,100}$/;
const STRICT_VND_AMOUNT_REGEX = /^\d+(?:\.00)?$/;

const getSepayPgConfig = () => {
  const rawEnv = String(process.env.SEPAY_PG_ENV || "sandbox").trim().toLowerCase();
  const env = rawEnv === "production" ? "production" : "sandbox";
  const merchantId = String(process.env.SEPAY_PG_MERCHANT_ID || "").trim();
  const secretKey = String(process.env.SEPAY_PG_SECRET_KEY || "").trim();
  const ipnSecretKey = String(process.env.SEPAY_PG_IPN_SECRET_KEY || "").trim();
  const returnUrl = String(process.env.SEPAY_PG_RETURN_URL || "").trim();
  const expireMinutes = Math.max(
    1,
    Number.parseInt(process.env.SEPAY_PG_EXPIRE_MINUTES, 10) || 15
  );
  const ipAllowlist = String(process.env.SEPAY_PG_IPN_ALLOWLIST || "")
    .split(",")
    .map((ip) => ip.trim())
    .filter(Boolean);

  return {
    env,
    checkoutUrl: CHECKOUT_URLS[env],
    merchantId,
    secretKey,
    ipnSecretKey,
    returnUrl,
    expireMinutes,
    ipAllowlist,
  };
};

const isSepayPgConfigured = () => {
  const cfg = getSepayPgConfig();
  return Boolean(cfg.merchantId && cfg.secretKey && cfg.ipnSecretKey && cfg.returnUrl);
};

const isSepayIpnConfigured = () => {
  const cfg = getSepayPgConfig();
  return Boolean(cfg.ipnSecretKey);
};

const isEmptySignValue = (value) =>
  value === undefined ||
  value === null ||
  value === "" ||
  value === 0 ||
  value === "0";

const signCheckoutFields = (fields, secretKey) => {
  if (!secretKey || typeof secretKey !== "string") {
    throw new Error("Missing SePay PG secret key");
  }
  const signedParts = [];
  for (const field of SIGNED_FIELDS) {
    const value = fields[field];
    if (isEmptySignValue(value)) continue;
    signedParts.push(`${field}=${String(value)}`);
  }
  const signedString = signedParts.join(",");
  return crypto
    .createHmac("sha256", secretKey)
    .update(signedString, "utf8")
    .digest("base64");
};

const generateInvoiceNumber = (bookingId) => {
  const normalizedBookingId = Number(bookingId);
  if (!Number.isInteger(normalizedBookingId) || normalizedBookingId < 1) {
    throw new Error("Invalid bookingId for invoice generation");
  }
  // 8 random bytes = 16 uppercase hex characters (>= 12 random alphanumeric chars)
  const randomPart = crypto.randomBytes(8).toString("hex").toUpperCase();
  return `SP${normalizedBookingId}${randomPart}`;
};

const isValidInvoiceNumber = (value) =>
  typeof value === "string" && INVOICE_NUMBER_REGEX.test(value);

const parseVndAmount = (value) => {
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value <= 0) return null;
    return value;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!STRICT_VND_AMOUNT_REGEX.test(trimmed)) return null;
    const integerPart = trimmed.split(".")[0];
    const parsed = Number(integerPart);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) return null;
    return parsed;
  }
  return null;
};

const buildReturnUrl = (baseReturnUrl, { invoiceNumber, status }) => {
  const url = new URL(baseReturnUrl);
  url.searchParams.set("invoice", invoiceNumber);
  url.searchParams.set("status", status);
  return url.toString();
};

const buildCheckoutPayload = ({
  bookingId,
  amount,
  invoiceNumber,
  customerId,
  paymentMethod,
}) => {
  const cfg = getSepayPgConfig();
  if (!cfg.merchantId || !cfg.secretKey || !cfg.returnUrl) {
    throw new Error("SePay PG is not configured");
  }
  const parsedAmount = parseVndAmount(amount);
  if (parsedAmount === null) {
    throw new Error("Invalid VND amount for SePay checkout");
  }

  // Keep fields in the exact documented order
  const orderedFields = {
    order_amount: String(parsedAmount),
    merchant: cfg.merchantId,
    currency: "VND",
    operation: "PURCHASE",
    order_description: `Thanh toan don dat phong ${bookingId}`,
    order_invoice_number: invoiceNumber,
  };

  if (!isEmptySignValue(customerId)) {
    orderedFields.customer_id = String(customerId);
  }
  if (!isEmptySignValue(paymentMethod)) {
    orderedFields.payment_method = String(paymentMethod);
  }

  orderedFields.success_url = buildReturnUrl(cfg.returnUrl, {
    invoiceNumber,
    status: "success",
  });
  orderedFields.error_url = buildReturnUrl(cfg.returnUrl, {
    invoiceNumber,
    status: "error",
  });
  orderedFields.cancel_url = buildReturnUrl(cfg.returnUrl, {
    invoiceNumber,
    status: "cancel",
  });

  const signature = signCheckoutFields(orderedFields, cfg.secretKey);

  return {
    checkoutUrl: cfg.checkoutUrl,
    fields: {
      ...orderedFields,
      signature,
    },
  };
};

const verifyIpnSecretKey = (receivedSecret, expectedSecret) => {
  if (
    typeof receivedSecret !== "string" ||
    typeof expectedSecret !== "string" ||
    !receivedSecret ||
    !expectedSecret
  ) {
    return false;
  }
  const receivedBuf = Buffer.from(receivedSecret, "utf8");
  const expectedBuf = Buffer.from(expectedSecret, "utf8");
  if (receivedBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(receivedBuf, expectedBuf);
};

const normalizeIp = (ip) => {
  const raw = String(ip || "").trim();
  if (raw.startsWith("::ffff:")) return raw.slice(7);
  return raw;
};

const isIpAllowed = (clientIp, allowlist) => {
  if (!Array.isArray(allowlist) || allowlist.length === 0) return true;
  const normalizedClientIp = normalizeIp(clientIp);
  if (!normalizedClientIp) return false;
  return allowlist.some((allowed) => normalizeIp(allowed) === normalizedClientIp);
};

// Official SePay PG IPN statuses for a completed payment:
// notification_type = ORDER_PAID, order.order_status = CAPTURED,
// transaction.transaction_status = APPROVED, transaction.transaction_type = PAYMENT,
// order.order_currency = VND
const isCompletedPaidIpn = (payload) => {
  if (!payload || typeof payload !== "object") return false;
  const notificationType = String(payload.notification_type || "").toUpperCase();
  const orderStatus = String(payload.order?.order_status || "").toUpperCase();
  const orderCurrency = String(payload.order?.order_currency || "").toUpperCase();
  const transactionStatus = String(payload.transaction?.transaction_status || "").toUpperCase();
  const transactionType = String(payload.transaction?.transaction_type || "").toUpperCase();

  return (
    notificationType === "ORDER_PAID" &&
    orderStatus === "CAPTURED" &&
    orderCurrency === "VND" &&
    transactionStatus === "APPROVED" &&
    transactionType === "PAYMENT"
  );
};

module.exports = {
  SEPAY_PG_PROVIDER,
  CHECKOUT_URLS,
  SIGNED_FIELDS,
  getSepayPgConfig,
  isSepayPgConfigured,
  isSepayIpnConfigured,
  signCheckoutFields,
  generateInvoiceNumber,
  isValidInvoiceNumber,
  parseVndAmount,
  buildCheckoutPayload,
  verifyIpnSecretKey,
  normalizeIp,
  isIpAllowed,
  isCompletedPaidIpn,
};
