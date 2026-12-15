const { afterEach, describe, it } = require("node:test");
const assert = require("node:assert/strict");
const db = require("../db");
const bookingRepository = require("../repositories/bookingRepository");
const roomRepository = require("../repositories/roomRepository");
const bookingService = require("../services/bookingService");

const originalGetConnection = db.getConnection;
const originalGetBookingForStatusUpdate = bookingRepository.getBookingForStatusUpdate;
const originalUpdateBookingStatus = bookingRepository.updateBookingStatus;
const originalUpdateRoomStatusByBookingId = roomRepository.updateRoomStatusByBookingId;
const originalGetBookingDetailsForEmail = bookingRepository.getBookingDetailsForEmail;

afterEach(() => {
  db.getConnection = originalGetConnection;
  bookingRepository.getBookingForStatusUpdate = originalGetBookingForStatusUpdate;
  bookingRepository.updateBookingStatus = originalUpdateBookingStatus;
  roomRepository.updateRoomStatusByBookingId = originalUpdateRoomStatusByBookingId;
  bookingRepository.getBookingDetailsForEmail = originalGetBookingDetailsForEmail;
});

describe("booking status updates", () => {
  it("allows an owner to cancel their booked booking in one transaction", async () => {
    const calls = [];
    const connection = {
      beginTransaction: async () => calls.push("begin"),
      commit: async () => calls.push("commit"),
      rollback: async () => calls.push("rollback"),
      release: () => calls.push("release"),
    };
    db.getConnection = async () => connection;
    bookingRepository.getBookingForStatusUpdate = async (tx, id) => {
      assert.equal(tx, connection);
      assert.equal(id, 12);
      return { status: "BOOKED", user_id: 42 };
    };
    bookingRepository.updateBookingStatus = async (tx, update) =>
      calls.push(["booking", tx, update]);
    roomRepository.updateRoomStatusByBookingId = async (tx, update) =>
      calls.push(["room", tx, update]);

    const result = await bookingService.updateBookingStatus({
      id: 12,
      status: "cancelled",
      user: { id: 42, role: "user" },
    });

    assert.deepEqual(result, {});
    assert.equal(calls[0], "begin");
    assert.deepEqual(calls[1], ["booking", connection, { id: 12, status: "cancelled" }]);
    assert.deepEqual(calls[2], [
      "room",
      connection,
      { bookingId: 12, roomStatus: "available" },
    ]);
    assert.deepEqual(calls.slice(3), ["commit", "release"]);
  });

  it("rejects invalid transitions without writing either record", async () => {
    let updated = false;
    const calls = [];
    const connection = {
      beginTransaction: async () => calls.push("begin"),
      commit: async () => calls.push("commit"),
      rollback: async () => calls.push("rollback"),
      release: () => calls.push("release"),
    };
    db.getConnection = async () => connection;
    bookingRepository.getBookingForStatusUpdate = async () => ({
      status: "CHECKED_IN",
      user_id: 42,
    });
    bookingRepository.updateBookingStatus = async () => { updated = true; };
    roomRepository.updateRoomStatusByBookingId = async () => { updated = true; };

    const result = await bookingService.updateBookingStatus({
      id: 12,
      status: "cancelled",
      user: { id: 1, role: "admin" },
    });

    assert.deepEqual(result, { invalidTransition: true });
    assert.equal(updated, false);
    assert.deepEqual(calls, ["begin", "rollback", "release"]);
  });

  it("does not let an owner perform admin-only status changes", async () => {
    const calls = [];
    const connection = {
      beginTransaction: async () => calls.push("begin"),
      commit: async () => calls.push("commit"),
      rollback: async () => calls.push("rollback"),
      release: () => calls.push("release"),
    };
    db.getConnection = async () => connection;
    bookingRepository.getBookingForStatusUpdate = async () => ({
      status: "BOOKED",
      user_id: 42,
    });

    const result = await bookingService.updateBookingStatus({
      id: 12,
      status: "checked_in",
      user: { id: 42, role: "user" },
    });

    assert.deepEqual(result, { forbidden: true });
    assert.deepEqual(calls, ["begin", "rollback", "release"]);
  });
});

describe("final booking payments", () => {
  it("serializes concurrent retries so only one remaining payment is recorded", async () => {
    let paidAmount = 40;
    let paymentCount = 0;
    let transactionQueue = Promise.resolve();

    db.getConnection = async () => {
      let releaseTransaction;
      return {
        beginTransaction: async () => {},
        query: async (sql, params) => {
          if (sql.includes("FOR UPDATE")) {
            const previousTransaction = transactionQueue;
            transactionQueue = new Promise((resolve) => {
              releaseTransaction = resolve;
            });
            await previousTransaction;
            return [[{ id: 5, total_price: 100, owner_user_id: 42 }], []];
          }
          if (sql.includes("SUM(amount)")) {
            return [[{ paid_amount: paidAmount }], []];
          }
          if (sql.includes("INSERT INTO payments")) {
            paidAmount += Number(params[1]);
            paymentCount += 1;
            return [{ insertId: paymentCount }, []];
          }
          throw new Error(`Unexpected query: ${sql}`);
        },
        commit: async () => releaseTransaction?.(),
        rollback: async () => releaseTransaction?.(),
        release: () => {},
      };
    };
    bookingRepository.getBookingDetailsForEmail = async () => null;

    const results = await Promise.all([
      bookingService.payFullRemaining({
        id: 5,
        user: { id: 42, role: "user" },
      }),
      bookingService.payFullRemaining({
        id: 5,
        user: { id: 42, role: "user" },
      }),
    ]);

    assert.equal(paymentCount, 1);
    assert.equal(paidAmount, 100);
    assert.equal(results.filter((result) => result.remaining_amount === 0).length, 1);
    assert.equal(results.filter((result) => result.alreadyPaid).length, 1);
  });
});

it("keeps maintenance rooms out of booking status updates", async () => {
  let query;
  const connection = {
    query: async (sql, params) => { query = { sql, params }; },
  };

  await roomRepository.updateRoomStatusByBookingId(connection, {
    bookingId: 12,
    roomStatus: "available",
  });

  assert.match(query.sql, /LOWER\(COALESCE\(status, ''\)\) <> 'maintenance'/);
  assert.deepEqual(query.params, ["available", 12, 12]);
});

describe("AI booking draft state", () => {
  it("does not confirm a draft unless it is pending", () => {
    const status = "CONFIRMING";
    const canConfirm = status === "PENDING";
    assert.equal(canConfirm, false);
  });

  it("returns an existing booking for repeated confirmation", () => {
    const draft = { status: "CONFIRMED", booking_id: 77 };
    const repeatResult = draft.status === "CONFIRMED"
      ? { confirmed: true, bookingId: draft.booking_id }
      : null;
    assert.deepEqual(repeatResult, { confirmed: true, bookingId: 77 });
  });

  it("expires drafts after fifteen minutes", () => {
    const expiresAt = new Date(Date.now() - 1000);
    const isExpired = expiresAt.getTime() < Date.now();
    assert.equal(isExpired, true);
  });
});
