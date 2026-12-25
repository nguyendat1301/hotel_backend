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
    `SELECT id, booking_id, amount, status, provider, payment_method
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

const createProviderPendingPayment = async (
  connection,
  { bookingId, amount, provider, paymentMethod, transactionRef }
) => {
  const [result] = await connection.query(
    `INSERT INTO payments (booking_id, amount, provider, payment_method, transaction_ref, status, paid_at, confirmed_by)
     VALUES (?, ?, ?, ?, ?, 'PENDING', NULL, NULL)`,
    [bookingId, amount, provider, paymentMethod, transactionRef]
  );
  return result.insertId;
};

const getPendingNonProviderAmountByBookingId = async (
  connection,
  { bookingId, excludedProvider }
) => {
  const [[row]] = await connection.query(
    `SELECT COALESCE(SUM(amount), 0) AS pending_amount
     FROM payments
     WHERE booking_id = ? AND status = 'PENDING' AND COALESCE(provider, '') <> ?`,
    [bookingId, excludedProvider]
  );
  return Number(row?.pending_amount) || 0;
};

const failExpiredProviderPendingPaymentsByBookingId = async (
  connection,
  { bookingId, provider, expireMinutes }
) => {
  const [result] = await connection.query(
    `UPDATE payments
     SET status = 'FAILED'
     WHERE booking_id = ?
       AND provider = ?
       AND status = 'PENDING'
       AND created_at <= DATE_SUB(NOW(), INTERVAL ? MINUTE)`,
    [bookingId, provider, expireMinutes]
  );
  return result.affectedRows;
};

const failExpiredProviderPendingPayments = async (
  connection,
  { provider, expireMinutes }
) => {
  const [result] = await connection.query(
    `UPDATE payments
     SET status = 'FAILED'
     WHERE provider = ?
       AND status = 'PENDING'
       AND created_at <= DATE_SUB(NOW(), INTERVAL ? MINUTE)`,
    [provider, expireMinutes]
  );
  return result.affectedRows;
};

const findPaymentByProviderAndRef = async (provider, transactionRef) => {
  const [[payment]] = await db.query(
    `SELECT id, booking_id, amount, status, provider, payment_method, transaction_ref, paid_at
     FROM payments
     WHERE provider = ? AND transaction_ref = ?
     LIMIT 1`,
    [provider, transactionRef]
  );
  return payment || null;
};

const getPaymentByProviderAndRefForUpdate = async (
  connection,
  { provider, transactionRef }
) => {
  const [[payment]] = await connection.query(
    `SELECT id, booking_id, amount, status, provider, payment_method, transaction_ref, paid_at
     FROM payments
     WHERE provider = ? AND transaction_ref = ?
     FOR UPDATE`,
    [provider, transactionRef]
  );
  return payment || null;
};

const markProviderPaymentPaid = async (
  connection,
  { paymentId, paymentMethod = null }
) => {
  const [result] = await connection.query(
    `UPDATE payments
     SET status = 'PAID',
         paid_at = NOW(),
         payment_method = COALESCE(?, payment_method)
     WHERE id = ? AND status IN ('PENDING', 'FAILED')`,
    [paymentMethod, paymentId]
  );
  return result.affectedRows === 1;
};

const failOtherPendingPaymentsByBookingId = async (
  connection,
  { bookingId, excludePaymentId }
) => {
  const [result] = await connection.query(
    `UPDATE payments
     SET status = 'FAILED'
     WHERE booking_id = ? AND status = 'PENDING' AND id <> ?`,
    [bookingId, excludePaymentId]
  );
  return result.affectedRows;
};

module.exports = {
  createPayment,
  getPaidAmountByBookingId,
  getPaymentForUpdate,
  confirmPendingPayment,
  failPendingPayment,
  failPendingPaymentsByBookingId,
  getPaymentsByBookingIds,
  createProviderPendingPayment,
  getPendingNonProviderAmountByBookingId,
  failExpiredProviderPendingPaymentsByBookingId,
  failExpiredProviderPendingPayments,
  findPaymentByProviderAndRef,
  getPaymentByProviderAndRefForUpdate,
  markProviderPaymentPaid,
  failOtherPendingPaymentsByBookingId,
};
