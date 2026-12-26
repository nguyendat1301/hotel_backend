const bookingService = require("../services/bookingService");

const sendControllerError = (res, err, fallbackMessage = "Đã xảy ra lỗi hệ thống, vui lòng thử lại sau") => {
  if (err?.priceChanged) {
    return res.status(err.statusCode || 409).json({
      priceChanged: true,
      total_price: err.currentTotalPrice,
      message: err.message,
    });
  }
  if (Number.isInteger(err?.statusCode) && err.statusCode >= 400 && err.statusCode < 500) {
    const body = { message: err.message };
    if (err.code) body.code = err.code;
    return res.status(err.statusCode).json(body);
  }
  console.error("[bookingController] Internal error:", err?.stack || err);
  return res.status(500).json({ message: fallbackMessage });
};

// ================= GET AVAILABLE ROOMS =================
exports.getAvailableRooms = async (req, res) => {
  const { check_in, check_out, room_type_id } = req.query;

  if (!check_in || !check_out) {
    return res.status(400).json({ message: "Thiếu ngày" });
  }

  try {
    const rooms = await bookingService.getAvailableRooms({
      check_in,
      check_out,
      room_type_id,
    });
    res.json(rooms);

  } catch (err) {
    return sendControllerError(res, err, "Không thể tải danh sách phòng trống");
  }
};



// ================= CREATE BOOKING =================
exports.createBooking = async (req, res) => {
  try {
    const result = await bookingService.createBooking({
      payload: req.body,
      user: req.user,
    });

    res.json({
      message: "Đặt phòng thành công",
      bookingId: result.bookingId,
      payment_status: result.payment_status,
      remaining_amount: result.remaining_amount,
      total_price: result.total_price,
      total_rooms: result.total_rooms,
      deposit_amount: result.deposit_amount,
      total_amount: result.total_amount,
      hold_hours: result.hold_hours,
    });

  } catch (err) {
    return sendControllerError(res, err, "Không thể tạo đơn đặt phòng");
  }
};



// ================= GET BOOKINGS =================
exports.getBookings = async (req, res) => {
  const {
    page = 1,
    limit = 6,
    status,
    search,
    check_in,
    check_out
  } = req.query;

  try {
    const result = await bookingService.getBookings({
      page,
      limit,
      status,
      search,
      check_in,
      check_out,
      includeSensitivePayments: String(req.user?.role || "").toLowerCase().trim() === "admin",
    });
    res.json(result);

  } catch (err) {
    return sendControllerError(res, err, "Không thể tải danh sách đặt phòng");
  }
};



// ================= GET MY BOOKINGS =================
exports.getMyBookings = async (req, res) => {
  const {
    page = 1,
    limit = 6,
    status
  } = req.query;

  if (!req.user || !req.user.id) {
    return res.status(401).json({ message: "Bạn cần đăng nhập" });
  }

  try {
    const result = await bookingService.getBookings({
      page,
      limit,
      status,
      userId: req.user.id,
      includeSensitivePayments: false,
    });
    res.json(result);

  } catch (err) {
    return sendControllerError(res, err, "Không thể tải danh sách đặt phòng");
  }
};



// ================= GET PAYMENT INSTRUCTIONS =================
exports.getPaymentInstructions = async (req, res) => {
  try {
    const result = await bookingService.getPaymentInstructions({
      id: req.params.id,
      user: req.user,
    });
    if (result.notFound) {
      return res.status(404).json({ message: "Không tìm thấy booking" });
    }
    return res.json(result.instructions);
  } catch (err) {
    return sendControllerError(res, err, "Không thể tải hướng dẫn thanh toán");
  }
};

// ================= UPDATE STATUS =================
exports.updateBookingStatus = async (req, res) => {
  const { id } = req.params;
  const { status } = req.body;

  try {
    const result = await bookingService.updateBookingStatus({ id, status, user: req.user });

    if (result.notFound) {
      return res.status(404).json({ message: "Không tìm thấy booking" });
    }
    if (result.forbidden) {
      return res.status(403).json({ message: "Bạn không có quyền cập nhật booking này" });
    }
    if (result.invalidStatus) {
      return res.status(400).json({ message: "Trạng thái booking không hợp lệ" });
    }
    if (result.invalidTransition) {
      return res.status(409).json({ message: "Không thể chuyển booking sang trạng thái này" });
    }
    if (result.hasPaidPayment) {
      return res.status(409).json({
        message: "Đơn đặt phòng đã có khoản thanh toán được xác nhận. Vui lòng liên hệ lễ tân để được hỗ trợ hủy đơn.",
      });
    }

    res.json({ message: "Cập nhật thành công" });

  } catch (err) {
    return sendControllerError(res, err, "Không thể cập nhật trạng thái booking");
  }
};



// ================= PAY FULL REMAINING =================
exports.payFullRemaining = async (req, res) => {
  const { id } = req.params;
  const { payment_method = "cash" } = req.body || {};

  try {
    const result = await bookingService.payFullRemaining({ id, payment_method, user: req.user });
    if (result.notFound) {
      return res.status(404).json({ message: "Không tìm thấy booking" });
    }
    if (result.forbidden) {
      return res.status(403).json({ message: "Bạn không có quyền thanh toán booking này" });
    }
    if (result.cancelled) {
      return res.status(409).json({ message: "Không thể thanh toán booking đã hủy" });
    }
    if (result.invalidPaymentMethod) {
      return res.status(400).json({ message: "Phương thức thanh toán không hợp lệ" });
    }

    if (result.alreadyPaid) {
      return res.json({ message: "Booking đã thanh toán đủ" });
    }

    return res.json({
      message: "Đã thanh toán hết cho booking",
      paid_amount: result.paid_amount,
      remaining_amount: result.remaining_amount,
    });
  } catch (err) {
    return sendControllerError(res, err, "Không thể thanh toán booking");
  }
};

exports.confirmPayment = async (req, res) => {
  try {
    const result = await bookingService.confirmPayment({
      id: req.params.id,
      paymentId: req.params.paymentId,
      user: req.user,
    });
    if (result.forbidden) return res.status(403).json({ message: "Chỉ quản trị viên được xác nhận thanh toán" });
    if (result.notFound) return res.status(404).json({ message: "Không tìm thấy booking" });
    if (result.paymentNotFound) return res.status(404).json({ message: "Không tìm thấy khoản thanh toán" });
    if (result.cancelled) return res.status(409).json({ message: "Không thể xác nhận thanh toán cho booking đã hủy" });
    if (result.exceedsTotal) return res.status(409).json({ message: "Số tiền xác nhận sẽ vượt tổng tiền booking" });
    if (result.notPending) return res.status(409).json({ message: `Khoản thanh toán không còn PENDING (${result.status})` });
    return res.json({ message: result.alreadyConfirmed ? "Khoản thanh toán đã được xác nhận" : "Đã xác nhận thanh toán" });
  } catch (error) {
    return sendControllerError(res, error, "Không thể xác nhận thanh toán");
  }
};

exports.rejectPayment = async (req, res) => {
  try {
    const result = await bookingService.rejectPayment({
      id: req.params.id,
      paymentId: req.params.paymentId,
      user: req.user,
    });
    if (result.forbidden) return res.status(403).json({ message: "Chỉ quản trị viên được từ chối thanh toán" });
    if (result.notFound) return res.status(404).json({ message: "Không tìm thấy booking" });
    if (result.paymentNotFound) return res.status(404).json({ message: "Không tìm thấy khoản thanh toán" });
    if (result.notPending) return res.status(409).json({ message: `Khoản thanh toán không còn PENDING (${result.status})` });
    return res.json({ message: result.alreadyRejected ? "Khoản thanh toán đã bị từ chối" : "Đã từ chối thanh toán" });
  } catch (error) {
    return sendControllerError(res, error, "Không thể từ chối thanh toán");
  }
};

// ================= DASHBOARD REPORT =================
exports.getDashboardReport = async (req, res) => {
  try {
    const result = await bookingService.getDashboardReport({ days: req.query.days });
    return res.json(result);
  } catch (err) {
    return sendControllerError(res, err, "Không thể tải báo cáo thống kê");
  }
};

// ================= DELETE =================
exports.deleteBooking = async (req, res) => {
  const { id } = req.params;

  try {
    await bookingService.deleteBooking(id);
    res.json({ message: "Xóa thành công" });

  } catch (err) {
    return sendControllerError(res, err, "Không thể xóa booking");
  }
};
