const db = require("../db");

const countRooms = async (whereClause, whereParams) => {
  const [[{ total }]] = await db.query(
    `SELECT COUNT(*) as total FROM room r ${whereClause}`,
    whereParams
  );
  return total;
};

const getRooms = async ({ whereClause, whereParams, limit, offset }) => {
  const [rows] = await db.query(
    `
      SELECT r.*, rt.room_name, rt.price_per_night
      FROM room r
      LEFT JOIN room_types rt ON r.room_type_id = rt.id
      ${whereClause}
      ORDER BY r.id DESC
      LIMIT ? OFFSET ?
    `,
    [...whereParams, limit, offset]
  );
  return rows;
};

const getRoomById = async (id) => {
  const [rows] = await db.query("SELECT * FROM room WHERE id = ?", [id]);
  return rows[0] || null;
};

const createRoom = async ({ room_number, room_type_id, status }) => {
  await db.query(
    `INSERT INTO room (room_number, room_type_id, status)
     VALUES (?, ?, ?)`,
    [room_number, room_type_id, status]
  );
};

const updateRoom = async ({ id, room_number, room_type_id, status }) => {
  await db.query(
    `UPDATE room
     SET room_number=?, room_type_id=?, status=?
     WHERE id=?`,
    [room_number, room_type_id, status, id]
  );
};

const getAvailableRooms = async ({ checkIn, checkOut, roomTypeId, excludeUserId }) => {
  let query = `
    SELECT 
      r.*,
      rt.room_name,
      rt.price_per_night,
      rt.max_guests,
      rt.description,
      rt.image1,
      rt.image2
    FROM room r
    JOIN room_types rt ON r.room_type_id = rt.id
    WHERE LOWER(COALESCE(r.status, 'available')) != 'maintenance'
      AND NOT EXISTS (
        SELECT 1 FROM booking_details bd
        JOIN bookings b ON bd.booking_id = b.id
        WHERE bd.room_id = r.id
          AND LOWER(b.status) IN ('booked', 'checked_in')
          AND b.check_in_date < ?
          AND b.check_out_date > ?
      )
      AND NOT EXISTS (
        SELECT 1 FROM bookings b
        WHERE b.room_id = r.id
          AND LOWER(b.status) IN ('booked', 'checked_in')
          AND b.check_in_date < ?
          AND b.check_out_date > ?
      )
      AND NOT EXISTS (
        SELECT 1 FROM ai_booking_drafts d
        WHERE d.status IN ('PENDING', 'CONFIRMING')
          AND d.expires_at > NOW()
          AND d.check_in_date < ?
          AND d.check_out_date > ?
          ${excludeUserId ? "AND NOT (d.user_id = ? AND d.status = 'PENDING')" : ""}
          AND JSON_CONTAINS(d.room_ids, CAST(r.id AS JSON))
      )
  `;

  const params = [checkOut, checkIn, checkOut, checkIn, checkOut, checkIn];
  if (excludeUserId) params.push(excludeUserId);

  if (roomTypeId) {
    query += ` AND r.room_type_id = ? `;
    params.push(roomTypeId);
  }

  query += ` ORDER BY r.room_number ASC`;

  const [rooms] = await db.query(query, params);
  return rooms;
};

const getRoomsWithDetailsByIds = async (connection, roomIds) => {
  if (!roomIds || roomIds.length === 0) return [];
  const [rows] = await connection.query(
    `SELECT 
       r.*,
       rt.room_name,
       rt.price_per_night,
       rt.max_guests,
       rt.description,
       rt.image1
     FROM room r
     JOIN room_types rt ON r.room_type_id = rt.id
     WHERE r.id IN (?)
     ORDER BY r.id
     FOR UPDATE`,
    [roomIds]
  );
  return rows;
};

const deleteRoom = async (id) => {
  await db.query("DELETE FROM room WHERE id=?", [id]);
};

const updateRoomStatusByBookingId = async (connection, { bookingId, roomStatus }) => {
  await connection.query(
    `UPDATE room SET status = ?
     WHERE LOWER(COALESCE(status, '')) <> 'maintenance'
       AND id IN (
       SELECT room_id FROM booking_details WHERE booking_id = ?
       UNION
       SELECT room_id FROM bookings WHERE id = ? AND room_id IS NOT NULL
     )`,
    [roomStatus, bookingId, bookingId]
  );
};

module.exports = {
  countRooms,
  getRooms,
  getRoomById,
  createRoom,
  updateRoom,
  deleteRoom,
  getAvailableRooms,
  getRoomsWithDetailsByIds,
  updateRoomStatusByBookingId,
};

