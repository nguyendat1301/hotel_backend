const { afterEach, describe, it } = require("node:test");
const assert = require("node:assert/strict");
const db = require("../db");
const repository = require("../repositories/dashboardRepository");

const originalQuery = db.query;

afterEach(() => {
  db.query = originalQuery;
});

describe("dashboard repository", () => {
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
