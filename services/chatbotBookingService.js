const {
    getTodayDateOnly,
    calculateNights,
    isValidDateOnly,
} = require('../utils/dateOnly');
const roomRepository = require('../repositories/roomRepository');
const aiBookingDraftService = require('./aiBookingDraftService');
const { getPaymentAmounts } = require('../utils/paymentAmounts');
const {
    createProposal,
    claimProposal,
} = require('./chatbotProposalStore');

const isBookingNegation = (message) =>
    /(?:không\s+(?:muốn|cần|đặt|giữ|ok|đồng ý|chốt)|đừng\s+(?:đặt|giữ)|thôi\s+không|hủy\s+(?:đặt|đi))/i.test(String(message || ''));

const isExplicitConfirmation = (message) => {
    const trimmed = String(message || '').trim();
    if (!trimmed || isBookingNegation(trimmed)) return false;
    return /^(?:có|đồng ý|được|vâng|ừ|ok(?:e|ay)?|xác nhận|tiến hành|chốt|chốt đơn|đặt đi|lấy phòng đó|đặt phòng đó|cho mình đặt nhé|cho tôi đặt nhé|đặt giúp mình nhé|đặt giúp tôi nhé)[!. ]*$/i.test(trimmed);
};

const validateToolDateRange = (checkIn, checkOut) => (
    isValidDateOnly(checkIn)
    && isValidDateOnly(checkOut)
    && checkIn >= getTodayDateOnly()
    && checkIn < checkOut
    && calculateNights(checkIn, checkOut) <= 30
);

const toPositiveInt = (value) => {
    if (value === undefined || value === null || value === '') return null;
    const num = Number(value);
    return Number.isInteger(num) && num >= 1 ? num : NaN;
};

const toPositiveNumber = (value) => {
    if (value === undefined || value === null || value === '') return null;
    const num = Number(value);
    return Number.isFinite(num) && num > 0 ? num : NaN;
};

const parseBookingArgs = (args = {}, { requireGuests = false, requireRoomType = false } = {}) => {
    const checkIn = typeof args.check_in_date === 'string' ? args.check_in_date.trim() : '';
    const checkOut = typeof args.check_out_date === 'string' ? args.check_out_date.trim() : '';
    const missing = [];
    if (!checkIn || !checkOut) missing.push('ngày nhận và trả phòng');

    const guestCount = toPositiveInt(args.guest_count);
    if (requireGuests && guestCount === null) missing.push('số khách');

    const roomTypeId = toPositiveInt(args.room_type_id);
    if (requireRoomType && roomTypeId === null) missing.push('loại phòng');

    if (missing.length) {
        return { ok: false, missing_information: missing, error: `Thiếu thông tin: ${missing.join(', ')}.` };
    }
    if (!validateToolDateRange(checkIn, checkOut)) {
        return { ok: false, error: 'Khoảng ngày không hợp lệ hoặc vượt quá 30 đêm.' };
    }
    if (guestCount !== null && Number.isNaN(guestCount)) {
        return { ok: false, error: 'Số khách phải là số nguyên dương.' };
    }

    const roomCount = toPositiveInt(args.room_count);
    if (roomCount !== null && Number.isNaN(roomCount)) {
        return { ok: false, error: 'Số phòng phải là số nguyên dương.' };
    }

    if (roomTypeId !== null && Number.isNaN(roomTypeId)) {
        return { ok: false, error: 'Loại phòng không hợp lệ.' };
    }

    const budgetPerNight = toPositiveNumber(args.budget_per_night);
    if (budgetPerNight !== null && Number.isNaN(budgetPerNight)) {
        return { ok: false, error: 'Ngân sách mỗi đêm phải là số dương.' };
    }

    return {
        ok: true,
        checkIn,
        checkOut,
        guestCount,
        roomCount,
        roomTypeId,
        budgetPerNight,
    };
};

const allocateRooms = (available, details) => {
    const candidates = available
        .filter((room) => Number(room.max_guests || 2) >= 1)
        .filter((room) => !details.budgetPerNight || Number(room.price_per_night) <= details.budgetPerNight)
        .filter((room) => !details.roomTypeId || Number(room.room_type_id) === details.roomTypeId)
        .sort((a, b) => Number(a.price_per_night) - Number(b.price_per_night));
    const roomsByType = new Map();
    for (const room of candidates) {
        const list = roomsByType.get(Number(room.room_type_id)) || [];
        list.push(room);
        roomsByType.set(Number(room.room_type_id), list);
    }
    return [...roomsByType.values()].map((rooms) => {
        const byCapacity = [...rooms].sort((a, b) => (
            Number(b.max_guests || 2) - Number(a.max_guests || 2)
            || Number(a.price_per_night) - Number(b.price_per_night)
        ));
        const selectedRooms = details.roomCount
            ? byCapacity.slice(0, details.roomCount)
            : [];
        if (!details.roomCount) {
            let availableCapacity = 0;
            for (const room of byCapacity) {
                if (availableCapacity >= details.guestCount) break;
                selectedRooms.push(room);
                availableCapacity += Number(room.max_guests || 2);
            }
        }

        const selected = selectedRooms.map((room) => ({ id: Number(room.id), guestCount: 1 }));
        let remainingGuests = details.guestCount - selected.length;
        while (remainingGuests > 0) {
            let assignedInRound = false;
            for (const item of selected) {
                const room = selectedRooms.find((candidate) => Number(candidate.id) === item.id);
                if (item.guestCount < Number(room.max_guests || 2)) {
                    item.guestCount += 1;
                    remainingGuests -= 1;
                    assignedInRound = true;
                    if (remainingGuests === 0) break;
                }
            }
            if (!assignedInRound) break;
        }
        return {
            selected,
            selectedRooms,
            remainingGuests,
            cost: selected.reduce((sum, item) => {
                const room = rooms.find((candidate) => Number(candidate.id) === item.id);
                return sum + Number(room.price_per_night);
            }, 0),
        };
    }).filter((option) => (
        option.selected.length > 0
        && option.selected.length <= aiBookingDraftService.MAX_ROOMS_PER_DRAFT
        && (!details.roomCount || option.selected.length === details.roomCount)
        && option.remainingGuests === 0
    )).sort((a, b) => a.cost - b.cost || a.selected.length - b.selected.length);
};

const buildProposalData = ({ checkIn, checkOut, guestCount, option }) => {
    const nights = calculateNights(checkIn, checkOut);
    const totalPrice = Number(option.selectedRooms.reduce(
        (sum, room) => sum + Number(room.price_per_night) * nights,
        0
    ).toFixed(2));
    const paymentAmounts = getPaymentAmounts(totalPrice);
    const firstRoom = option.selectedRooms[0];
    return {
        room_type_id: Number(firstRoom.room_type_id),
        room_name: firstRoom.room_name,
        room_ids: option.selected.map((item) => item.id),
        guest_counts: Object.fromEntries(option.selected.map((item) => [item.id, item.guestCount])),
        room_count: option.selected.length,
        guest_count: guestCount,
        check_in_date: checkIn,
        check_out_date: checkOut,
        nights,
        price_per_night: Number(firstRoom.price_per_night),
        total_price: totalPrice,
        deposit_amount: paymentAmounts.depositAmount,
        total_amount: paymentAmounts.totalAmount,
    };
};

const createBookingDraftTool = async ({ args = {}, user, message, sessionId, allowDraftCreation }) => {
    if (!allowDraftCreation) {
        return { created: false, proposed: false, error: 'Chỉ được tạo một đề xuất trong mỗi lượt chat.' };
    }

    const details = parseBookingArgs(args, { requireGuests: true, requireRoomType: true });
    if (!details.ok) {
        return details.missing_information
            ? { created: false, proposed: false, missing_information: details.missing_information }
            : { created: false, proposed: false, error: details.error };
    }
    if (details.roomCount && details.roomCount > aiBookingDraftService.MAX_ROOMS_PER_DRAFT) {
        return { created: false, proposed: false, error: `Tối đa ${aiBookingDraftService.MAX_ROOMS_PER_DRAFT} phòng mỗi lần giữ chỗ.` };
    }
    if (isBookingNegation(message)) {
        return { created: false, proposed: false, cancelled_by_user: true };
    }
    if (!user?.id) {
        return { created: false, proposed: false, requires_login: true };
    }
    const cleanSessionId = typeof sessionId === 'string' ? sessionId.trim() : '';
    if (!cleanSessionId) {
        return { created: false, proposed: false, error: 'Thiếu sessionId để tạo đề xuất đặt phòng.' };
    }

    const available = await roomRepository.getAvailableRooms({
        checkIn: details.checkIn,
        checkOut: details.checkOut,
        roomTypeId: details.roomTypeId,
        excludeUserId: user.id,
    });
    const options = allocateRooms(available, details);
    if (!options.length) {
        return {
            created: false,
            proposed: false,
            no_matching_room: true,
            room_type_id: details.roomTypeId,
            message: 'Loại phòng bạn chọn hiện đã hết phòng hoặc không đáp ứng yêu cầu.',
        };
    }

    const proposal = createProposal({
        userId: user.id,
        sessionId: cleanSessionId,
        data: buildProposalData({
            checkIn: details.checkIn,
            checkOut: details.checkOut,
            guestCount: details.guestCount,
            option: options[0],
        }),
    });
    return { created: false, proposed: true, bookingProposal: proposal };
};

const confirmBookingProposal = async ({ proposalId, user }) => {
    if (!user?.id) throw Object.assign(new Error('Bạn cần đăng nhập'), { statusCode: 401 });

    const claimed = claimProposal({ id: proposalId, userId: user.id });
    if (claimed.notFound) return { notFound: true };
    if (claimed.expired) return { unavailable: true, status: 'EXPIRED' };
    if (claimed.alreadyUsed) return { unavailable: true, status: claimed.status };

    const proposal = claimed.proposal;
    const available = await roomRepository.getAvailableRooms({
        checkIn: proposal.check_in_date,
        checkOut: proposal.check_out_date,
        roomTypeId: proposal.room_type_id,
        excludeUserId: user.id,
    });
    const availableById = new Map(available.map((room) => [Number(room.id), room]));
    if (proposal.room_ids.some((roomId) => !availableById.has(Number(roomId)))) {
        return { unavailable: true, status: 'UNAVAILABLE' };
    }

    const nights = calculateNights(proposal.check_in_date, proposal.check_out_date);
    const currentRooms = proposal.room_ids.map((roomId) => availableById.get(Number(roomId)));
    const currentTotal = Number(currentRooms.reduce(
        (sum, room) => sum + Number(room.price_per_night) * nights,
        0
    ).toFixed(2));
    if (currentTotal !== Number(Number(proposal.total_price).toFixed(2))) {
        const paymentAmounts = getPaymentAmounts(currentTotal);
        const refreshedProposal = createProposal({
            userId: user.id,
            sessionId: proposal.session_id,
            data: {
                ...proposal,
                nights,
                price_per_night: Number(currentRooms[0].price_per_night),
                total_price: currentTotal,
                deposit_amount: paymentAmounts.depositAmount,
                total_amount: paymentAmounts.totalAmount,
            },
        });
        return { priceChanged: true, bookingProposal: refreshedProposal };
    }

    const draft = await aiBookingDraftService.createDraft({
        user,
        payload: {
            check_in_date: proposal.check_in_date,
            check_out_date: proposal.check_out_date,
            room_ids: proposal.room_ids,
            guest_counts: proposal.guest_counts,
        },
    });
    return { confirmed: true, bookingDraft: draft };
};

module.exports = {
    parseBookingArgs,
    validateToolDateRange,
    isBookingNegation,
    isExplicitConfirmation,
    createBookingDraftTool,
    confirmBookingProposal,
};
