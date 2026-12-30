const { Type } = require('@google/genai');
const {
    getRoomTypeKnowledge,
    getRoomAvailabilityByDate,
} = require('../repositories/chatbotRepository');
const { HOTEL_KNOWLEDGE_CHUNKS } = require('../data/hotel_knowledge');
const {
    parseBookingArgs,
    createBookingDraftTool,
} = require('./chatbotBookingService');
const { normalizeRoomName } = require('./chatbotPromptService');

const POLICY_STOPWORDS = new Set(['phong', 'chinh', 'sach', 'nhu', 'the', 'nao']);

const normalizePolicyKeywords = (value, { removeStopwords = false } = {}) => {
    const tokens =
        normalizeRoomName(
            String(value || '')
                .normalize('NFC')
                .replace(/[đĐ]/g, 'd')
        ).match(/[a-z0-9]+/g) || [];
    if (!removeStopwords) return tokens;
    return [...new Set(tokens.filter((token) => !POLICY_STOPWORDS.has(token)))];
};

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
            description: 'Tạo đề xuất đặt phòng (chưa giữ phòng). Chỉ giữ phòng thành draft sau khi khách xác nhận đúng đề xuất này ở lượt tiếp theo hoặc bấm nút Xác nhận.',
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
            const knowledge = HOTEL_KNOWLEDGE_CHUNKS.filter((chunk) => ['policy', 'faq'].includes(chunk.category));
            const keywords = normalizePolicyKeywords(args.topic, { removeStopwords: true });
            const scoredPolicies = keywords.length
                ? knowledge
                    .map((chunk, index) => {
                        const chunkKeywords = new Set(normalizePolicyKeywords(`${chunk.title} ${chunk.content}`));
                        const score = keywords.reduce(
                            (count, keyword) => count + (chunkKeywords.has(keyword) ? 1 : 0),
                            0
                        );
                        return { chunk, score, index };
                    })
                    .filter((item) => item.score > 0)
                    .sort((a, b) => b.score - a.score || a.index - b.index)
                    .slice(0, 3)
                    .map((item) => item.chunk)
                : [];
            result = {
                policies: (scoredPolicies.length ? scoredPolicies : knowledge)
                    .map(({ title, content }) => ({ title, content })),
            };
        } else if (name === 'check_availability') {
            const details = parseBookingArgs(args, { requireGuests: false });
            if (!details.ok) {
                result = { error: details.error };
            } else {
                const roomTypes = await getRoomAvailabilityByDate(
                    details.checkIn,
                    details.checkOut,
                    { excludeUserId: user?.id }
                );
                result = {
                    check_in_date: details.checkIn,
                    check_out_date: details.checkOut,
                    guest_count: details.guestCount,
                    room_types: roomTypes
                        .filter((room) => !details.roomTypeId || Number(room.id) === details.roomTypeId)
                        .filter((room) => !details.budgetPerNight || Number(room.price_per_night) <= details.budgetPerNight)
                        .map((room) => ({
                            room_type_id: Number(room.id),
                            room_name: room.room_name,
                            price_per_night: Number(room.price_per_night),
                            max_guests: Number(room.max_guests),
                            available_rooms: Number(room.available_rooms) || 0,
                            total_capacity: (Number(room.available_rooms) || 0) * Number(room.max_guests || 2),
                        })),
                };
            }
        } else if (name === 'create_booking_draft') {
            result = await createBookingDraftTool({ args, user, message, sessionId, allowDraftCreation });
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

const toJsonSchemaType = (schemaType) => {
    const normalized = String(schemaType || 'string').toLowerCase();
    return ['object', 'string', 'integer', 'number', 'boolean', 'array'].includes(normalized)
        ? normalized
        : 'string';
};

const convertSchemaToOpenAI = (schema = {}) => {
    const result = { type: toJsonSchemaType(schema.type) };
    if (schema.description) result.description = schema.description;
    if (schema.properties && typeof schema.properties === 'object') {
        result.properties = {};
        for (const [key, prop] of Object.entries(schema.properties)) {
            result.properties[key] = convertSchemaToOpenAI(prop);
        }
    }
    if (Array.isArray(schema.required) && schema.required.length > 0) {
        result.required = [...schema.required];
    }
    return result;
};

const OPENAI_CHAT_TOOLS = CHAT_TOOLS[0].functionDeclarations.map((decl) => ({
    type: 'function',
    function: {
        name: decl.name,
        description: decl.description,
        parameters: convertSchemaToOpenAI(decl.parameters || { type: 'object', properties: {} }),
    },
}));

module.exports = { CHAT_TOOLS, OPENAI_CHAT_TOOLS, executeChatTool };
