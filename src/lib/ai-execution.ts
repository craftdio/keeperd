export interface AIExecutionEvent {
    at?: number;
    prompt?: string;
    kind:
        | 'stage'
        | 'request'
        | 'process'
        | 'provider'
        | 'output'
        | 'notice'
        | 'message'
        | 'activity';
    id?: string;
    stage?: string;
    connection?: string;
    model?: string;
    event?: string;
    text?: string;
    message?: string;
    system?: string;
    input?: unknown;
    schema?: unknown;
    body?: unknown;
    maxOutputTokens?: number;
}
export interface AIExecutionRun {
    id: string;
    number?: number;
    startedAt: number;
    endedAt?: number;
    instruction?: string;
    events: AIExecutionEvent[];
    outcome?: 'ready' | 'error' | 'cancelled';
}
export function appendExecution(
    events: AIExecutionEvent[],
    event: AIExecutionEvent
) {
    const last = events.at(-1);
    if (event.kind === 'activity' && event.id) {
        const index = events.findIndex(
            (item) =>
                item.kind === 'activity' &&
                item.id === event.id &&
                item.connection === event.connection
        );
        if (index >= 0)
            return events.map((item, i) =>
                i === index
                    ? {
                          ...item,
                          ...event,
                          message: event.message ?? item.message,
                      }
                    : item
            );
    }
    if (event.kind === 'output' && last?.kind === 'output')
        return [
            ...events.slice(0, -1),
            { ...last, text: (last.text ?? '') + (event.text ?? '') },
        ];
    return [...events, event].slice(-512);
}
// POST streaming keeps intent/Origin checks and aborts the same request on close.
// JSON fallback also supports older local servers during an app update.
export async function readDomainExecution(
    response: Response,
    onEvent: (event: AIExecutionEvent) => void
): Promise<unknown> {
    if (!response.ok) {
        let code = 'AI_LAYOUT_FAILED';
        try {
            const body = await response.json();
            if (
                typeof body.code === 'string' &&
                /^AI_LAYOUT_[A-Z_]+$/.test(body.code)
            )
                code = body.code;
        } catch {
            /* No provider response body is displayed. */
        }
        throw new Error(code);
    }
    if (!response.headers?.get('content-type')?.includes('text/event-stream'))
        return response.json();
    const reader = response.body?.getReader();
    if (!reader) throw new Error('AI_LAYOUT_FAILED');
    const decoder = new TextDecoder();
    let buffer = '',
        bytes = 0,
        result: unknown,
        received = false;
    const frame = (value: string) => {
        const text = value
            .split('\n')
            .filter((line) => line.startsWith('data:'))
            .map((line) => line.slice(5).trimStart())
            .join('\n');
        if (!text) return;
        const event = JSON.parse(text);
        if (event.kind === 'error')
            throw new Error(
                typeof event.code === 'string' &&
                    /^AI_LAYOUT_[A-Z_]+$/.test(event.code)
                    ? event.code
                    : 'AI_LAYOUT_FAILED'
            );
        if (event.kind === 'result') {
            if (received) throw new Error('AI_LAYOUT_INVALID_RESULT');
            received = true;
            result = event.result;
        } else if (
            [
                'stage',
                'request',
                'process',
                'provider',
                'output',
                'notice',
                'message',
                'activity',
            ].includes(event.kind)
        )
            onEvent(event);
    };
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            bytes += value.length;
            if (bytes > 16 * 1024 * 1024)
                throw new Error('AI_LAYOUT_TOO_LARGE');
            buffer += decoder.decode(value, { stream: true });
            buffer = buffer.replace(/\r\n/g, '\n');
            let end;
            while ((end = buffer.indexOf('\n\n')) >= 0) {
                frame(buffer.slice(0, end));
                buffer = buffer.slice(end + 2);
            }
        }
        buffer += decoder.decode();
        if (buffer.trim()) frame(buffer);
        if (!received) throw new Error('AI_LAYOUT_INCOMPLETE');
        return result;
    } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
    }
}
