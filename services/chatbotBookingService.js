const {
    getTodayDateOnly,
    calculateNights,
    isValidDateOnly,
} = require('../utils/dateOnly');
const roomRepository = require('../repositories/roomRepository');
const aiBookingDraftService = require('./aiBookingDraftService');
const { isPromptInjection } = require('./chatbotPromptService');

const hasExplicitBookingIntent = (message, history) => {
    const safeHistory = history.filter((entry) => !isPromptInjection(entry?.parts?.[0]?.text || ''));
    const userText = [
        ...safeHistory.filter((entry) => entry?.role === 'user').map((entry) => entry.parts?.[0]?.text || ''),
        message,
    ].join(' ');
    if (/(?:muốn|cần|hãy|xin)\s*(?:đặt|giữ|book).{0,40}phòng|(?:đặt|giữ)\s+(?:giúp tôi|cho tôi|giúp mình).{0,40}phòng|(?:I want to book|please book|reserve (?:this )?room for me)/i.test(userText)) {
        return true;
    }

    const lastAssistantMessage = [...safeHistory]
        .reverse()
        .find((entry) => entry?.role === 'model')
        ?.parts?.[0]?.text || '';
    return /^(?:có|đồng ý|được|vâng|ừ|ok(?:e)?|xác nhận|tiến hành|chốt|lấy phòng đó|đặt phòng đó)[!. ]*$/i.test(message.trim())
        && /(?:đặt|giữ|book|xác nhận|tiến hành|chốt|phòng|giá|mỗi đêm)/i.test(lastAssistantMessage);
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

const createBookingDraftTool = async ({ args = {}, user, message, history, allowDraftCreation }) => {
    if (!allowDraftCreation) {
        return { created: false, error: 'Chỉ được tạo một draft trong mỗi lượt chat.' };
    }

    const details = parseBookingArgs(args, { requireGuests: true, requireRoomType: true });
    if (!details.ok) {
        return details.missing_information
            ? { created: false, missing_information: details.missing_information }
            : { created: false, error: details.error };
    }
    if (!hasExplicitBookingIntent(message, history)) {
        return { created: false, confirmation_required: true };
    }
    if (!user?.id) {
        return { created: false, requires_login: true };
    }

    const available = await roomRepository.getAvailableRooms({
        checkIn: details.checkIn,
        checkOut: details.checkOut,
        roomTypeId: details.roomTypeId,
    });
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
    const options = [...roomsByType.values()].map((rooms) => {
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
            remainingGuests,
            cost: selected.reduce((sum, item) => {
                const room = rooms.find((candidate) => Number(candidate.id) === item.id);
                return sum + Number(room.price_per_night);
            }, 0),
        };
    }).filter((option) => (
        option.selected.length > 0
        && (!details.roomCount || option.selected.length === details.roomCount)
        && option.remainingGuests === 0
    ))
        .sort((a, b) => a.cost - b.cost || a.selected.length - b.selected.length);
    if (!options.length) {
        return {
            created: false,
            no_matching_room: true,
            ...(details.roomTypeId ? {
                room_type_id: details.roomTypeId,
                message: 'Loại phòng bạn chọn hiện đã hết phòng hoặc không đáp ứng yêu cầu.',
            } : {}),
        };
    }

    const selected = options[0].selected;
    const draft = await aiBookingDraftService.createDraft({
        user,
        payload: {
            check_in_date: details.checkIn,
            check_out_date: details.checkOut,
            room_ids: selected.map((room) => room.id),
            guest_counts: Object.fromEntries(selected.map((room) => [room.id, room.guestCount])),
        },
    });
    return { created: true, bookingDraft: draft };
};

module.exports = {
    parseBookingArgs,
    validateToolDateRange,
    createBookingDraftTool,
};
