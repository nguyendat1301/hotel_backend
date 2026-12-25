const db = require("../db");
const paymentRepository = require("./paymentRepository");

const hasBookingConflict = async (connection, { roomIds, checkInDate, checkOutDate, excludeDraftId }) => {
  const ids = Array.isArray(roomIds) ? roomIds : [roomIds];
  if (ids.length === 0) return null;

  const [rows] = await connection.query(
    `
      SELECT 
        COALESCE(bd.room_id, b.room_id) AS room_id,
        r.room_number
      FROM bookings b
      LEFT JOIN booking_details bd ON bd.booking_id = b.id
      JOIN room r ON (r.id = bd.room_id OR r.id = b.room_id)
      WHERE (bd.room_id IN (?) OR b.room_id IN (?))
        AND LOWER(b.status) IN ('booked', 'checked_in')
        AND (b.check_in_date < ? AND b.check_out_date > ?)
      LIMIT 1
    `,
    [ids, ids, checkOutDate, checkInDate]
  );
  if (rows.length > 0) return rows[0];

  const excludeDraftSql = excludeDraftId ? "AND d.id <> ?" : "";
  const draftParams = [ids, checkOutDate, checkInDate];
  if (excludeDraftId) draftParams.push(excludeDraftId);
  const [draftRows] = await connection.query(
    `SELECT r.id AS room_id, r.room_number
     FROM room r
     JOIN ai_booking_drafts d
       ON JSON_CONTAINS(d.room_ids, CAST(r.id AS JSON))
     WHERE r.id IN (?)
       AND d.status IN ('PENDING', 'CONFIRMING')
       AND d.expires_at > NOW()
       AND d.check_in_date < ?
       AND d.check_out_date > ?
       ${excludeDraftSql}
     LIMIT 1`,
    draftParams
  );
  return draftRows[0] || null;
};

const createBooking = async (
  connection,
  { customerId, roomId = null, checkInDate, checkOutDate, totalPrice, status = "BOOKED" }
) => {
  const [result] = await connection.query(
    `
      INSERT INTO bookings
      (customer_id, room_id, check_in_date, check_out_date, total_price, status)
      VALUES (?, ?, ?, ?, ?, ?)
    `,
    [customerId, roomId, checkInDate, checkOutDate, totalPrice, status]
  );
  return result.insertId;
};

const lockUserForUnpaidBookingLimit = async (connection, userId) => {
  await connection.query("SELECT id FROM users WHERE id = ? FOR UPDATE", [userId]);
};

const countUnpaidActiveBookingsForUser = async (connection, userId) => {
  const [[row]] = await connection.query(
    `SELECT COUNT(DISTINCT b.id) AS booking_count
     FROM bookings b
     JOIN customers c ON c.id = b.customer_id
     WHERE c.user_id = ? AND LOWER(b.status) = 'booked'
       AND NOT EXISTS (
         SELECT 1 FROM payments p WHERE p.booking_id = b.id AND p.status = 'PAID'
       )`,
    [userId]
  );
  return Number(row?.booking_count) || 0;
};

const getUnpaidBookingsForCancellation = async (connection, holdHours, pendingGraceHours = 48) => {
  const [rows] = await connection.query(
    `SELECT b.id
     FROM bookings b
     WHERE LOWER(b.status) = 'booked'
       AND b.created_at <= DATE_SUB(NOW(), INTERVAL ? HOUR)
       AND NOT EXISTS (
         SELECT 1 FROM payments p WHERE p.booking_id = b.id AND p.status = 'PAID'
       )
       AND NOT EXISTS (
         SELECT 1 FROM payments p
         WHERE p.booking_id = b.id
           AND p.status = 'PENDING'
           AND p.created_at > DATE_SUB(NOW(), INTERVAL ? HOUR)
       )
     FOR UPDATE`,
    [holdHours, pendingGraceHours]
  );
  return rows;
};

const cancelBooking = async (connection, bookingId) => {
  const [result] = await connection.query(
    "UPDATE bookings SET status = 'cancelled' WHERE id = ? AND LOWER(status) = 'booked'",
    [bookingId]
  );
  return result.affectedRows === 1;
};

const createBookingDetails = async (connection, bookingId, roomDetails) => {
  if (!roomDetails || roomDetails.length === 0) return;
  const values = roomDetails.map((rd) => [
    bookingId,
    rd.roomId,
    rd.pricePerNight,
    rd.nights,
    rd.subtotal,
    rd.guestCount || 1,
  ]);

  await connection.query(
    `
      INSERT INTO booking_details
      (booking_id, room_id, price_per_night, nights, subtotal, guest_count)
      VALUES ?
    `,
    [values]
  );
};

const getBookingDetailsByBookingIds = async (bookingIds) => {
  if (!bookingIds || bookingIds.length === 0) return [];
  const [rows] = await db.query(
    `
      SELECT 
        bd.*,
        r.room_number,
        rt.room_name,
        rt.image1,
        rt.max_guests
      FROM booking_details bd
      JOIN room r ON bd.room_id = r.id
      JOIN room_types rt ON r.room_type_id = rt.id
      WHERE bd.booking_id IN (?)
      ORDER BY r.room_number ASC
    `,
    [bookingIds]
  );
  return rows;
};

const getBookings = async ({ whereSql, params, limit, offset, includeSensitivePayments = false }) => {
  const [rows] = await db.query(
    `
      SELECT
        b.*,
        c.full_name,
        c.phone,
        c.email,
        GROUP_CONCAT(DISTINCT r.room_number ORDER BY r.room_number ASC SEPARATOR ', ') AS room_numbers,
        COALESCE(p.paid_amount, 0) AS paid_amount,
        COALESCE(MAX(rt.image1), '') AS image1,
        COUNT(DISTINCT bd.room_id) AS total_rooms_count
      FROM bookings b
      JOIN customers c ON b.customer_id = c.id
      LEFT JOIN booking_details bd ON bd.booking_id = b.id
      LEFT JOIN room r ON (r.id = bd.room_id OR (bd.room_id IS NULL AND r.id = b.room_id))
      LEFT JOIN room_types rt ON r.room_type_id = rt.id
      LEFT JOIN (
        SELECT booking_id, SUM(amount) AS paid_amount
        FROM payments WHERE status = 'PAID'
        GROUP BY booking_id
      ) p ON p.booking_id = b.id
      ${whereSql}
      GROUP BY b.id, c.full_name, c.phone, c.email, p.paid_amount
      ORDER BY b.created_at DESC
      LIMIT ? OFFSET ?
    `,
    [...params, parseInt(limit, 10), parseInt(offset, 10)]
  );

  if (rows.length === 0) return [];

  const bookingIds = rows.map((r) => r.id);
  const [allDetails, allPayments] = await Promise.all([
    getBookingDetailsByBookingIds(bookingIds),
    paymentRepository.getPaymentsByBookingIds(bookingIds, { includeSensitive: includeSensitivePayments }),
  ]);

  return rows.map((row) => {
    const details = allDetails.filter((d) => d.booking_id === row.id);
    const payments = allPayments.filter((payment) => payment.booking_id === row.id);
    return {
      ...row,
      room_number: row.room_numbers || row.room_number || "Chưa gán",
      rooms: details,
      payments,
    };
  });
};

const countBookings = async ({ whereSql, params }) => {
  const [[{ total }]] = await db.query(
    `
      SELECT COUNT(DISTINCT b.id) as total
      FROM bookings b
      JOIN customers c ON b.customer_id = c.id
      LEFT JOIN booking_details bd ON bd.booking_id = b.id
      LEFT JOIN room r ON (r.id = bd.room_id OR (bd.room_id IS NULL AND r.id = b.room_id))
      ${whereSql}
    `,
    params
  );
  return total;
};

const getBookingForStatusUpdate = async (connection, id) => {
  const [[booking]] = await connection.query(
    `
      SELECT b.status, c.user_id
      FROM bookings b
      JOIN customers c ON c.id = b.customer_id
      WHERE b.id = ?
      FOR UPDATE
    `,
    [id]
  );
  return booking || null;
};

const updateBookingStatus = async (connection, { id, status }) => {
  await connection.query(`UPDATE bookings SET status = ? WHERE id = ?`, [status, id]);
};

const getBookingTotalById = async (connection, id) => {
  const [[booking]] = await connection.query(
    `
      SELECT b.id, b.total_price, b.status, c.user_id AS owner_user_id, c.email AS customer_email, c.full_name AS customer_name
      FROM bookings b
      JOIN customers c ON c.id = b.customer_id
      WHERE b.id = ?
      FOR UPDATE
    `,
    [id]
  );
  return booking || null;
};

const getBookingPaymentSummaryById = async (id) => {
  const [[booking]] = await db.query(
    `
      SELECT
        b.id,
        b.status,
        b.total_price,
        c.user_id AS owner_user_id,
        COALESCE(SUM(CASE WHEN p.status = 'PAID' THEN p.amount ELSE 0 END), 0) AS paid_amount,
        COALESCE(SUM(CASE WHEN p.status = 'PENDING' AND COALESCE(p.provider, '') <> 'sepay_pg' THEN p.amount ELSE 0 END), 0) AS pending_amount
      FROM bookings b
      JOIN customers c ON c.id = b.customer_id
      LEFT JOIN payments p ON p.booking_id = b.id
      WHERE b.id = ?
      GROUP BY b.id, b.status, b.total_price, c.user_id
    `,
    [id]
  );
  return booking || null;
};

const getBookingDetailsForEmail = async (connection, id) => {
  const [[booking]] = await connection.query(
    `
    SELECT 
      b.id as bookingId,
      b.check_in_date as checkInDate,
      b.check_out_date as checkOutDate,
      b.total_price as totalPrice,
      b.status,
      c.email,
      c.full_name as customerName
    FROM bookings b
    JOIN customers c ON b.customer_id = c.id
    WHERE b.id = ?
    `,
    [id]
  );
  if (!booking) return null;

  const [rooms] = await connection.query(
    `
    SELECT 
      bd.room_id,
      bd.price_per_night as pricePerNight,
      bd.nights,
      bd.subtotal,
      bd.guest_count as guestCount,
      r.room_number as roomNumber,
      rt.room_name as roomName
    FROM booking_details bd
    JOIN room r ON bd.room_id = r.id
    JOIN room_types rt ON r.room_type_id = rt.id
    WHERE bd.booking_id = ?
    ORDER BY r.room_number ASC
    `,
    [id]
  );

  return {
    ...booking,
    rooms,
    totalRooms: rooms.length,
  };
};

const deleteBooking = async (id) => {
  const connection = await db.getConnection();

  try {
    await connection.beginTransaction();

    await connection.query(
      `DELETE FROM payments WHERE booking_id = ?`,
      [id]
    );

    await connection.query(
      `DELETE FROM booking_details WHERE booking_id = ?`,
      [id]
    );

    await connection.query(
      `DELETE FROM bookings WHERE id = ?`,
      [id]
    );

    await connection.commit();

  } catch (error) {
    await connection.rollback();
    throw error;

  } finally {
    connection.release();
  }
};

module.exports = {
  hasBookingConflict,
  createBooking,
  lockUserForUnpaidBookingLimit,
  countUnpaidActiveBookingsForUser,
  getUnpaidBookingsForCancellation,
  cancelBooking,
  createBookingDetails,
  getBookingDetailsByBookingIds,
  getBookings,
  countBookings,
  updateBookingStatus,
  getBookingForStatusUpdate,
  getBookingTotalById,
  getBookingPaymentSummaryById,
  getBookingDetailsForEmail,
  deleteBooking,
};
