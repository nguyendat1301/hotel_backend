require("dotenv").config();

const bcrypt = require("bcryptjs");
const db = require("../db");

const demoAdminEmail = (
  process.env.DEMO_ADMIN_EMAIL || "demo.admin@lakesidehotel.test"
).trim().toLowerCase();
const demoAdminPassword = process.env.DEMO_ADMIN_PASSWORD;
const demoGuestEmail = "demo.guest@lakesidehotel.test";

const roomTypeSeeds = [
  {
    name: "Demo Standard",
    price: 1200000,
    maxGuests: 2,
    description: "Phòng demo tiêu chuẩn, phù hợp cho hai khách.",
    image1: "/image/VIP1.jpg",
    image2: null,
    roomNumbers: ["D-101", "D-102"],
  },
  {
    name: "Demo Deluxe",
    price: 1800000,
    maxGuests: 3,
    description: "Phòng demo Deluxe với không gian rộng rãi.",
    image1: "/image/VIP2.jpg",
    image2: null,
    roomNumbers: ["D-201"],
  },
  {
    name: "Demo Family",
    price: 2400000,
    maxGuests: 4,
    description: "Phòng demo dành cho gia đình.",
    image1: "/image/VIP1.jpg",
    image2: "/image/VIP2.jpg",
    roomNumbers: ["D-301"],
  },
];

const getRoomTypeId = async (connection, seed) => {
  const [rows] = await connection.execute(
    "SELECT id FROM room_types WHERE room_name = ?",
    [seed.name]
  );

  if (rows.length > 0) {
    await connection.execute(
      `UPDATE room_types
       SET price_per_night = ?, max_guests = ?, description = ?, image1 = ?, image2 = ?
       WHERE id = ?`,
      [
        seed.price,
        seed.maxGuests,
        seed.description,
        seed.image1,
        seed.image2,
        rows[0].id,
      ]
    );
    return rows[0].id;
  }

  const [result] = await connection.execute(
    `INSERT INTO room_types
      (room_name, price_per_night, max_guests, description, image1, image2)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      seed.name,
      seed.price,
      seed.maxGuests,
      seed.description,
      seed.image1,
      seed.image2,
    ]
  );
  return result.insertId;
};

const getRoomId = async (connection, roomNumber, roomTypeId) => {
  const [rows] = await connection.execute(
    "SELECT id FROM room WHERE room_number = ?",
    [roomNumber]
  );

  if (rows.length > 0) {
    await connection.execute(
      "UPDATE room SET room_type_id = ?, status = 'available' WHERE id = ?",
      [roomTypeId, rows[0].id]
    );
    return rows[0].id;
  }

  const [result] = await connection.execute(
    "INSERT INTO room (room_number, room_type_id, status) VALUES (?, ?, 'available')",
    [roomNumber, roomTypeId]
  );
  return result.insertId;
};

const createDemoBooking = async (
  connection,
  { customerId, room, checkIn, checkOut, nights, paymentRatio }
) => {
  const subtotal = Number(room.price_per_night) * nights;
  const [bookingResult] = await connection.execute(
    `INSERT INTO bookings
      (customer_id, room_id, check_in_date, check_out_date, total_price, status)
     VALUES (?, ?, ?, ?, ?, 'BOOKED')`,
    [customerId, room.id, checkIn, checkOut, subtotal]
  );
  const bookingId = bookingResult.insertId;

  await connection.execute(
    `INSERT INTO booking_details
      (booking_id, room_id, price_per_night, nights, subtotal, guest_count)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      bookingId,
      room.id,
      room.price_per_night,
      nights,
      subtotal,
      Math.min(2, Number(room.max_guests)),
    ]
  );

  const paymentAmount = Math.round(subtotal * paymentRatio);
  await connection.execute(
    `INSERT INTO payments (booking_id, amount, payment_method, status, paid_at)
     VALUES (?, ?, 'transfer', ?, NOW())`,
    [bookingId, paymentAmount, paymentRatio < 1 ? "PARTIAL_PAID" : "PAID"]
  );
};

const seedDemoData = async () => {
  if (!process.env.DB_NAME || !/_demo$/i.test(process.env.DB_NAME)) {
    throw new Error(
      "Demo seed is restricted to a database whose name ends with _demo (for example, hotel_demo)."
    );
  }
  if (!demoAdminPassword || demoAdminPassword.length < 8) {
    throw new Error(
      "Set DEMO_ADMIN_PASSWORD in the local .env file (minimum 8 characters)."
    );
  }

  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();

    const passwordHash = await bcrypt.hash(demoAdminPassword, 10);
    const [existingAdmins] = await connection.execute(
      "SELECT id FROM users WHERE email = ?",
      [demoAdminEmail]
    );
    if (existingAdmins.length > 0) {
      await connection.execute(
        `UPDATE users
         SET user_name = 'Demo Administrator', password = ?, role_user = 'admin', status_user = 'active'
         WHERE id = ?`,
        [passwordHash, existingAdmins[0].id]
      );
    } else {
      await connection.execute(
        `INSERT INTO users (user_name, email, password, role_user, status_user)
         VALUES ('Demo Administrator', ?, ?, 'admin', 'active')`,
        [demoAdminEmail, passwordHash]
      );
    }

    const roomIdsByType = new Map();
    for (const typeSeed of roomTypeSeeds) {
      const roomTypeId = await getRoomTypeId(connection, typeSeed);
      for (const roomNumber of typeSeed.roomNumbers) {
        const roomId = await getRoomId(connection, roomNumber, roomTypeId);
        if (!roomIdsByType.has(typeSeed.name)) {
          roomIdsByType.set(typeSeed.name, []);
        }
        roomIdsByType.get(typeSeed.name).push(roomId);
      }
    }

    const [existingCustomers] = await connection.execute(
      "SELECT id FROM customers WHERE email = ? ORDER BY id LIMIT 1",
      [demoGuestEmail]
    );
    let customerId;

    if (existingCustomers.length > 0) {
      customerId = existingCustomers[0].id;
      await connection.execute(
        `UPDATE customers
         SET full_name = 'Demo Guest', phone = '0900000000', id_card = 'DEMO-0001', user_id = NULL
         WHERE id = ?`,
        [customerId]
      );
    } else {
      const [customerResult] = await connection.execute(
        `INSERT INTO customers (full_name, phone, id_card, email, user_id)
         VALUES ('Demo Guest', '0900000000', 'DEMO-0001', ?, NULL)`,
        [demoGuestEmail]
      );
      customerId = customerResult.insertId;
    }

    const [demoBookings] = await connection.execute(
      "SELECT id FROM bookings WHERE customer_id = ?",
      [customerId]
    );
    if (demoBookings.length > 0) {
      const bookingIds = demoBookings.map((booking) => booking.id);
      await connection.query("DELETE FROM payments WHERE booking_id IN (?)", [
        bookingIds,
      ]);
      await connection.query(
        "DELETE FROM booking_details WHERE booking_id IN (?)",
        [bookingIds]
      );
      await connection.query("DELETE FROM bookings WHERE id IN (?)", [
        bookingIds,
      ]);
    }

    const [[dates]] = await connection.query(`
      SELECT
        DATE_FORMAT(DATE_ADD(CURDATE(), INTERVAL 14 DAY), '%Y-%m-%d') AS first_check_in,
        DATE_FORMAT(DATE_ADD(CURDATE(), INTERVAL 16 DAY), '%Y-%m-%d') AS first_check_out,
        DATE_FORMAT(DATE_ADD(CURDATE(), INTERVAL 20 DAY), '%Y-%m-%d') AS second_check_in,
        DATE_FORMAT(DATE_ADD(CURDATE(), INTERVAL 23 DAY), '%Y-%m-%d') AS second_check_out
    `);

    const [standardRooms] = await connection.execute(
      `SELECT r.id, rt.price_per_night, rt.max_guests
       FROM room r
       JOIN room_types rt ON rt.id = r.room_type_id
       WHERE r.id = ?`,
      [roomIdsByType.get("Demo Standard")[0]]
    );
    const [deluxeRooms] = await connection.execute(
      `SELECT r.id, rt.price_per_night, rt.max_guests
       FROM room r
       JOIN room_types rt ON rt.id = r.room_type_id
       WHERE r.id = ?`,
      [roomIdsByType.get("Demo Deluxe")[0]]
    );

    await createDemoBooking(connection, {
      customerId,
      room: standardRooms[0],
      checkIn: dates.first_check_in,
      checkOut: dates.first_check_out,
      nights: 2,
      paymentRatio: 0.5,
    });
    await createDemoBooking(connection, {
      customerId,
      room: deluxeRooms[0],
      checkIn: dates.second_check_in,
      checkOut: dates.second_check_out,
      nights: 3,
      paymentRatio: 1,
    });

    await connection.commit();
    console.log("Demo data seeded successfully.");
    console.log(`Admin login: ${demoAdminEmail}`);
    console.log("Use the local DEMO_ADMIN_PASSWORD value to sign in.");
    console.log(`Demo guest: ${demoGuestEmail}`);
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
    await db.end();
  }
};

seedDemoData().catch((error) => {
  console.error("Demo seed failed:", error.message);
  process.exitCode = 1;
});
