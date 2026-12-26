const crypto = require('node:crypto');
const db = require('../db');
const roomRepository = require('../repositories/roomRepository');
const bookingRepository = require('../repositories/bookingRepository');
const aiBookingDraftRepository = require('../repositories/aiBookingDraftRepository');
const bookingService = require('./bookingService');
const { calculateNights, getTodayDateOnly, isValidDateOnly } = require('../utils/dateOnly');
const { getPaymentAmounts, resolvePaymentAmount } = require('../utils/paymentAmounts');
const { HOTEL_KNOWLEDGE_CHUNKS } = require('../data/hotel_knowledge');

const MAX_ROOMS_PER_DRAFT = 5;

const cancellationPolicy = HOTEL_KNOWLEDGE_CHUNKS
    .find((chunk) => chunk.chunk_id === 'policy-cancellation')?.content || '';

const toPositiveGuestCounts = (roomIds, guestCounts) => {
    const counts = guestCounts && typeof guestCounts === 'object' ? guestCounts : {};
    return roomIds.map((roomId) => ({
        roomId: Number(roomId),
        guestCount: Number(counts[String(roomId)] ?? counts[roomId] ?? 1),
    }));
};

const createDraft = async ({ user, payload }) => {
    if (!user?.id) throw Object.assign(new Error('Bạn cần đăng nhập'), { statusCode: 401 });

    const checkIn = payload.check_in_date || payload.checkInDate;
    const checkOut = payload.check_out_date || payload.checkOutDate;
    const rawRoomIds = Array.isArray(payload.room_ids) ? payload.room_ids : [];
    const roomIds = rawRoomIds.map(Number);

    if (!isValidDateOnly(checkIn) || !isValidDateOnly(checkOut)) {
        throw Object.assign(new Error('Ngày nhận/trả phòng không hợp lệ'), { statusCode: 400 });
    }
    if (checkIn < getTodayDateOnly() || checkIn >= checkOut || calculateNights(checkIn, checkOut) > 30) {
        throw Object.assign(new Error('Khoảng ngày lưu trú không hợp lệ'), { statusCode: 400 });
    }
    if (roomIds.length === 0) {
        throw Object.assign(new Error('Vui lòng chọn ít nhất một phòng'), { statusCode: 400 });
    }
    if (roomIds.length > MAX_ROOMS_PER_DRAFT) {
        throw Object.assign(new Error(`Tối đa ${MAX_ROOMS_PER_DRAFT} phòng mỗi draft`), { statusCode: 400 });
    }
    if (roomIds.some((id) => !Number.isInteger(id) || id < 1) || new Set(roomIds).size !== roomIds.length) {
        throw Object.assign(new Error('Danh sách phòng không hợp lệ'), { statusCode: 400 });
    }

    const nights = calculateNights(checkIn, checkOut);
    const guestCounts = payload.guest_counts || {};
    const requestedRooms = toPositiveGuestCounts(roomIds, guestCounts);
    const id = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();
        await aiBookingDraftRepository.lockUserForDraft(connection, user.id);
        await aiBookingDraftRepository.cancelPendingDraftsByUser(connection, user.id);
        const rooms = await roomRepository.getRoomsWithDetailsByIds(connection, roomIds);
        if (rooms.length !== roomIds.length) {
            throw Object.assign(new Error('Một hoặc nhiều phòng không tồn tại'), { statusCode: 409 });
        }

        const roomsById = new Map(rooms.map((room) => [Number(room.id), room]));
        for (const { roomId, guestCount } of requestedRooms) {
            const room = roomsById.get(roomId);
            if (!Number.isInteger(guestCount) || guestCount < 1) {
                throw Object.assign(new Error('Số khách trong phòng không hợp lệ'), { statusCode: 400 });
            }
            if (room.status?.toLowerCase() === 'maintenance') {
                throw Object.assign(new Error(`Phòng ${room.room_number} đang bảo trì`), { statusCode: 409 });
            }
            if (guestCount > Number(room.max_guests || 2)) {
                throw Object.assign(
                    new Error(`Phòng ${room.room_number} chỉ chứa tối đa ${room.max_guests} khách`),
                    { statusCode: 400 }
                );
            }
        }

        const conflict = await bookingRepository.hasBookingConflict(connection, {
            roomIds,
            checkInDate: checkIn,
            checkOutDate: checkOut,
        });
        if (conflict) {
            throw Object.assign(new Error('Một hoặc nhiều phòng không còn trống'), { statusCode: 409 });
        }

        const totalPrice = Number(requestedRooms.reduce(
            (total, { roomId }) => total + Number(roomsById.get(roomId).price_per_night) * nights,
            0
        ).toFixed(2));
        const paymentAmounts = getPaymentAmounts(totalPrice);
        await aiBookingDraftRepository.createDraft({
            connection,
            id,
            userId: user.id,
            checkInDate: checkIn,
            checkOutDate: checkOut,
            roomIds,
            guestCounts: Object.fromEntries(requestedRooms.map(({ roomId, guestCount }) => [roomId, guestCount])),
            totalPrice,
            expiresAt,
        });
        await connection.commit();

        return {
            id,
            check_in_date: checkIn,
            check_out_date: checkOut,
            room_ids: roomIds,
            guest_counts: Object.fromEntries(requestedRooms.map(({ roomId, guestCount }) => [roomId, guestCount])),
            total_price: totalPrice,
            deposit_amount: paymentAmounts.depositAmount,
            total_amount: paymentAmounts.totalAmount,
            status: 'PENDING',
            expires_at: expiresAt,
            rooms: requestedRooms.map(({ roomId, guestCount }) => {
                const room = roomsById.get(roomId);
                return {
                    id: roomId,
                    room_name: room.room_name,
                    room_number: room.room_number,
                    guest_count: guestCount,
                    price_per_night: Number(room.price_per_night),
                };
            }),
            cancellation_policy: cancellationPolicy,
        };
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
};

const getDraft = async ({ id, user }) => {
    const draft = await aiBookingDraftRepository.getDraftById({ id, userId: user?.id });
    if (!draft) return { notFound: true };
    if (['PENDING', 'CONFIRMING'].includes(draft.status) && new Date(draft.expires_at).getTime() < Date.now()) {
        await aiBookingDraftRepository.expireDraft({ id, userId: user.id });
        draft.status = 'EXPIRED';
    }
    const { user_id, ...clientDraft } = draft;
    const paymentAmounts = getPaymentAmounts(clientDraft.total_price);
    return {
        draft: {
            ...clientDraft,
            deposit_amount: paymentAmounts.depositAmount,
            total_amount: paymentAmounts.totalAmount,
        },
    };
};

const validateDraftPaymentAmount = (paymentAmount, totalPrice) => {
    return resolvePaymentAmount(paymentAmount, getPaymentAmounts(totalPrice)) !== null;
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
        if (['PENDING', 'CONFIRMING'].includes(draft.status) && new Date(draft.expires_at).getTime() < Date.now()) {
            await connection.rollback();
            await aiBookingDraftRepository.expireDraft({ id, userId: user.id });
            return { unavailable: true, status: 'EXPIRED' };
        }
        if (draft.status !== 'PENDING') {
            await connection.rollback();
            return { unavailable: true, status: draft.status };
        }

        const rooms = await roomRepository.getRoomsWithDetailsByIds(connection, draft.room_ids);
        if (rooms.length !== draft.room_ids.length) {
            await connection.rollback();
            return { unavailable: true, status: 'UNAVAILABLE' };
        }
        const nights = calculateNights(draft.check_in_date, draft.check_out_date);
        const currentTotal = Number(rooms.reduce((total, room) => (
            total + Number(room.price_per_night) * nights
        ), 0).toFixed(2));
        if (currentTotal !== Number(Number(draft.total_price).toFixed(2))) {
            await aiBookingDraftRepository.updateDraftTotal(connection, { id, totalPrice: currentTotal });
            await connection.commit();
            return {
                priceChanged: true,
                totalPrice: currentTotal,
                ...getPaymentAmounts(currentTotal),
            };
        }
        if (!validateDraftPaymentAmount(payload.payment_amount, draft.total_price)) {
            await connection.rollback();
            throw Object.assign(
                new Error('Vui lòng chọn thanh toán cọc hoặc thanh toán toàn bộ'),
                { statusCode: 400 }
            );
        }
        await aiBookingDraftRepository.markConfirming(connection, { id });
        const conflict = await bookingRepository.hasBookingConflict(connection, {
            roomIds: draft.room_ids,
            checkInDate: draft.check_in_date,
            checkOutDate: draft.check_out_date,
            excludeDraftId: id,
        });
        if (conflict) {
            await connection.rollback();
            return { unavailable: true, status: 'UNAVAILABLE' };
        }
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
            expectedTotalPrice: Number(draft.total_price),
            excludeDraftId: id,
        });
    } catch (error) {
        if (error.priceChanged) {
            await aiBookingDraftRepository.resetPending({ id, totalPrice: error.currentTotalPrice });
            return { priceChanged: true, totalPrice: error.currentTotalPrice };
        }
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
    MAX_ROOMS_PER_DRAFT,
    createDraft,
    getDraft,
    confirmDraft,
    cancelDraft,
    validateDraftPaymentAmount,
};
