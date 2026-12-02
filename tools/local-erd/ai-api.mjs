import { consumeProviderStream } from './ai-execution.mjs';
import { DomainLayoutError } from './ai-errors.mjs';

export const apiConnections = {
    'openai-api': {
        label: 'OpenAI API',
        variable: 'OPENAI_API_KEY',
        url: 'https://api.openai.com/v1/models',
    },
    'anthropic-api': {
        label: 'Anthropic API',
        variable: 'ANTHROPIC_API_KEY',
        url: 'https://api.anthropic.com/v1/models?limit=100',
    },
    'gemini-api': {
        label: 'Gemini API',
        variable: 'GEMINI_API_KEY',
        url: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000',
    },
};
export const validModelId = (value) =>
    typeof value === 'string' &&
    /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,199}$/.test(value);
const headersFor = (connection, key) =>
    connection === 'anthropic-api'
        ? { 'x-api-key': key, 'anthropic-version': '2023-06-01' }
        : connection === 'gemini-api'
          ? { 'x-goog-api-key': key }
          : { Authorization: `Bearer ${key}` };
const failure = (code, message, status = 502) =>
    new DomainLayoutError(status, code, message);
const parseJSON = (text) => {
    try {
        return JSON.parse(text);
    } catch {
        throw failure(
            'AI_LAYOUT_INVALID_RESULT',
            'The provider returned invalid JSON.'
        );
    }
};
async function request(url, options, fetchImpl, stream) {
    let response;
    try {
        response = await fetchImpl(url, options);
    } catch {
        throw failure(
            'AI_LAYOUT_UNAVAILABLE',
            'The AI connection timed out or was cancelled.',
            504
        );
    }
    if (!response.ok)
        throw failure(
            response.status === 429
                ? 'AI_LAYOUT_RATE_LIMITED'
                : [401, 403].includes(response.status)
                  ? 'AI_LAYOUT_ACCESS_DENIED'
                  : response.status === 404
                    ? 'AI_LAYOUT_MODEL_UNAVAILABLE'
                    : 'AI_LAYOUT_UPSTREAM_ERROR',
            `AI provider request failed (HTTP ${response.status}).`
        );
    try {
        if (
            stream &&
            response.headers?.get('content-type')?.includes('text/event-stream')
        )
            return await consumeProviderStream(
                response,
                stream.connection,
                stream.onProgress
            );
        return await response.json();
    } catch {
        if (options.signal?.aborted)
            throw failure(
                'AI_LAYOUT_UNAVAILABLE',
                'The AI connection timed out or was cancelled.',
                504
            );
        throw failure(
            'AI_LAYOUT_INVALID_RESULT',
            'The provider returned an unreadable response.'
        );
    }
}

// Metadata requests only: this never generates a model response or tests a prompt.
export async function listAPIModels(
    connection,
    key,
    { fetchImpl = fetch, signal } = {}
) {
    const descriptor = Object.hasOwn(apiConnections, connection)
        ? apiConnections[connection]
        : undefined;
    if (!descriptor || !key) return [];
    const records = [];
    const url = new URL(descriptor.url);
    let more = false;
    const seen = new Set();
    for (let page = 0; page < 10; page++) {
        const data = await request(
            url.href,
            {
                headers: headersFor(connection, key),
                redirect: 'error',
                signal: AbortSignal.any([
                    AbortSignal.timeout(15000),
                    ...(signal ? [signal] : []),
                ]),
            },
            fetchImpl
        );
        records.push(
            ...(connection === 'gemini-api'
                ? (data.models ?? [])
                : (data.data ?? []))
        );
        const cursor =
            connection === 'gemini-api'
                ? data.nextPageToken
                : connection === 'anthropic-api' && data.has_more
                  ? data.last_id
                  : undefined;
        more = !!cursor;
        if (!more) break;
        if (
            typeof cursor !== 'string' ||
            cursor.length > 2048 ||
            seen.has(cursor)
        )
            throw failure(
                'AI_LAYOUT_CONFIG_ERROR',
                'Cannot read the complete model catalog.'
            );
        seen.add(cursor);
        url.searchParams.set(
            connection === 'gemini-api' ? 'pageToken' : 'after_id',
            cursor
        );
    }
    if (more)
        throw failure(
            'AI_LAYOUT_CONFIG_ERROR',
            'The model catalog exceeded the supported size.'
        );
    const data =
        connection === 'gemini-api' ? { models: records } : { data: records };
    const models =
        connection === 'gemini-api'
            ? (data.models ?? [])
                  .filter((model) =>
                      model.supportedGenerationMethods?.includes(
                          'generateContent'
                      )
                  )
                  .map((model) => ({
                      id: model.name?.replace(/^models\//, ''),
                      name: model.displayName,
                      maxOutputTokens: model.outputTokenLimit,
                  }))
            : (data.data ?? []).map((model) => ({
                  id: model.id,
                  name: model.display_name,
                  maxOutputTokens: model.max_output_tokens,
              }));
    return models
        .filter(
            (model) =>
                validModelId(model.id) &&
                !/embedding|imagen|image|veo|video|tts|audio|live|realtime/i.test(
                    model.id
                ) &&
                (connection !== 'openai-api' ||
                    (/^(gpt-|o[134])/.test(model.id) &&
                        !/image|audio|realtime|transcrib|tts|search|moderation|embedding/.test(
                            model.id
                        )))
        )
        .map(({ id, name, maxOutputTokens }) => ({
            id,
            name: typeof name === 'string' ? name.slice(0, 150) : id,
            ...(Number.isInteger(maxOutputTokens) && maxOutputTokens > 0
                ? { maxOutputTokens }
                : {}),
        }));
}

export async function generateAPIJSON({
    connection,
    key,
    model,
    system,
    input,
    schema,
    maxOutputTokens = 4096,
    timeout = 600000,
    purpose,
    onProgress,
    signal,
    fetchImpl = fetch,
}) {
    if (!Object.hasOwn(apiConnections, connection) || !validModelId(model))
        throw failure('AI_LAYOUT_INVALID_INPUT', 'Invalid AI selection.', 400);
    if (!key)
        throw failure(
            'AI_LAYOUT_KEY_REQUIRED',
            'Configure the selected provider API key.',
            503
        );
    const headers = {
        ...headersFor(connection, key),
        'Content-Type': 'application/json',
    };
    const common = {
        method: 'POST',
        redirect: 'error',
        headers,
        signal: AbortSignal.any([
            AbortSignal.timeout(timeout),
            ...(signal ? [signal] : []),
        ]),
    };
    let data;
    if (connection === 'openai-api') {
        data = await request(
            'https://api.openai.com/v1/responses',
            {
                ...common,
                body: JSON.stringify({
                    model,
                    ...(onProgress ? { stream: true } : {}),
                    store: false,
                    ...(['gpt-6.1-sol', 'gpt-6-luna'].includes(model)
                        ? {
                              reasoning: {
                                  effort:
                                      purpose === 'context' ? 'low' : 'medium',
                              },
                          }
                        : {}),
                    max_output_tokens: maxOutputTokens,
                    input: [
                        { role: 'system', content: system },
                        { role: 'user', content: JSON.stringify(input) },
                    ],
                    text: {
                        format: {
                            type: 'json_schema',
                            name: 'keeperd_business_domains',
                            strict: true,
                            schema,
                        },
                    },
                }),
            },
            fetchImpl,
            onProgress ? { connection, onProgress } : undefined
        );
        if (data.status !== 'completed')
            throw failure(
                'AI_LAYOUT_INCOMPLETE',
                'The AI response did not complete.'
            );
        const content = (data.output ?? [])
            .filter((item) => item.type === 'message')
            .flatMap((item) => item.content ?? []);
        if (content.some((item) => item.type === 'refusal'))
            throw failure(
                'AI_LAYOUT_REFUSED',
                'The provider declined the request.'
            );
        return parseJSON(
            content
                .filter((item) => item.type === 'output_text')
                .map((item) => item.text)
                .join('')
        );
    }
    if (connection === 'anthropic-api') {
        data = await request(
            'https://api.anthropic.com/v1/messages',
            {
                ...common,
                body: JSON.stringify({
                    model,
                    ...(onProgress ? { stream: true } : {}),
                    max_tokens: maxOutputTokens,
                    system,
                    messages: [
                        { role: 'user', content: JSON.stringify(input) },
                    ],
                    output_config: { format: { type: 'json_schema', schema } },
                }),
            },
            fetchImpl,
            onProgress ? { connection, onProgress } : undefined
        );
        if (data.stop_reason === 'refusal')
            throw failure(
                'AI_LAYOUT_REFUSED',
                'The provider declined the request.'
            );
        if (data.stop_reason !== 'end_turn')
            throw failure(
                'AI_LAYOUT_INCOMPLETE',
                'The AI response did not complete.'
            );
        return parseJSON(
            (data.content ?? [])
                .filter((item) => item.type === 'text')
                .map((item) => item.text)
                .join('')
        );
    }
    data = await request(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:${onProgress ? 'streamGenerateContent?alt=sse' : 'generateContent'}`,
        {
            ...common,
            body: JSON.stringify({
                systemInstruction: { parts: [{ text: system }] },
                contents: [
                    { role: 'user', parts: [{ text: JSON.stringify(input) }] },
                ],
                generationConfig: {
                    maxOutputTokens,
                    responseMimeType: 'application/json',
                    responseJsonSchema: schema,
                },
            }),
        },
        fetchImpl,
        onProgress ? { connection, onProgress } : undefined
    );
    const candidate = data.candidates?.[0];
    if (
        data.promptFeedback?.blockReason ||
        ['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT'].includes(
            candidate?.finishReason
        )
    )
        throw failure(
            'AI_LAYOUT_REFUSED',
            'The provider declined the request.'
        );
    if (candidate?.finishReason !== 'STOP')
        throw failure(
            'AI_LAYOUT_INCOMPLETE',
            'The AI response did not complete.'
        );
    return parseJSON(
        (candidate.content?.parts ?? [])
            .filter((part) => !part.thought)
            .map((part) => part.text ?? '')
            .join('')
    );
}
