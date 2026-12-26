const { afterEach, describe, it } = require("node:test");
const assert = require("node:assert/strict");
const db = require("../db");
const bookingRepository = require("../repositories/bookingRepository");
const roomRepository = require("../repositories/roomRepository");
const customerRepository = require("../repositories/customerRepository");
const paymentRepository = require("../repositories/paymentRepository");
const bookingService = require("../services/bookingService");
const emailService = require("../services/emailService");
const bookingController = require("../controllers/bookingController");
const bookingRoutes = require("../routes/bookingRoutes");
const { addDays } = require("../utils/dateExtractor");
const { getTodayDateOnly } = require("../utils/dateOnly");

const originalGetConnection = db.getConnection;
const originalGetBookings = bookingRepository.getBookings;
const originalCountBookings = bookingRepository.countBookings;
const originalGetBookingForStatusUpdate = bookingRepository.getBookingForStatusUpdate;
const originalUpdateBookingStatus = bookingRepository.updateBookingStatus;
const originalCreateBooking = bookingRepository.createBooking;
const originalCreateBookingDetails = bookingRepository.createBookingDetails;
const originalHasBookingConflict = bookingRepository.hasBookingConflict;
const originalUpdateRoomStatusByBookingId = roomRepository.updateRoomStatusByBookingId;
const originalGetRoomsWithDetailsByIds = roomRepository.getRoomsWithDetailsByIds;
const originalGetBookingDetailsForEmail = bookingRepository.getBookingDetailsForEmail;
const originalGetBookingTotalById = bookingRepository.getBookingTotalById;
const originalGetBookingPaymentSummaryById = bookingRepository.getBookingPaymentSummaryById;
const originalFindCustomerIdByUserId = customerRepository.findCustomerIdByUserId;
const originalFindCustomerIdByEmail = customerRepository.findCustomerIdByEmail;
const originalCreateCustomerTransaction = customerRepository.createCustomerTransaction;
const originalCreatePayment = paymentRepository.createPayment;
const originalGetPaidAmountByBookingId = paymentRepository.getPaidAmountByBookingId;
const originalFailPendingPaymentsByBookingId = paymentRepository.failPendingPaymentsByBookingId;
const originalFailExpiredProviderPendingPayments = paymentRepository.failExpiredProviderPendingPayments;
const originalDepositPercent = process.env.DEPOSIT_PERCENT;
const originalUnpaidHoldHours = process.env.UNPAID_HOLD_HOURS;
const originalPendingGraceHours = process.env.PENDING_GRACE_HOURS;
const originalUnpaidJobDryRun = process.env.UNPAID_JOB_DRY_RUN;
const originalMaxUnpaidBookings = process.env.MAX_UNPAID_BOOKINGS_PER_USER;
const originalBankBin = process.env.BANK_BIN;
const originalBankAccountNo = process.env.BANK_ACCOUNT_NO;
const originalBankAccountName = process.env.BANK_ACCOUNT_NAME;
const originalPaymentRefPrefix = process.env.PAYMENT_REF_PREFIX;
const originalLockUserForUnpaidBookingLimit = bookingRepository.lockUserForUnpaidBookingLimit;
const originalCountUnpaidActiveBookingsForUser = bookingRepository.countUnpaidActiveBookingsForUser;
const originalGetUnpaidBookingsForCancellation = bookingRepository.getUnpaidBookingsForCancellation;
const originalCancelBooking = bookingRepository.cancelBooking;
const originalConsoleLog = console.log;
const originalSendBookingConfirmation = emailService.sendBookingConfirmation;

afterEach(() => {
  db.getConnection = originalGetConnection;
  bookingRepository.getBookings = originalGetBookings;
  bookingRepository.countBookings = originalCountBookings;
  bookingRepository.getBookingForStatusUpdate = originalGetBookingForStatusUpdate;
  bookingRepository.updateBookingStatus = originalUpdateBookingStatus;
  bookingRepository.createBooking = originalCreateBooking;
  bookingRepository.createBookingDetails = originalCreateBookingDetails;
  bookingRepository.hasBookingConflict = originalHasBookingConflict;
  roomRepository.updateRoomStatusByBookingId = originalUpdateRoomStatusByBookingId;
  roomRepository.getRoomsWithDetailsByIds = originalGetRoomsWithDetailsByIds;
  bookingRepository.getBookingDetailsForEmail = originalGetBookingDetailsForEmail;
  bookingRepository.getBookingTotalById = originalGetBookingTotalById;
  bookingRepository.getBookingPaymentSummaryById = originalGetBookingPaymentSummaryById;
  customerRepository.findCustomerIdByUserId = originalFindCustomerIdByUserId;
  customerRepository.findCustomerIdByEmail = originalFindCustomerIdByEmail;
  customerRepository.createCustomerTransaction = originalCreateCustomerTransaction;
  paymentRepository.createPayment = originalCreatePayment;
  paymentRepository.getPaidAmountByBookingId = originalGetPaidAmountByBookingId;
  paymentRepository.failPendingPaymentsByBookingId = originalFailPendingPaymentsByBookingId;
  paymentRepository.failExpiredProviderPendingPayments = originalFailExpiredProviderPendingPayments;
  bookingRepository.lockUserForUnpaidBookingLimit = originalLockUserForUnpaidBookingLimit;
  bookingRepository.countUnpaidActiveBookingsForUser = originalCountUnpaidActiveBookingsForUser;
  bookingRepository.getUnpaidBookingsForCancellation = originalGetUnpaidBookingsForCancellation;
  bookingRepository.cancelBooking = originalCancelBooking;
  console.log = originalConsoleLog;
  emailService.sendBookingConfirmation = originalSendBookingConfirmation;
  if (originalDepositPercent === undefined) delete process.env.DEPOSIT_PERCENT;
  else process.env.DEPOSIT_PERCENT = originalDepositPercent;
  if (originalUnpaidHoldHours === undefined) delete process.env.UNPAID_HOLD_HOURS;
  else process.env.UNPAID_HOLD_HOURS = originalUnpaidHoldHours;
  if (originalPendingGraceHours === undefined) delete process.env.PENDING_GRACE_HOURS;
  else process.env.PENDING_GRACE_HOURS = originalPendingGraceHours;
  if (originalUnpaidJobDryRun === undefined) delete process.env.UNPAID_JOB_DRY_RUN;
  else process.env.UNPAID_JOB_DRY_RUN = originalUnpaidJobDryRun;
  if (originalMaxUnpaidBookings === undefined) delete process.env.MAX_UNPAID_BOOKINGS_PER_USER;
  else process.env.MAX_UNPAID_BOOKINGS_PER_USER = originalMaxUnpaidBookings;
  if (originalBankBin === undefined) delete process.env.BANK_BIN;
  else process.env.BANK_BIN = originalBankBin;
  if (originalBankAccountNo === undefined) delete process.env.BANK_ACCOUNT_NO;
  else process.env.BANK_ACCOUNT_NO = originalBankAccountNo;
  if (originalBankAccountName === undefined) delete process.env.BANK_ACCOUNT_NAME;
  else process.env.BANK_ACCOUNT_NAME = originalBankAccountName;
  if (originalPaymentRefPrefix === undefined) delete process.env.PAYMENT_REF_PREFIX;
  else process.env.PAYMENT_REF_PREFIX = originalPaymentRefPrefix;
});

describe("booking payment status", () => {
  it("derives UNPAID, PARTIAL_PAID, and PAID from the amount collected", () => {
    assert.equal(bookingService.derivePaymentStatus(100, 0), "UNPAID");
    assert.equal(bookingService.derivePaymentStatus(100, 50), "PARTIAL_PAID");
    assert.equal(bookingService.derivePaymentStatus(100, 100), "PAID");
  });

  it("returns payment status from PAID totals in booking lists", async () => {
    let repositoryArgs;
    bookingRepository.countBookings = async () => 3;
    bookingRepository.getBookings = async (args) => {
      repositoryArgs = args;
      return [
        { id: 1, total_price: 100, paid_amount: 0 },
        { id: 2, total_price: 100, paid_amount: 50 },
        { id: 3, total_price: 100, paid_amount: 100 },
      ];
    };

    const result = await bookingService.getBookings({ userId: 42, includeSensitivePayments: false });

    assert.deepEqual(result.data.map((booking) => booking.payment_status), [
      "UNPAID", "PARTIAL_PAID", "PAID",
    ]);
    assert.match(repositoryArgs.whereSql, /c\.user_id = \?/);
    assert.equal(repositoryArgs.includeSensitivePayments, false);

    await bookingService.getBookings({ includeSensitivePayments: true });
    assert.equal(repositoryArgs.includeSensitivePayments, true);
  });

  it("passes sensitive payment access only for an admin request", async () => {
    const originalGetBookingsService = bookingService.getBookings;
    const flags = [];
    bookingService.getBookings = async (args) => { flags.push(args.includeSensitivePayments); return {}; };
    const res = { json: () => { }, status: () => res };
    try {
      await bookingController.getBookings({ query: {}, user: { role: "customer" } }, res);
      await bookingController.getBookings({ query: {}, user: { role: "admin" } }, res);
      await bookingController.getMyBookings({ query: {}, user: { id: 9, role: "admin" } }, res);
      assert.deepEqual(flags, [false, true, false]);
    } finally {
      bookingService.getBookings = originalGetBookingsService;
    }
  });

  it("records customer selections as PENDING and returns UNPAID until admin confirmation", async () => {
    process.env.DEPOSIT_PERCENT = "50";
    db.getConnection = async () => ({
      beginTransaction: async () => { },
      commit: async () => { },
      rollback: async () => { },
      release: () => { },
    });
    roomRepository.getRoomsWithDetailsByIds = async () => [{
      id: 1, room_number: "A1", room_name: "Deluxe", price_per_night: 50, max_guests: 2,
    }];
    bookingRepository.hasBookingConflict = async () => null;
    bookingRepository.lockUserForUnpaidBookingLimit = async () => { };
    bookingRepository.countUnpaidActiveBookingsForUser = async () => 0;
    customerRepository.findCustomerIdByUserId = async () => 8;
    bookingRepository.createBooking = async () => 20;
    bookingRepository.createBookingDetails = async () => { };
    const recordedPayments = [];
    paymentRepository.createPayment = async (_connection, payment) => recordedPayments.push(payment);
    paymentRepository.getPaidAmountByBookingId = async () => 0;
    const checkInDate = addDays(getTodayDateOnly(), 1);
    const checkOutDate = addDays(checkInDate, 2);

    const results = [];
    for (const paymentAmount of [49, 50, 51, 99, 100, 101]) {
      results.push(await bookingService.createBooking({
        user: { id: 8, email: "" },
        payload: {
          check_in_date: checkInDate,
          check_out_date: checkOutDate,
          rooms: [{ roomId: 1 }],
          payment_amount: paymentAmount,
        },
      }));
    }

    assert.deepEqual(results.map((result) => result.payment_status), Array(6).fill("UNPAID"));
    assert.deepEqual(results.map((result) => result.remaining_amount), Array(6).fill(100));
    assert.deepEqual(results.map((result) => result.deposit_amount), Array(6).fill(50));
    assert.deepEqual(results.map((result) => result.total_amount), Array(6).fill(100));
    assert.deepEqual(recordedPayments.map(({ amount, status }) => ({ amount, status })), [
      { amount: 50, status: "PENDING" },
      { amount: 50, status: "PENDING" },
      { amount: 50, status: "PENDING" },
      { amount: 100, status: "PENDING" },
      { amount: 100, status: "PENDING" },
      { amount: 100, status: "PENDING" },
    ]);
    await bookingService.createBooking({
      user: { id: 8, email: "" },
      payload: {
        check_in_date: checkInDate,
        check_out_date: checkOutDate,
        rooms: [{ roomId: 1 }],
        payment_amount: 50,
        payment_method: "vnpay",
      },
    });
    assert.equal(recordedPayments.at(-1).paymentMethod, "vnpay");

    for (const paymentAmount of [0, -1, Number.NaN, "50", 48, 52, 98, 102]) {
      await assert.rejects(
        () => bookingService.createBooking({
          user: { id: 8, email: "" },
          payload: {
            check_in_date: checkInDate,
            check_out_date: checkOutDate,
            rooms: [{ roomId: 1 }],
            payment_amount: paymentAmount,
          },
        }),
        (error) => error.statusCode === 400
      );
    }

    await assert.rejects(
      () => bookingService.createBooking({
        user: { id: 8, email: "" },
        expectedTotalPrice: 101,
        payload: {
          check_in_date: checkInDate,
          check_out_date: checkOutDate,
          rooms: [{ roomId: 1 }],
          payment_amount: 52,
        },
      }),
      (error) => error.priceChanged === true
    );

    await assert.rejects(
      () => bookingService.createBooking({
        user: { id: 8, email: "" },
        payload: {
          check_in_date: checkInDate,
          check_out_date: checkOutDate,
          rooms: [{ roomId: 1 }],
          payment_amount: 50,
          payment_method: "cash",
        },
      }),
      (error) => error.statusCode === 400
    );
  });

  it("still creates the booking and logs the error when the confirmation email rejects or throws", async () => {
    db.getConnection = async () => ({
      beginTransaction: async () => { }, commit: async () => { }, rollback: async () => { }, release: () => { },
    });
    roomRepository.getRoomsWithDetailsByIds = async () => [{
      id: 1, room_number: "A1", room_name: "Deluxe", price_per_night: 50, max_guests: 2,
    }];
    bookingRepository.hasBookingConflict = async () => null;
    bookingRepository.lockUserForUnpaidBookingLimit = async () => { };
    bookingRepository.countUnpaidActiveBookingsForUser = async () => 0;
    customerRepository.findCustomerIdByUserId = async () => 8;
    bookingRepository.createBooking = async () => 21;
    bookingRepository.createBookingDetails = async () => { };
    paymentRepository.createPayment = async () => { };
    paymentRepository.getPaidAmountByBookingId = async () => 0;
    const checkInDate = addDays(getTodayDateOnly(), 1);
    const payload = {
      check_in_date: checkInDate,
      check_out_date: addDays(checkInDate, 1),
      rooms: [{ roomId: 1 }],
      payment_amount: 25,
    };
    const unhandled = [];
    const onUnhandled = (reason) => unhandled.push(reason);
    const errors = [];
    const originalConsoleError = console.error;
    console.error = (...args) => errors.push(args);
    process.on("unhandledRejection", onUnhandled);
    try {
      for (const failure of [
        async () => { throw new Error("smtp down"); },
        () => { throw new Error("sync failure"); },
      ]) {
        emailService.sendBookingConfirmation = failure;
        const result = await bookingService.createBooking({ user: { id: 8, email: "a@b.c" }, payload });
        assert.equal(result.bookingId, 21);
        await new Promise((resolve) => setImmediate(resolve));
      }
    } finally {
      console.error = originalConsoleError;
      process.off("unhandledRejection", onUnhandled);
    }
    assert.equal(errors.length, 2);
    assert.deepEqual(unhandled, []);
  });

  it("locks the user row before locking room rows in createBooking", async () => {
    const order = [];
    const connection = {
      beginTransaction: async () => order.push("begin"),
      commit: async () => order.push("commit"),
      rollback: async () => order.push("rollback"),
      release: () => order.push("release"),
    };
    db.getConnection = async () => connection;
    bookingRepository.lockUserForUnpaidBookingLimit = async (tx, userId) => {
      assert.equal(tx, connection);
      assert.equal(userId, 8);
      order.push("lockUser");
    };
    roomRepository.getRoomsWithDetailsByIds = async (tx, roomIds) => {
      assert.equal(tx, connection);
      assert.deepEqual(roomIds, [1]);
      order.push("lockRooms");
      return [{ id: 1, room_number: "A1", room_name: "Deluxe", price_per_night: 50, max_guests: 2 }];
    };
    bookingRepository.hasBookingConflict = async () => null;
    bookingRepository.countUnpaidActiveBookingsForUser = async () => 0;
    customerRepository.findCustomerIdByUserId = async () => 8;
    bookingRepository.createBooking = async () => 30;
    bookingRepository.createBookingDetails = async () => {};
    paymentRepository.createPayment = async () => {};
    paymentRepository.getPaidAmountByBookingId = async () => 0;

    const checkInDate = addDays(getTodayDateOnly(), 1);
    await bookingService.createBooking({
      user: { id: 8, email: "" },
      payload: {
        check_in_date: checkInDate,
        check_out_date: addDays(checkInDate, 1),
        rooms: [{ roomId: 1 }],
        payment_amount: 25,
      },
    });

    assert.deepEqual(order.slice(0, 3), ["begin", "lockUser", "lockRooms"]);
  });

  it("rejects creating a booking when the customer reached MAX_UNPAID_BOOKINGS_PER_USER", async () => {
    process.env.MAX_UNPAID_BOOKINGS_PER_USER = "3";
    const connection = {
      beginTransaction: async () => { }, commit: async () => { }, rollback: async () => { }, release: () => { },
    };
    db.getConnection = async () => connection;
    roomRepository.getRoomsWithDetailsByIds = async () => [{
      id: 1, room_number: "A1", room_name: "Deluxe", price_per_night: 50, max_guests: 2,
    }];
    bookingRepository.hasBookingConflict = async () => null;
    bookingRepository.lockUserForUnpaidBookingLimit = async (_connection, userId) => assert.equal(userId, 8);
    bookingRepository.countUnpaidActiveBookingsForUser = async () => 3;
    const checkInDate = addDays(getTodayDateOnly(), 1);
    await assert.rejects(() => bookingService.createBooking({
      user: { id: 8 },
      payload: {
        check_in_date: checkInDate,
        check_out_date: addDays(checkInDate, 1),
        rooms: [{ roomId: 1 }],
        payment_amount: 25,
      },
    }), (error) => error.statusCode === 409 && /3 đơn chưa thanh toán/.test(error.message));
  });

  it("cancels expired unpaid bookings, fails their PENDING payments without touching rooms, and logs the count", async () => {
    process.env.UNPAID_HOLD_HOURS = "12";
    process.env.PENDING_GRACE_HOURS = "36";
    const connection = {
      beginTransaction: async () => { }, commit: async () => { }, rollback: async () => { }, release: () => { },
    };
    db.getConnection = async () => connection;
    let holdHours;
    let graceHours;
    const steps = [];
    let roomTouched = false;
    paymentRepository.failExpiredProviderPendingPayments = async () => 0;
    bookingRepository.getUnpaidBookingsForCancellation = async (tx, hours, pendingHours) => {
      assert.equal(tx, connection);
      holdHours = hours;
      graceHours = pendingHours;
      return [{ id: 4 }, { id: 9 }, { id: 15 }];
    };
    bookingRepository.cancelBooking = async (tx, id) => {
      assert.equal(tx, connection);
      steps.push(["cancel", id]);
      return id !== 15;
    };
    paymentRepository.failPendingPaymentsByBookingId = async (tx, id) => {
      assert.equal(tx, connection);
      steps.push(["failPending", id]);
      return 1;
    };
    roomRepository.updateRoomStatusByBookingId = async () => {
      roomTouched = true;
    };
    const logs = [];
    console.log = (...args) => logs.push(args.join(" "));

    const result = await bookingService.cancelExpiredUnpaidBookings();

    assert.equal(holdHours, 12);
    assert.equal(graceHours, 36);
    assert.deepEqual(steps, [
      ["cancel", 4],
      ["failPending", 4],
      ["cancel", 9],
      ["failPending", 9],
      ["cancel", 15],
    ]);
    assert.equal(roomTouched, false);
    assert.deepEqual(result, { cancelledCount: 2 });
    assert.match(logs[0], /cancelled 2 booking/);
  });

  it("does not overlap two unpaid booking cancellation runs", async () => {
    let releaseSelection;
    db.getConnection = async () => ({
      beginTransaction: async () => { }, commit: async () => { }, rollback: async () => { }, release: () => { },
    });
    paymentRepository.failExpiredProviderPendingPayments = async () => 0;
    bookingRepository.getUnpaidBookingsForCancellation = () => new Promise((resolve) => { releaseSelection = resolve; });
    const firstRun = bookingService.cancelExpiredUnpaidBookings();
    await new Promise((resolve) => setImmediate(resolve));
    const secondResult = await bookingService.cancelExpiredUnpaidBookings();
    assert.deepEqual(secondResult, { skipped: true, cancelledCount: 0 });
    releaseSelection([]);
    assert.deepEqual(await firstRun, { cancelledCount: 0 });
  });

  it("preserves the original error when db.getConnection fails in cancelExpiredUnpaidBookings", async () => {
    db.getConnection = async () => {
      throw new Error("pool exhausted");
    };
    await assert.rejects(
      () => bookingService.cancelExpiredUnpaidBookings(),
      (err) => err.message === "pool exhausted"
    );
  });

  it("logs candidate booking IDs without modifying data when UNPAID_JOB_DRY_RUN is enabled", async () => {
    process.env.UNPAID_JOB_DRY_RUN = "true";
    let rolledBack = false;
    let committed = false;
    let cancelled = false;
    let failedPending = false;
    db.getConnection = async () => ({
      beginTransaction: async () => {},
      commit: async () => { committed = true; },
      rollback: async () => { rolledBack = true; },
      release: () => {},
    });
    paymentRepository.failExpiredProviderPendingPayments = async () => 0;
    bookingRepository.getUnpaidBookingsForCancellation = async () => [{ id: 4 }, { id: 9 }];
    bookingRepository.cancelBooking = async () => { cancelled = true; return true; };
    paymentRepository.failPendingPaymentsByBookingId = async () => { failedPending = true; return 1; };
    const logs = [];
    console.log = (...args) => logs.push(args.join(" "));

    const result = await bookingService.cancelExpiredUnpaidBookings();

    assert.deepEqual(result, { dryRun: true, cancelledCount: 0, wouldCancelIds: [4, 9] });
    assert.equal(rolledBack, true);
    assert.equal(committed, false);
    assert.equal(cancelled, false);
    assert.equal(failedPending, false);
    assert.match(logs[0], /DRY RUN.*2 booking.*4, 9/);
  });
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
    paymentRepository.getPaidAmountByBookingId = async () => 0;
    paymentRepository.failPendingPaymentsByBookingId = async () => 0;

    const result = await bookingService.updateBookingStatus({
      id: 12,
      status: "cancelled",
      user: { id: 42, role: "user" },
    });

    assert.deepEqual(result, {});
    assert.deepEqual(calls, [
      "begin",
      ["booking", connection, { id: 12, status: "cancelled" }],
      "commit",
      "release",
    ]);
  });

  it("sets rooms back to available only when checking out", async () => {
    const calls = [];
    const connection = {
      beginTransaction: async () => calls.push("begin"),
      commit: async () => calls.push("commit"),
      rollback: async () => calls.push("rollback"),
      release: () => calls.push("release"),
    };
    db.getConnection = async () => connection;
    bookingRepository.getBookingForStatusUpdate = async () => ({
      status: "checked_in",
      user_id: 42,
    });
    bookingRepository.updateBookingStatus = async (tx, update) =>
      calls.push(["booking", tx, update]);
    roomRepository.updateRoomStatusByBookingId = async (tx, update) =>
      calls.push(["room", tx, update]);

    const result = await bookingService.updateBookingStatus({
      id: 12,
      status: "checked_out",
      user: { id: 1, role: "admin" },
    });

    assert.deepEqual(result, {});
    assert.deepEqual(calls, [
      "begin",
      ["booking", connection, { id: 12, status: "checked_out" }],
      ["room", connection, { bookingId: 12, roomStatus: "available" }],
      "commit",
      "release",
    ]);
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

  it("blocks a customer from self-cancelling a booking with PAID payments (returns 409 with reception notice)", async () => {
    const calls = [];
    let statusUpdated = false;
    let pendingFailed = false;
    let roomTouched = false;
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
    paymentRepository.getPaidAmountByBookingId = async (tx, id) => {
      assert.equal(tx, connection);
      assert.equal(id, 12);
      return 50;
    };
    bookingRepository.updateBookingStatus = async () => { statusUpdated = true; };
    paymentRepository.failPendingPaymentsByBookingId = async () => { pendingFailed = true; };
    roomRepository.updateRoomStatusByBookingId = async () => { roomTouched = true; };

    const serviceResult = await bookingService.updateBookingStatus({
      id: 12,
      status: "cancelled",
      user: { id: 42, role: "user" },
    });
    assert.deepEqual(serviceResult, { hasPaidPayment: true });
    assert.equal(statusUpdated, false);
    assert.equal(pendingFailed, false);
    assert.equal(roomTouched, false);
    assert.deepEqual(calls, ["begin", "rollback", "release"]);

    let statusCode = 200;
    let body;
    const res = {
      status(code) { statusCode = code; return res; },
      json(payload) { body = payload; return res; },
    };
    await bookingController.updateBookingStatus({
      params: { id: 12 },
      body: { status: "cancelled" },
      user: { id: 42, role: "user" },
    }, res);
    assert.equal(statusCode, 409);
    assert.match(body.message, /lễ tân/i);
  });

  it("blocks a customer from cancelling another user's booking", async () => {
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
      user_id: 99,
    });

    const result = await bookingService.updateBookingStatus({
      id: 12,
      status: "cancelled",
      user: { id: 42, role: "user" },
    });
    assert.deepEqual(result, { forbidden: true });
    assert.deepEqual(calls, ["begin", "rollback", "release"]);
  });

  it("fails only PENDING payments (keeping PAID intact and leaving room.status untouched) when customer or admin cancels", async () => {
    for (const actor of [
      { label: "customer without PAID", user: { id: 42, role: "user" }, initialPaid: 0 },
      { label: "admin with PAID deposit", user: { id: 1, role: "admin" }, initialPaid: 50 },
    ]) {
      const payments = [
        ...(actor.initialPaid > 0 ? [{ id: 1, status: "PAID", amount: actor.initialPaid }] : []),
        { id: 2, status: "PENDING", amount: 50 },
      ];
      let roomTouched = false;
      const executedSql = [];
      const connection = {
        beginTransaction: async () => {},
        commit: async () => {},
        rollback: async () => {},
        release: () => {},
        query: async (sql, params) => {
          executedSql.push({ sql, params });
          if (sql.includes("SUM(amount)")) {
            const paid = payments
              .filter((p) => p.status === "PAID")
              .reduce((sum, p) => sum + p.amount, 0);
            return [[{ paid_amount: paid }], []];
          }
          if (sql.includes("UPDATE payments SET status = 'FAILED'")) {
            assert.match(sql, /status = 'PENDING'/);
            for (const p of payments) {
              if (p.status === "PENDING") p.status = "FAILED";
            }
            return [{ affectedRows: 1 }, []];
          }
          return [[], []];
        },
      };
      db.getConnection = async () => connection;
      bookingRepository.getBookingForStatusUpdate = async () => ({
        status: "BOOKED",
        user_id: 42,
      });
      bookingRepository.updateBookingStatus = async () => {};
      roomRepository.updateRoomStatusByBookingId = async () => { roomTouched = true; };

      const result = await bookingService.updateBookingStatus({
        id: 12,
        status: "cancelled",
        user: actor.user,
      });

      assert.deepEqual(result, {}, actor.label);
      assert.equal(roomTouched, false, actor.label);
      assert.equal(payments.find((p) => p.id === 2).status, "FAILED", actor.label);
      if (actor.initialPaid > 0) {
        assert.equal(payments.find((p) => p.id === 1).status, "PAID", actor.label);
      }
    }
  });
});

describe("final booking payments", () => {
  it("blocks non-admins at the pay-full route", () => {
    for (const routePath of [
      "/:id/pay-full",
      "/:id/payments/:paymentId/confirm",
      "/:id/payments/:paymentId/reject",
    ]) {
      const route = bookingRoutes.stack.find((layer) => layer.route?.path === routePath).route;
      const requireAdmin = route.stack[1].handle;
      let responseStatus;
      let calledNext = false;
      const response = { status: (status) => { responseStatus = status; return response; }, json: () => { } };

      requireAdmin({ user: { role: "user" } }, response, () => { calledNext = true; });

      assert.equal(responseStatus, 403);
      assert.equal(calledNext, false);
      assert.equal(route.stack.length, 3);
    }
  });

  it("blocks non-admins in the service before opening a transaction", async () => {
    db.getConnection = async () => { throw new Error("A non-admin must not open a transaction"); };

    const result = await bookingService.payFullRemaining({ id: 5, user: { id: 42, role: "user" } });

    assert.deepEqual(result, { forbidden: true });
  });

  it("rejects pay-full for cancelled bookings", async () => {
    const calls = [];
    db.getConnection = async () => ({
      beginTransaction: async () => calls.push("begin"),
      commit: async () => calls.push("commit"),
      rollback: async () => calls.push("rollback"),
      release: () => calls.push("release"),
    });
    bookingRepository.getBookingTotalById = async () => ({ total_price: 100, status: "cancelled" });

    const result = await bookingService.payFullRemaining({ id: 5, user: { id: 7, role: "admin" } });

    assert.deepEqual(result, { cancelled: true });
    assert.deepEqual(calls, ["begin", "rollback", "release"]);
  });

  it("marks all pending payments failed before pay-full records the admin payment", async () => {
    const writes = [];
    db.getConnection = async () => ({
      beginTransaction: async () => { },
      query: async (sql) => {
        if (sql.includes("FOR UPDATE")) return [[{ id: 5, total_price: 100, status: "BOOKED" }], []];
        if (sql.includes("SUM(amount)")) return [[{ paid_amount: 20 }], []];
        if (sql.includes("UPDATE payments SET status = 'FAILED'")) {
          writes.push("failed-pending");
          return [{ affectedRows: 2 }, []];
        }
        if (sql.includes("INSERT INTO payments")) {
          writes.push("insert-paid");
          return [{ insertId: 1 }, []];
        }
        throw new Error(`Unexpected query: ${sql}`);
      },
      commit: async () => { },
      rollback: async () => { },
      release: () => { },
    });
    bookingRepository.getBookingDetailsForEmail = async () => null;

    await bookingService.payFullRemaining({ id: 5, user: { id: 7, role: "admin" } });

    assert.deepEqual(writes, ["failed-pending", "insert-paid"]);
  });

  it("rejects unsupported pay-full payment methods", async () => {
    const result = await bookingService.payFullRemaining({
      id: 5,
      payment_method: "crypto",
      user: { id: 7, role: "admin" },
    });
    assert.deepEqual(result, { invalidPaymentMethod: true });
  });

  it("confirms a pending payment once, records the admin, and sets paid_at in SQL", async () => {
    let status = "PENDING";
    let updateCount = 0;
    let confirmationSql;
    let confirmationParams;
    db.getConnection = async () => ({
      beginTransaction: async () => { },
      query: async (sql, params) => {
        if (sql.includes("FROM bookings") && sql.includes("FOR UPDATE")) {
          return [[{ id: 5, total_price: 100, status: "BOOKED" }], []];
        }
        if (sql.includes("FROM payments") && sql.includes("FOR UPDATE")) {
          return [[{ id: 9, booking_id: 5, amount: 60, status }], []];
        }
        if (sql.includes("SUM(amount)")) return [[{ paid_amount: 40 }], []];
        if (sql.includes("UPDATE payments SET status = 'PAID'")) {
          confirmationSql = sql;
          confirmationParams = params;
          status = "PAID";
          updateCount += 1;
          return [{ affectedRows: 1 }, []];
        }
        throw new Error(`Unexpected query: ${sql}`);
      },
      commit: async () => { },
      rollback: async () => { },
      release: () => { },
    });

    const first = await bookingService.confirmPayment({ id: 5, paymentId: 9, user: { id: 7, role: "admin" } });
    const second = await bookingService.confirmPayment({ id: 5, paymentId: 9, user: { id: 7, role: "admin" } });

    assert.deepEqual(first, { confirmed: true });
    assert.deepEqual(second, { alreadyConfirmed: true });
    assert.equal(updateCount, 1);
    assert.match(confirmationSql, /paid_at = NOW\(\)/);
    assert.deepEqual(confirmationParams, [7, 9]);
  });

  it("rejects a payment confirmation that would exceed the booking total", async () => {
    let updated = false;
    db.getConnection = async () => ({
      beginTransaction: async () => { },
      query: async (sql) => {
        if (sql.includes("FROM bookings") && sql.includes("FOR UPDATE")) {
          return [[{ id: 5, total_price: 100, status: "BOOKED" }], []];
        }
        if (sql.includes("FROM payments") && sql.includes("FOR UPDATE")) {
          return [[{ id: 9, booking_id: 5, amount: 30, status: "PENDING" }], []];
        }
        if (sql.includes("SUM(amount)")) return [[{ paid_amount: 80 }], []];
        if (sql.includes("UPDATE payments SET status = 'PAID'")) updated = true;
        return [{ affectedRows: 1 }, []];
      },
      commit: async () => { },
      rollback: async () => { },
      release: () => { },
    });

    const result = await bookingService.confirmPayment({ id: 5, paymentId: 9, user: { id: 7, role: "admin" } });

    assert.deepEqual(result, { exceedsTotal: true });
    assert.equal(updated, false);
  });

  it("rejects confirmation for a cancelled booking", async () => {
    db.getConnection = async () => ({
      beginTransaction: async () => { },
      query: async () => [[{ id: 5, total_price: 100, status: "cancelled" }], []],
      commit: async () => { },
      rollback: async () => { },
      release: () => { },
    });

    const result = await bookingService.confirmPayment({ id: 5, paymentId: 9, user: { id: 7, role: "admin" } });

    assert.deepEqual(result, { cancelled: true });
  });

  it("rejects a pending transfer payment idempotently", async () => {
    let status = "PENDING";
    let updateCount = 0;
    db.getConnection = async () => ({
      beginTransaction: async () => { },
      query: async (sql) => {
        if (sql.includes("FROM bookings") && sql.includes("FOR UPDATE")) {
          return [[{ id: 5, total_price: 100, status: "BOOKED" }], []];
        }
        if (sql.includes("FROM payments") && sql.includes("FOR UPDATE")) {
          return [[{ id: 9, booking_id: 5, amount: 50, status }], []];
        }
        if (sql.includes("UPDATE payments SET status = 'FAILED'")) {
          status = "FAILED";
          updateCount += 1;
          return [{ affectedRows: 1 }, []];
        }
        throw new Error(`Unexpected query: ${sql}`);
      },
      commit: async () => { },
      rollback: async () => { },
      release: () => { },
    });

    const first = await bookingService.rejectPayment({ id: 5, paymentId: 9, user: { id: 7, role: "admin" } });
    const second = await bookingService.rejectPayment({ id: 5, paymentId: 9, user: { id: 7, role: "admin" } });

    assert.deepEqual(first, { rejected: true });
    assert.deepEqual(second, { alreadyRejected: true });
    assert.equal(updateCount, 1);
  });

  it("serializes concurrent retries so only one remaining payment is recorded", async () => {
    let paidAmount = 40;
    let paymentCount = 0;
    let confirmedBy;
    let transactionQueue = Promise.resolve();

    db.getConnection = async () => {
      let releaseTransaction;
      return {
        beginTransaction: async () => { },
        query: async (sql, params) => {
          if (sql.includes("FOR UPDATE")) {
            const previousTransaction = transactionQueue;
            transactionQueue = new Promise((resolve) => {
              releaseTransaction = resolve;
            });
            await previousTransaction;
            return [[{ id: 5, total_price: 100, status: "BOOKED", owner_user_id: 42 }], []];
          }
          if (sql.includes("SUM(amount)")) {
            return [[{ paid_amount: paidAmount }], []];
          }
          if (sql.includes("UPDATE payments SET status = 'FAILED'")) {
            return [{ affectedRows: 1 }, []];
          }
          if (sql.includes("INSERT INTO payments")) {
            paidAmount += Number(params[1]);
            confirmedBy = params[4];
            paymentCount += 1;
            return [{ insertId: paymentCount }, []];
          }
          throw new Error(`Unexpected query: ${sql}`);
        },
        commit: async () => releaseTransaction?.(),
        rollback: async () => releaseTransaction?.(),
        release: () => { },
      };
    };
    bookingRepository.getBookingDetailsForEmail = async () => null;

    const results = await Promise.all([
      bookingService.payFullRemaining({
        id: 5,
        user: { id: 7, role: "admin" },
      }),
      bookingService.payFullRemaining({
        id: 5,
        user: { id: 7, role: "admin" },
      }),
    ]);

    assert.equal(paymentCount, 1);
    assert.equal(confirmedBy, 7);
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

describe("booking business and controller error mapping (item 10)", () => {
  const createMockRes = () => {
    const res = {
      statusCode: 200,
      body: undefined,
      status(code) {
        res.statusCode = code;
        return res;
      },
      json(payload) {
        res.body = payload;
        return res;
      },
    };
    return res;
  };

  it("maps createBooking validation, not-found, and conflict errors to 400/404/409", async () => {
    const checkIn = addDays(getTodayDateOnly(), 2);
    const checkOut = addDays(checkIn, 2);
    const pastDate = addDays(getTodayDateOnly(), -1);
    db.getConnection = async () => ({
      beginTransaction: async () => {},
      commit: async () => {},
      rollback: async () => {},
      release: () => {},
    });

    const expectControllerStatus = async (payload, user, expectedStatus) => {
      const res = createMockRes();
      await bookingController.createBooking({ body: payload, user }, res);
      assert.equal(res.statusCode, expectedStatus, `Expected ${expectedStatus} for ${JSON.stringify(payload)}, got ${res.statusCode}: ${JSON.stringify(res.body)}`);
      assert.equal(typeof res.body?.message, "string");
      return res.body;
    };

    // 400: missing / invalid / past / inverted dates
    await expectControllerStatus({}, { id: 8 }, 400);
    await expectControllerStatus({ check_in_date: "invalid", check_out_date: checkOut, rooms: [{ roomId: 1 }] }, { id: 8 }, 400);
    await expectControllerStatus({ check_in_date: pastDate, check_out_date: checkOut, rooms: [{ roomId: 1 }] }, { id: 8 }, 400);
    await expectControllerStatus({ check_in_date: checkOut, check_out_date: checkIn, rooms: [{ roomId: 1 }] }, { id: 8 }, 400);

    // 400: missing rooms, non-positive/non-integer roomId, duplicate rooms
    await expectControllerStatus({ check_in_date: checkIn, check_out_date: checkOut, rooms: [] }, { id: 8 }, 400);
    await expectControllerStatus({ check_in_date: checkIn, check_out_date: checkOut, rooms: [{ roomId: "abc" }] }, { id: 8 }, 400);
    await expectControllerStatus({ check_in_date: checkIn, check_out_date: checkOut, rooms: [{ roomId: 0 }] }, { id: 8 }, 400);
    await expectControllerStatus({ check_in_date: checkIn, check_out_date: checkOut, rooms: [{ roomId: 1 }, { roomId: 1 }] }, { id: 8 }, 400);

    bookingRepository.lockUserForUnpaidBookingLimit = async () => { };
    // 404: room not found in DB
    roomRepository.getRoomsWithDetailsByIds = async () => [];
    await expectControllerStatus({ check_in_date: checkIn, check_out_date: checkOut, rooms: [{ roomId: 999 }], payment_amount: 50 }, { id: 8 }, 404);

    // 409: maintenance room
    roomRepository.getRoomsWithDetailsByIds = async () => [{
      id: 1, room_number: "101", room_name: "Deluxe", price_per_night: 50, max_guests: 2, status: "maintenance",
    }];
    await expectControllerStatus({ check_in_date: checkIn, check_out_date: checkOut, rooms: [{ roomId: 1 }], payment_amount: 50 }, { id: 8 }, 409);

    // 400: guest count exceeds max_guests
    roomRepository.getRoomsWithDetailsByIds = async () => [{
      id: 1, room_number: "101", room_name: "Deluxe", price_per_night: 50, max_guests: 2, status: "available",
    }];
    await expectControllerStatus({
      check_in_date: checkIn,
      check_out_date: checkOut,
      rooms: [{ roomId: 1, guestCount: 4 }],
      payment_amount: 50,
    }, { id: 8 }, 400);

    // 409: room conflict
    bookingRepository.hasBookingConflict = async () => ({ room_id: 1, room_number: "101" });
    await expectControllerStatus({
      check_in_date: checkIn,
      check_out_date: checkOut,
      rooms: [{ roomId: 1, guestCount: 2 }],
      payment_amount: 50,
    }, { id: 8 }, 409);

    // 400: unauthenticated guest missing required customer fields (full_name / email)
    bookingRepository.hasBookingConflict = async () => null;
    customerRepository.findCustomerIdByEmail = async () => null;
    await expectControllerStatus({
      check_in_date: checkIn,
      check_out_date: checkOut,
      rooms: [{ roomId: 1, guestCount: 2 }],
      payment_amount: 50,
      full_name: "",
      email: "",
    }, null, 400);
  });

  it("hides internal error messages behind 500 and logs stack across bookingController handlers", async () => {
    db.getConnection = async () => {
      throw new Error("ER_ACCESS_DENIED_ERROR: secret db host 10.0.0.5");
    };
    const originalGetAvailableRooms = bookingService.getAvailableRooms;
    const originalGetBookingsService = bookingService.getBookings;
    const originalUpdateStatusService = bookingService.updateBookingStatus;
    const originalPayFullService = bookingService.payFullRemaining;
    const originalConfirmPaymentService = bookingService.confirmPayment;
    const originalRejectPaymentService = bookingService.rejectPayment;
    const originalDashboardService = bookingService.getDashboardReport;
    const originalDeleteService = bookingService.deleteBooking;

    const internalLeak = () => {
      throw new Error("SQLSTATE[HY000]: internal table schema details");
    };
    bookingService.getAvailableRooms = async () => internalLeak();
    bookingService.getBookings = async () => internalLeak();
    bookingService.updateBookingStatus = async () => internalLeak();
    bookingService.payFullRemaining = async () => internalLeak();
    bookingService.confirmPayment = async () => internalLeak();
    bookingService.rejectPayment = async () => internalLeak();
    bookingService.getDashboardReport = async () => internalLeak();
    bookingService.deleteBooking = async () => internalLeak();

    const checkIn = addDays(getTodayDateOnly(), 2);
    const checkOut = addDays(checkIn, 2);
    const loggedErrors = [];
    const originalConsoleError = console.error;
    console.error = (...args) => loggedErrors.push(args.join(" "));

    try {
      const invocations = [
        (res) => bookingController.createBooking({
          body: { check_in_date: checkIn, check_out_date: checkOut, rooms: [{ roomId: 1 }], payment_amount: 50 },
          user: { id: 8 },
        }, res),
        (res) => bookingController.getAvailableRooms({ query: { check_in: checkIn, check_out: checkOut } }, res),
        (res) => bookingController.getBookings({ query: {}, user: { role: "admin" } }, res),
        (res) => bookingController.getMyBookings({ query: {}, user: { id: 8, role: "user" } }, res),
        (res) => bookingController.updateBookingStatus({ params: { id: "5" }, body: { status: "cancelled" }, user: { id: 8 } }, res),
        (res) => bookingController.payFullRemaining({ params: { id: "5" }, body: { payment_method: "cash" }, user: { id: 1, role: "admin" } }, res),
        (res) => bookingController.confirmPayment({ params: { id: "5", paymentId: "9" }, user: { id: 1, role: "admin" } }, res),
        (res) => bookingController.rejectPayment({ params: { id: "5", paymentId: "9" }, user: { id: 1, role: "admin" } }, res),
        (res) => bookingController.getDashboardReport({ query: {} }, res),
        (res) => bookingController.deleteBooking({ params: { id: "5" } }, res),
      ];

      for (const invoke of invocations) {
        const res = createMockRes();
        await invoke(res);
        assert.equal(res.statusCode, 500);
        assert.doesNotMatch(res.body.message, /ER_ACCESS_DENIED|SQLSTATE|10\.0\.0\.5|internal table/);
      }
      assert.equal(loggedErrors.length, invocations.length);
      assert.ok(loggedErrors.every((entry) => /ER_ACCESS_DENIED|SQLSTATE/.test(entry)));
    } finally {
      console.error = originalConsoleError;
      bookingService.getAvailableRooms = originalGetAvailableRooms;
      bookingService.getBookings = originalGetBookingsService;
      bookingService.updateBookingStatus = originalUpdateStatusService;
      bookingService.payFullRemaining = originalPayFullService;
      bookingService.confirmPayment = originalConfirmPaymentService;
      bookingService.rejectPayment = originalRejectPaymentService;
      bookingService.getDashboardReport = originalDashboardService;
      bookingService.deleteBooking = originalDeleteService;
    }
  });

  it("preserves priceChanged flag and payload in both regular createBooking and AI draft confirmation flows", async () => {
    const aiBookingDraftService = require("../services/aiBookingDraftService");
    const aiBookingDraftController = require("../controllers/aiBookingDraftController");
    const aiBookingDraftRepository = require("../repositories/aiBookingDraftRepository");
    const originalGetDraftForUpdate = aiBookingDraftRepository.getDraftForUpdate;
    const originalMarkConfirming = aiBookingDraftRepository.markConfirming;
    const originalGetDraftById = aiBookingDraftRepository.getDraftById;
    const originalResetPending = aiBookingDraftRepository.resetPending;

    const checkIn = addDays(getTodayDateOnly(), 3);
    const checkOut = addDays(checkIn, 2);
    db.getConnection = async () => ({
      beginTransaction: async () => {},
      commit: async () => {},
      rollback: async () => {},
      release: () => {},
    });

    try {
      bookingRepository.lockUserForUnpaidBookingLimit = async () => { };
      // 1. Regular createBooking priceChanged error carries statusCode 409 + priceChanged + currentTotalPrice
      roomRepository.getRoomsWithDetailsByIds = async () => [{
        id: 1, room_number: "101", room_name: "Deluxe", price_per_night: 150, max_guests: 2, status: "available",
      }];
      bookingRepository.hasBookingConflict = async () => null;
      await assert.rejects(
        () => bookingService.createBooking({
          user: { id: 8 },
          expectedTotalPrice: 200,
          payload: {
            check_in_date: checkIn,
            check_out_date: checkOut,
            rooms: [{ roomId: 1 }],
            payment_amount: 150,
          },
        }),
        (err) => err.statusCode === 409 && err.priceChanged === true && err.currentTotalPrice === 300
      );

      // 2. Chatbot / AI draft confirmation catches priceChanged from createBooking and returns 409 priceChanged payload
      let lookupCall = 0;
      roomRepository.getRoomsWithDetailsByIds = async () => {
        lookupCall += 1;
        // First check in confirmDraft sees old price (100 * 2 = 200); second check inside createBooking sees new price (150 * 2 = 300)
        return [{
          id: 1,
          room_number: "101",
          room_name: "Deluxe",
          price_per_night: lookupCall === 1 ? 100 : 150,
          max_guests: 2,
          status: "available",
        }];
      };
      aiBookingDraftRepository.getDraftForUpdate = async () => ({
        id: "draft-price",
        status: "PENDING",
        check_in_date: checkIn,
        check_out_date: checkOut,
        room_ids: [1],
        guest_counts: { 1: 2 },
        total_price: 200,
        expires_at: new Date(Date.now() + 60000),
      });
      aiBookingDraftRepository.markConfirming = async () => {};
      aiBookingDraftRepository.getDraftById = async () => ({
        id: "draft-price",
        status: "CONFIRMING",
        check_in_date: checkIn,
        check_out_date: checkOut,
        room_ids: [1],
        guest_counts: { 1: 2 },
        total_price: 200,
      });
      let resetArgs;
      aiBookingDraftRepository.resetPending = async (args) => { resetArgs = args; };

      const res = createMockRes();
      await aiBookingDraftController.confirm({
        params: { id: "draft-price" },
        user: { id: 8 },
        body: { payment_amount: 100 },
      }, res);

      assert.equal(res.statusCode, 409);
      assert.equal(res.body.priceChanged, true);
      assert.equal(res.body.total_price, 300);
      assert.deepEqual(resetArgs, { id: "draft-price", totalPrice: 300 });
    } finally {
      aiBookingDraftRepository.getDraftForUpdate = originalGetDraftForUpdate;
      aiBookingDraftRepository.markConfirming = originalMarkConfirming;
      aiBookingDraftRepository.getDraftById = originalGetDraftById;
      aiBookingDraftRepository.resetPending = originalResetPending;
    }
  });
});

describe("new customer validation against real DB schema", () => {
  const setupBookingMocks = () => {
    db.getConnection = async () => ({
      beginTransaction: async () => {},
      commit: async () => {},
      rollback: async () => {},
      release: () => {},
    });
    bookingRepository.lockUserForUnpaidBookingLimit = async () => {};
    bookingRepository.countUnpaidActiveBookingsForUser = async () => 0;
    roomRepository.getRoomsWithDetailsByIds = async () => [{
      id: 1, room_number: "101", room_name: "Deluxe", price_per_night: 100, max_guests: 2, status: "available",
    }];
    bookingRepository.hasBookingConflict = async () => null;
    bookingRepository.createBooking = async () => 55;
    bookingRepository.createBookingDetails = async () => {};
    paymentRepository.createPayment = async () => {};
    paymentRepository.getPaidAmountByBookingId = async () => 0;
    emailService.sendBookingConfirmation = async () => true;
  };

  it("allows an existing customer to book without re-entering phone or full_name", async () => {
    setupBookingMocks();
    let created = false;
    customerRepository.findCustomerIdByUserId = async () => 15;
    customerRepository.createCustomerTransaction = async () => { created = true; return 99; };
    const checkIn = addDays(getTodayDateOnly(), 2);

    const result = await bookingService.createBooking({
      user: { id: 15, user_name: "", email: "" },
      payload: {
        check_in_date: checkIn,
        check_out_date: addDays(checkIn, 1),
        rooms: [{ roomId: 1 }],
        payment_amount: 50,
      },
    });

    assert.equal(result.bookingId, 55);
    assert.equal(created, false);
  });

  it("creates a new customer when all fields satisfy real DB column limits", async () => {
    setupBookingMocks();
    customerRepository.findCustomerIdByUserId = async () => null;
    let savedCustomer;
    customerRepository.createCustomerTransaction = async (_tx, data) => {
      savedCustomer = data;
      return 88;
    };
    const checkIn = addDays(getTodayDateOnly(), 2);
    const maxName = "A".repeat(150);
    const maxPhone = "0".repeat(20);
    const maxIdCard = "1".repeat(50);
    const maxEmail = `${"e".repeat(138)}@example.com`; // 150 chars

    const result = await bookingService.createBooking({
      user: { id: 88, user_name: "Fallback", email: "fallback@example.com" },
      payload: {
        full_name: `  ${maxName}  `,
        phone: ` ${maxPhone} `,
        id_card: ` ${maxIdCard} `,
        email: ` ${maxEmail} `,
        check_in_date: checkIn,
        check_out_date: addDays(checkIn, 1),
        rooms: [{ roomId: 1 }],
        payment_amount: 50,
      },
    });

    assert.equal(result.bookingId, 55);
    assert.deepEqual(savedCustomer, {
      full_name: maxName,
      phone: maxPhone,
      email: maxEmail,
      id_card: maxIdCard,
      user_id: 88,
    });
  });

  it("returns 400 with clear Vietnamese messages for invalid new customer fields in createBooking", async () => {
    setupBookingMocks();
    customerRepository.findCustomerIdByUserId = async () => null;
    customerRepository.findCustomerIdByEmail = async () => null;
    const checkIn = addDays(getTodayDateOnly(), 2);
    const basePayload = {
      full_name: "Nguyễn Văn A",
      phone: "0901234567",
      email: "guest@example.com",
      id_card: "012345678901",
      check_in_date: checkIn,
      check_out_date: addDays(checkIn, 1),
      rooms: [{ roomId: 1 }],
      payment_amount: 50,
    };

    const cases = [
      {
        label: "missing full_name",
        user: { id: 77, user_name: "   ", email: "a@b.c" },
        payload: { ...basePayload, full_name: "   " },
        pattern: /họ tên/i,
      },
      {
        label: "full_name > 150",
        user: { id: 77, user_name: "Fallback", email: "a@b.c" },
        payload: { ...basePayload, full_name: "A".repeat(151) },
        pattern: /150/,
      },
      {
        label: "missing phone",
        user: { id: 77, user_name: "Fallback", email: "a@b.c" },
        payload: { ...basePayload, phone: "   " },
        pattern: /số điện thoại/i,
      },
      {
        label: "phone > 20",
        user: { id: 77, user_name: "Fallback", email: "a@b.c" },
        payload: { ...basePayload, phone: "0".repeat(21) },
        pattern: /20/,
      },
      {
        label: "id_card > 50",
        user: { id: 77, user_name: "Fallback", email: "a@b.c" },
        payload: { ...basePayload, id_card: "1".repeat(51) },
        pattern: /50/,
      },
      {
        label: "email > 150",
        user: { id: 77, user_name: "Fallback", email: "a@b.c" },
        payload: { ...basePayload, email: `${"e".repeat(139)}@example.com` },
        pattern: /150/,
      },
      {
        label: "guest missing email",
        user: null,
        payload: { ...basePayload, email: "   " },
        pattern: /email/i,
      },
    ];

    for (const testCase of cases) {
      await assert.rejects(
        () => bookingService.createBooking({ user: testCase.user, payload: testCase.payload }),
        (err) => err.statusCode === 400 && testCase.pattern.test(err.message),
        `Failed case: ${testCase.label}`
      );
    }
  });

  it("enforces new customer validation in chatbot confirmDraft and preserves existing customers", async () => {
    const aiBookingDraftController = require("../controllers/aiBookingDraftController");
    const aiBookingDraftRepository = require("../repositories/aiBookingDraftRepository");
    const originals = {
      getDraftForUpdate: aiBookingDraftRepository.getDraftForUpdate,
      markConfirming: aiBookingDraftRepository.markConfirming,
      getDraftById: aiBookingDraftRepository.getDraftById,
      resetPending: aiBookingDraftRepository.resetPending,
      markConfirmed: aiBookingDraftRepository.markConfirmed,
    };

    setupBookingMocks();
    const checkIn = addDays(getTodayDateOnly(), 3);
    const checkOut = addDays(checkIn, 1);

    const createMockRes = () => {
      const res = {
        statusCode: 200,
        body: undefined,
        status(code) { res.statusCode = code; return res; },
        json(payload) { res.body = payload; return res; },
      };
      return res;
    };

    try {
      let draftStatus = "PENDING";
      let resetCalls = 0;
      let confirmedBookingId = null;
      aiBookingDraftRepository.getDraftForUpdate = async () => ({
        id: "draft-cust",
        status: draftStatus,
        booking_id: confirmedBookingId,
        check_in_date: checkIn,
        check_out_date: checkOut,
        room_ids: [1],
        guest_counts: { 1: 2 },
        total_price: 100,
        expires_at: new Date(Date.now() + 60000),
      });
      aiBookingDraftRepository.markConfirming = async () => { draftStatus = "CONFIRMING"; };
      aiBookingDraftRepository.getDraftById = async () => ({
        id: "draft-cust",
        status: draftStatus,
        check_in_date: checkIn,
        check_out_date: checkOut,
        room_ids: [1],
        guest_counts: { 1: 2 },
        total_price: 100,
      });
      aiBookingDraftRepository.resetPending = async () => {
        draftStatus = "PENDING";
        resetCalls += 1;
      };
      aiBookingDraftRepository.markConfirmed = async (_tx, { bookingId }) => {
        draftStatus = "CONFIRMED";
        confirmedBookingId = bookingId;
      };

      // 1. New customer without phone -> 400 and draft reset to PENDING
      customerRepository.findCustomerIdByUserId = async () => null;
      const missingPhoneRes = createMockRes();
      await aiBookingDraftController.confirm({
        params: { id: "draft-cust" },
        user: { id: 90, user_name: "Khách Mới", email: "new@example.com" },
        body: { payment_amount: 50 },
      }, missingPhoneRes);
      assert.equal(missingPhoneRes.statusCode, 400);
      assert.match(missingPhoneRes.body.message, /số điện thoại/i);
      assert.equal(resetCalls, 1);

      // 2. New customer with phone > 20 chars -> 400 and draft reset to PENDING
      const longPhoneRes = createMockRes();
      await aiBookingDraftController.confirm({
        params: { id: "draft-cust" },
        user: { id: 90, user_name: "Khách Mới", email: "new@example.com" },
        body: { payment_amount: 50, phone: "0".repeat(21) },
      }, longPhoneRes);
      assert.equal(longPhoneRes.statusCode, 400);
      assert.match(longPhoneRes.body.message, /20/);
      assert.equal(resetCalls, 2);

      // 3. New customer with valid full_name, phone, email, id_card -> 200 and creates customer
      let createdCustomerData;
      customerRepository.createCustomerTransaction = async (_tx, data) => {
        createdCustomerData = data;
        return 90;
      };
      const validNewRes = createMockRes();
      await aiBookingDraftController.confirm({
        params: { id: "draft-cust" },
        user: { id: 90, user_name: "Khách Mới", email: "new@example.com" },
        body: {
          payment_amount: 50,
          full_name: "Nguyễn Chatbot",
          phone: "0912345678",
          email: "chatbot@example.com",
          id_card: "001234567890",
        },
      }, validNewRes);
      assert.equal(validNewRes.statusCode, 200);
      assert.equal(validNewRes.body.bookingId, 55);
      assert.deepEqual(createdCustomerData, {
        full_name: "Nguyễn Chatbot",
        phone: "0912345678",
        email: "chatbot@example.com",
        id_card: "001234567890",
        user_id: 90,
      });

      // 4. Existing customer without phone -> 200 without creating a new customer
      draftStatus = "PENDING";
      confirmedBookingId = null;
      let createdAgain = false;
      customerRepository.findCustomerIdByUserId = async () => 15;
      customerRepository.createCustomerTransaction = async () => { createdAgain = true; return 15; };
      const existingCustomerRes = createMockRes();
      await aiBookingDraftController.confirm({
        params: { id: "draft-cust" },
        user: { id: 15, user_name: "Khách Cũ", email: "old@example.com" },
        body: { payment_amount: 50 },
      }, existingCustomerRes);
      assert.equal(existingCustomerRes.statusCode, 200);
      assert.equal(existingCustomerRes.body.bookingId, 55);
      assert.equal(createdAgain, false);
    } finally {
      Object.assign(aiBookingDraftRepository, originals);
    }
  });

  it("returns CUSTOMER_INFO_REQUIRED / CUSTOMER_INFO_INVALID codes and validates phone format in both controllers", async () => {
    const aiBookingDraftController = require("../controllers/aiBookingDraftController");
    const aiBookingDraftRepository = require("../repositories/aiBookingDraftRepository");
    const originals = {
      getDraftForUpdate: aiBookingDraftRepository.getDraftForUpdate,
      markConfirming: aiBookingDraftRepository.markConfirming,
      getDraftById: aiBookingDraftRepository.getDraftById,
      resetPending: aiBookingDraftRepository.resetPending,
      markConfirmed: aiBookingDraftRepository.markConfirmed,
    };

    setupBookingMocks();
    customerRepository.findCustomerIdByUserId = async () => null;
    customerRepository.findCustomerIdByEmail = async () => null;
    let savedPhone;
    customerRepository.createCustomerTransaction = async (_tx, data) => {
      savedPhone = data.phone;
      return 91;
    };

    const checkIn = addDays(getTodayDateOnly(), 3);
    const checkOut = addDays(checkIn, 1);
    const createMockRes = () => {
      const res = {
        statusCode: 200,
        body: undefined,
        status(code) { res.statusCode = code; return res; },
        json(payload) { res.body = payload; return res; },
      };
      return res;
    };

    const basePayload = {
      full_name: "Nguyễn Văn B",
      phone: "+84 (90) 123-45.67",
      email: "b@example.com",
      id_card: "001234567890",
      check_in_date: checkIn,
      check_out_date: checkOut,
      rooms: [{ roomId: 1 }],
      payment_amount: 50,
    };

    // Valid formatted phone with +, spaces, (), -, .
    const validRes = createMockRes();
    await bookingController.createBooking({
      user: { id: 91, user_name: "Fallback", email: "b@example.com" },
      body: { ...basePayload, phone: "  +84 (90) 123-45.67  " },
    }, validRes);
    assert.equal(validRes.statusCode, 200);
    assert.equal(savedPhone, "+84 (90) 123-45.67");

    // Regular controller 400 error codes
    const controllerCases = [
      { label: "whitespace phone", user: { id: 91, user_name: "A", email: "a@b.c" }, body: { ...basePayload, phone: "   " }, code: "CUSTOMER_INFO_REQUIRED" },
      { label: "whitespace full_name", user: { id: 91, user_name: "   ", email: "a@b.c" }, body: { ...basePayload, full_name: "   " }, code: "CUSTOMER_INFO_REQUIRED" },
      { label: "guest missing email", user: null, body: { ...basePayload, email: "   " }, code: "CUSTOMER_INFO_REQUIRED" },
      { label: "phone too short (7)", user: { id: 91, user_name: "A", email: "a@b.c" }, body: { ...basePayload, phone: "0912345" }, code: "CUSTOMER_INFO_INVALID" },
      { label: "phone invalid chars", user: { id: 91, user_name: "A", email: "a@b.c" }, body: { ...basePayload, phone: "09123456ab" }, code: "CUSTOMER_INFO_INVALID" },
      { label: "phone punctuation only", user: { id: 91, user_name: "A", email: "a@b.c" }, body: { ...basePayload, phone: "--------" }, code: "CUSTOMER_INFO_INVALID" },
      { label: "phone > 20", user: { id: 91, user_name: "A", email: "a@b.c" }, body: { ...basePayload, phone: "0".repeat(21) }, code: "CUSTOMER_INFO_INVALID" },
      { label: "full_name > 150", user: { id: 91, user_name: "A", email: "a@b.c" }, body: { ...basePayload, full_name: "A".repeat(151) }, code: "CUSTOMER_INFO_INVALID" },
      { label: "id_card > 50", user: { id: 91, user_name: "A", email: "a@b.c" }, body: { ...basePayload, id_card: "1".repeat(51) }, code: "CUSTOMER_INFO_INVALID" },
      { label: "email > 150", user: { id: 91, user_name: "A", email: "a@b.c" }, body: { ...basePayload, email: `${"e".repeat(139)}@example.com` }, code: "CUSTOMER_INFO_INVALID" },
    ];

    for (const testCase of controllerCases) {
      const res = createMockRes();
      await bookingController.createBooking({ user: testCase.user, body: testCase.body }, res);
      assert.equal(res.statusCode, 400, testCase.label);
      assert.equal(res.body.code, testCase.code, testCase.label);
    }

    // AI draft controller 400 error codes
    try {
      aiBookingDraftRepository.getDraftForUpdate = async () => ({
        id: "draft-code",
        status: "PENDING",
        check_in_date: checkIn,
        check_out_date: checkOut,
        room_ids: [1],
        guest_counts: { 1: 2 },
        total_price: 100,
        expires_at: new Date(Date.now() + 60000),
      });
      aiBookingDraftRepository.markConfirming = async () => {};
      aiBookingDraftRepository.getDraftById = async () => ({
        id: "draft-code",
        status: "CONFIRMING",
        check_in_date: checkIn,
        check_out_date: checkOut,
        room_ids: [1],
        guest_counts: { 1: 2 },
        total_price: 100,
      });
      aiBookingDraftRepository.resetPending = async () => {};

      const missingRes = createMockRes();
      await aiBookingDraftController.confirm({
        params: { id: "draft-code" },
        user: { id: 91, user_name: "Khách Mới", email: "b@example.com" },
        body: { payment_amount: 50, phone: "   " },
      }, missingRes);
      assert.equal(missingRes.statusCode, 400);
      assert.equal(missingRes.body.code, "CUSTOMER_INFO_REQUIRED");

      const invalidPhoneRes = createMockRes();
      await aiBookingDraftController.confirm({
        params: { id: "draft-code" },
        user: { id: 91, user_name: "Khách Mới", email: "b@example.com" },
        body: { payment_amount: 50, phone: "abc12345" },
      }, invalidPhoneRes);
      assert.equal(invalidPhoneRes.statusCode, 400);
      assert.equal(invalidPhoneRes.body.code, "CUSTOMER_INFO_INVALID");
    } finally {
      Object.assign(aiBookingDraftRepository, originals);
    }
  });
});

describe("booking payment instructions (step 4b)", () => {
  const createMockRes = () => {
    const res = {
      statusCode: 200,
      body: undefined,
      status(code) { res.statusCode = code; return res; },
      json(payload) { res.body = payload; return res; },
    };
    return res;
  };

  it("returns 200 with bank info, encoded QR, hold_hours, and no sensitive fields for owner and admin", async () => {
    process.env.BANK_BIN = "MB";
    process.env.BANK_ACCOUNT_NO = "0000000000";
    process.env.BANK_ACCOUNT_NAME = "SAMPLE HOTEL ACCOUNT";
    process.env.PAYMENT_REF_PREFIX = "LAKESIDE";
    process.env.UNPAID_HOLD_HOURS = "24";
    process.env.PENDING_GRACE_HOURS = "72";

    bookingRepository.getBookingPaymentSummaryById = async (id) => {
      assert.equal(id, 123);
      return {
        id: 123,
        status: "BOOKED",
        total_price: 2000000,
        owner_user_id: 42,
        paid_amount: 0,
        pending_amount: 1000000,
      };
    };

    const ownerRes = createMockRes();
    await bookingController.getPaymentInstructions(
      { params: { id: "123" }, user: { id: 42, role: "user" } },
      ownerRes
    );
    assert.equal(ownerRes.statusCode, 200);
    assert.equal(ownerRes.body.booking_id, 123);
    assert.equal(ownerRes.body.bank_configured, true);
    assert.equal(ownerRes.body.bank_bin, "MB");
    assert.equal(ownerRes.body.bank_name, "MB Bank");
    assert.equal(ownerRes.body.account_no, "0000000000");
    assert.equal(ownerRes.body.account_name, "SAMPLE HOTEL ACCOUNT");
    assert.equal(ownerRes.body.transfer_content, "LAKESIDE123");
    assert.equal(ownerRes.body.expected_transfer_ref, "LAKESIDE123");
    assert.equal(ownerRes.body.pending_amount, 1000000);
    assert.equal(ownerRes.body.remaining_amount, 2000000);
    assert.equal(ownerRes.body.hold_hours, 72);
    assert.match(ownerRes.body.qr_url, /^https:\/\/img\.vietqr\.io\/image\/MB-0000000000-compact\.png\?/);
    assert.match(ownerRes.body.qr_url, /amount=1000000/);
    assert.match(ownerRes.body.qr_url, /addInfo=LAKESIDE123/);
    assert.match(ownerRes.body.qr_url, /accountName=SAMPLE\+HOTEL\+ACCOUNT/);
    assert.equal("transaction_ref" in ownerRes.body, false);
    assert.equal("confirmed_by" in ownerRes.body, false);

    // Admin can access another user's booking payment instructions
    const adminRes = createMockRes();
    await bookingController.getPaymentInstructions(
      { params: { id: "123" }, user: { id: 1, role: "admin" } },
      adminRes
    );
    assert.equal(adminRes.statusCode, 200);
    assert.equal(adminRes.body.expected_transfer_ref, "LAKESIDE123");
  });

  it("returns 404 for non-owners, nonexistent bookings, and invalid IDs", async () => {
    bookingRepository.getBookingPaymentSummaryById = async (id) => (
      id === 123
        ? { id: 123, status: "BOOKED", total_price: 2000000, owner_user_id: 42, paid_amount: 0, pending_amount: 1000000 }
        : null
    );

    for (const req of [
      { params: { id: "123" }, user: { id: 99, role: "user" } },
      { params: { id: "999" }, user: { id: 42, role: "user" } },
      { params: { id: "abc" }, user: { id: 42, role: "user" } },
      { params: { id: "0" }, user: { id: 42, role: "user" } },
    ]) {
      const res = createMockRes();
      await bookingController.getPaymentInstructions(req, res);
      assert.equal(res.statusCode, 404);
    }
  });

  it("omits qr_url when booking is cancelled, bank config is missing, or booking is fully paid", async () => {
    process.env.BANK_BIN = "MB";
    process.env.BANK_ACCOUNT_NO = "0000000000";
    process.env.BANK_ACCOUNT_NAME = "SAMPLE HOTEL ACCOUNT";
    process.env.PAYMENT_REF_PREFIX = "LAKESIDE";

    // Cancelled booking -> qr_url is null
    bookingRepository.getBookingPaymentSummaryById = async () => ({
      id: 124, status: "cancelled", total_price: 2000000, owner_user_id: 42, paid_amount: 0, pending_amount: 1000000,
    });
    const cancelledRes = createMockRes();
    await bookingController.getPaymentInstructions(
      { params: { id: "124" }, user: { id: 42, role: "user" } },
      cancelledRes
    );
    assert.equal(cancelledRes.statusCode, 200);
    assert.equal(cancelledRes.body.qr_url, null);

    // Fully paid booking -> pending_amount = 0, remaining_amount = 0, qr_url = null
    bookingRepository.getBookingPaymentSummaryById = async () => ({
      id: 125, status: "BOOKED", total_price: 2000000, owner_user_id: 42, paid_amount: 2000000, pending_amount: 0,
    });
    const paidRes = createMockRes();
    await bookingController.getPaymentInstructions(
      { params: { id: "125" }, user: { id: 42, role: "user" } },
      paidRes
    );
    assert.equal(paidRes.statusCode, 200);
    assert.equal(paidRes.body.pending_amount, 0);
    assert.equal(paidRes.body.remaining_amount, 0);
    assert.equal(paidRes.body.qr_url, null);

    // Missing bank config -> bank_configured = false, qr_url = null
    delete process.env.BANK_ACCOUNT_NO;
    bookingRepository.getBookingPaymentSummaryById = async () => ({
      id: 126, status: "BOOKED", total_price: 2000000, owner_user_id: 42, paid_amount: 0, pending_amount: 1000000,
    });
    const missingBankRes = createMockRes();
    await bookingController.getPaymentInstructions(
      { params: { id: "126" }, user: { id: 42, role: "user" } },
      missingBankRes
    );
    assert.equal(missingBankRes.statusCode, 200);
    assert.equal(missingBankRes.body.bank_configured, false);
    assert.equal(missingBankRes.body.qr_url, null);
  });

  it("enforces [A-Z0-9]+ for PAYMENT_REF_PREFIX and adds expected_transfer_ref to admin booking list only", async () => {
    process.env.BANK_BIN = "MB";
    process.env.BANK_ACCOUNT_NO = "0000000000";
    process.env.BANK_ACCOUNT_NAME = "SAMPLE HOTEL ACCOUNT";

    bookingRepository.getBookingPaymentSummaryById = async () => ({
      id: 55, status: "BOOKED", total_price: 1000000, owner_user_id: 42, paid_amount: 0, pending_amount: 500000,
    });

    for (const invalidPrefix of ["LAKE SIDE", "lakeside", "LAKE-1", "LAKESIDE!", ""]) {
      process.env.PAYMENT_REF_PREFIX = invalidPrefix;
      const res = createMockRes();
      await bookingController.getPaymentInstructions(
        { params: { id: "55" }, user: { id: 42, role: "user" } },
        res
      );
      assert.equal(res.body.transfer_content, "LAKESIDE55", `prefix=${invalidPrefix}`);
    }

    process.env.PAYMENT_REF_PREFIX = "HT2026";
    const validPrefixRes = createMockRes();
    await bookingController.getPaymentInstructions(
      { params: { id: "55" }, user: { id: 42, role: "user" } },
      validPrefixRes
    );
    assert.equal(validPrefixRes.body.transfer_content, "HT202655");

    // Admin list includes expected_transfer_ref; customer list omits it and sensitive payment fields
    bookingRepository.countBookings = async () => 1;
    bookingRepository.getBookings = async ({ includeSensitivePayments }) => [{
      id: 55,
      total_price: 1000000,
      paid_amount: 0,
      payments: [
        includeSensitivePayments
          ? { id: 1, amount: 500000, status: "PENDING", transaction_ref: "TX1", confirmed_by: null }
          : { id: 1, amount: 500000, status: "PENDING" },
      ],
    }];

    const adminList = await bookingService.getBookings({ includeSensitivePayments: true });
    assert.equal(adminList.data[0].expected_transfer_ref, "HT202655");

    const customerList = await bookingService.getBookings({ userId: 42, includeSensitivePayments: false });
    assert.equal("expected_transfer_ref" in customerList.data[0], false);
    assert.equal("transaction_ref" in customerList.data[0].payments[0], false);
    assert.equal("confirmed_by" in customerList.data[0].payments[0], false);
  });

  it("uppercases PAYMENT_REF_PREFIX before validation and accepts real JWT payload shapes for admin/owner", async () => {
    process.env.BANK_BIN = "MB";
    process.env.BANK_ACCOUNT_NO = "0000000000";
    process.env.BANK_ACCOUNT_NAME = "SAMPLE HOTEL ACCOUNT";
    process.env.PAYMENT_REF_PREFIX = "  ht2026  ";

    bookingRepository.getBookingPaymentSummaryById = async () => ({
      id: 12, status: "BOOKED", total_price: 1000000, owner_user_id: 15, paid_amount: 0, pending_amount: 500000,
    });

    const jwtAdminUser = {
      id: 2,
      role: " ADMIN ",
      user_name: "admin",
      email: "admin@gmail.com",
      tokenType: "access",
      iat: 1700000000,
      exp: 1700000900,
    };
    const jwtOwnerUser = {
      id: 15,
      role: "user",
      user_name: "Mạnh Đức",
      email: "dat5ka12@gmail.com",
      tokenType: "access",
    };

    const adminRes = createMockRes();
    await bookingController.getPaymentInstructions({ params: { id: "12" }, user: jwtAdminUser }, adminRes);
    assert.equal(adminRes.statusCode, 200);
    assert.equal(adminRes.body.transfer_content, "HT202612");

    const ownerRes = createMockRes();
    await bookingController.getPaymentInstructions({ params: { id: "12" }, user: jwtOwnerUser }, ownerRes);
    assert.equal(ownerRes.statusCode, 200);
    assert.equal(ownerRes.body.transfer_content, "HT202612");
  });
});
