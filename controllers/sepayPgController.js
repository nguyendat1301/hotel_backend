const sepayPgService = require("../services/sepayPgService");

const sendError = (res, err, fallbackMessage = "Đã xảy ra lỗi hệ thống, vui lòng thử lại sau") => {
  if (Number.isInteger(err?.statusCode) && err.statusCode >= 400 && err.statusCode < 600 && err.statusCode !== 500) {
    const body = { message: err.message };
    if (err.code) body.code = err.code;
    return res.status(err.statusCode).json(body);
  }
  console.error("[sepayPgController] Internal error:", err?.stack || err);
  return res.status(500).json({ message: fallbackMessage });
};

exports.createCheckout = async (req, res) => {
  try {
    const result = await sepayPgService.createCheckoutSession({
      bookingId: req.body?.bookingId ?? req.body?.booking_id,
      user: req.user,
    });
    return res.json(result);
  } catch (err) {
    return sendError(res, err, "Không thể khởi tạo phiên thanh toán SePay");
  }
};

exports.handleIpn = async (req, res) => {
  try {
    const result = await sepayPgService.handleIpn({
      secretKeyHeader: req.get("X-Secret-Key") || "",
      clientIp: req.ip,
      payload: req.body,
    });
    return res.status(result.statusCode).json(result.body);
  } catch (err) {
    console.error("[sepayPgController] IPN internal error:", err?.stack || err);
    return res.status(500).json({ success: false, message: "Internal error" });
  }
};

exports.getPaymentResult = async (req, res) => {
  try {
    const result = await sepayPgService.getPaymentResultByInvoice(req.query?.invoice);
    return res.json(result);
  } catch (err) {
    return sendError(res, err, "Không thể tra cứu trạng thái thanh toán");
  }
};
