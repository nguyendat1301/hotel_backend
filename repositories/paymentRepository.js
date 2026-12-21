const db = require("../db");

const createPayment = async (
  connection,
  { bookingId, amount, paymentMethod, status, confirmedBy = null, useNow = true }
) => {
  const paidAtSql = useNow ? "NOW()" : "?";
  const params = useNow
    ? [bookingId, amount, paymentMethod, status, confirmedBy]
    : [bookingId, amount, paymentMethod, status, new Date(), confirmedBy];

  await connection.query(
    `
      INSERT INTO payments (booking_id, amount, payment_method, status, paid_at, confirmed_by)
      VALUES (?, ?, ?, ?, ${paidAtSql}, ?)
      `,
    params
  );
};

const getPaidAmountByBookingId = async (connection, id) => {
  const [[row]] = await connection.query(
    `SELECT COALESCE(SUM(amount), 0) AS paid_amount
     FROM payments WHERE booking_id = ? AND status = 'PAID'`,
    [id]
  );
  return Number(row?.paid_amount) || 0;
};

const getPaymentForUpdate = async (connection, { bookingId, paymentId }) => {
  const [[payment]] = await connection.query(
    `SELECT id, booking_id, amount, status
     FROM payments WHERE booking_id = ? AND id = ? FOR UPDATE`,
    [bookingId, paymentId]
  );
  return payment || null;
};

const confirmPendingPayment = async (connection, { paymentId, confirmedBy }) => {
  const [result] = await connection.query(
    `UPDATE payments SET status = 'PAID', confirmed_by = ?, paid_at = NOW()
     WHERE id = ? AND status = 'PENDING'`,
    [confirmedBy, paymentId]
  );
  return result.affectedRows === 1;
};

const failPendingPayment = async (connection, paymentId) => {
  const [result] = await connection.query(
    `UPDATE payments SET status = 'FAILED'
     WHERE id = ? AND status = 'PENDING'`,
    [paymentId]
  );
  return result.affectedRows === 1;
};

const failPendingPaymentsByBookingId = async (connection, bookingId) => {
  const [result] = await connection.query(
    `UPDATE payments SET status = 'FAILED'
     WHERE booking_id = ? AND status = 'PENDING'`,
    [bookingId]
  );
  return result.affectedRows;
};

const getPaymentsByBookingIds = async (bookingIds, { includeSensitive = false } = {}) => {
  if (!bookingIds?.length) return [];
  const sensitiveColumns = includeSensitive ? ", transaction_ref, confirmed_by" : "";
  const [rows] = await db.query(
    `SELECT id, booking_id, amount, status, provider, payment_method, paid_at${sensitiveColumns}
     FROM payments WHERE booking_id IN (?) ORDER BY id`,
    [bookingIds]
  );
  return rows;
};

module.exports = {
  createPayment,
  getPaidAmountByBookingId,
  getPaymentForUpdate,
  confirmPendingPayment,
  failPendingPayment,
  failPendingPaymentsByBookingId,
  getPaymentsByBookingIds,
};
