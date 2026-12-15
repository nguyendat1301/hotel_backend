require('dotenv').config();
const { GoogleGenAI } = require('@google/genai');
const { buildSystemPrompt } = require('./chatbotPromptService');
const { CHAT_TOOLS, executeChatTool } = require('./chatbotToolService');

const getModel = () => process.env.GEMINI_MODEL || 'gemini-3.8-flash';
const getMaxRetries = () => parseInt(process.env.CHATBOT_MAX_RETRIES || '3', 10);
const getTimeoutMs = () => parseInt(process.env.CHATBOT_TIMEOUT_MS || '30000', 10);

const INITIAL_RETRY_DELAY_MS = 500;
const RETRYABLE_STATUS_CODES = new Set([429, 500, 502, 503, 504]);
const MAX_TOOL_ROUNDS = 4;

const getAI = () => {
    if (!process.env.GEMINI_API_KEY) {
        throw new Error('GEMINI_API_KEY chưa được cấu hình trong .env');
    }
    return new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
};

const isRetryableError = (error) =>
    RETRYABLE_STATUS_CODES.has(Number(error?.status ?? error?.code));

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const generateWithTools = async ({ ai, contents, user, message, history, sessionId, executeTool = executeChatTool }) => {
    let response;
    let bookingDraft = null;
    let bookingProposal = null;
    let bookingDraftNotice = null;
    let toolRounds = 0;
    let proposalCreated = false;
    const bookingFallbackResult = () => ({
        response: {
            text: bookingDraft
                ? 'Mình đã tạo bản giữ phòng tạm thời. Vui lòng kiểm tra thông tin bên dưới.'
                : 'Mình đã tạo đề xuất đặt phòng. Đề xuất chưa giữ phòng; vui lòng kiểm tra thông tin bên dưới.',
        },
        bookingDraft,
        bookingProposal,
        bookingDraftNotice,
    });

    while (true) {
        for (let attempt = 0; ; attempt++) {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), getTimeoutMs());
            try {
                response = await ai.models.generateContent({
                    model: getModel(),
                    contents,
                    config: {
                        systemInstruction: buildSystemPrompt(),
                        maxOutputTokens: 600,
                        tools: CHAT_TOOLS,
                        toolConfig: { functionCallingConfig: { mode: 'AUTO' } },
                        abortSignal: controller.signal,
                    },
                });
                clearTimeout(timeoutId);
                break;
            } catch (error) {
                clearTimeout(timeoutId);
                if (attempt < getMaxRetries() - 1 && isRetryableError(error)) {
                    await delay(INITIAL_RETRY_DELAY_MS * Math.pow(2, attempt));
                    continue;
                }
                if (bookingDraft || bookingProposal) {
                    console.error('[Chatbot] Gemini failed after creating booking data:', error.message);
                    return bookingFallbackResult();
                }
                throw error;
            }
        }

        const functionCalls = response?.functionCalls || [];
        if (functionCalls.length === 0) break;
        if (toolRounds >= MAX_TOOL_ROUNDS) {
            if (bookingDraft || bookingProposal) {
                console.error('[Chatbot] Gemini exceeded the maximum tool-call rounds after creating booking data.');
                return bookingFallbackResult();
            }
            throw new Error('Gemini exceeded the maximum tool-call rounds');
        }
        toolRounds += 1;

        contents.push(response.candidates?.[0]?.content || {
            role: 'model',
            parts: functionCalls.map((call) => ({ functionCall: call })),
        });
        const functionResponses = [];
        for (const call of functionCalls) {
            const result = await executeTool({
                name: call.name,
                args: call.args || {},
                user,
                message,
                history,
                sessionId,
                allowDraftCreation: !proposalCreated,
            });
            if (result.proposed && result.bookingProposal) {
                bookingProposal = result.bookingProposal;
                proposalCreated = true;
            }
            if (result.created && result.bookingDraft) {
                bookingDraft = result.bookingDraft;
                proposalCreated = true;
            }
            if (result.requires_login) {
                bookingDraftNotice = 'Đăng nhập để giữ phòng và tạo thẻ xác nhận đặt phòng ngay trong khung chat.';
            }
            functionResponses.push({
                functionResponse: {
                    name: call.name,
                    id: call.id,
                    response: result,
                },
            });
        }
        contents.push({ role: 'user', parts: functionResponses });
    }

    return { response, bookingDraft, bookingProposal, bookingDraftNotice };
};

async function checkGeminiConnection() {
    const ai = getAI();
    const response = await ai.models.generateContent({
        model: getModel(),
        contents: 'Reply with OK.',
        config: { maxOutputTokens: 5 },
    });

    if (!response?.text) {
        throw new Error('Gemini API không phản hồi');
    }
    return true;
}

module.exports = { getAI, generateWithTools, checkGeminiConnection };
