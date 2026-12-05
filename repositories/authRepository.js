const db = require("../db");
const crypto = require("node:crypto");
const hashToken = (token) => crypto.createHash("sha256").update(token).digest("hex");

const getUserByEmail = async (email) => {
  const [rows] = await db.execute("SELECT * FROM users WHERE email = ?", [email]);
  return rows[0] || null;
};

const createUser = async ({ user_name, email, password, role_user }) => {
  await db.execute(
    "INSERT INTO users (user_name, email, password, role_user) VALUES (?, ?, ?, ?)",
    [user_name, email, password, role_user]
  );
};

const updatePassword = async (email, newPassword) => {
  await db.execute("UPDATE users SET password = ? WHERE email = ?", [newPassword, email]);
};

const getUserById = async (id) => {
  const [rows] = await db.execute("SELECT id, user_name, email, role_user, status_user FROM users WHERE id = ?", [id]);
  return rows[0] || null;
};

const storeRefreshToken = async (userId, token, expiresAt) => {
  await db.execute("INSERT INTO auth_refresh_tokens (token_hash, user_id, expires_at) VALUES (?, ?, ?)", [hashToken(token), userId, expiresAt]);
};

const rotateRefreshToken = async (userId, oldToken, newToken, expiresAt) => {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const [result] = await connection.execute("DELETE FROM auth_refresh_tokens WHERE token_hash = ? AND user_id = ? AND expires_at > CURRENT_TIMESTAMP", [hashToken(oldToken), userId]);
    if (!result.affectedRows) { await connection.rollback(); return false; }
    await connection.execute("INSERT INTO auth_refresh_tokens (token_hash, user_id, expires_at) VALUES (?, ?, ?)", [hashToken(newToken), userId, expiresAt]);
    await connection.commit();
    return true;
  } catch (error) { await connection.rollback(); throw error; }
  finally { connection.release(); }
};

const revokeRefreshToken = async (token) => db.execute("DELETE FROM auth_refresh_tokens WHERE token_hash = ?", [hashToken(token)]);
const hasRefreshToken = async (userId, token) => {
  const [rows] = await db.execute("SELECT 1 FROM auth_refresh_tokens WHERE token_hash = ? AND user_id = ? AND expires_at > CURRENT_TIMESTAMP", [hashToken(token), userId]);
  return rows.length > 0;
};

const updateProfile = async (id, { user_name, email }) => {
  await db.execute("UPDATE users SET user_name = ?, email = ? WHERE id = ?", [user_name, email, id]);
};

module.exports = {
  getUserByEmail,
  createUser,
  updatePassword,
  getUserById,
  storeRefreshToken,
  rotateRefreshToken,
  revokeRefreshToken,
  hasRefreshToken,
  updateProfile,
};
