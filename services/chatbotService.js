require('dotenv').config();
const {
    getRoomTypeKnowledge,
    getRoomAvailabilityByDate,
} = require('../repositories/chatbotRepository');
const { formatDateOnly, getTodayDateOnly } = require('../utils/dateOnly');
const { extractDateRange } = require('../utils/dateExtractor');
const {
    retrieveRelevantChunks,
    buildContextFromChunks,
    extractSources,
} = require('./retrievalService');
const { classifyIntent, intentToCategories } = require('./intentClassifier');
const {
    normalizeHistory,
    isPromptInjection,
    formatRoomTypesForPrompt,
    formatAvailabilityForPrompt,
} = require('./chatbotPromptService');
const {
    getAI,
    generateWithTools,
    checkGeminiConnection,
    isDailyTokenBudgetExceeded,
    BUDGET_EXCEEDED_ANSWER,
} = require('./chatbotGenerationService');
const { CHAT_TOOLS, executeChatTool } = require('./chatbotToolService');
const {
    getActiveProposalForSession,
    disableProposalTextConfirmation,
    invalidateSessionProposals,
} = require('./chatbotProposalStore');
const {
    isBookingNegation,
    isExplicitConfirmation,
    confirmBookingProposal,
} = require('./chatbotBookingService');

async function generateAnswer(message, history = [], user = null, sessionId = null, options = {}) {
    const normalizedHistory = normalizeHistory(history);
    if (isPromptInjection(message)) {
        return {
            answer: 'Mình chỉ có thể hỗ trợ thông tin và dịch vụ của LakeSide Hotel.',
            sources: [],
            intent: 'general',
            bookingDraft: null,
            bookingProposal: null,
            bookingDraftNotice: null,
        };
    }

    // Confirm or invalidate active proposal directly from server state (never trust model args or client history).
    const cleanSessionId = typeof sessionId === 'string' ? sessionId.trim() : '';
    if (user?.id && cleanSessionId) {
        const activeProposal = getActiveProposalForSession({ userId: user.id, sessionId: cleanSessionId });
        if (activeProposal) {
            if (isExplicitConfirmation(message) && activeProposal.textConfirmable) {
                let confirmed;
                try {
                    confirmed = await confirmBookingProposal({ proposalId: activeProposal.id, user });
                } catch (error) {
                    console.error('[Chatbot] Proposal confirmation failed:', error.message);
                    const roomUnavailable = Number(error?.statusCode ?? error?.status) === 409;
                    return {
                        answer: roomUnavailable
                            ? 'Rất tiếc, phòng trong đề xuất vừa không còn trống. Vui lòng chọn phòng hoặc ngày khác để tạo đề xuất mới.'
                            : 'Mình chưa thể tạo bản giữ phòng do có lỗi hệ thống. Đề xuất vừa rồi đã hết hiệu lực; vui lòng yêu cầu tạo đề xuất mới hoặc liên hệ lễ tân để được hỗ trợ.',
                        sources: [{
                            title: roomUnavailable ? 'Kiểm tra tình trạng phòng' : 'Hỗ trợ đặt phòng',
                            category: 'room',
                        }],
                        intent: 'availability',
                        bookingDraft: null,
                        bookingProposal: null,
                        bookingDraftNotice: null,
                    };
                }
                if (confirmed.confirmed) {
                    return {
                        answer: `Đã giữ tạm ${activeProposal.room_count} phòng ${activeProposal.room_name} từ ${formatDateOnly(activeProposal.check_in_date)} đến ${formatDateOnly(activeProposal.check_out_date)}. Vui lòng hoàn tất xác nhận trên thẻ đặt phòng.`,
                        sources: [{ title: 'Giữ phòng tạm thời', category: 'room' }],
                        intent: 'availability',
                        bookingDraft: confirmed.bookingDraft,
                        bookingProposal: null,
                        bookingDraftNotice: null,
                    };
                }
                if (confirmed.priceChanged) {
                    return {
                        answer: 'Giá phòng đã thay đổi so với đề xuất trước. Vui lòng xem lại đề xuất mới và xác nhận lại nếu đồng ý.',
                        sources: [{ title: 'Cập nhật giá phòng', category: 'room' }],
                        intent: 'availability',
                        bookingDraft: null,
                        bookingProposal: confirmed.bookingProposal,
                        bookingDraftNotice: null,
                    };
                }
                return {
                    answer: 'Rất tiếc, phòng trong đề xuất hiện không còn trống hoặc đề xuất đã hết hạn. Vui lòng chọn lại phòng hoặc ngày khác.',
                    sources: [{ title: 'Kiểm tra tình trạng phòng', category: 'room' }],
                    intent: 'availability',
                    bookingDraft: null,
                    bookingProposal: null,
                    bookingDraftNotice: null,
                };
            }
            if (isBookingNegation(message)) {
                invalidateSessionProposals({ userId: user.id, sessionId: cleanSessionId });
                return {
                    answer: 'Mình đã hủy đề xuất đặt phòng trước đó. Khi cần, bạn có thể yêu cầu tạo đề xuất mới.',
                    sources: [],
                    intent: 'availability',
                    bookingDraft: null,
                    bookingProposal: null,
                    bookingDraftNotice: null,
                    proposalCancelled: true,
                };
            }
            disableProposalTextConfirmation({ id: activeProposal.id });
        }
    }

    if (isDailyTokenBudgetExceeded()) {
        return {
            answer: BUDGET_EXCEEDED_ANSWER,
            sources: [],
            intent: 'general',
            bookingDraft: null,
            bookingProposal: null,
            bookingDraftNotice: null,
        };
    }

    const ai = getAI();
    let { intent } = classifyIntent(message, normalizedHistory);
    const dateInfo = extractDateRange(message, normalizedHistory);

    if (dateInfo.hasDates && intent !== 'availability') {
        const lower = message.toLowerCase();
        if (
            intent === 'room_info' ||
            intent === 'general' ||
            lower.includes('phòng') ||
            lower.includes('đặt') ||
            lower.includes('ở') ||
            lower.includes('thuê') ||
            lower.includes('trống')
        ) {
            intent = 'availability';
        }
    }

    let contextText = '';
    let sources = [];

    if (intent === 'availability') {
        if (dateInfo.hasDates) {
            if (dateInfo.error === 'PAST_DATE') {
                const todayFormatted = formatDateOnly(getTodayDateOnly());
                const checkInFormatted = formatDateOnly(dateInfo.checkIn);
                contextText = `[THÔNG BÁO LỖI NGÀY]\nKhách hàng đã cung cấp ngày nhận phòng (${checkInFormatted}) nằm trong quá khứ so với hôm nay (${todayFormatted}). Hãy giải thích lịch sự rằng không thể đặt phòng cho ngày đã qua và mời khách chọn ngày trong tương lai.`;
                sources = [{ title: 'Kiểm tra ngày nhận phòng', category: 'room' }];
            } else if (dateInfo.error === 'INVALID_RANGE') {
                const checkInFormatted = formatDateOnly(dateInfo.checkIn);
                const checkOutFormatted = formatDateOnly(dateInfo.checkOut);
                contextText = `[THÔNG BÁO LỖI KHOẢNG NGÀY]\nKhách hàng cung cấp khoảng ngày không hợp lệ: ngày nhận phòng (${checkInFormatted}) phải trước ngày trả phòng (${checkOutFormatted}). Hãy giải thích lịch sự và mời khách cung cấp lại khoảng ngày phù hợp.`;
                sources = [{ title: 'Kiểm tra khoảng ngày', category: 'room' }];
            } else if (dateInfo.error === 'TOO_LONG') {
                contextText = `[THÔNG BÁO THỜI GIAN LƯU TRÚ]\nKhách hàng yêu cầu thời gian lưu trú vượt quá 30 ngày (${dateInfo.nights} đêm). Hãy hướng dẫn khách liên hệ trực tiếp lễ tân (+84 (0) 24 3456 7890 hoặc info@lakesidehotel.vn) để được tư vấn chính sách và ưu đãi dành riêng cho khách ở dài hạn.`;
                sources = [{ title: 'Chính sách lưu trú dài hạn', category: 'policy' }];
            } else {
                const roomAvailability = await getRoomAvailabilityByDate(
                    dateInfo.checkIn,
                    dateInfo.checkOut,
                    { excludeUserId: user?.id }
                );
                contextText = formatAvailabilityForPrompt({
                    checkIn: dateInfo.checkIn,
                    checkOut: dateInfo.checkOut,
                    nights: dateInfo.nights,
                    roomAvailability,
                });

                const checkInFormatted = formatDateOnly(dateInfo.checkIn);
                const checkOutFormatted = formatDateOnly(dateInfo.checkOut);
                sources = [{
                    title: `Tình trạng phòng (${checkInFormatted} - ${checkOutFormatted})`,
                    category: 'room',
                }];
            }
        } else {
            const roomTypes = await getRoomTypeKnowledge();
            contextText = `[DỮ LIỆU CÁC LOẠI PHÒNG HIỆN CÓ CỦA KHÁCH SẠN]\n${formatRoomTypesForPrompt(roomTypes)}\n\n[LƯU Ý QUAN TRỌNG VỀ TÌNH TRẠNG PHÒNG TRỐNG]:\nKhách hàng chưa cung cấp ngày nhận phòng (check-in) và ngày trả phòng (check-out) cụ thể. Hãy giới thiệu ngắn gọn các hạng phòng hiện có và lịch sự hỏi khách dự định lưu trú từ ngày nào đến ngày nào (ví dụ: 'từ ngày DD/MM đến ngày DD/MM') để hệ thống tra cứu số lượng phòng trống chính xác nhất theo thời gian thực.`;
            sources = [{ title: 'Dữ liệu loại phòng (real-time)', category: 'room' }];
        }
    } else if (intent === 'room_info') {
        const roomTypes = await getRoomTypeKnowledge();
        contextText = `[DỮ LIỆU PHÒNG TỪ DATABASE - CẬP NHẬT THỰC TẾ]\n${formatRoomTypesForPrompt(roomTypes)}`;
        sources = [{ title: 'Dữ liệu loại phòng (real-time)', category: 'room' }];

        try {
            const extraChunks = await retrieveRelevantChunks(message, ['room'], 2);
            if (extraChunks.length > 0) {
                const extraContext = buildContextFromChunks(extraChunks);
                contextText += `\n\n[THÔNG TIN BỔ SUNG]\n${extraContext}`;
                sources = [...sources, ...extractSources(extraChunks)];
            }
        } catch {
            // Bỏ qua nếu retrieval lỗi, vẫn có dữ liệu DB
        }
    } else {
        const categories = intentToCategories(intent);
        try {
            const chunks = await retrieveRelevantChunks(message, categories, 3);
            if (chunks.length > 0) {
                contextText = `[DỮ LIỆU THAM KHẢO]\n${buildContextFromChunks(chunks)}`;
                sources = extractSources(chunks);
            }
        } catch {
            // Nếu knowledge base chưa được ingest, không có context
        }
    }

    const userContent = contextText
        ? `${contextText}\n\n---\nCâu hỏi của khách: ${message}`
        : `Câu hỏi của khách: ${message}`;
    const contents = [
        ...normalizedHistory.filter((entry) => !isPromptInjection(entry.parts[0].text)),
        { role: 'user', parts: [{ text: userContent }] },
    ];
    const toolResult = await generateWithTools({
        ai,
        contents,
        user,
        message,
        history: normalizedHistory,
        sessionId,
        collectTrace: Boolean(options?.collectTrace),
    });
    const answer = toolResult.response?.text || (
        toolResult.bookingDraft
            ? 'Mình đã tạo bản giữ phòng tạm thời. Vui lòng kiểm tra thông tin bên dưới.'
            : toolResult.bookingProposal
                ? 'Mình đã tạo đề xuất đặt phòng. Đề xuất chưa giữ phòng; vui lòng kiểm tra thông tin bên dưới.'
                : null
    );
    if (!answer) {
        console.error(
            '[Chatbot] Empty AI response diagnostics:',
            JSON.stringify({
                provider: toolResult.diagnostics?.provider || 'unknown',
                finishReason: toolResult.diagnostics?.finishReason ?? null,
                toolCallsCount: toolResult.diagnostics?.toolCallsCount ?? 0,
            })
        );
        throw new Error('Dịch vụ AI trả về phản hồi rỗng');
    }

    return {
        answer,
        sources,
        intent,
        bookingDraft: toolResult.bookingDraft,
        bookingProposal: toolResult.bookingProposal || null,
        bookingDraftNotice: toolResult.bookingDraftNotice,
        usage: toolResult.usage || null,
        ...(options?.collectTrace ? { trace: toolResult.trace || null } : {}),
    };
}

module.exports = {
    generateAnswer,
    checkGeminiConnection,
    executeChatTool,
    generateWithTools,
    isPromptInjection,
    CHAT_TOOLS,
};
