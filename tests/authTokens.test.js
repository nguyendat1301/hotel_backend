const { after, before, describe, it } = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const {
  createAuthTokens,
  verifyTokenType,
} = require("../utils/authTokens");

describe("Authentication token lifetimes and purposes", () => {
  const previousSecret = process.env.JWT_SECRET;

  before(() => {
    process.env.JWT_SECRET = "test-only-secret";
  });

  after(() => {
    if (previousSecret === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = previousSecret;
    }
  });

  it("creates a 15-minute access token and a 5-day refresh token", () => {
    const tokens = createAuthTokens({
      id: 42,
      role_user: "user",
      user_name: "Test User",
      email: "test@example.test",
    });
    const access = jwt.decode(tokens.accessToken);
    const refresh = jwt.decode(tokens.refreshToken);

    assert.equal(access.tokenType, "access");
    assert.equal(access.exp - access.iat, 15 * 60);
    assert.equal(refresh.tokenType, "refresh");
    assert.equal(refresh.exp - refresh.iat, 5 * 24 * 60 * 60);
    assert.ok(refresh.jti);
  });

  it("does not accept an access token as a refresh token", () => {
    const { accessToken } = createAuthTokens({
      id: 42,
      role_user: "user",
      user_name: "Test User",
      email: "test@example.test",
    });

    assert.throws(() => verifyTokenType(accessToken, "refresh"), {
      message: "Invalid token type",
    });
  });

  it("only accepts password-reset tokens for password reset", () => {
    const resetToken = jwt.sign(
      { email: "test@example.test", tokenType: "password_reset" },
      process.env.JWT_SECRET,
      { expiresIn: "15m" }
    );

    assert.equal(verifyTokenType(resetToken, "password_reset").email, "test@example.test");
    assert.throws(() => verifyTokenType(resetToken, "access"), {
      message: "Invalid token type",
    });
  });

});
