const db = require("../db");
const bookingRepository = require("../repositories/bookingRepository");
const customerRepository = require("../repositories/customerRepository");
const roomRepository = require("../repositories/roomRepository");
const paymentRepository = require("../repositories/paymentRepository");
const dashboardRepository = require("../repositories/dashboardRepository");
const emailService = require("./emailService");
const { calculateNights, getTodayDateOnly, isValidDateOnly } = require("../utils/dateOnly");
const { getPagination, getPaginationMetadata } = require("../utils/pagination");
const { getPaymentAmounts, resolvePaymentAmount } = require("../utils/paymentAmounts");
const {
  buildPaymentInstructions,
  formatExpectedTransferRef,
  getEffectiveHoldHours,
} = require("../utils/paymentInstructions");
const { SEPAY_PG_PROVIDER, getSepayPgConfig } = require("../utils/sepayPg");

let unpaidCancellationRunning = false;

const derivePaymentStatus = (totalPrice, paidAmount) => {
  const total = Number(totalPrice) || 0;
  const paid = Number(paidAmount) || 0;
  if (paid <= 0) return "UNPAID";
  return paid >= total ? "PAID" : "PARTIAL_PAID";
};

const httpError = (message, statusCode, extra = {}) =>
  Object.assign(new Error(message), { statusCode, ...extra });

const CUSTOMER_FIELD_LIMITS = {
  full_name: 150,
  phone: 20,
  id_card: 50,
  email: 150,
};

const PHONE_FORMAT_REGEX = /^(?=.*\d)[0-9+\s().-]{8,20}$/;

const toTrimmedString = (value) => (value === undefined || value === null ? "" : String(value).trim());

const validateNewCustomerInput = ({ fullName, phone, email, idCard, requireEmail = false }) => {
  if (!fullName) {
    throw httpError("Vui lòng cung cấp họ tên khách hàng", 400, { code: "CUSTOMER_INFO_REQUIRED" });
  }
  if (fullName.length > CUSTOMER_FIELD_LIMITS.full_name) {
    throw httpError(
      `Họ tên khách hàng không được vượt quá ${CUSTOMER_FIELD_LIMITS.full_name} ký tự`,
      400,
      { code: "CUSTOMER_INFO_INVALID" }
    );
  }
  if (!phone) {
    throw httpError("Vui lòng cung cấp số điện thoại khách hàng", 400, { code: "CUSTOMER_INFO_REQUIRED" });
  }
  if (phone.length > CUSTOMER_FIELD_LIMITS.phone) {
    throw httpError(
      `Số điện thoại không được vượt quá ${CUSTOMER_FIELD_LIMITS.phone} ký tự`,
      400,
      { code: "CUSTOMER_INFO_INVALID" }
    );
  }
  if (!PHONE_FORMAT_REGEX.test(phone)) {
    throw httpError(
      "Số điện thoại không hợp lệ (chỉ gồm chữ số, +, khoảng trắng, dấu -, ., (, ) và dài từ 8 đến 20 ký tự)",
      400,
      { code: "CUSTOMER_INFO_INVALID" }
    );
  }
  if (requireEmail && !email) {
    throw httpError("Vui lòng cung cấp email khách hàng", 400, { code: "CUSTOMER_INFO_REQUIRED" });
  }
  if (email.length > CUSTOMER_FIELD_LIMITS.email) {
    throw httpError(
      `Email không được vượt quá ${CUSTOMER_FIELD_LIMITS.email} ký tự`,
      400,
      { code: "CUSTOMER_INFO_INVALID" }
    );
  }
  if (idCard.length > CUSTOMER_FIELD_LIMITS.id_card) {
    throw httpError(
      `Số CCCD/Passport không được vượt quá ${CUSTOMER_FIELD_LIMITS.id_card} ký tự`,
      400,
      { code: "CUSTOMER_INFO_INVALID" }
    );
  }
};

const ensureCustomer = async (connection, bookingPayload, user) => {
  if (user && user.id) {
    const byUserId = await customerRepository.findCustomerIdByUserId(connection, user.id);
    if (byUserId) return byUserId;
    const fullName = toTrimmedString(bookingPayload.full_name || user.user_name);
    const phone = toTrimmedString(bookingPayload.phone);
    const email = toTrimmedString(bookingPayload.email || user.email);
    const idCard = toTrimmedString(bookingPayload.id_card);
    validateNewCustomerInput({ fullName, phone, email, idCard, requireEmail: false });
    return customerRepository.createCustomerTransaction(connection, {
      full_name: fullName,
      phone,
      email,
      id_card: idCard,
      user_id: user.id,
    });
  }

  const email = toTrimmedString(bookingPayload.email);
  if (email) {
    const byEmail = await customerRepository.findCustomerIdByEmail(connection, email);
    if (byEmail) return byEmail;
  }
  const fullName = toTrimmedString(bookingPayload.full_name);
  const phone = toTrimmedString(bookingPayload.phone);
  const idCard = toTrimmedString(bookingPayload.id_card);
  validateNewCustomerInput({ fullName, phone, email, idCard, requireEmail: true });
  return customerRepository.createCustomerTransaction(connection, {
    full_name: fullName,
    phone,
    email,
    id_card: idCard,
  });
};

const getAvailableRooms = async ({ check_in, check_out, room_type_id }) => {
  return roomRepository.getAvailableRooms({
    checkIn: check_in,
    checkOut: check_out,
    roomTypeId: room_type_id,
  });
};

const createBooking = async ({ payload, user, expectedTotalPrice, excludeDraftId }) => {
  // 1. Validate dates
  const checkInDate = payload.check_in_date || payload.checkInDate;
  const checkOutDate = payload.check_out_date || payload.checkOutDate;

  if (!checkInDate || !checkOutDate) {
    throw httpError("Vui lòng cung cấp ngày nhận phòng và ngày trả phòng hợp lệ", 400);
  }

  if (!isValidDateOnly(checkInDate) || !isValidDateOnly(checkOutDate)) {
    throw httpError("Định dạng ngày nhận/trả phòng không hợp lệ", 400);
  }

  if (checkInDate < getTodayDateOnly()) {
    throw httpError("Ngày nhận phòng không thể ở trong quá khứ", 400);
  }
  else if (checkInDate >= checkOutDate) {
    throw httpError("Ngày nhận phòng phải trước ngày trả phòng", 400);
  }

  const nights = calculateNights(checkInDate, checkOutDate);

  // 2. Normalize and validate rooms list
  let requestedRooms = [];
  if (Array.isArray(payload.rooms) && payload.rooms.length > 0) {
    requestedRooms = payload.rooms.map((r) => ({
      roomId: Number(r?.roomId ?? r?.room_id ?? r?.id),
      guestCount: Math.max(1, Number(r?.guestCount ?? r?.guest_count ?? 1) || 1),
    }));
  } else if (payload.room_id !== undefined && payload.room_id !== null && payload.room_id !== ""
    || payload.roomId !== undefined && payload.roomId !== null && payload.roomId !== "") {
    requestedRooms = [
      {
        roomId: Number(payload.room_id ?? payload.roomId),
        guestCount: Math.max(1, Number(payload.guest_count ?? payload.guestCount ?? 1) || 1),
      },
    ];
  }

  if (requestedRooms.length === 0) {
    throw httpError("Vui lòng chọn ít nhất một phòng", 400);
  }

  if (requestedRooms.some((r) => !Number.isInteger(r.roomId) || r.roomId < 1)) {
    throw httpError("Mã phòng không hợp lệ", 400);
  }

  // Validate duplicate rooms
  const roomIds = requestedRooms.map((r) => r.roomId);
  const uniqueIds = new Set(roomIds);
  if (uniqueIds.size !== roomIds.length) {
    throw httpError("Không thể đặt cùng một phòng nhiều lần trong một đơn hàng", 400);
  }

  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();

    // Lock user row before locking room rows (same lock order as aiBookingDraftService.createDraft) to prevent deadlocks.
    if (user?.id) {
      await bookingRepository.lockUserForUnpaidBookingLimit(connection, user.id);
    }

    // 3. Lock requested rooms and fetch official prices from DB with FOR UPDATE
    const dbRooms = await roomRepository.getRoomsWithDetailsByIds(connection, roomIds);

    if (dbRooms.length !== roomIds.length) {
      throw httpError("Một hoặc nhiều phòng được chọn không tồn tại trong hệ thống", 404);
    }

    const dbRoomMap = new Map();
    for (const r of dbRooms) {
      if (r.status && r.status.toLowerCase() === "maintenance") {
        throw httpError(`Phòng ${r.room_number} hiện đang được bảo trì, không thể đặt`, 409);
      }
      dbRoomMap.set(r.id, r);
    }

    // 4. Validate guest capacity for each room and prepare booking details
    let calculatedTotalPrice = 0;
    const roomDetailsToInsert = [];

    for (const reqRoom of requestedRooms) {
      const roomInfo = dbRoomMap.get(reqRoom.roomId);
      const maxGuests = roomInfo.max_guests || 2;
      if (reqRoom.guestCount > maxGuests) {
        throw httpError(
          `Phòng ${roomInfo.room_number} (${roomInfo.room_name}) chỉ chứa tối đa ${maxGuests} khách (bạn đã chọn ${reqRoom.guestCount} khách)`,
          400
        );
      }

      const pricePerNight = Number(roomInfo.price_per_night) || 0;
      const subtotal = Number((pricePerNight * nights).toFixed(2));
      calculatedTotalPrice += subtotal;

      roomDetailsToInsert.push({
        roomId: reqRoom.roomId,
        roomNumber: roomInfo.room_number,
        roomName: roomInfo.room_name,
        pricePerNight,
        nights,
        subtotal,
        guestCount: reqRoom.guestCount,
      });
    }
    calculatedTotalPrice = Number(calculatedTotalPrice.toFixed(2));
    const paymentAmounts = getPaymentAmounts(calculatedTotalPrice);

    // 5. Check overlapping conflicts (now that rooms are locked, this check is race-condition safe)
    const conflict = await bookingRepository.hasBookingConflict(connection, {
      roomIds,
      checkInDate,
      checkOutDate,
      excludeDraftId,
    });

    if (conflict) {
      throw httpError(
        `Phòng ${conflict.room_number || conflict.room_id} đã được đặt trong khoảng thời gian này`,
        409
      );
    }

    if (
      expectedTotalPrice !== undefined
      && Number(expectedTotalPrice) !== Number(calculatedTotalPrice)
    ) {
      throw httpError("Giá phòng đã thay đổi", 409, {
        priceChanged: true,
        currentTotalPrice: calculatedTotalPrice,
      });
    }

    if (user?.id) {
      const maxUnpaidBookings = Math.max(1, Number.parseInt(process.env.MAX_UNPAID_BOOKINGS_PER_USER, 10) || 3);
      const unpaidBookings = await bookingRepository.countUnpaidActiveBookingsForUser(connection, user.id);
      if (unpaidBookings >= maxUnpaidBookings) {
        throw httpError(
          `Bạn đã có ${maxUnpaidBookings} đơn chưa thanh toán đang hoạt động. Hãy thanh toán hoặc chờ đơn hết hạn trước khi đặt thêm.`,
          409
        );
      }
    }

    const acceptedPaymentAmount = resolvePaymentAmount(payload.payment_amount, paymentAmounts);
    if (acceptedPaymentAmount === null) {
      throw httpError(
        "Số tiền thanh toán phải bằng đúng tiền cọc hoặc tổng tiền booking",
        400
      );
    }
    const paymentMethod = payload.payment_method === undefined
      ? "transfer"
      : String(payload.payment_method).trim().toLowerCase();
    if (!["transfer", "vnpay"].includes(paymentMethod)) {
      throw httpError("Phương thức thanh toán không hợp lệ", 400);
    }

    // 6. Ensure customer record
    const customerId = await ensureCustomer(connection, payload, user);

    // 8. Insert into bookings (Header)
    const primaryRoomId = roomDetailsToInsert[0]?.roomId || null;
    const bookingId = await bookingRepository.createBooking(connection, {
      customerId,
      roomId: primaryRoomId,
      checkInDate,
      checkOutDate,
      totalPrice: calculatedTotalPrice,
      status: "BOOKED",
    });

    // 9. Insert items into booking_details
    await bookingRepository.createBookingDetails(connection, bookingId, roomDetailsToInsert);

    // 10. Record payment at order level
    await paymentRepository.createPayment(connection, {
      bookingId,
      amount: acceptedPaymentAmount,
      paymentMethod,
      status: "PENDING",
    });
    const paidAmount = await paymentRepository.getPaidAmountByBookingId(connection, bookingId);
    const remainingAmount = Math.max(0, calculatedTotalPrice - paidAmount);

    await connection.commit();

    // 11. Send confirmation email after commit; a failure must never break the booking.
    const recipientEmail = payload.email || (user ? user.email : "");
    if (recipientEmail) {
      Promise.resolve()
        .then(() => emailService.sendBookingConfirmation(recipientEmail, {
          bookingId,
          customerName: payload.full_name || (user ? user.user_name : ""),
          checkInDate,
          checkOutDate,
          totalPrice: calculatedTotalPrice,
          paidAmount,
          pendingAmount: acceptedPaymentAmount,
          paymentStatus: derivePaymentStatus(calculatedTotalPrice, paidAmount),
          rooms: roomDetailsToInsert,
          totalRooms: roomDetailsToInsert.length,
        }))
        .catch((emailErr) => {
          console.error("Gửi email xác nhận thất bại (đơn đặt phòng vẫn thành công):", emailErr);
        });
    }

    return {
      bookingId,
      payment_status: derivePaymentStatus(calculatedTotalPrice, paidAmount),
      remaining_amount: remainingAmount,
      total_price: calculatedTotalPrice,
      total_rooms: roomDetailsToInsert.length,
      deposit_amount: paymentAmounts.depositAmount,
      total_amount: paymentAmounts.totalAmount,
      hold_hours: getEffectiveHoldHours(),
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

const getBookings = async ({
  page,
  limit,
  status,
  search,
  check_in,
  check_out,
  userId,
  includeSensitivePayments = false,
} = {}) => {
  const requestedPagination = getPagination({ page, limit });
  const where = [];
  const params = [];

  if (userId) {
    where.push("c.user_id = ?");
    params.push(userId);
  }

  if (status) {
    where.push("LOWER(b.status) = LOWER(?)");
    params.push(status);
  }

  if (search) {
    let searchConditions = `
    c.full_name LIKE ? OR
    r.room_number LIKE ? OR
    c.id_card LIKE ?
  `;

    const searchParams = [
      `%${search}%`,
      `%${search}%`,
      `%${search}%`
    ];

    if (!isNaN(search) && search.trim() !== "") {
      searchConditions += " OR b.id = ?";
      searchParams.push(Number(search));
    }

    where.push(`(${searchConditions})`);
    params.push(...searchParams);
  }

  if (check_in) {
    where.push("b.check_in_date >= ?");
    params.push(check_in);
  }

  if (check_out) {
    where.push("b.check_out_date <= ?");
    params.push(check_out);
  }

  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const totalItems = await bookingRepository.countBookings({ whereSql, params });
  const pagination = getPaginationMetadata(
    totalItems,
    requestedPagination.currentPage,
    requestedPagination.limit
  );
  const rows = await bookingRepository.getBookings({
    whereSql,
    params,
    limit: pagination.limit,
    offset: pagination.offset,
    includeSensitivePayments: includeSensitivePayments === true,
  });

  const normalizedRows = rows.map((row) => {
    const totalPrice = Number(row.total_price) || 0;
    const paidAmount = Number(row.paid_amount) || 0;
    const remainingAmount = Math.max(0, totalPrice - paidAmount);
    return {
      ...row,
      paid_amount: paidAmount,
      remaining_amount: remainingAmount,
      payment_status: derivePaymentStatus(totalPrice, paidAmount),
      ...(includeSensitivePayments === true
        ? { expected_transfer_ref: formatExpectedTransferRef(row.id) }
        : {}),
    };
  });

  return {
    data: normalizedRows,
    pagination: {
      total: pagination.totalItems,
      totalItems: pagination.totalItems,
      totalPages: pagination.totalPages,
      currentPage: pagination.currentPage,
      limit: pagination.limit,
    },
  };
};

const isAdminUser = (user) =>
  String(user?.role || "").toLowerCase().trim() === "admin";

const canAccessBooking = (user, ownerUserId) =>
  isAdminUser(user) ||
  (user?.id != null &&
    ownerUserId != null &&
    String(ownerUserId) === String(user.id));

const updateBookingStatus = async ({ id, status, user }) => {
  const requestedStatus = String(status || "").trim().toLowerCase();
  const statusValues = {
    booked: "BOOKED",
    checked_in: "checked_in",
    checked_out: "checked_out",
    cancelled: "cancelled",
  };
  if (!statusValues[requestedStatus]) return { invalidStatus: true };

  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();

    const booking = await bookingRepository.getBookingForStatusUpdate(connection, id);
    if (!booking) {
      await connection.rollback();
      return { notFound: true };
    }

    if (!canAccessBooking(user, booking.user_id)) {
      await connection.rollback();
      return { forbidden: true };
    }

    const currentStatus = String(booking.status || "").toLowerCase();
    const isAdmin = isAdminUser(user);
    if (!isAdmin && requestedStatus !== "cancelled") {
      await connection.rollback();
      return { forbidden: true };
    }

    if (currentStatus === requestedStatus) {
      await connection.rollback();
      return {};
    }

    const allowedTransitions = {
      booked: ["checked_in", "cancelled"],
      checked_in: ["checked_out"],
      checked_out: [],
      cancelled: [],
    };
    if (!allowedTransitions[currentStatus]?.includes(requestedStatus)) {
      await connection.rollback();
      return { invalidTransition: true };
    }

    if (requestedStatus === "cancelled" && !isAdmin) {
      const paidAmount = await paymentRepository.getPaidAmountByBookingId(connection, id);
      if (paidAmount > 0) {
        await connection.rollback();
        return { hasPaidPayment: true };
      }
    }

    await bookingRepository.updateBookingStatus(connection, {
      id,
      status: statusValues[requestedStatus],
    });

    if (requestedStatus === "cancelled") {
      await paymentRepository.failPendingPaymentsByBookingId(connection, id);
    } else if (requestedStatus === "checked_in") {
      await roomRepository.updateRoomStatusByBookingId(connection, {
        bookingId: id,
        roomStatus: "occupied",
      });
    } else if (requestedStatus === "checked_out") {
      await roomRepository.updateRoomStatusByBookingId(connection, {
        bookingId: id,
        roomStatus: "available",
      });
    }

    await connection.commit();
    return {};
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

const payFullRemaining = async ({ id, payment_method = "cash", user }) => {
  if (!isAdminUser(user)) {
    return { forbidden: true };
  }
  const paymentMethod = String(payment_method || "").toLowerCase().trim();
  if (!["cash", "transfer", "vnpay"].includes(paymentMethod)) {
    return { invalidPaymentMethod: true };
  }

  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();

    const booking = await bookingRepository.getBookingTotalById(connection, id);
    if (!booking) {
      await connection.rollback();
      return { notFound: true };
    }

    if (String(booking.status || "").toLowerCase() === "cancelled") {
      await connection.rollback();
      return { cancelled: true };
    }

    const paidAmount = await paymentRepository.getPaidAmountByBookingId(connection, id);
    const totalPrice = Number(booking.total_price) || 0;
    const remainingAmount = Math.max(0, totalPrice - paidAmount);

    if (remainingAmount <= 0) {
      await connection.rollback();
      return { alreadyPaid: true };
    }

    await paymentRepository.failPendingPaymentsByBookingId(connection, id);
    await paymentRepository.createPayment(connection, {
      bookingId: id,
      amount: remainingAmount,
      paymentMethod,
      status: "PAID",
      confirmedBy: user.id,
    });

    await connection.commit();

    const newPaidAmount = paidAmount + remainingAmount;
    const recipientEmail = booking.customer_email;
    if (recipientEmail && newPaidAmount <= totalPrice) {
      Promise.resolve()
        .then(() =>
          emailService.sendPaymentReceipt(recipientEmail, {
            bookingId: booking.id || id,
            customerName: booking.customer_name,
            amountReceived: remainingAmount,
            paymentMethod,
            paidAt: new Date(),
            totalPaid: newPaidAmount,
            totalPrice,
            remainingAmount: 0,
          })
        )
        .catch((emailErr) => {
          console.error(
            `[payment-receipt] Gửi email biên nhận thanh toán nốt thất bại cho đơn #${id}:`,
            emailErr?.message || emailErr
          );
        });
    }

    return {
      paid_amount: newPaidAmount,
      remaining_amount: 0,
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

const confirmPayment = async ({ id, paymentId, user }) => {
  if (!isAdminUser(user)) return { forbidden: true };
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const booking = await bookingRepository.getBookingTotalById(connection, id);
    if (!booking) {
      await connection.rollback();
      return { notFound: true };
    }
    if (String(booking.status || "").toLowerCase() === "cancelled") {
      await connection.rollback();
      return { cancelled: true };
    }

    const payment = await paymentRepository.getPaymentForUpdate(connection, { bookingId: id, paymentId });
    if (!payment) {
      await connection.rollback();
      return { paymentNotFound: true };
    }
    if (payment.status === "PAID") {
      await connection.rollback();
      return { alreadyConfirmed: true };
    }
    if (payment.status !== "PENDING") {
      await connection.rollback();
      return { notPending: true, status: payment.status };
    }

    const paidAmount = await paymentRepository.getPaidAmountByBookingId(connection, id);
    const paymentAmount = Number(payment.amount) || 0;
    const totalPrice = Number(booking.total_price) || 0;
    const newPaidAmount = paidAmount + paymentAmount;
    if (newPaidAmount > totalPrice) {
      await connection.rollback();
      return { exceedsTotal: true };
    }
    const confirmed = await paymentRepository.confirmPendingPayment(connection, {
      paymentId,
      confirmedBy: user.id,
    });
    await connection.commit();

    if (confirmed && booking.customer_email && newPaidAmount <= totalPrice) {
      Promise.resolve()
        .then(() =>
          emailService.sendPaymentReceipt(booking.customer_email, {
            bookingId: booking.id || id,
            customerName: booking.customer_name,
            amountReceived: paymentAmount,
            provider: payment.provider,
            paymentMethod: payment.payment_method,
            paidAt: new Date(),
            totalPaid: newPaidAmount,
            totalPrice,
            remainingAmount: Math.max(0, totalPrice - newPaidAmount),
          })
        )
        .catch((emailErr) => {
          console.error(
            `[payment-receipt] Gửi email biên nhận xác nhận thất bại cho đơn #${id}:`,
            emailErr?.message || emailErr
          );
        });
    }

    return { confirmed: true };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

const rejectPayment = async ({ id, paymentId, user }) => {
  if (!isAdminUser(user)) return { forbidden: true };
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const booking = await bookingRepository.getBookingTotalById(connection, id);
    if (!booking) {
      await connection.rollback();
      return { notFound: true };
    }
    const payment = await paymentRepository.getPaymentForUpdate(connection, { bookingId: id, paymentId });
    if (!payment) {
      await connection.rollback();
      return { paymentNotFound: true };
    }
    if (payment.status === "FAILED") {
      await connection.rollback();
      return { alreadyRejected: true };
    }
    if (payment.status !== "PENDING") {
      await connection.rollback();
      return { notPending: true, status: payment.status };
    }
    await paymentRepository.failPendingPayment(connection, paymentId);
    await connection.commit();
    return { rejected: true };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

const getDashboardReport = async ({ days }) => {
  const normalizedDays = Math.min(Math.max(parseInt(days, 10) || 30, 7), 365);
  const { bookingAgg, paymentAgg, roomAgg } = await dashboardRepository.getDashboardSummary();
  const trendRows = await dashboardRepository.getBookingTrend(normalizedDays);
  const recentBookings = await dashboardRepository.getRecentBookings();

  return {
    summary: {
      total_bookings: Number(bookingAgg.total_bookings) || 0,
      booked_count: Number(bookingAgg.booked_count) || 0,
      checked_in_count: Number(bookingAgg.checked_in_count) || 0,
      checked_out_count: Number(bookingAgg.checked_out_count) || 0,
      avg_booking_value: Number(bookingAgg.avg_booking_value) || 0,
      total_revenue: Number(paymentAgg.total_revenue) || 0,
      collected_revenue: Number(paymentAgg.collected_revenue) || 0,
      outstanding_revenue: Number(paymentAgg.outstanding_revenue) || 0,
      total_rooms: Number(roomAgg.total_rooms) || 0,
      available_rooms: Number(roomAgg.available_rooms) || 0,
      occupied_rooms: Number(roomAgg.occupied_rooms) || 0,
    },
    trend: trendRows.map((row) => ({
      date: row.date,
      booking_count: Number(row.booking_count) || 0,
      expected_revenue: Number(row.expected_revenue) || 0,
      collected_revenue: Number(row.collected_revenue) || 0,
    })),
    recent_bookings: recentBookings,
  };
};

const getPaymentInstructions = async ({ id, user }) => {
  const bookingId = Number(id);
  if (!Number.isInteger(bookingId) || bookingId < 1) {
    return { notFound: true };
  }
  const booking = await bookingRepository.getBookingPaymentSummaryById(bookingId);
  if (!booking) {
    return { notFound: true };
  }
  const isAdmin = isAdminUser(user);
  const isOwner = user?.id != null && Number(booking.owner_user_id) === Number(user.id);
  if (!isAdmin && !isOwner) {
    return { notFound: true };
  }
  return {
    instructions: buildPaymentInstructions({
      bookingId: booking.id,
      status: booking.status,
      totalPrice: booking.total_price,
      paidAmount: booking.paid_amount,
      pendingAmount: booking.pending_amount,
    }),
  };
};

const deleteBooking = async (id) => {
  await bookingRepository.deleteBooking(id);
};

const cancelExpiredUnpaidBookings = async () => {
  if (unpaidCancellationRunning) return { skipped: true, cancelledCount: 0 };
  unpaidCancellationRunning = true;
  let connection;
  try {
    connection = await db.getConnection();
    await connection.beginTransaction();
    const holdHours = Math.max(1, Number.parseInt(process.env.UNPAID_HOLD_HOURS, 10) || 48);
    const pendingGraceHours = Math.max(1, Number.parseInt(process.env.PENDING_GRACE_HOURS, 10) || 48);
    const dryRun = /^(?:1|true|yes)$/i.test(String(process.env.UNPAID_JOB_DRY_RUN || "").trim());
    const sepayExpireMinutes = getSepayPgConfig().expireMinutes;
    await paymentRepository.failExpiredProviderPendingPayments(connection, {
      provider: SEPAY_PG_PROVIDER,
      expireMinutes: sepayExpireMinutes,
    });
    const bookings = await bookingRepository.getUnpaidBookingsForCancellation(
      connection,
      holdHours,
      pendingGraceHours
    );
    if (dryRun) {
      await connection.rollback();
      const wouldCancelIds = bookings.map((booking) => booking.id);
      console.log(
        `[unpaid-booking-job] DRY RUN: would cancel ${wouldCancelIds.length} booking(s): [${wouldCancelIds.join(", ")}]`
      );
      return { dryRun: true, cancelledCount: 0, wouldCancelIds };
    }
    let cancelledCount = 0;
    for (const booking of bookings) {
      if (await bookingRepository.cancelBooking(connection, booking.id)) {
        await paymentRepository.failPendingPaymentsByBookingId(connection, booking.id);
        cancelledCount += 1;
      }
    }
    await connection.commit();
    console.log(`[unpaid-booking-job] cancelled ${cancelledCount} booking(s)`);
    return { cancelledCount };
  } catch (error) {
    await connection?.rollback();
    throw error;
  } finally {
    connection?.release();
    unpaidCancellationRunning = false;
  }
};

module.exports = {
  getAvailableRooms,
  createBooking,
  derivePaymentStatus,
  getBookings,
  getPaymentInstructions,
  updateBookingStatus,
  payFullRemaining,
  confirmPayment,
  rejectPayment,
  getDashboardReport,
  deleteBooking,
  cancelExpiredUnpaidBookings,
};
