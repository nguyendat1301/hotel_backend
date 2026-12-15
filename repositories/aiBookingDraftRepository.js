const db = require('../db');

const createDraft = async ({ connection = db, id, userId, checkInDate, checkOutDate, roomIds, guestCounts, totalPrice, expiresAt }) => {
    await connection.query(
        `INSERT INTO ai_booking_drafts
         (id, user_id, check_in_date, check_out_date, room_ids, guest_counts, total_price, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, userId, checkInDate, checkOutDate, JSON.stringify(roomIds), JSON.stringify(guestCounts), totalPrice, expiresAt]
    );
};

const getDraftForUpdate = async (connection, { id, userId }) => {
    const [[draft]] = await connection.query(
        `SELECT * FROM ai_booking_drafts
         WHERE id = ? AND user_id = ? FOR UPDATE`,
        [id, userId]
    );
    if (!draft) return null;
    return {
        ...draft,
        room_ids: typeof draft.room_ids === 'string' ? JSON.parse(draft.room_ids) : draft.room_ids,
        guest_counts: typeof draft.guest_counts === 'string' ? JSON.parse(draft.guest_counts) : draft.guest_counts,
    };
};

const getDraftById = async ({ id, userId }) => {
    const [rows] = await db.query(
        `SELECT *,
                DATE_FORMAT(check_in_date, '%Y-%m-%d') AS check_in_date,
                DATE_FORMAT(check_out_date, '%Y-%m-%d') AS check_out_date
         FROM ai_booking_drafts WHERE id = ? AND user_id = ?`,
        [id, userId]
    );
    if (!rows[0]) return null;
    return {
        ...rows[0],
        room_ids: typeof rows[0].room_ids === 'string' ? JSON.parse(rows[0].room_ids) : rows[0].room_ids,
        guest_counts: typeof rows[0].guest_counts === 'string' ? JSON.parse(rows[0].guest_counts) : rows[0].guest_counts,
    };
};

const markConfirmed = async (connection, { id, bookingId }) => {
    await connection.query(
        `UPDATE ai_booking_drafts SET status = 'CONFIRMED', booking_id = ? WHERE id = ?`,
        [bookingId, id]
    );
};

const markConfirming = async (connection, { id }) => {
    await connection.query(
        `UPDATE ai_booking_drafts SET status = 'CONFIRMING' WHERE id = ?`,
        [id]
    );
};

const updateDraftTotal = async (connection, { id, totalPrice }) => {
    await connection.query(
        `UPDATE ai_booking_drafts SET total_price = ? WHERE id = ?`,
        [totalPrice, id]
    );
};

const expireDraft = async ({ id, userId }) => {
    await db.query(
        `UPDATE ai_booking_drafts SET status = 'EXPIRED'
         WHERE id = ? AND user_id = ? AND status IN ('PENDING', 'CONFIRMING') AND expires_at <= NOW()`,
        [id, userId]
    );
};

const resetPending = async ({ id, totalPrice }) => {
    if (totalPrice !== undefined) {
        await db.query(
            `UPDATE ai_booking_drafts
             SET status = 'PENDING', total_price = ?
             WHERE id = ? AND status = 'CONFIRMING'`,
            [totalPrice, id]
        );
        return;
    }
    await db.query(
        `UPDATE ai_booking_drafts SET status = 'PENDING'
         WHERE id = ? AND status = 'CONFIRMING'`,
        [id]
    );
};

const lockUserForDraft = async (connection, userId) => {
    await connection.query(
        `SELECT id FROM users WHERE id = ? FOR UPDATE`,
        [userId]
    );
};

const cancelPendingDraftsByUser = async (connection, userId) => {
    const [result] = await connection.query(
        `UPDATE ai_booking_drafts SET status = 'CANCELLED'
         WHERE user_id = ? AND status = 'PENDING'`,
        [userId]
    );
    return result.affectedRows;
};

const cancelDraft = async ({ id, userId }) => {
    const [result] = await db.query(
        `UPDATE ai_booking_drafts SET status = 'CANCELLED'
         WHERE id = ? AND user_id = ? AND status = 'PENDING'`,
        [id, userId]
    );
    return result.affectedRows > 0;
};

module.exports = {
    createDraft,
    getDraftForUpdate,
    getDraftById,
    markConfirmed,
    markConfirming,
    updateDraftTotal,
    expireDraft,
    resetPending,
    lockUserForDraft,
    cancelPendingDraftsByUser,
    cancelDraft,
};
