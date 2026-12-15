const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const csrf = require("../middleware/csrf");

describe("cookie CSRF protection", () => {
  const call = (cookies, header) => {
    let status;
    let body;
    let continued = false;
    const req = { method: "POST", cookies, get: () => header };
    const res = { status(code) { status = code; return this; }, json(value) { body = value; } };
    csrf(req, res, () => { continued = true; });
    return { status, body, continued };
  };

  it("requires matching CSRF cookie and header for cookie sessions", () => {
    assert.equal(call({ token: "session", csrfToken: "abc" }, "abc").continued, true);
    assert.equal(call({ refreshToken: "session", csrfToken: "abc" }, "wrong").status, 403);
    assert.equal(call({ token: "session", csrfToken: "a" }, "longer").status, 403);
    assert.equal(call({}, undefined).continued, true);
  });
});
