require('dotenv').config();
const { GoogleGenAI } = require('@google/genai');
const { getTodayDateOnly } = require('../utils/dateOnly');
const { buildSystemPrompt } = require('./chatbotPromptService');
const { CHAT_TOOLS, OPENAI_CHAT_TOOLS, executeChatTool } = require('./chatbotToolService');

const OPENROUTER_CHAT_URL = 'https://openrouter.ai/api/v1/chat/completions';
const DEFAULT_MAX_TOKENS = 600;
const DEFAULT_OPENROUTER_MAX_TOKENS = 900;
const DEFAULT_TEMPERATURE = 0.2;
const DEFAULT_MAX_PRICE_PROMPT = 1; // USD per 1M tokens (conservative default)
const DEFAULT_MAX_PRICE_COMPLETION = 3; // USD per 1M tokens (conservative default)
const DEFAULT_DAILY_TOKEN_BUDGET = 400000;

const getOpenRouterMaxTokens = () => {
    const parsed = Number.parseInt(String(process.env.OPENROUTER_MAX_TOKENS || '').trim(), 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_OPENROUTER_MAX_TOKENS;
};

const getOpenRouterReasoningConfig = () => {
    const effort = String(process.env.OPENROUTER_REASONING_EFFORT || '').trim().toLowerCase();
    if (['none', 'minimal', 'low', 'medium', 'high'].includes(effort)) {
        return { effort };
    }
    // Official OpenRouter reasoning toggle to disable reasoning tokens on thinking models
    return { enabled: false };
};

const getChatbotProvider = () => {
    const raw = String(process.env.CHATBOT_PROVIDER || 'gemini').trim().toLowerCase();
    if (raw === 'gemini' || raw === 'openrouter') return raw;
    throw new Error(`CHATBOT_PROVIDER không hợp lệ: "${raw}". Chỉ hỗ trợ "gemini" hoặc "openrouter".`);
};

const getModel = () => process.env.GEMINI_MODEL || 'gemini-3.8-flash';
const getMaxRetries = () => parseInt(process.env.CHATBOT_MAX_RETRIES || '3', 10);
const getTimeoutMs = () => parseInt(process.env.CHATBOT_TIMEOUT_MS || '30000', 10);

const parsePositiveFloat = (raw, fallback) => {
    const parsed = Number.parseFloat(String(raw ?? '').trim());
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const getDailyTokenBudget = () => {
    const parsed = Number.parseInt(String(process.env.CHATBOT_DAILY_TOKEN_BUDGET || '').trim(), 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_DAILY_TOKEN_BUDGET;
};

let dailyUsageState = {
    date: getTodayDateOnly(),
    totalTokens: 0,
};

const syncDailyUsageDate = () => {
    const today = getTodayDateOnly();
    if (dailyUsageState.date !== today) {
        dailyUsageState = { date: today, totalTokens: 0 };
    }
};

const getDailyTokenUsage = () => {
    syncDailyUsageDate();
    return { ...dailyUsageState, budget: getDailyTokenBudget() };
};

const isDailyTokenBudgetExceeded = () => {
    syncDailyUsageDate();
    return dailyUsageState.totalTokens >= getDailyTokenBudget();
};

const recordTokenUsage = (tokens) => {
    syncDailyUsageDate();
    const n = Number(tokens);
    if (Number.isFinite(n) && n > 0) {
        dailyUsageState.totalTokens += Math.round(n);
    }
    return dailyUsageState.totalTokens;
};

const resetDailyTokenUsage = () => {
    dailyUsageState = { date: getTodayDateOnly(), totalTokens: 0 };
};

const getOpenRouterConfig = () => {
    const apiKey = String(process.env.OPENROUTER_API_KEY || '').trim();
    const model = String(process.env.OPENROUTER_MODEL || '').trim();
    if (!apiKey) {
        throw new Error('OPENROUTER_API_KEY chưa được cấu hình trong .env khi CHATBOT_PROVIDER=openrouter');
    }
    if (!model) {
        throw new Error('OPENROUTER_MODEL chưa được cấu hình trong .env khi CHATBOT_PROVIDER=openrouter');
    }
    const siteUrl = String(process.env.OPENROUTER_SITE_URL || '').trim();
    const appName = String(process.env.OPENROUTER_APP_NAME || '').trim();
    const maxPricePrompt = parsePositiveFloat(
        process.env.OPENROUTER_MAX_PRICE_PROMPT,
        DEFAULT_MAX_PRICE_PROMPT
    );
    const maxPriceCompletion = parsePositiveFloat(
        process.env.OPENROUTER_MAX_PRICE_COMPLETION,
        DEFAULT_MAX_PRICE_COMPLETION
    );

    return {
        apiKey,
        model,
        siteUrl,
        appName,
        maxTokens: getOpenRouterMaxTokens(),
        reasoning: getOpenRouterReasoningConfig(),
        providerRouting: {
            require_parameters: true,
            data_collection: 'deny',
            max_price: {
                prompt: maxPricePrompt,
                completion: maxPriceCompletion,
            },
        },
    };
};

const INITIAL_RETRY_DELAY_MS = 500;
const RETRYABLE_STATUS_CODES = new Set([429, 500, 502, 503, 504]);
const MAX_TOOL_ROUNDS = 4;
const BUDGET_EXCEEDED_ANSWER =
    'Dịch vụ trợ lý AI tạm thời quá tải, vui lòng liên hệ lễ tân để được hỗ trợ.';

const getAI = () => {
    const provider = getChatbotProvider();
    if (provider === 'openrouter') {
        const config = getOpenRouterConfig();
        return { provider: 'openrouter', config };
    }
    if (!process.env.GEMINI_API_KEY) {
        throw new Error('GEMINI_API_KEY chưa được cấu hình trong .env');
    }
    return new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
};

const isRetryableError = (error) =>
    RETRYABLE_STATUS_CODES.has(Number(error?.status ?? error?.code));

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const convertContentsToOpenAIMessages = (contents, systemInstruction) => {
    const messages = [];
    if (systemInstruction) {
        messages.push({ role: 'system', content: systemInstruction });
    }
    for (const entry of Array.isArray(contents) ? contents : []) {
        const role = entry?.role === 'model' ? 'assistant' : 'user';
        const text = Array.isArray(entry?.parts)
            ? entry.parts.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('\n').trim()
            : typeof entry?.content === 'string'
                ? entry.content
                : '';
        if (text) {
            messages.push({ role, content: text });
        }
    }
    return messages;
};

const SAFE_TOOL_RESULT_KEYS = [
    'created',
    'proposed',
    'no_matching_room',
    'error',
    'missing_information',
    'requires_login',
    'confirmation_required',
];

const summarizeToolResultForTrace = (result) => {
    if (!result || typeof result !== 'object') return {};
    const summary = {};
    for (const key of SAFE_TOOL_RESULT_KEYS) {
        if (result[key] !== undefined) {
            summary[key] = result[key];
        }
    }
    if (Array.isArray(result.room_types)) {
        summary.room_types_count = result.room_types.length;
    }
    if (Array.isArray(result.policies)) {
        summary.policies_count = result.policies.length;
    }
    return summary;
};

const extractReasoningTokens = (usage) =>
    Number(
        usage?.completion_tokens_details?.reasoning_tokens ??
        usage?.reasoning_tokens
    ) || 0;

const callOpenRouterChat = async ({
    config,
    messages,
    tools,
    maxTokens = config.maxTokens || DEFAULT_OPENROUTER_MAX_TOKENS,
    temperature = DEFAULT_TEMPERATURE,
    signal,
    fetchImpl = globalThis.fetch,
}) => {
    if (typeof fetchImpl !== 'function') {
        throw new Error('Fetch API không khả dụng trong môi trường Node hiện tại');
    }

    const headers = {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
    };
    if (config.siteUrl) headers['HTTP-Referer'] = config.siteUrl;
    if (config.appName) headers['X-Title'] = config.appName;

    const body = {
        model: config.model,
        messages,
        temperature,
        max_tokens: maxTokens,
        reasoning: config.reasoning || { enabled: false },
        provider: config.providerRouting,
    };
    if (Array.isArray(tools) && tools.length > 0) {
        body.tools = tools;
        body.tool_choice = 'auto';
    }

    const res = await fetchImpl(OPENROUTER_CHAT_URL, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal,
    });

    if (!res.ok) {
        const err = new Error(`OpenRouter API error (HTTP ${res.status})`);
        err.status = res.status;
        if (res.status === 402) {
            console.error('[Chatbot] hết tín dụng OpenRouter (HTTP 402)');
        }
        throw err;
    }

    const data = await res.json();
    const promptTokens = Number(data?.usage?.prompt_tokens) || 0;
    const completionTokens = Number(data?.usage?.completion_tokens) || 0;
    const reasoningTokens = extractReasoningTokens(data?.usage);
    const totalTokens =
        Number(data?.usage?.total_tokens) || promptTokens + completionTokens;
    const finishReason = data?.choices?.[0]?.finish_reason || null;
    const dailyTotalTokens = recordTokenUsage(totalTokens);

    console.info(
        '[Chatbot Usage]',
        JSON.stringify({
            provider: 'openrouter',
            actualProvider: data?.provider || null,
            model: data?.model || config.model,
            finishReason,
            promptTokens,
            completionTokens,
            reasoningTokens,
            totalTokens,
            dailyTotalTokens,
        })
    );

    return {
        data,
        finishReason,
        usage: {
            promptTokens,
            completionTokens,
            reasoningTokens,
            totalTokens,
            model: data?.model || config.model,
            actualProvider: data?.provider || null,
        },
    };
};

const generateWithOpenRouterTools = async ({
    config,
    contents,
    user,
    message,
    history,
    sessionId,
    executeTool = executeChatTool,
    fetchImpl = globalThis.fetch,
    collectTrace = false,
}) => {
    let bookingDraft = null;
    let bookingProposal = null;
    let bookingDraftNotice = null;
    let toolRounds = 0;
    let proposalCreated = false;
    const accumulatedUsage = {
        promptTokens: 0,
        completionTokens: 0,
        reasoningTokens: 0,
        totalTokens: 0,
    };
    const trace = collectTrace ? { apiTurns: [], toolCalls: [] } : null;

    const bookingFallbackResult = () => ({
        response: {
            text: bookingDraft
                ? 'Mình đã tạo bản giữ phòng tạm thời. Vui lòng kiểm tra thông tin bên dưới.'
                : 'Mình đã tạo đề xuất đặt phòng. Đề xuất chưa giữ phòng; vui lòng kiểm tra thông tin bên dưới.',
        },
        bookingDraft,
        bookingProposal,
        bookingDraftNotice,
        usage: accumulatedUsage,
        ...(trace ? { trace } : {}),
    });

    if (isDailyTokenBudgetExceeded()) {
        return {
            response: { text: BUDGET_EXCEEDED_ANSWER },
            bookingDraft: null,
            bookingProposal: null,
            bookingDraftNotice: null,
            budgetExceeded: true,
            usage: accumulatedUsage,
            ...(trace ? { trace } : {}),
        };
    }

    const baseMaxTokens = config.maxTokens || DEFAULT_OPENROUTER_MAX_TOKENS;
    const messages = convertContentsToOpenAIMessages(contents, buildSystemPrompt());
    let finalText = '';
    let lastFinishReason = null;
    let lastToolCallsCount = 0;

    while (true) {
        if (isDailyTokenBudgetExceeded()) {
            if (bookingDraft || bookingProposal) return bookingFallbackResult();
            return {
                response: { text: BUDGET_EXCEEDED_ANSWER },
                bookingDraft: null,
                bookingProposal: null,
                bookingDraftNotice: null,
                budgetExceeded: true,
                usage: accumulatedUsage,
                ...(trace ? { trace } : {}),
            };
        }

        const invokeWithRetry = async (requestedMaxTokens) => {
            for (let attempt = 0; ; attempt++) {
                const controller = new AbortController();
                const timeoutId = setTimeout(() => controller.abort(), getTimeoutMs());
                try {
                    const res = await callOpenRouterChat({
                        config,
                        messages,
                        tools: OPENAI_CHAT_TOOLS,
                        maxTokens: requestedMaxTokens,
                        temperature: DEFAULT_TEMPERATURE,
                        signal: controller.signal,
                        fetchImpl,
                    });
                    clearTimeout(timeoutId);
                    return res;
                } catch (error) {
                    clearTimeout(timeoutId);
                    if (attempt < getMaxRetries() - 1 && isRetryableError(error)) {
                        await delay(INITIAL_RETRY_DELAY_MS * Math.pow(2, attempt));
                        continue;
                    }
                    throw error;
                }
            }
        };

        let apiResult;
        try {
            apiResult = await invokeWithRetry(baseMaxTokens);
        } catch (error) {
            if (bookingDraft || bookingProposal) {
                console.error('[Chatbot] OpenRouter failed after creating booking data:', error.message);
                return bookingFallbackResult();
            }
            throw error;
        }

        const recordApiTurn = (res) => {
            accumulatedUsage.promptTokens += res.usage.promptTokens;
            accumulatedUsage.completionTokens += res.usage.completionTokens;
            accumulatedUsage.reasoningTokens += res.usage.reasoningTokens;
            accumulatedUsage.totalTokens += res.usage.totalTokens;
            const msg = res.data?.choices?.[0]?.message || {};
            const tCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
            lastFinishReason = res.finishReason;
            lastToolCallsCount = tCalls.length;
            if (trace) {
                trace.apiTurns.push({
                    turn: trace.apiTurns.length + 1,
                    finish_reason: res.finishReason,
                    reasoning_tokens: res.usage.reasoningTokens,
                    prompt_tokens: res.usage.promptTokens,
                    completion_tokens: res.usage.completionTokens,
                    tool_calls_count: tCalls.length,
                });
            }
            return { assistantMessage: msg, toolCalls: tCalls };
        };

        let { assistantMessage, toolCalls } = recordApiTurn(apiResult);
        let candidateText = typeof assistantMessage.content === 'string'
            ? assistantMessage.content.trim()
            : '';

        const isTruncatedOrEmpty =
            apiResult.finishReason === 'length' ||
            (toolCalls.length === 0 && !candidateText);

        if (isTruncatedOrEmpty) {
            console.warn(
                '[Chatbot] OpenRouter truncated or empty response; retrying once with doubled max_tokens:',
                JSON.stringify({
                    finishReason: apiResult.finishReason,
                    reasoningTokens: apiResult.usage.reasoningTokens,
                    previousMaxTokens: baseMaxTokens,
                    retryMaxTokens: baseMaxTokens * 2,
                })
            );
            if (!isDailyTokenBudgetExceeded()) {
                try {
                    apiResult = await invokeWithRetry(baseMaxTokens * 2);
                    ({ assistantMessage, toolCalls } = recordApiTurn(apiResult));
                    candidateText = typeof assistantMessage.content === 'string'
                        ? assistantMessage.content.trim()
                        : '';
                } catch (error) {
                    if (bookingDraft || bookingProposal) {
                        console.error('[Chatbot] OpenRouter retry failed after creating booking data:', error.message);
                        return bookingFallbackResult();
                    }
                    throw error;
                }
            }
        }

        if (toolCalls.length === 0) {
            finalText = candidateText;
            break;
        }

        if (toolRounds >= MAX_TOOL_ROUNDS) {
            if (bookingDraft || bookingProposal) {
                console.error('[Chatbot] OpenRouter exceeded the maximum tool-call rounds after creating booking data.');
                return bookingFallbackResult();
            }
            throw new Error('OpenRouter exceeded the maximum tool-call rounds');
        }
        toolRounds += 1;

        messages.push({
            role: 'assistant',
            content: assistantMessage.content ?? null,
            tool_calls: toolCalls,
        });

        for (const call of toolCalls) {
            const toolName = call?.function?.name || '';
            const rawArgs = call?.function?.arguments;
            let parsedArgs = {};
            let parseError = null;

            if (typeof rawArgs === 'string' && rawArgs.trim()) {
                try {
                    const parsed = JSON.parse(rawArgs);
                    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                        parsedArgs = parsed;
                    } else {
                        parseError = 'Đối số công cụ phải là JSON object hợp lệ.';
                    }
                } catch {
                    parseError = 'Đối số công cụ không phải JSON hợp lệ.';
                }
            } else if (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)) {
                parsedArgs = rawArgs;
            }

            let result;
            if (parseError) {
                result = { error: parseError };
            } else {
                result = await executeTool({
                    name: toolName,
                    args: parsedArgs,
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
            }

            if (trace) {
                trace.toolCalls.push({
                    round: toolRounds,
                    name: toolName,
                    args: parseError ? { _rawInvalidJson: true } : parsedArgs,
                    resultSummary: summarizeToolResultForTrace(result),
                });
            }

            messages.push({
                role: 'tool',
                tool_call_id: call.id,
                name: toolName,
                content: JSON.stringify(result),
            });
        }
    }

    return {
        response: { text: finalText },
        bookingDraft,
        bookingProposal,
        bookingDraftNotice,
        usage: accumulatedUsage,
        diagnostics: {
            provider: 'openrouter',
            finishReason: lastFinishReason,
            toolCallsCount: lastToolCallsCount,
        },
        ...(trace ? { trace } : {}),
    };
};

const generateWithTools = async ({
    ai,
    contents,
    user,
    message,
    history,
    sessionId,
    executeTool = executeChatTool,
    fetchImpl = globalThis.fetch,
    collectTrace = false,
}) => {
    if (ai?.provider === 'openrouter') {
        return generateWithOpenRouterTools({
            config: ai.config,
            contents,
            user,
            message,
            history,
            sessionId,
            executeTool,
            fetchImpl,
            collectTrace,
        });
    }

    let response;
    let bookingDraft = null;
    let bookingProposal = null;
    let bookingDraftNotice = null;
    let toolRounds = 0;
    let proposalCreated = false;
    let hasGeminiUsage = false;
    const accumulatedUsage = {
        promptTokens: 0,
        completionTokens: 0,
        reasoningTokens: 0,
        totalTokens: 0,
    };
    const trace = collectTrace ? { apiTurns: [], toolCalls: [] } : null;

    const bookingFallbackResult = () => ({
        response: {
            text: bookingDraft
                ? 'Mình đã tạo bản giữ phòng tạm thời. Vui lòng kiểm tra thông tin bên dưới.'
                : 'Mình đã tạo đề xuất đặt phòng. Đề xuất chưa giữ phòng; vui lòng kiểm tra thông tin bên dưới.',
        },
        bookingDraft,
        bookingProposal,
        bookingDraftNotice,
        usage: hasGeminiUsage ? accumulatedUsage : null,
        ...(trace ? { trace } : {}),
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
                        maxOutputTokens: DEFAULT_MAX_TOKENS,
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

        const usageMeta = response?.usageMetadata;
        const promptTokens = Number(usageMeta?.promptTokenCount) || 0;
        const completionTokens = Number(usageMeta?.candidatesTokenCount) || 0;
        const reasoningTokens = Number(usageMeta?.thoughtsTokenCount) || 0;
        const totalTokens = Number(usageMeta?.totalTokenCount) || (promptTokens + completionTokens);
        if (usageMeta && (totalTokens > 0 || promptTokens > 0 || completionTokens > 0)) {
            hasGeminiUsage = true;
            accumulatedUsage.promptTokens += promptTokens;
            accumulatedUsage.completionTokens += completionTokens;
            accumulatedUsage.reasoningTokens += reasoningTokens;
            accumulatedUsage.totalTokens += totalTokens;
        }

        const functionCalls = response?.functionCalls || [];
        if (trace) {
            trace.apiTurns.push({
                turn: trace.apiTurns.length + 1,
                finish_reason: response?.candidates?.[0]?.finishReason || null,
                reasoning_tokens: reasoningTokens,
                prompt_tokens: promptTokens,
                completion_tokens: completionTokens,
                tool_calls_count: functionCalls.length,
            });
        }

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
            if (trace) {
                trace.toolCalls.push({
                    round: toolRounds,
                    name: call.name,
                    args: call.args || {},
                    resultSummary: summarizeToolResultForTrace(result),
                });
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

    return {
        response,
        bookingDraft,
        bookingProposal,
        bookingDraftNotice,
        usage: hasGeminiUsage ? accumulatedUsage : null,
        diagnostics: {
            provider: 'gemini',
            finishReason: response?.candidates?.[0]?.finishReason || null,
            toolCallsCount: (response?.functionCalls || []).length,
        },
        ...(trace ? { trace } : {}),
    };
};

async function checkGeminiConnection({ fetchImpl = globalThis.fetch } = {}) {
    const provider = getChatbotProvider();
    if (provider === 'openrouter') {
        const config = getOpenRouterConfig();
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), getTimeoutMs());
        try {
            const { data } = await callOpenRouterChat({
                config,
                messages: [{ role: 'user', content: 'Reply with OK.' }],
                maxTokens: 5,
                temperature: 0,
                signal: controller.signal,
                fetchImpl,
            });
            const text = data?.choices?.[0]?.message?.content;
            if (!text) {
                throw new Error('OpenRouter API không phản hồi');
            }
            return true;
        } finally {
            clearTimeout(timeoutId);
        }
    }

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

module.exports = {
    OPENROUTER_CHAT_URL,
    BUDGET_EXCEEDED_ANSWER,
    getChatbotProvider,
    getOpenRouterConfig,
    getDailyTokenBudget,
    getDailyTokenUsage,
    isDailyTokenBudgetExceeded,
    recordTokenUsage,
    resetDailyTokenUsage,
    getAI,
    generateWithTools,
    checkGeminiConnection,
};
