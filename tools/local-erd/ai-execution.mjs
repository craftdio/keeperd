// Execution telemetry contains request data and public output only. Credentials,
// stderr, model thinking blocks and internal reasoning are never forwarded.
const tokenPattern =
    /\b(?:sk-(?:proj-|ant-)?[\w-]{8,}|AIza[\w-]{20,}|Bearer\s+[\w.\-/+=]+|eyJ[\w-]{10,}\.[\w-]+\.[\w-]+)/g;
export function redactExecution(value, secrets = []) {
    let text = typeof value === 'string' ? value : JSON.stringify(value);
    for (const secret of secrets)
        if (secret) text = text.split(secret).join('[REDACTED]');
    return text.replace(tokenPattern, '[REDACTED]');
}
export function publicOutput(emit, secrets = [], limit = 128 * 1024) {
    const tail = Math.max(512, ...secrets.map((secret) => secret.length));
    let pending = '',
        size = 0,
        truncated = false;
    return (text = '', final = false) => {
        pending += text;
        let cut = final ? pending.length : Math.max(0, pending.length - tail);
        const ranges = [...pending.matchAll(tokenPattern)].map((m) => [
            m.index,
            m.index + m[0].length,
        ]);
        for (const secret of secrets)
            if (secret) {
                let i = pending.indexOf(secret);
                while (i >= 0) {
                    ranges.push([i, i + secret.length]);
                    i = pending.indexOf(secret, i + secret.length);
                }
            }
        for (const [a, b] of ranges) if (a < cut && b > cut) cut = a;
        if (!cut) return;
        const safe = redactExecution(pending.slice(0, cut), secrets);
        pending = pending.slice(cut);
        if (size < limit) {
            const part = safe.slice(0, limit - size);
            size += part.length;
            emit({ kind: 'output', text: part });
        }
        if (size >= limit && !truncated) {
            truncated = true;
            emit({ kind: 'notice', message: 'OUTPUT_LOG_TRUNCATED' });
        }
    };
}
export async function consumeProviderStream(response, connection, onProgress) {
    const reader = response.body?.getReader();
    if (!reader) throw new Error('Missing response stream');
    const decoder = new TextDecoder();
    let buffer = '',
        output = '',
        final,
        bytes = 0;
    let contentType, reportedModel;
    const event = (data) => {
        if (connection === 'openai-api') {
            if (data.type === 'response.output_text.delta') {
                output += data.delta ?? '';
                onProgress?.({ kind: 'output', text: data.delta ?? '' });
            }
            if (data.type === 'response.refusal.delta')
                final = { refused: true };
            if (
                [
                    'response.completed',
                    'response.incomplete',
                    'response.failed',
                ].includes(data.type)
            )
                final = { ...(final ?? {}), data: data.response };
            if (data.type === 'response.created')
                onProgress?.({
                    kind: 'provider',
                    event: 'response.created',
                    model: data.response?.model,
                });
        } else if (connection === 'anthropic-api') {
            if (data.type === 'message_start')
                onProgress?.({
                    kind: 'provider',
                    event: 'message_start',
                    model: data.message?.model,
                });
            if (data.type === 'content_block_start') {
                contentType = data.content_block?.type;
                if (contentType === 'text' && data.content_block.text) {
                    output += data.content_block.text;
                    onProgress?.({
                        kind: 'output',
                        text: data.content_block.text,
                    });
                }
            }
            if (
                data.type === 'content_block_delta' &&
                contentType === 'text' &&
                data.delta?.type === 'text_delta'
            ) {
                output += data.delta.text ?? '';
                onProgress?.({ kind: 'output', text: data.delta.text ?? '' });
            }
            if (data.type === 'message_delta')
                final = { stop_reason: data.delta?.stop_reason };
            if (data.type === 'error') final = { error: true };
        } else {
            if (data.modelVersion && data.modelVersion !== reportedModel) {
                reportedModel = data.modelVersion;
                onProgress?.({
                    kind: 'provider',
                    event: 'response',
                    model: data.modelVersion,
                });
            }
            const candidate = data.candidates?.[0];
            for (const part of candidate?.content?.parts ?? [])
                if (!part.thought && typeof part.text === 'string') {
                    output += part.text;
                    onProgress?.({ kind: 'output', text: part.text });
                }
            if (candidate?.finishReason) final = { ...data };
            if (data.promptFeedback?.blockReason) final = { ...data };
        }
    };
    const frame = (text) => {
        if (output.length > 4 * 1024 * 1024)
            throw new Error('Output too large');
        const payload = text
            .split('\n')
            .filter((l) => l.startsWith('data:'))
            .map((l) => l.slice(5).trimStart())
            .join('\n');
        if (!payload || payload === '[DONE]') return;
        event(JSON.parse(payload));
        if (output.length > 4 * 1024 * 1024)
            throw new Error('Output too large');
    };
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            bytes += value.length;
            if (bytes > 32 * 1024 * 1024)
                throw new Error('Output stream too large');
            buffer += decoder.decode(value, { stream: true });
            buffer = buffer.replace(/\r\n/g, '\n');
            let i;
            while ((i = buffer.indexOf('\n\n')) >= 0) {
                frame(buffer.slice(0, i));
                buffer = buffer.slice(i + 2);
            }
        }
        buffer += decoder.decode();
        if (buffer.trim()) frame(buffer);
    } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
    }
    if (connection === 'openai-api')
        return {
            ...final?.data,
            output: final?.refused
                ? [{ type: 'message', content: [{ type: 'refusal' }] }]
                : [
                      {
                          type: 'message',
                          content: [{ type: 'output_text', text: output }],
                      },
                  ],
        };
    if (connection === 'anthropic-api')
        return { ...final, content: [{ type: 'text', text: output }] };
    return {
        ...final,
        candidates: [
            {
                ...final?.candidates?.[0],
                content: { parts: [{ text: output }] },
            },
        ],
    };
}
