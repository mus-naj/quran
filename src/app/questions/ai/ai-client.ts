import { instructions } from './ai-answer.mjs';
import { Provider } from './ai-models';

export type AiErrorCode =
    | 'key' | 'permission' | 'credit' | 'rate' | 'model' | 'busy' | 'network' | 'unreadable' | 'refused' | 'cut' | 'empty' | 'other';

/** Carries a code only. A service's own error text can repeat part of the key, so it is never shown or logged. */
export class AiError extends Error {
    constructor(readonly code: AiErrorCode) {
        super(code);
    }
}

/** An MCP tools/call result, with what the page shows about the step. */
export interface ToolResult {
    content: Array<{ type: 'text'; text: string }>;
    isError: boolean;
    _meta: { title: string; summary: string; count: number; href?: string; failed?: boolean };
}

export interface ToolServer {
    listTools(): Promise<{ tools: Array<{ name: string; description: string; inputSchema: { type: 'object'; [key: string]: unknown } }> }>;
    callTool(call: { name: string; arguments: unknown }, options: { signal: AbortSignal }): Promise<ToolResult>;
}

export interface AskOptions {
    provider: Provider;
    key: string;
    model: string;
    question: string;
    tools: ToolServer;
    signal: AbortSignal;
    /** The text of the current reply so far. A later reply replaces the text written before a search. */
    onText(text: string): void;
    onStep(step: ToolResult['_meta']): void;
}

/** After this many rounds of searches the model must answer with what it has, which also bounds the cost. */
const maxRounds = 8;
const maxTokens = 32_000;

// The visitor's key goes straight from the browser to its own service. Both libraries ask for this to be stated,
// because it would be unsafe with a key of the site's owner. No key of the site's owner exists here.
const browserKey = { dangerouslyAllowBrowser: true, maxRetries: 2 };

// Each library loads only when a key for its service is used.
async function claudeClient(key: string) {
    const { default: Anthropic } = await import('@anthropic-ai/sdk');
    return new Anthropic({ apiKey: key, authToken: null, baseURL: 'https://api.anthropic.com', ...browserKey });
}

async function openaiClient(key: string) {
    const { default: OpenAI } = await import('openai');
    return new OpenAI({ apiKey: key, organization: null, project: null, baseURL: 'https://api.openai.com/v1', ...browserKey });
}

function explain(error: unknown, signal: AbortSignal): unknown {
    if (signal.aborted || error instanceof AiError) return error;
    const { status, type, code, error: body } = (error ?? {}) as { status?: number; type?: string; code?: string; error?: unknown };
    // Claude reports an empty balance as a 400 or 402, OpenAI as a 429 with this code.
    if (status === 402 || type === 'billing_error' || code === 'insufficient_quota' || (status === 400 && /credit balance/i.test(JSON.stringify(body ?? ''))))
        return new AiError('credit');
    if (status === 401) return new AiError('key');
    if (status === 403) return new AiError('permission');
    if (status === 404) return new AiError('model');
    if (status === 429) return new AiError('rate');
    if (status !== undefined && status >= 500) return new AiError('busy');
    return new AiError(status === undefined ? 'network' : 'other');
}

/** Ask the service about the chosen model. It costs nothing and shows at once whether the key works. */
export async function checkKey(provider: Provider, key: string, model: string, signal: AbortSignal): Promise<void> {
    try {
        if (provider === 'claude') await (await claudeClient(key)).models.retrieve(model, {}, { signal });
        else await (await openaiClient(key)).models.retrieve(model, { signal });
    } catch (error) {
        const reason = explain(error, signal);
        // A key limited to answering may not be allowed to read model details.
        if (reason instanceof AiError && reason.code === 'permission') return;
        throw reason;
    }
}

export async function askAi(options: AskOptions): Promise<string> {
    try {
        const text = await (options.provider === 'claude' ? askClaude(options) : askOpenAi(options));
        if (!text.trim()) throw new AiError('empty');
        return text;
    } catch (error) {
        const reason = explain(error, options.signal);
        // OpenAI leaves out the header that lets a page read some refusals, such as a revoked key,
        // so the browser reports them like a lost connection.
        if (options.provider === 'openai' && reason instanceof AiError && reason.code === 'network') throw new AiError('unreadable');
        throw reason;
    }
}

async function callTool({ tools, signal, onStep }: AskOptions, name: string, input: unknown): Promise<{ text: string; isError: boolean }> {
    const result = await tools.callTool({ name, arguments: input }, { signal });
    onStep(result._meta);
    return { text: result.content.map((part) => part.text).join('\n'), isError: result.isError };
}

async function askClaude(options: AskOptions): Promise<string> {
    const { model, question, signal, onText } = options;
    const client = await claudeClient(options.key);
    const { tools } = await options.tools.listTools();
    type Params = Parameters<typeof client.beta.messages.stream>[0];
    const messages: Params['messages'] = [{ role: 'user', content: question }];

    for (let round = 0; ; round++) {
        let text = '';
        const stream = client.beta.messages.stream({
            model,
            max_tokens: maxTokens,
            system: instructions,
            // Each round resends the conversation; the unchanged part is read from the cache at a lower price.
            cache_control: { type: 'ephemeral' },
            output_config: { effort: 'medium' },
            tools: tools.map((tool) => ({ name: tool.name, description: tool.description, input_schema: tool.inputSchema })),
            tool_choice: { type: round < maxRounds ? 'auto' : 'none' },
            messages,
            // If a safety check wrongly stops a question, Claude's service retries it on another Claude model.
            ...(model.startsWith('claude-haiku') ? {} : { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }),
        }, { signal });
        stream.on('text', (part) => onText((text += part)));
        const reply = await stream.finalMessage();

        if (reply.stop_reason === 'refusal') throw new AiError('refused');
        if (reply.stop_reason === 'max_tokens' || reply.stop_reason === 'model_context_window_exceeded') throw new AiError('cut');
        if (reply.stop_reason !== 'tool_use') return text;

        messages.push({ role: 'assistant', content: reply.content });
        const calls = reply.content.filter((block) => block.type === 'tool_use');
        messages.push({
            role: 'user',
            content: await Promise.all(calls.map(async (call) => {
                const result = await callTool(options, call.name, call.input);
                return { type: 'tool_result' as const, tool_use_id: call.id, content: result.text, is_error: result.isError };
            })),
        });
    }
}

async function askOpenAi(options: AskOptions): Promise<string> {
    const { model, question, signal, onText } = options;
    const client = await openaiClient(options.key);
    const { toResponseInputItems } = await import('openai/lib/responses/ResponseInputItems');
    const { tools } = await options.tools.listTools();
    const input: Parameters<typeof toResponseInputItems>[0] extends Iterable<infer Item> ? Item[] : never = [{ role: 'user', content: question }];

    for (let round = 0; ; round++) {
        let text = '';
        const stream = client.responses.stream({
            model,
            instructions,
            input: toResponseInputItems(input),
            // Do not keep the visitor's questions in their OpenAI account.
            store: false,
            max_output_tokens: maxTokens,
            reasoning: { effort: 'medium' },
            // The tools have optional arguments, which strict mode does not allow. callTool() checks them.
            tools: tools.map((tool) => ({ type: 'function' as const, name: tool.name, description: tool.description, parameters: tool.inputSchema, strict: false })),
            tool_choice: round < maxRounds ? 'auto' : 'none',
        }, { signal });
        stream.on('response.output_text.delta', (event) => onText((text += event.delta)));
        const reply = await stream.finalResponse();

        if (reply.status === 'incomplete') throw new AiError(reply.incomplete_details?.reason === 'content_filter' ? 'refused' : 'cut');
        if (reply.status === 'failed') throw new AiError('busy');
        const calls = reply.output.filter((item) => item.type === 'function_call');
        if (!calls.length) {
            const refused = reply.output.some((item) => item.type === 'message' && item.content.some((part) => part.type === 'refusal'));
            if (refused && !text) throw new AiError('refused');
            return text;
        }

        input.push(...reply.output);
        input.push(...await Promise.all(calls.map(async (call) => {
            let args: unknown;
            try { args = JSON.parse(call.arguments); } catch { args = null; }
            return { type: 'function_call_output' as const, call_id: call.call_id, output: (await callTool(options, call.name, args)).text };
        })));
    }
}
