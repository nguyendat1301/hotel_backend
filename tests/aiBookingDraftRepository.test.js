const { afterEach, describe, it } = require("node:test");
const assert = require("node:assert/strict");
const db = require("../db");
const repository = require("../repositories/aiBookingDraftRepository");

const originalQuery = db.query;

afterEach(() => {
  db.query = originalQuery;
});

describe("AI booking draft repository", () => {
  it("locks the user row in the users table declared by the schema", async () => {
    let query;
    const connection = {
      query: async (sql, params) => {
        query = { sql, params };
        return [[], []];
      },
    };

    await repository.lockUserForDraft(connection, 7);

    assert.match(query.sql, /SELECT id FROM users WHERE id = \? FOR UPDATE/);
    assert.deepEqual(query.params, [7]);
  });

  it("reads stay dates as date-only strings", async () => {
    let query;
    db.query = async (sql, params) => {
      query = { sql, params };
      return [[{
        check_in_date: "2026-12-10",
        check_out_date: "2026-12-12",
        room_ids: "[1]",
        guest_counts: "{\"1\":2}",
      }], []];
    };

    const draft = await repository.getDraftById({ id: "draft-id", userId: 7 });

    assert.match(query.sql, /DATE_FORMAT\(check_in_date, '%Y-%m-%d'\) AS check_in_date/);
    assert.match(query.sql, /DATE_FORMAT\(check_out_date, '%Y-%m-%d'\) AS check_out_date/);
    assert.deepEqual(query.params, ["draft-id", 7]);
    assert.equal(draft.check_in_date, "2026-12-10");
    assert.equal(draft.check_out_date, "2026-12-12");
  });
});
