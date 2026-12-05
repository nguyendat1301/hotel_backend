const jwt = require("jsonwebtoken");
const { randomUUID } = require("node:crypto");

const ACCESS_TOKEN_TTL = "15m";
const REFRESH_TOKEN_TTL = "5d";

const createAuthTokens = (user) => {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error("JWT_SECRET is required");
  }

  const claims = {
    id: user.id,
    role: user.role_user,
    user_name: user.user_name,
    email: user.email,
  };

  return {
    accessToken: jwt.sign(
      { ...claims, tokenType: "access" },
      secret,
      { expiresIn: ACCESS_TOKEN_TTL }
    ),
    refreshToken: jwt.sign(
      { ...claims, tokenType: "refresh", jti: randomUUID() },
      secret,
      { expiresIn: REFRESH_TOKEN_TTL }
    ),
  };
};

const verifyTokenType = (token, expectedType) => {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error("JWT_SECRET is required");
  }

  const decoded = jwt.verify(token, secret);
  if (decoded.tokenType !== expectedType) {
    throw new Error("Invalid token type");
  }
  return decoded;
};

module.exports = {
  ACCESS_TOKEN_TTL,
  REFRESH_TOKEN_TTL,
  createAuthTokens,
  verifyTokenType,
};
