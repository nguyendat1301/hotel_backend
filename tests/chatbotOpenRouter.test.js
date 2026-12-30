const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const {
    OPENROUTER_CHAT_URL,
    BUDGET_EXCEEDED_ANSWER,
    getChatbotProvider,
    getOpenRouterConfig,
    getDailyTokenUsage,
    recordTokenUsage,
    resetDailyTokenUsage,
    getAI,
    generateWithTools,
    checkGeminiConnection,
} = require('../services/chatbotGenerationService');
const { OPENAI_CHAT_TOOLS } = require('../services/chatbotToolService');
const { generateAnswer } = require('../services/chatbotService');

const ENV_KEYS = [
    'CHATBOT_PROVIDER',
    'OPENROUTER_API_KEY',
    'OPENROUTER_MODEL',
    'OPENROUTER_SITE_URL',
    'OPENROUTER_APP_NAME',
    'OPENROUTER_MAX_PRICE_PROMPT',
    'OPENROUTER_MAX_PRICE_COMPLETION',
    'OPENROUTER_MAX_TOKENS',
    'OPENROUTER_REASONING_EFFORT',
    'CHATBOT_DAILY_TOKEN_BUDGET',
    'CHATBOT_MAX_RETRIES',
    'CHATBOT_TIMEOUT_MS',
];

const savedEnv = {};

const makeJsonResponse = (status, body) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
});

beforeEach(() => {
    for (const key of ENV_KEYS) {
        savedEnv[key] = process.env[key];
    }
    process.env.CHATBOT_PROVIDER = 'openrouter';
    process.env.OPENROUTER_API_KEY = 'sk-or-test-fake-key-123456';
    process.env.OPENROUTER_MODEL = 'test-org/test-model';
    process.env.OPENROUTER_SITE_URL = 'https://lakeside.example.test';
    process.env.OPENROUTER_APP_NAME = 'LakeSide Hotel Test';
    process.env.OPENROUTER_MAX_PRICE_PROMPT = '0.8';
    process.env.OPENROUTER_MAX_PRICE_COMPLETION = '2.5';
    process.env.CHATBOT_DAILY_TOKEN_BUDGET = '400000';
    process.env.CHATBOT_MAX_RETRIES = '3';
    process.env.CHATBOT_TIMEOUT_MS = '5000';
    resetDailyTokenUsage();
});

afterEach(() => {
    for (const key of ENV_KEYS) {
        if (savedEnv[key] === undefined) {
            delete process.env[key];
        } else {
            process.env[key] = savedEnv[key];
        }
    }
    resetDailyTokenUsage();
});

describe('OpenRouter chatbot provider configuration and routing', () => {
    it('defaults CHATBOT_PROVIDER to gemini and fails clearly when openrouter key or model is missing', () => {
        delete process.env.CHATBOT_PROVIDER;
        assert.equal(getChatbotProvider(), 'gemini');

        process.env.CHATBOT_PROVIDER = 'openrouter';
        assert.equal(getChatbotProvider(), 'openrouter');

        process.env.OPENROUTER_API_KEY = '';
        assert.throws(() => getAI(), /OPENROUTER_API_KEY/);

        process.env.OPENROUTER_API_KEY = 'sk-or-test-fake-key';
        process.env.OPENROUTER_MODEL = '';
        assert.throws(() => getAI(), /OPENROUTER_MODEL/);
    });

    it('applies OpenRouter provider routing with conservative default max_price when omitted', () => {
        delete process.env.OPENROUTER_MAX_PRICE_PROMPT;
        delete process.env.OPENROUTER_MAX_PRICE_COMPLETION;

        const cfg = getOpenRouterConfig();
        assert.deepEqual(cfg.providerRouting, {
            require_parameters: true,
            data_collection: 'deny',
            max_price: {
                prompt: 1,
                completion: 3,
            },
        });
    });

    it('sends OpenAI-compatible payload, provider routing, optional headers, and logs usage metrics without leaking secrets or message text', async () => {
        const requests = [];
        const infoLogs = [];
        const origInfo = console.info;
        console.info = (...args) => infoLogs.push(args.join(' '));

        try {
            const fetchImpl = async (url, options) => {
                requests.push({ url, options, parsedBody: JSON.parse(options.body) });
                return makeJsonResponse(200, {
                    model: 'test-org/test-model',
                    provider: 'TestProvider',
                    choices: [{ message: { role: 'assistant', content: 'Xin chào quý khách!' } }],
                    usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 },
                });
            };

            const ai = getAI();
            const result = await generateWithTools({
                ai,
                contents: [{ role: 'user', parts: [{ text: 'SECRET_GUEST_TEXT_DO_NOT_LOG' }] }],
                user: null,
                message: 'SECRET_GUEST_TEXT_DO_NOT_LOG',
                history: [],
                sessionId: 'sess-1',
                fetchImpl,
            });

            assert.equal(result.response.text, 'Xin chào quý khách!');
            assert.equal(requests.length, 1);
            assert.equal(requests[0].url, OPENROUTER_CHAT_URL);
            assert.equal(requests[0].options.headers.Authorization, 'Bearer sk-or-test-fake-key-123456');
            assert.equal(requests[0].options.headers['HTTP-Referer'], 'https://lakeside.example.test');
            assert.equal(requests[0].options.headers['X-Title'], 'LakeSide Hotel Test');

            const body = requests[0].parsedBody;
            assert.equal(body.model, 'test-org/test-model');
            assert.equal(body.temperature, 0.2);
            assert.equal(body.max_tokens, 900);
            assert.deepEqual(body.reasoning, { enabled: false });
            assert.equal(body.tool_choice, 'auto');
            assert.equal(body.tools.length, OPENAI_CHAT_TOOLS.length);
            assert.deepEqual(body.provider, {
                require_parameters: true,
                data_collection: 'deny',
                max_price: { prompt: 0.8, completion: 2.5 },
            });
            assert.equal(body.messages[0].role, 'system');
            assert.equal(body.messages[1].role, 'user');

            assert.equal(getDailyTokenUsage().totalTokens, 150);
            assert.ok(infoLogs.some((line) => line.includes('[Chatbot Usage]') && line.includes('TestProvider') && line.includes('150')));
            assert.equal(infoLogs.some((line) => line.includes('sk-or-test-fake-key')), false);
            assert.equal(infoLogs.some((line) => line.includes('SECRET_GUEST_TEXT_DO_NOT_LOG')), false);
        } finally {
            console.info = origInfo;
        }
    });
});

describe('OpenRouter tool calling, error handling, and token budget', () => {
    it('handles single tool_call and multiple tool_calls in one turn while capping bookingProposal to at most one', async () => {
        let turn = 0;
        const sentPayloads = [];
        const fetchImpl = async (_url, options) => {
            sentPayloads.push(JSON.parse(options.body));
            turn += 1;
            if (turn === 1) {
                return makeJsonResponse(200, {
                    choices: [{
                        message: {
                            role: 'assistant',
                            content: null,
                            tool_calls: [
                                {
                                    id: 'call_1',
                                    type: 'function',
                                    function: { name: 'get_room_types', arguments: '{}' },
                                },
                                {
                                    id: 'call_2',
                                    type: 'function',
                                    function: { name: 'create_booking_draft', arguments: '{"room_type_id":1}' },
                                },
                                {
                                    id: 'call_3',
                                    type: 'function',
                                    function: { name: 'create_booking_draft', arguments: '{"room_type_id":2}' },
                                },
                            ],
                        },
                    }],
                    usage: { prompt_tokens: 100, completion_tokens: 40, total_tokens: 140 },
                });
            }
            return makeJsonResponse(200, {
                choices: [{ message: { role: 'assistant', content: 'Đã tạo đề xuất cho bạn.' } }],
                usage: { prompt_tokens: 180, completion_tokens: 20, total_tokens: 200 },
            });
        };

        const allowFlags = [];
        const executeTool = async ({ name, args, allowDraftCreation }) => {
            if (name === 'get_room_types') return { room_types: [{ id: 1, name: 'Deluxe' }] };
            allowFlags.push(allowDraftCreation);
            if (!allowDraftCreation) return { error: 'Chỉ tạo tối đa một đề xuất mỗi lượt.' };
            return { proposed: true, bookingProposal: { id: 'prop-1', room_type_id: args.room_type_id } };
        };

        const res = await generateWithTools({
            ai: getAI(),
            contents: [{ role: 'user', parts: [{ text: 'Đặt phòng Deluxe' }] }],
            user: { id: 10 },
            message: 'Đặt phòng Deluxe',
            history: [],
            sessionId: 'sess-multi',
            executeTool,
            fetchImpl,
        });

        assert.equal(res.response.text, 'Đã tạo đề xuất cho bạn.');
        assert.deepEqual(res.bookingProposal, { id: 'prop-1', room_type_id: 1 });
        assert.deepEqual(allowFlags, [true, false]);
        assert.equal(res.usage.totalTokens, 340);

        // Verify tool messages sent back on turn 2 carry matching tool_call_id
        const secondMessages = sentPayloads[1].messages;
        const toolMsgs = secondMessages.filter((m) => m.role === 'tool');
        assert.deepEqual(toolMsgs.map((m) => m.tool_call_id), ['call_1', 'call_2', 'call_3']);
    });

    it('returns an error message to the model instead of throwing when tool_call arguments JSON is malformed', async () => {
        let turn = 0;
        let secondPayload = null;
        let toolExecuted = false;

        const fetchImpl = async (_url, options) => {
            turn += 1;
            if (turn === 1) {
                return makeJsonResponse(200, {
                    choices: [{
                        message: {
                            role: 'assistant',
                            content: null,
                            tool_calls: [{
                                id: 'call_bad_json',
                                type: 'function',
                                function: { name: 'check_availability', arguments: '{broken-json' },
                            }],
                        },
                    }],
                    usage: { prompt_tokens: 50, completion_tokens: 20, total_tokens: 70 },
                });
            }
            secondPayload = JSON.parse(options.body);
            return makeJsonResponse(200, {
                choices: [{ message: { role: 'assistant', content: 'Vui lòng cung cấp lại ngày.' } }],
                usage: { prompt_tokens: 80, completion_tokens: 15, total_tokens: 95 },
            });
        };

        const res = await generateWithTools({
            ai: getAI(),
            contents: [{ role: 'user', parts: [{ text: 'Kiểm tra phòng' }] }],
            user: null,
            message: 'Kiểm tra phòng',
            history: [],
            sessionId: 'sess-bad-json',
            executeTool: async () => {
                toolExecuted = true;
                return {};
            },
            fetchImpl,
        });

        assert.equal(toolExecuted, false);
        assert.equal(res.response.text, 'Vui lòng cung cấp lại ngày.');
        const toolMsg = secondPayload.messages.find((m) => m.role === 'tool');
        assert.equal(toolMsg.tool_call_id, 'call_bad_json');
        assert.match(toolMsg.content, /JSON hợp lệ/);
    });

    it('logs credit exhaustion on HTTP 402 without retrying and surfaces status 402', async () => {
        let callCount = 0;
        const errors = [];
        const origError = console.error;
        console.error = (...args) => errors.push(args.join(' '));

        try {
            const fetchImpl = async () => {
                callCount += 1;
                return makeJsonResponse(402, { error: { message: 'Insufficient credits' } });
            };

            await assert.rejects(
                () => generateWithTools({
                    ai: getAI(),
                    contents: [{ role: 'user', parts: [{ text: 'Xin chào' }] }],
                    user: null,
                    message: 'Xin chào',
                    history: [],
                    sessionId: 'sess-402',
                    fetchImpl,
                }),
                (err) => err.status === 402
            );

            assert.equal(callCount, 1);
            assert.ok(errors.some((line) => line.includes('hết tín dụng OpenRouter')));
        } finally {
            console.error = origError;
        }
    });

    it('retries on HTTP 429 and succeeds when a subsequent attempt returns 200', async () => {
        let callCount = 0;
        const fetchImpl = async () => {
            callCount += 1;
            if (callCount === 1) {
                return makeJsonResponse(429, { error: { message: 'Rate limited' } });
            }
            return makeJsonResponse(200, {
                choices: [{ message: { role: 'assistant', content: 'Thành công sau retry.' } }],
                usage: { prompt_tokens: 40, completion_tokens: 10, total_tokens: 50 },
            });
        };

        const res = await generateWithTools({
            ai: getAI(),
            contents: [{ role: 'user', parts: [{ text: 'Hỏi giờ nhận phòng' }] }],
            user: null,
            message: 'Hỏi giờ nhận phòng',
            history: [],
            sessionId: 'sess-429',
            fetchImpl,
        });

        assert.equal(callCount, 2);
        assert.equal(res.response.text, 'Thành công sau retry.');
    });

    it('aborts on timeout and returns bookingProposal fallback when API fails after creating a proposal', async () => {
        process.env.CHATBOT_TIMEOUT_MS = '30';
        process.env.CHATBOT_MAX_RETRIES = '1';

        // 1) Pure timeout without proposal -> throws AbortError
        const slowFetch = (_url, { signal }) =>
            new Promise((_resolve, reject) => {
                signal.addEventListener('abort', () => {
                    const err = new Error('Aborted');
                    err.name = 'AbortError';
                    reject(err);
                });
            });

        await assert.rejects(
            () => generateWithTools({
                ai: getAI(),
                contents: [{ role: 'user', parts: [{ text: 'Xin chào' }] }],
                user: null,
                message: 'Xin chào',
                history: [],
                sessionId: 'sess-timeout',
                fetchImpl: slowFetch,
            }),
            (err) => err.name === 'AbortError'
        );

        // 2) Turn 1 creates bookingProposal, Turn 2 fails with 503 -> returns fallback with bookingProposal
        process.env.CHATBOT_TIMEOUT_MS = '5000';
        let turn = 0;
        const failAfterProposalFetch = async () => {
            turn += 1;
            if (turn === 1) {
                return makeJsonResponse(200, {
                    choices: [{
                        message: {
                            role: 'assistant',
                            content: null,
                            tool_calls: [{
                                id: 'call_prop',
                                type: 'function',
                                function: { name: 'create_booking_draft', arguments: '{"room_type_id":1}' },
                            }],
                        },
                    }],
                    usage: { prompt_tokens: 60, completion_tokens: 20, total_tokens: 80 },
                });
            }
            return makeJsonResponse(503, { error: { message: 'Upstream unavailable' } });
        };

        const fallbackRes = await generateWithTools({
            ai: getAI(),
            contents: [{ role: 'user', parts: [{ text: 'Đặt phòng' }] }],
            user: { id: 7 },
            message: 'Đặt phòng',
            history: [],
            sessionId: 'sess-fallback',
            executeTool: async () => ({
                proposed: true,
                bookingProposal: { id: 'prop-99', room_name: 'Deluxe' },
            }),
            fetchImpl: failAfterProposalFetch,
        });

        assert.deepEqual(fallbackRes.bookingProposal, { id: 'prop-99', room_name: 'Deluxe' });
        assert.match(fallbackRes.response.text, /đề xuất đặt phòng/i);
    });

    it('blocks API calls and returns friendly overload message once CHATBOT_DAILY_TOKEN_BUDGET is reached', async () => {
        process.env.CHATBOT_DAILY_TOKEN_BUDGET = '100';
        recordTokenUsage(100);

        let fetchCalled = false;
        const fetchImpl = async () => {
            fetchCalled = true;
            return makeJsonResponse(200, {});
        };

        const directRes = await generateWithTools({
            ai: getAI(),
            contents: [{ role: 'user', parts: [{ text: 'Xin chào' }] }],
            user: null,
            message: 'Xin chào',
            history: [],
            sessionId: 'sess-budget',
            fetchImpl,
        });

        assert.equal(fetchCalled, false);
        assert.equal(directRes.budgetExceeded, true);
        assert.equal(directRes.response.text, BUDGET_EXCEEDED_ANSWER);

        const answerRes = await generateAnswer('Khách sạn có hồ bơi không?', [], null, 'sess-budget-2');
        assert.equal(answerRes.answer, BUDGET_EXCEEDED_ANSWER);
    });

    it('validates OpenRouter connectivity in checkGeminiConnection when CHATBOT_PROVIDER=openrouter', async () => {
        const ok = await checkGeminiConnection({
            fetchImpl: async () => makeJsonResponse(200, {
                choices: [{ message: { role: 'assistant', content: 'OK' } }],
                usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 },
            }),
        });
        assert.equal(ok, true);
    });

    it('collects sanitized trace with finish_reason, reasoning_tokens, and non-PII tool summaries when collectTrace=true', async () => {
        let turn = 0;
        const fetchImpl = async () => {
            turn += 1;
            if (turn === 1) {
                return makeJsonResponse(200, {
                    choices: [{
                        finish_reason: 'tool_calls',
                        message: {
                            role: 'assistant',
                            content: null,
                            tool_calls: [{
                                id: 'call_trace_1',
                                type: 'function',
                                function: { name: 'create_booking_draft', arguments: '{"room_type_id":2,"guest_count":2}' },
                            }],
                        },
                    }],
                    usage: {
                        prompt_tokens: 100,
                        completion_tokens: 45,
                        completion_tokens_details: { reasoning_tokens: 25 },
                        total_tokens: 145,
                    },
                });
            }
            return makeJsonResponse(200, {
                choices: [{
                    finish_reason: 'stop',
                    message: { role: 'assistant', content: 'Đã tạo đề xuất.' },
                }],
                usage: {
                    prompt_tokens: 140,
                    completion_tokens: 20,
                    completion_tokens_details: { reasoning_tokens: 5 },
                    total_tokens: 160,
                },
            });
        };

        const res = await generateWithTools({
            ai: getAI(),
            contents: [{ role: 'user', parts: [{ text: 'Đặt phòng Deluxe' }] }],
            user: { id: 10 },
            message: 'Đặt phòng Deluxe',
            history: [],
            sessionId: 'sess-trace',
            collectTrace: true,
            executeTool: async () => ({
                proposed: true,
                confirmation_required: true,
                bookingProposal: { id: 'prop-1', customer_email: 'secret@example.test', phone: '0901234567' },
            }),
            fetchImpl,
        });

        assert.equal(res.trace.apiTurns.length, 2);
        assert.equal(res.trace.apiTurns[0].finish_reason, 'tool_calls');
        assert.equal(res.trace.apiTurns[0].reasoning_tokens, 25);
        assert.equal(res.trace.apiTurns[1].finish_reason, 'stop');
        assert.equal(res.trace.apiTurns[1].reasoning_tokens, 5);
        assert.equal(res.trace.toolCalls.length, 1);
        assert.equal(res.trace.toolCalls[0].name, 'create_booking_draft');
        assert.deepEqual(res.trace.toolCalls[0].args, { room_type_id: 2, guest_count: 2 });
        assert.deepEqual(res.trace.toolCalls[0].resultSummary, {
            proposed: true,
            confirmation_required: true,
        });
        assert.equal(JSON.stringify(res.trace).includes('secret@example.test'), false);
        assert.equal(JSON.stringify(res.trace).includes('0901234567'), false);
    });

    it('warns and retries exactly once with doubled max_tokens when finish_reason is length or response is empty', async () => {
        process.env.OPENROUTER_MAX_TOKENS = '700';
        const sentMaxTokens = [];
        const warnings = [];
        const origWarn = console.warn;
        console.warn = (...args) => warnings.push(args.join(' '));

        try {
            let calls = 0;
            const fetchImpl = async (_url, options) => {
                calls += 1;
                const parsed = JSON.parse(options.body);
                sentMaxTokens.push(parsed.max_tokens);
                assert.deepEqual(parsed.reasoning, { enabled: false });
                if (calls === 1) {
                    return makeJsonResponse(200, {
                        choices: [{ finish_reason: 'length', message: { role: 'assistant', content: '' } }],
                        usage: {
                            prompt_tokens: 80,
                            completion_tokens: 700,
                            completion_tokens_details: { reasoning_tokens: 680 },
                            total_tokens: 780,
                        },
                    });
                }
                return makeJsonResponse(200, {
                    choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Trả lời đầy đủ sau khi tăng max_tokens.' } }],
                    usage: { prompt_tokens: 80, completion_tokens: 40, total_tokens: 120 },
                });
            };

            const res = await generateWithTools({
                ai: getAI(),
                contents: [{ role: 'user', parts: [{ text: 'Đặt phòng' }] }],
                user: null,
                message: 'Đặt phòng',
                history: [],
                sessionId: 'sess-length-retry',
                fetchImpl,
            });

            assert.equal(res.response.text, 'Trả lời đầy đủ sau khi tăng max_tokens.');
            assert.deepEqual(sentMaxTokens, [700, 1400]);
            assert.ok(warnings.some((line) => line.includes('"finishReason":"length"') && line.includes('"reasoningTokens":680')));

            // If retry also returns empty, must NOT retry a second time (total 2 calls)
            let emptyCalls = 0;
            const alwaysEmptyFetch = async () => {
                emptyCalls += 1;
                return makeJsonResponse(200, {
                    choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '' } }],
                    usage: { prompt_tokens: 50, completion_tokens: 0, total_tokens: 50 },
                });
            };
            const emptyRes = await generateWithTools({
                ai: getAI(),
                contents: [{ role: 'user', parts: [{ text: 'Xin chào' }] }],
                user: null,
                message: 'Xin chào',
                history: [],
                sessionId: 'sess-still-empty',
                fetchImpl: alwaysEmptyFetch,
            });
            assert.equal(emptyCalls, 2);
            assert.equal(emptyRes.response.text, '');
        } finally {
            console.warn = origWarn;
        }
    });
});
