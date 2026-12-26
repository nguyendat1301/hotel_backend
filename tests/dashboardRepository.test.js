const { afterEach, describe, it } = require("node:test");
const assert = require("node:assert/strict");
const db = require("../db");
const repository = require("../repositories/dashboardRepository");
const bookingRepository = require("../repositories/bookingRepository");
const paymentRepository = require("../repositories/paymentRepository");

const originalQuery = db.query;

afterEach(() => {
  db.query = originalQuery;
});

describe("dashboard repository", () => {
  it("sums only PAID payments for a booking", async () => {
    let query;
    const connection = {
      query: async (sql, params) => {
        query = { sql, params };
        return [[{ paid_amount: 0 }], []];
      },
    };

    await paymentRepository.getPaidAmountByBookingId(connection, 12);

    assert.match(query.sql, /status = 'PAID'/);
    assert.deepEqual(query.params, [12]);
  });

  it("includes only PAID payments in booking list totals", async () => {
    const queries = [];
    db.query = async (sql) => {
      queries.push(sql);
      if (sql.includes("FROM bookings b")) {
        return [[{ id: 12, paid_amount: 0 }], []];
      }
      if (sql.includes("FROM payments WHERE booking_id IN")) {
        return [[{
          id: 30, booking_id: 12, amount: 20, status: "PENDING", provider: null,
          payment_method: "transfer", paid_at: "2026-12-15 10:00:00",
        }], []];
      }
      return [[], []];
    };

    const rows = await bookingRepository.getBookings({ whereSql: "", params: [], limit: 10, offset: 0 });

    assert.match(queries[0], /FROM payments WHERE status = 'PAID'/);
    assert.deepEqual(rows[0].payments, [{
      id: 30, booking_id: 12, amount: 20, status: "PENDING", provider: null,
      payment_method: "transfer", paid_at: "2026-12-15 10:00:00",
    }]);
  });

  it("keeps transaction_ref and confirmed_by out of customer payment queries", async () => {
    let query;
    db.query = async (sql) => {
      query = sql;
      return [[], []];
    };

    await paymentRepository.getPaymentsByBookingIds([12]);
    assert.match(query, /id, booking_id, amount, status, provider, payment_method, paid_at/);
    assert.doesNotMatch(query, /transaction_ref|confirmed_by/);

    await paymentRepository.getPaymentsByBookingIds([12], { includeSensitive: true });
    assert.match(query, /transaction_ref, confirmed_by/);
  });

  it("selects only old BOOKED unpaid rows without recent PENDING payments for cancellation and locks them", async () => {
    let query;
    let params;
    const connection = {
      query: async (sql, values) => {
        query = sql;
        params = values;
        return [[{ id: 12 }], []];
      },
    };
    const rows = await bookingRepository.getUnpaidBookingsForCancellation(connection, 24, 48);
    assert.deepEqual(rows, [{ id: 12 }]);
    assert.match(query, /LOWER\(b\.status\) = 'booked'/);
    assert.match(query, /b\.created_at <= DATE_SUB\(NOW\(\), INTERVAL \? HOUR\)/);
    assert.match(query, /p\.status = 'PAID'/);
    assert.match(query, /p\.status = 'PENDING'/);
    assert.match(query, /p\.created_at > DATE_SUB\(NOW\(\), INTERVAL \? HOUR\)/);
    assert.match(query, /FOR UPDATE/);
    assert.deepEqual(params, [24, 48]);
  });

  it("cancels only a still BOOKED row without changing room status", async () => {
    let query;
    let params;
    const connection = {
      query: async (sql, values) => {
        query = sql;
        params = values;
        return [{ affectedRows: 1 }, []];
      },
    };
    assert.equal(await bookingRepository.cancelBooking(connection, 12), true);
    assert.match(query, /UPDATE bookings SET status = 'cancelled'/);
    assert.match(query, /LOWER\(status\) = 'booked'/);
    assert.deepEqual(params, [12]);
  });

  it("includes only PAID payments in dashboard and trend revenue", async () => {
    const queries = [];
    db.query = async (sql) => {
      queries.push(sql);
      if (sql.includes("FROM bookings b")) return [[], []];
      return [[{}], []];
    };

    await repository.getDashboardSummary();
    await repository.getBookingTrend(7);

    const paymentQueries = queries.filter((sql) => sql.includes("FROM payments"));
    assert.equal(paymentQueries.length, 2);
    for (const query of paymentQueries) {
      assert.match(query, /FROM payments WHERE status = 'PAID'/);
    }
  });

  it("excludes cancelled bookings from the booking trend", async () => {
    let query;
    db.query = async (sql, params) => {
      query = { sql, params };
      return [[], []];
    };

    await repository.getBookingTrend(7);

    assert.match(query.sql, /WHERE LOWER\(b\.status\) != 'cancelled'/);
    assert.deepEqual(query.params, [6]);
  });
});
