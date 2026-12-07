const crypto = require('node:crypto');
const db = require('../db');
const roomRepository = require('../repositories/roomRepository');
const aiBookingDraftRepository = require('../repositories/aiBookingDraftRepository');
const bookingService = require('./bookingService');
const { calculateNights, getTodayDateOnly, isValidDateOnly } = require('../utils/dateOnly');

const toPositiveGuestCounts = (roomIds, guestCounts) => {
    const counts = guestCounts && typeof guestCounts === 'object' ? guestCounts : {};
    return roomIds.map((roomId) => ({
        roomId: Number(roomId),
        guestCount: Math.max(1, Number(counts[String(roomId)] || counts[roomId] || 1)),
    }));
};

const createDraft = async ({ user, payload }) => {
    if (!user?.id) throw Object.assign(new Error('Bạn cần đăng nhập'), { statusCode: 401 });

    const checkIn = payload.check_in_date || payload.checkInDate;
    const checkOut = payload.check_out_date || payload.checkOutDate;
    const roomIds = (Array.isArray(payload.room_ids) ? payload.room_ids : [])
        .map(Number)
        .filter((id, index, all) => Number.isInteger(id) && id > 0 && all.indexOf(id) === index);

    if (!isValidDateOnly(checkIn) || !isValidDateOnly(checkOut)) {
        throw Object.assign(new Error('Ngày nhận/trả phòng không hợp lệ'), { statusCode: 400 });
    }
    if (checkIn < getTodayDateOnly() || checkIn >= checkOut) {
        throw Object.assign(new Error('Khoảng ngày lưu trú không hợp lệ'), { statusCode: 400 });
    }
    if (roomIds.length === 0) {
        throw Object.assign(new Error('Vui lòng chọn ít nhất một phòng'), { statusCode: 400 });
    }

    const available = await roomRepository.getAvailableRooms({
        checkIn,
        checkOut,
        roomTypeId: null,
    });
    const availableById = new Map(available.map((room) => [Number(room.id), room]));
    if (roomIds.some((roomId) => !availableById.has(roomId))) {
        throw Object.assign(new Error('Một hoặc nhiều phòng không còn trống'), { statusCode: 409 });
    }

    const nights = calculateNights(checkIn, checkOut);
    const guestCounts = payload.guest_counts || {};
    const requestedRooms = toPositiveGuestCounts(roomIds, guestCounts);
    let totalPrice = 0;

    for (const requested of requestedRooms) {
        const room = availableById.get(requested.roomId);
        if (requested.guestCount > Number(room.max_guests || 2)) {
            throw Object.assign(
                new Error(`Phòng ${room.room_number} chỉ chứa tối đa ${room.max_guests} khách`),
                { statusCode: 400 }
            );
        }
        totalPrice += Number(room.price_per_night) * nights;
    }

    const id = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    await aiBookingDraftRepository.createDraft({
        id,
        userId: user.id,
        checkInDate: checkIn,
        checkOutDate: checkOut,
        roomIds,
        guestCounts: Object.fromEntries(requestedRooms.map(({ roomId, guestCount }) => [roomId, guestCount])),
        totalPrice,
        expiresAt,
    });

    return aiBookingDraftRepository.getDraftById({ id, userId: user.id });
};

const getDraft = async ({ id, user }) => {
    const draft = await aiBookingDraftRepository.getDraftById({ id, userId: user?.id });
    if (!draft) return { notFound: true };
    if (draft.status === 'PENDING' && new Date(draft.expires_at).getTime() < Date.now()) {
        draft.status = 'EXPIRED';
    }
    return { draft };
};

const validateDraftPaymentAmount = (paymentAmount, totalPrice) => {
    const amount = Number(paymentAmount);
    const total = Number(totalPrice);
    return Number.isFinite(amount) && amount > 0 && amount <= total;
};

const confirmDraft = async ({ id, user, payload }) => {
    if (!user?.id) throw Object.assign(new Error('Bạn cần đăng nhập'), { statusCode: 401 });

    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();
        const draft = await aiBookingDraftRepository.getDraftForUpdate(connection, { id, userId: user.id });
        if (!draft) {
            await connection.rollback();
            return { notFound: true };
        }
        if (draft.status === 'CONFIRMED') {
            await connection.commit();
            return { confirmed: true, bookingId: draft.booking_id };
        }
        if (draft.status !== 'PENDING') {
            await connection.rollback();
            return { unavailable: true, status: draft.status };
        }
        if (new Date(draft.expires_at).getTime() < Date.now()) {
            await connection.rollback();
            return { unavailable: true, status: 'EXPIRED' };
        }
        if (!validateDraftPaymentAmount(payload.payment_amount, draft.total_price)) {
            await connection.rollback();
            throw Object.assign(
                new Error('Vui lòng chọn thanh toán cọc hoặc thanh toán toàn bộ'),
                { statusCode: 400 }
            );
        }
        await aiBookingDraftRepository.markConfirming(connection, { id });
        await connection.commit();
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }

    const draft = await aiBookingDraftRepository.getDraftById({ id, userId: user.id });
    const rooms = draft.room_ids.map((roomId) => ({
        roomId,
        guestCount: Number(draft.guest_counts[String(roomId)] || 1),
    }));
    let result;
    try {
        result = await bookingService.createBooking({
            user,
            payload: {
                full_name: payload.full_name,
                phone: payload.phone,
                email: payload.email,
                id_card: payload.id_card,
                check_in_date: draft.check_in_date,
                check_out_date: draft.check_out_date,
                rooms,
                payment_amount: Number(payload.payment_amount),
                payment_method: 'transfer',
            },
        });
    } catch (error) {
        await aiBookingDraftRepository.resetPending({ id });
        throw error;
    }

    const confirmConnection = await db.getConnection();
    try {
        await confirmConnection.beginTransaction();
        const lockedDraft = await aiBookingDraftRepository.getDraftForUpdate(confirmConnection, { id, userId: user.id });
        if (lockedDraft.status === 'CONFIRMED') {
            await confirmConnection.rollback();
            return { confirmed: true, bookingId: lockedDraft.booking_id };
        }
        await aiBookingDraftRepository.markConfirmed(confirmConnection, { id, bookingId: result.bookingId });
        await confirmConnection.commit();
    } catch (error) {
        await confirmConnection.rollback();
        throw error;
    } finally {
        confirmConnection.release();
    }

    return { confirmed: true, bookingId: result.bookingId };
};

const cancelDraft = async ({ id, user }) => ({
    cancelled: await aiBookingDraftRepository.cancelDraft({ id, userId: user.id }),
});

module.exports = {
    createDraft,
    getDraft,
    confirmDraft,
    cancelDraft,
    validateDraftPaymentAmount,
};
