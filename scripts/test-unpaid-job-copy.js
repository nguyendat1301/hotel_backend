const path = require("node:path");
const assert = require("node:assert/strict");

const envConfig = require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const configuredDatabase = envConfig.parsed?.DB_NAME || process.env.DB_NAME;
const testDatabase =
  process.env.UNPAID_JOB_TEST_DB_NAME || process.env.PAYMENT_MIGRATION_TEST_DB_NAME;

if (!testDatabase || !/(?:_copy|_test)$/i.test(testDatabase)) {
  throw new Error(
    "Set UNPAID_JOB_TEST_DB_NAME (or PAYMENT_MIGRATION_TEST_DB_NAME) to a copied/test database ending in _copy or _test."
  );
}
if (!configuredDatabase || testDatabase.toLowerCase() === configuredDatabase.toLowerCase()) {
  throw new Error(
    "Refusing to run: the test database must differ from DB_NAME in the application environment."
  );
}

process.env.DB_NAME = testDatabase;
process.env.UNPAID_HOLD_HOURS = "24";
process.env.PENDING_GRACE_HOURS = "48";
process.env.UNPAID_JOB_DRY_RUN = "0";

const db = require("../db");
const bookingService = require("../services/bookingService");

const run = async () => {
  let customerId = null;
  let roomTypeId = null;
  let roomId = null;
  const bookingIds = [];

  try {
    const [[dbRow]] = await db.query("SELECT DATABASE() AS current_db");
    if (!dbRow?.current_db || dbRow.current_db.toLowerCase() !== testDatabase.toLowerCase()) {
      throw new Error(`Connected database mismatch: expected ${testDatabase}, got ${dbRow?.current_db}`);
    }

    const [createdAtCol] = await db.query("SHOW COLUMNS FROM payments LIKE 'created_at'");
    if (createdAtCol.length === 0) {
      throw new Error(
        `Table payments in ${testDatabase} is missing column 'created_at' required by getUnpaidBookingsForCancellation.`
      );
    }

    const [[preExisting]] = await db.query(
      `SELECT COUNT(*) AS count
       FROM bookings b
       WHERE LOWER(b.status) = 'booked'
         AND b.created_at <= DATE_SUB(NOW(), INTERVAL 24 HOUR)
         AND NOT EXISTS (
           SELECT 1 FROM payments p WHERE p.booking_id = b.id AND p.status = 'PAID'
         )
         AND NOT EXISTS (
           SELECT 1 FROM payments p
           WHERE p.booking_id = b.id
             AND p.status = 'PENDING'
             AND p.created_at > DATE_SUB(NOW(), INTERVAL 48 HOUR)
         )`
    );
    const preExistingEligibleCount = Number(preExisting?.count) || 0;

    const tag = Date.now().toString(36).toUpperCase();

    const [customerResult] = await db.query(
      "INSERT INTO customers (full_name, phone, id_card, email) VALUES (?, ?, ?, ?)",
      [`Unpaid Job Test ${tag}`, "0900000099", `ID${tag}`, `unpaid-job-${tag.toLowerCase()}@example.test`]
    );
    customerId = customerResult.insertId;

    const [roomTypeResult] = await db.query(
      "INSERT INTO room_types (room_name, price_per_night, max_guests) VALUES (?, 1000000, 2)",
      [`UnpaidJobType_${tag}`]
    );
    roomTypeId = roomTypeResult.insertId;

    const [roomResult] = await db.query(
      "INSERT INTO room (room_number, room_type_id, status) VALUES (?, ?, 'occupied')",
      [`UJ_${tag}`.slice(0, 20), roomTypeId]
    );
    roomId = roomResult.insertId;

    const insertBooking = async ({ status, hoursAgo, dayOffset }) => {
      const [res] = await db.query(
        `INSERT INTO bookings
         (customer_id, room_id, check_in_date, check_out_date, total_price, status, created_at)
         VALUES (?, ?, DATE_ADD(CURDATE(), INTERVAL ? DAY), DATE_ADD(CURDATE(), INTERVAL ? DAY), 1000000, ?, DATE_SUB(NOW(), INTERVAL ? HOUR))`,
        [customerId, roomId, dayOffset, dayOffset + 1, status, hoursAgo]
      );
      const bookingId = res.insertId;
      bookingIds.push(bookingId);
      await db.query(
        `INSERT INTO booking_details (booking_id, room_id, price_per_night, nights, subtotal, guest_count)
         VALUES (?, ?, 1000000, 1, 1000000, 2)`,
        [bookingId, roomId]
      );
      return bookingId;
    };

    const insertPayment = async ({ bookingId, status, hoursAgo, amount = 500000 }) => {
      const [res] = await db.query(
        `INSERT INTO payments (booking_id, amount, payment_method, status, paid_at, created_at)
         VALUES (?, ?, 'transfer', ?, DATE_SUB(NOW(), INTERVAL ? HOUR), DATE_SUB(NOW(), INTERVAL ? HOUR))`,
        [bookingId, amount, status, hoursAgo, hoursAgo]
      );
      return res.insertId;
    };

    // (a) Old BOOKED (>24h) without any payment -> cancelled
    const bookingA = await insertBooking({ status: "BOOKED", hoursAgo: 30, dayOffset: 10 });

    // (b) Old BOOKED (>24h) with PAID payment -> kept
    const bookingB = await insertBooking({ status: "BOOKED", hoursAgo: 60, dayOffset: 12 });
    const paymentB = await insertPayment({ bookingId: bookingB, status: "PAID", hoursAgo: 60 });

    // (c) Old BOOKED (>24h) with recent PENDING payment (<48h) -> kept
    const bookingC = await insertBooking({ status: "BOOKED", hoursAgo: 30, dayOffset: 14 });
    const paymentC = await insertPayment({ bookingId: bookingC, status: "PENDING", hoursAgo: 12 });

    // (d) Old BOOKED (>24h) with old PENDING payment (>48h) -> cancelled and PENDING becomes FAILED
    const bookingD = await insertBooking({ status: "BOOKED", hoursAgo: 60, dayOffset: 16 });
    const paymentD = await insertPayment({ bookingId: bookingD, status: "PENDING", hoursAgo: 50 });

    // (e) Old checked_in booking -> kept, room.status untouched
    const bookingE = await insertBooking({ status: "checked_in", hoursAgo: 60, dayOffset: 18 });

    const fetchSnapshot = async () => {
      const [bRows] = await db.query("SELECT id, status FROM bookings WHERE id IN (?)", [bookingIds]);
      const [pRows] = await db.query("SELECT id, status FROM payments WHERE id IN (?)", [
        [paymentB, paymentC, paymentD],
      ]);
      const [[rRow]] = await db.query("SELECT status FROM room WHERE id = ?", [roomId]);
      return {
        bookings: new Map(bRows.map((row) => [row.id, row.status])),
        payments: new Map(pRows.map((row) => [row.id, row.status])),
        roomStatus: rRow?.status,
      };
    };

    const firstRun = await bookingService.cancelExpiredUnpaidBookings();
    assert.equal(firstRun.skipped, undefined);
    assert.equal(firstRun.cancelledCount, preExistingEligibleCount + 2);

    const afterFirst = await fetchSnapshot();
    assert.equal(afterFirst.bookings.get(bookingA), "cancelled", "(a) old unpaid booking must be cancelled");
    assert.equal(afterFirst.bookings.get(bookingB), "BOOKED", "(b) booking with PAID payment must be kept");
    assert.equal(afterFirst.payments.get(paymentB), "PAID", "(b) PAID payment must stay PAID");
    assert.equal(afterFirst.bookings.get(bookingC), "BOOKED", "(c) booking with recent PENDING (<48h) must be kept");
    assert.equal(afterFirst.payments.get(paymentC), "PENDING", "(c) recent PENDING payment must stay PENDING");
    assert.equal(afterFirst.bookings.get(bookingD), "cancelled", "(d) booking with expired PENDING (>48h) must be cancelled");
    assert.equal(afterFirst.payments.get(paymentD), "FAILED", "(d) expired PENDING payment must become FAILED");
    assert.equal(afterFirst.bookings.get(bookingE), "checked_in", "(e) checked_in booking must be kept");
    assert.equal(afterFirst.roomStatus, "occupied", "room.status must not be modified by unpaid cancellation job");

    // (f) Second consecutive run does not double-cancel
    const secondRun = await bookingService.cancelExpiredUnpaidBookings();
    assert.equal(secondRun.skipped, undefined);
    assert.equal(secondRun.cancelledCount, 0, "(f) second consecutive run must cancel 0 bookings");

    const afterSecond = await fetchSnapshot();
    assert.equal(afterSecond.bookings.get(bookingA), "cancelled");
    assert.equal(afterSecond.bookings.get(bookingB), "BOOKED");
    assert.equal(afterSecond.bookings.get(bookingC), "BOOKED");
    assert.equal(afterSecond.bookings.get(bookingD), "cancelled");
    assert.equal(afterSecond.bookings.get(bookingE), "checked_in");
    assert.equal(afterSecond.payments.get(paymentB), "PAID");
    assert.equal(afterSecond.payments.get(paymentC), "PENDING");
    assert.equal(afterSecond.payments.get(paymentD), "FAILED");
    assert.equal(afterSecond.roomStatus, "occupied");

    console.log(
      `Unpaid job copy test passed on ${testDatabase}: verified scenarios (a)-(f) and preserved room.status.`
    );
  } finally {
    try {
      if (bookingIds.length > 0) {
        await db.query("DELETE FROM payments WHERE booking_id IN (?)", [bookingIds]);
        await db.query("DELETE FROM booking_details WHERE booking_id IN (?)", [bookingIds]);
        await db.query("DELETE FROM bookings WHERE id IN (?)", [bookingIds]);
      }
      if (roomId) {
        await db.query("DELETE FROM room WHERE id = ?", [roomId]);
      }
      if (roomTypeId) {
        await db.query("DELETE FROM room_types WHERE id = ?", [roomTypeId]);
      }
      if (customerId) {
        await db.query("DELETE FROM customers WHERE id = ?", [customerId]);
      }
    } finally {
      await db.end();
    }
  }
};

run().catch((error) => {
  console.error("Unpaid job copy test failed:", error.message);
  process.exitCode = 1;
});
