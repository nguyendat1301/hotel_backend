const { afterEach, describe, it } = require("node:test");
const assert = require("node:assert/strict");
const db = require("../db");
const roomRepository = require("../repositories/roomRepository");
const bookingRepository = require("../repositories/bookingRepository");
const draftRepository = require("../repositories/aiBookingDraftRepository");
const bookingService = require("../services/bookingService");
const { MAX_ROOMS_PER_DRAFT, createDraft, getDraft, confirmDraft } = require("../services/aiBookingDraftService");
const { addDays } = require("../utils/dateExtractor");
const { getTodayDateOnly } = require("../utils/dateOnly");

const originals = {
  getConnection: db.getConnection,
  getRoomsWithDetailsByIds: roomRepository.getRoomsWithDetailsByIds,
  hasBookingConflict: bookingRepository.hasBookingConflict,
  createDraft: draftRepository.createDraft,
  getDraftById: draftRepository.getDraftById,
  getDraftForUpdate: draftRepository.getDraftForUpdate,
  updateDraftTotal: draftRepository.updateDraftTotal,
  lockUserForDraft: draftRepository.lockUserForDraft,
  cancelPendingDraftsByUser: draftRepository.cancelPendingDraftsByUser,
  createBooking: bookingService.createBooking,
};

afterEach(() => {
  Object.assign(db, { getConnection: originals.getConnection });
  Object.assign(roomRepository, { getRoomsWithDetailsByIds: originals.getRoomsWithDetailsByIds });
  Object.assign(bookingRepository, { hasBookingConflict: originals.hasBookingConflict });
  Object.assign(draftRepository, {
    createDraft: originals.createDraft,
    getDraftById: originals.getDraftById,
    getDraftForUpdate: originals.getDraftForUpdate,
    updateDraftTotal: originals.updateDraftTotal,
    lockUserForDraft: originals.lockUserForDraft,
    cancelPendingDraftsByUser: originals.cancelPendingDraftsByUser,
  });
  Object.assign(bookingService, { createBooking: originals.createBooking });
});

describe("AI booking draft holds", () => {
  it("counts unexpired pending and confirming drafts as room conflicts", async () => {
    const queries = [];
    const connection = {
      query: async (sql, params) => {
        queries.push({ sql, params });
        return [[], []];
      },
    };

    await originals.hasBookingConflict(connection, {
      roomIds: [8],
      checkInDate: "2027-01-10",
      checkOutDate: "2027-01-12",
      excludeDraftId: "draft-1",
    });

    assert.match(queries[1].sql, /d\.status IN \('PENDING', 'CONFIRMING'\)/);
    assert.match(queries[1].sql, /d\.expires_at > NOW\(\)/);
    assert.match(queries[1].sql, /JSON_CONTAINS/);
    assert.match(queries[1].sql, /d\.id <> \?/);
    assert.deepEqual(queries[1].params, [[8], "2027-01-12", "2027-01-10", "draft-1"]);
  });

  it("serializes concurrent draft requests for the same room and stay", async () => {
    const checkIn = addDays(getTodayDateOnly(), 10);
    const checkOut = addDays(checkIn, 2);
    const storedDrafts = [];
    let roomLockTail = Promise.resolve();

    db.getConnection = async () => {
      let releaseRoomLock;
      return {
        beginTransaction: async () => {},
        commit: async () => releaseRoomLock?.(),
        rollback: async () => releaseRoomLock?.(),
        release: () => {},
        acquireRoomLock: async () => {
          const previous = roomLockTail;
          roomLockTail = new Promise((resolve) => {
            releaseRoomLock = resolve;
          });
          await previous;
        },
      };
    };
    roomRepository.getRoomsWithDetailsByIds = async (connection) => {
      await connection.acquireRoomLock();
      return [{
        id: 8,
        room_number: "A-08",
        room_name: "Deluxe",
        price_per_night: 1500000,
        max_guests: 2,
        status: "available",
      }];
    };
    bookingRepository.hasBookingConflict = async (_connection, query) => (
      storedDrafts.some((draft) => (
        draft.roomIds.includes(8)
        && draft.checkInDate < query.checkOutDate
        && draft.checkOutDate > query.checkInDate
      )) ? { room_id: 8 } : null
    );
    draftRepository.lockUserForDraft = async () => {};
    draftRepository.cancelPendingDraftsByUser = async () => 0;
    draftRepository.createDraft = async (draft) => {
      storedDrafts.push(draft);
    };
    draftRepository.getDraftById = async ({ id }) => ({
      id,
      check_in_date: checkIn,
      check_out_date: checkOut,
      total_price: 3000000,
      status: "PENDING",
    });

    const requests = await Promise.allSettled([
      createDraft({
        user: { id: 42 },
        payload: { check_in_date: checkIn, check_out_date: checkOut, room_ids: [8] },
      }),
      createDraft({
        user: { id: 43 },
        payload: { check_in_date: checkIn, check_out_date: checkOut, room_ids: [8] },
      }),
    ]);

    assert.equal(requests.filter((result) => result.status === "fulfilled").length, 1);
    assert.equal(requests.filter((result) => result.status === "rejected").length, 1);
    assert.equal(requests.find((result) => result.status === "rejected").reason.statusCode, 409);
    assert.equal(storedDrafts.length, 1);
    const draft = requests.find((result) => result.status === "fulfilled").value;
    assert.equal("user_id" in draft, false);
    assert.equal(draft.deposit_amount, 1500000);
    assert.equal(draft.total_amount, 3000000);
  });

  it("does not return the owning user ID when reading a draft", async () => {
    draftRepository.getDraftById = async () => ({
      id: "draft-1",
      user_id: 42,
      status: "PENDING",
      expires_at: new Date(Date.now() + 60000),
    });

    const result = await getDraft({ id: "draft-1", user: { id: 42 } });

    assert.equal("user_id" in result.draft, false);
  });

  it("rolls back cancellation of an older pending draft if creating its replacement fails", async () => {
    const checkIn = addDays(getTodayDateOnly(), 10);
    const checkOut = addDays(checkIn, 2);
    let oldDraftStatus = "PENDING";
    let statusAtTransactionStart;
    db.getConnection = async () => ({
      beginTransaction: async () => { statusAtTransactionStart = oldDraftStatus; },
      commit: async () => {},
      rollback: async () => { oldDraftStatus = statusAtTransactionStart; },
      release: () => {},
    });
    draftRepository.lockUserForDraft = async () => {};
    draftRepository.cancelPendingDraftsByUser = async () => { oldDraftStatus = "CANCELLED"; };
    roomRepository.getRoomsWithDetailsByIds = async () => { throw new Error("room lookup failed"); };

    await assert.rejects(createDraft({
      user: { id: 42 },
      payload: { check_in_date: checkIn, check_out_date: checkOut, room_ids: [8] },
    }), /room lookup failed/);
    assert.equal(oldDraftStatus, "PENDING");
  });

  it("recalculates the draft total before confirmation when room prices changed", async () => {
    const checkIn = addDays(getTodayDateOnly(), 10);
    const checkOut = addDays(checkIn, 2);
    let updatedTotal;
    db.getConnection = async () => ({
      beginTransaction: async () => {},
      commit: async () => {},
      rollback: async () => {},
      release: () => {},
    });
    draftRepository.getDraftForUpdate = async () => ({
      id: "draft-1",
      status: "PENDING",
      check_in_date: checkIn,
      check_out_date: checkOut,
      room_ids: [8],
      guest_counts: { 8: 2 },
      total_price: 200,
      expires_at: new Date(Date.now() + 60000),
    });
    roomRepository.getRoomsWithDetailsByIds = async () => [{ id: 8, price_per_night: 150 }];
    draftRepository.updateDraftTotal = async (_connection, data) => {
      updatedTotal = data.totalPrice;
    };

    const result = await confirmDraft({
      id: "draft-1",
      user: { id: 42 },
      payload: { payment_amount: 150 },
    });

    assert.deepEqual(result, {
      priceChanged: true,
      totalPrice: 300,
      depositAmount: 150,
      totalAmount: 300,
    });
    assert.equal(updatedTotal, 300);
  });

  it("returns the existing booking for repeated confirmations", async () => {
    db.getConnection = async () => ({
      beginTransaction: async () => {},
      commit: async () => {},
      rollback: async () => {},
      release: () => {},
    });
    draftRepository.getDraftForUpdate = async () => ({
      status: "CONFIRMED",
      booking_id: 77,
    });
    bookingService.createBooking = async () => {
      throw new Error("A confirmed draft must not create another booking.");
    };

    const first = await confirmDraft({ id: "draft-1", user: { id: 42 }, payload: {} });
    const second = await confirmDraft({ id: "draft-1", user: { id: 42 }, payload: {} });

    assert.deepEqual(first, { confirmed: true, bookingId: 77 });
    assert.deepEqual(second, first);
  });

  it("serializes two concurrent drafts for the same user and cancels only PENDING drafts", async () => {
    const checkIn = addDays(getTodayDateOnly(), 10);
    const checkOut = addDays(checkIn, 2);
    const drafts = [{
      id: "old-confirming",
      userId: 99,
      status: "CONFIRMING",
      roomIds: [7],
    }];
    let userLockTail = Promise.resolve();

    db.getConnection = async () => {
      let releaseUserLock;
      return {
        beginTransaction: async () => {},
        commit: async () => releaseUserLock?.(),
        rollback: async () => releaseUserLock?.(),
        release: () => {},
        acquireUserLock: async () => {
          const previous = userLockTail;
          userLockTail = new Promise((resolve) => {
            releaseUserLock = resolve;
          });
          await previous;
        },
      };
    };
    draftRepository.lockUserForDraft = async (connection) => {
      await connection.acquireUserLock();
    };
    draftRepository.cancelPendingDraftsByUser = async (_connection, userId) => {
      for (const draft of drafts) {
        if (draft.userId === userId && draft.status === "PENDING") {
          draft.status = "CANCELLED";
        }
      }
      return 1;
    };
    roomRepository.getRoomsWithDetailsByIds = async (_conn, roomIds) => roomIds.map((id) => ({
      id,
      room_number: `R-${id}`,
      room_name: "Deluxe",
      price_per_night: 1000000,
      max_guests: 2,
      status: "available",
    }));
    bookingRepository.hasBookingConflict = async () => null;
    draftRepository.createDraft = async (draft) => {
      drafts.push({ ...draft, status: "PENDING" });
    };

    await Promise.all([
      createDraft({ user: { id: 99 }, payload: { check_in_date: checkIn, check_out_date: checkOut, room_ids: [8] } }),
      createDraft({ user: { id: 99 }, payload: { check_in_date: checkIn, check_out_date: checkOut, room_ids: [9] } }),
    ]);

    const pending = drafts.filter((d) => d.userId === 99 && d.status === "PENDING");
    const confirming = drafts.filter((d) => d.userId === 99 && d.status === "CONFIRMING");
    assert.equal(pending.length, 1);
    assert.equal(confirming.length, 1);
  });

  it("rejects drafts exceeding MAX_ROOMS_PER_DRAFT", async () => {
    const checkIn = addDays(getTodayDateOnly(), 10);
    const checkOut = addDays(checkIn, 2);
    const roomIds = Array.from({ length: MAX_ROOMS_PER_DRAFT + 1 }, (_, i) => i + 1);
    await assert.rejects(
      () => createDraft({ user: { id: 99 }, payload: { check_in_date: checkIn, check_out_date: checkOut, room_ids: roomIds } }),
      (error) => error.statusCode === 400
    );
  });
});
