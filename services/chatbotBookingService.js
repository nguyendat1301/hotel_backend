const { extractDateRange } = require('../utils/dateExtractor');
const {
    getTodayDateOnly,
    calculateNights,
    isValidDateOnly,
} = require('../utils/dateOnly');
const roomRepository = require('../repositories/roomRepository');
const aiBookingDraftService = require('./aiBookingDraftService');
const {
    isPromptInjection,
    normalizeRoomName,
} = require('./chatbotPromptService');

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

const getUserBookingDetails = (message, history) => {
    const safeHistory = history.filter((entry) => !isPromptInjection(entry?.parts?.[0]?.text || ''));
    const conversation = [
        ...safeHistory.filter((entry) => entry?.role === 'user').map((entry) => entry.parts?.[0]?.text || ''),
        message,
    ].join(' ');
    const dateInfo = extractDateRange(message, safeHistory);
    const guestMatch = conversation.match(/(\d+)\s*(?:người|khách)\b/i);
    const roomMatch = conversation.match(/(\d+)\s*(?:phòng|rooms?)\b/i);
    const budgetMatch = conversation.match(/(?:ngân sách|budget|tối đa|không quá|dưới|tầm|khoảng)\s*(?:là\s*)?([\d.,]+)\s*(triệu|tr|nghìn|ngàn|k|vnđ|vnd|đồng|đ)?/i)
        || conversation.match(/([\d.,]+)\s*(triệu|tr|nghìn|ngàn|k|vnđ|vnd|đồng)\s*(?:mỗi đêm|một đêm|\/đêm)/i);
    let budgetPerNight = null;
    if (budgetMatch) {
        const numeric = budgetMatch[1].includes(',')
            ? Number(budgetMatch[1].replace(/\./g, '').replace(',', '.'))
            : Number(budgetMatch[1].replace(/\.(?=\d{3}(?:\.|$))/g, ''));
        const unit = (budgetMatch[2] || '').toLowerCase();
        const multiplier = ['triệu', 'tr'].includes(unit) ? 1000000
            : ['nghìn', 'ngàn', 'k'].includes(unit) ? 1000 : 1;
        if (Number.isFinite(numeric) && numeric > 0) budgetPerNight = numeric * multiplier;
    }

    return {
        conversation,
        dateInfo,
        guestCount: guestMatch ? Number(guestMatch[1]) : null,
        roomCount: roomMatch ? Number(roomMatch[1]) : null,
        budgetPerNight,
    };
};

const createBookingDraftTool = async ({ user, message, history, allowDraftCreation }) => {
    if (!allowDraftCreation) {
        return { created: false, error: 'Chỉ được tạo một draft trong mỗi lượt chat.' };
    }

    const details = getUserBookingDetails(message, history);
    const missing = [];
    if (!details.dateInfo.hasDates || details.dateInfo.error) missing.push('ngày nhận và trả phòng');
    if (!details.guestCount || details.guestCount < 1) missing.push('số khách');
    if (missing.length) {
        return { created: false, missing_information: missing };
    }
    if (!validateToolDateRange(details.dateInfo.checkIn, details.dateInfo.checkOut)) {
        return { created: false, error: 'Khoảng ngày không hợp lệ hoặc vượt quá 30 đêm.' };
    }
    if (!hasExplicitBookingIntent(message, history)) {
        return { created: false, confirmation_required: true };
    }
    if (!user?.id) {
        return { created: false, requires_login: true };
    }

    const available = await roomRepository.getAvailableRooms({
        checkIn: details.dateInfo.checkIn,
        checkOut: details.dateInfo.checkOut,
        roomTypeId: null,
    });
    const requestedRoom = available.find((room) => (
        normalizeRoomName(details.conversation).includes(normalizeRoomName(room.room_name))
    ));
    const candidates = available
        .filter((room) => Number(room.max_guests || 2) >= 1)
        .filter((room) => !details.budgetPerNight || Number(room.price_per_night) <= details.budgetPerNight)
        .filter((room) => !requestedRoom || Number(room.room_type_id) === Number(requestedRoom.room_type_id))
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
        return { created: false, no_matching_room: true };
    }

    const selected = options[0].selected;
    const draft = await aiBookingDraftService.createDraft({
        user,
        payload: {
            check_in_date: details.dateInfo.checkIn,
            check_out_date: details.dateInfo.checkOut,
            room_ids: selected.map((room) => room.id),
            guest_counts: Object.fromEntries(selected.map((room) => [room.id, room.guestCount])),
        },
    });
    return { created: true, bookingDraft: draft };
};

module.exports = {
    getUserBookingDetails,
    validateToolDateRange,
    createBookingDraftTool,
};
