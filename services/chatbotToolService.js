const { Type } = require('@google/genai');
const {
    getRoomTypeKnowledge,
} = require('../repositories/chatbotRepository');
const roomRepository = require('../repositories/roomRepository');
const { HOTEL_KNOWLEDGE_CHUNKS } = require('../data/hotel_knowledge');
const {
    parseBookingArgs,
    createBookingDraftTool,
} = require('./chatbotBookingService');
const { normalizeRoomName } = require('./chatbotPromptService');

const CHAT_TOOLS = [{
    functionDeclarations: [
        {
            name: 'check_availability',
            description: 'Kiểm tra tình trạng phòng theo ngày cụ thể. Chỉ báo số lượng, giá và sức chứa lấy từ dữ liệu backend.',
            parameters: {
                type: Type.OBJECT,
                properties: {
                    check_in_date: { type: Type.STRING, description: 'Ngày nhận phòng dạng YYYY-MM-DD' },
                    check_out_date: { type: Type.STRING, description: 'Ngày trả phòng dạng YYYY-MM-DD' },
                    guest_count: { type: Type.INTEGER, description: 'Tổng số khách' },
                    room_type_id: { type: Type.INTEGER, description: 'ID loại phòng cần lọc, lấy từ get_room_types' },
                    budget_per_night: { type: Type.NUMBER, description: 'Ngân sách tối đa mỗi đêm bằng VND' },
                },
                required: ['check_in_date', 'check_out_date'],
            },
        },
        {
            name: 'get_room_types',
            description: 'Lấy danh sách loại phòng, giá mỗi đêm và sức chứa chính thức từ backend.',
            parameters: { type: Type.OBJECT, properties: {} },
        },
        {
            name: 'create_booking_draft',
            description: 'Tạo draft giữ tạm một hoặc nhiều phòng sau khi khách xác nhận muốn đặt. Backend phân bổ tổng số khách vào các phòng còn trống, ưu tiên cùng loại phòng, kiểm tra giá và tồn kho; không tạo đơn/thu tiền.',
            parameters: {
                type: Type.OBJECT,
                properties: {
                    check_in_date: { type: Type.STRING, description: 'Ngày nhận phòng dạng YYYY-MM-DD' },
                    check_out_date: { type: Type.STRING, description: 'Ngày trả phòng dạng YYYY-MM-DD' },
                    guest_count: { type: Type.INTEGER, description: 'Số khách' },
                    room_count: { type: Type.INTEGER, description: 'Số phòng khách muốn đặt (tùy chọn)' },
                    budget_per_night: { type: Type.NUMBER, description: 'Ngân sách tối đa mỗi đêm bằng VND' },
                    room_type_id: { type: Type.INTEGER, description: 'ID loại phòng khách đã chọn, lấy từ get_room_types' },
                },
                required: ['check_in_date', 'check_out_date', 'guest_count', 'room_type_id'],
            },
        },
        {
            name: 'get_policy',
            description: 'Tra cứu chính sách khách sạn, đặc biệt chính sách hủy, từ dữ liệu chính thức.',
            parameters: {
                type: Type.OBJECT,
                properties: {
                    topic: { type: Type.STRING, description: 'Chủ đề chính sách, ví dụ hủy phòng' },
                },
            },
        },
    ],
}];

const executeChatTool = async ({ name, args = {}, user, message, history, sessionId, allowDraftCreation = true }) => {
    const startedAt = Date.now();
    let succeeded = false;
    try {
        let result;
        if (name === 'get_room_types') {
            const roomTypes = await getRoomTypeKnowledge();
            result = { room_types: roomTypes.map((room) => ({
                id: Number(room.id),
                name: room.room_name,
                price_per_night: Number(room.price_per_night),
                max_guests: Number(room.max_guests),
            })) };
        } else if (name === 'get_policy') {
            const query = normalizeRoomName(args.topic || '');
            const policies = HOTEL_KNOWLEDGE_CHUNKS
                .filter((chunk) => ['policy', 'faq'].includes(chunk.category))
                .filter((chunk) => !query || normalizeRoomName(`${chunk.title} ${chunk.content}`).includes(query));
            result = {
                policies: (policies.length ? policies : HOTEL_KNOWLEDGE_CHUNKS.filter((chunk) => chunk.category === 'policy'))
                    .map(({ title, content }) => ({ title, content })),
            };
        } else if (name === 'check_availability') {
            const details = parseBookingArgs(args, { requireGuests: false });
            if (!details.ok) {
                result = { error: details.error };
            } else {
                const rooms = await roomRepository.getAvailableRooms({
                    checkIn: details.checkIn,
                    checkOut: details.checkOut,
                    roomTypeId: details.roomTypeId,
                });
                const filteredRooms = rooms
                    .filter((room) => !details.roomTypeId || Number(room.room_type_id) === details.roomTypeId)
                    .filter((room) => !details.budgetPerNight || Number(room.price_per_night) <= details.budgetPerNight);
                const grouped = new Map();
                for (const room of filteredRooms) {
                    const group = grouped.get(room.room_type_id) || {
                        room_type_id: Number(room.room_type_id),
                        room_name: room.room_name,
                        price_per_night: Number(room.price_per_night),
                        max_guests: Number(room.max_guests),
                        available_rooms: 0,
                        total_capacity: 0,
                    };
                    group.available_rooms += 1;
                    group.total_capacity += Number(room.max_guests || 2);
                    grouped.set(room.room_type_id, group);
                }
                result = {
                    check_in_date: details.checkIn,
                    check_out_date: details.checkOut,
                    guest_count: details.guestCount,
                    room_types: [...grouped.values()],
                };
            }
        } else if (name === 'create_booking_draft') {
            result = await createBookingDraftTool({ args, user, message, history, allowDraftCreation });
        } else {
            result = { error: 'Tool không được hỗ trợ.' };
        }
        succeeded = true;
        return result;
    } catch (error) {
        console.error('[Chatbot Tool] Execution failed:', name, error.message);
        return { error: 'Không thể thực hiện công cụ lúc này.' };
    } finally {
        console.info('[Chatbot Tool]', JSON.stringify({
            name,
            sessionId: String(sessionId || '').slice(0, 80),
            userId: user?.id || null,
            succeeded,
            durationMs: Date.now() - startedAt,
        }));
    }
};

module.exports = { CHAT_TOOLS, executeChatTool };
