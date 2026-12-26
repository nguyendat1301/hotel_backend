const { isSepayPgConfigured } = require("./sepayPg");

const DEFAULT_PAYMENT_REF_PREFIX = "LAKESIDE";
const VALID_PREFIX_REGEX = /^[A-Z0-9]+$/;

const BANK_NAMES = {
  MB: "MB Bank",
  "970422": "MB Bank",
  VCB: "Vietcombank",
  "970436": "Vietcombank",
  TCB: "Techcombank",
  "970407": "Techcombank",
  BIDV: "BIDV",
  "970418": "BIDV",
  ICB: "VietinBank",
  "970415": "VietinBank",
  ACB: "ACB",
  "970416": "ACB",
  VPB: "VPBank",
  "970432": "VPBank",
  TPB: "TPBank",
  "970423": "TPBank",
  VIB: "VIB",
  "970441": "VIB",
  STB: "Sacombank",
  "970403": "Sacombank",
  AGR: "Agribank",
  "970405": "Agribank",
  SHB: "SHB",
  "970443": "SHB",
};

const getPaymentRefPrefix = () => {
  const raw = String(process.env.PAYMENT_REF_PREFIX || "").trim().toUpperCase();
  return VALID_PREFIX_REGEX.test(raw) ? raw : DEFAULT_PAYMENT_REF_PREFIX;
};

const formatExpectedTransferRef = (bookingId) => `${getPaymentRefPrefix()}${bookingId}`;

const getEffectiveHoldHours = () => {
  const holdHours = Math.max(1, Number.parseInt(process.env.UNPAID_HOLD_HOURS, 10) || 48);
  const pendingGraceHours = Math.max(1, Number.parseInt(process.env.PENDING_GRACE_HOURS, 10) || 48);
  return Math.max(holdHours, pendingGraceHours);
};

const buildPaymentInstructions = ({
  bookingId,
  status,
  totalPrice,
  paidAmount,
  pendingAmount,
}) => {
  const bankBin = String(process.env.BANK_BIN || "").trim();
  const accountNo = String(process.env.BANK_ACCOUNT_NO || "").trim();
  const accountName = String(process.env.BANK_ACCOUNT_NAME || "").trim();
  const bankConfigured = Boolean(bankBin && accountNo && accountName);

  const normalizedTotal = Math.max(0, Number(totalPrice) || 0);
  const normalizedPaid = Math.max(0, Number(paidAmount) || 0);
  const normalizedPending = Math.max(0, Number(pendingAmount) || 0);
  const remainingAmount = Math.max(0, normalizedTotal - normalizedPaid);
  const isCancelled = String(status || "").toLowerCase() === "cancelled";

  const transferRef = formatExpectedTransferRef(bookingId);
  let qrUrl = null;
  if (!isCancelled && bankConfigured && normalizedPending > 0) {
    const query = new URLSearchParams({
      amount: String(Math.round(normalizedPending)),
      addInfo: transferRef,
      accountName,
    });
    qrUrl = `https://img.vietqr.io/image/${encodeURIComponent(bankBin)}-${encodeURIComponent(accountNo)}-compact.png?${query.toString()}`;
  }

  return {
    booking_id: Number(bookingId),
    status,
    bank_configured: bankConfigured,
    bank_bin: bankConfigured ? bankBin : null,
    bank_name: bankConfigured ? (BANK_NAMES[bankBin.toUpperCase()] || bankBin) : null,
    account_no: bankConfigured ? accountNo : null,
    account_name: bankConfigured ? accountName : null,
    transfer_content: transferRef,
    expected_transfer_ref: transferRef,
    pending_amount: normalizedPending,
    paid_amount: normalizedPaid,
    remaining_amount: remainingAmount,
    hold_hours: getEffectiveHoldHours(),
    qr_url: qrUrl,
    sepay_enabled: isSepayPgConfigured(),
  };
};

module.exports = {
  DEFAULT_PAYMENT_REF_PREFIX,
  getPaymentRefPrefix,
  formatExpectedTransferRef,
  getEffectiveHoldHours,
  buildPaymentInstructions,
};
