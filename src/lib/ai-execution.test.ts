import { it, expect } from 'vitest';
import { readDomainExecution, appendExecution } from './ai-execution';
it('delivers live public events before a validated result and handles fragmented UTF-8', async () => {
    const frames = [
        { kind: 'stage', stage: 'classification' },
        { kind: 'output', text: '학교' },
        { kind: 'message', text: '학교와 사용자 기록의 소속을 확인합니다.' },
        {
            kind: 'activity',
            id: 'tool-1',
            event: 'started',
            message: 'Read schema',
        },
        { kind: 'result', result: { assignments: ['all'] } },
    ];
    const bytes = new TextEncoder().encode(
        frames.map((f) => `data: ${JSON.stringify(f)}\r\n\r\n`).join('')
    );
    const response = new Response(
        new ReadableStream({
            start(c) {
                for (let i = 0; i < bytes.length; i += 3)
                    c.enqueue(bytes.slice(i, i + 3));
                c.close();
            },
        }),
        { headers: { 'Content-Type': 'text/event-stream' } }
    );
    const events: unknown[] = [];
    expect(await readDomainExecution(response, (e) => events.push(e))).toEqual({
        assignments: ['all'],
    });
    expect(events).toEqual(frames.slice(0, -1));
});
it('updates one actual tool activity while retaining its label and separate public messages', () => {
    const events = appendExecution(
        [
            {
                kind: 'activity',
                id: 'tool-1',
                event: 'started',
                message: 'Read schema',
            },
            { kind: 'message', text: 'Checking business boundaries' },
        ],
        { kind: 'activity', id: 'tool-1', event: 'completed' }
    );
    expect(events).toEqual([
        {
            kind: 'activity',
            id: 'tool-1',
            event: 'completed',
            message: 'Read schema',
        },
        { kind: 'message', text: 'Checking business boundaries' },
    ]);
});
it('never treats a dropped or failed stream as a usable result', async () => {
    const response = (data: string) =>
        new Response(data, {
            headers: { 'Content-Type': 'text/event-stream' },
        });
    await expect(
        readDomainExecution(
            response('data: {"kind":"stage","stage":"classification"}\n\n'),
            () => {}
        )
    ).rejects.toThrow('AI_LAYOUT_INCOMPLETE');
    await expect(
        readDomainExecution(
            response('data: {"kind":"error","code":"AI_LAYOUT_REFUSED"}\n\n'),
            () => {}
        )
    ).rejects.toThrow('AI_LAYOUT_REFUSED');
    expect(
        appendExecution([{ kind: 'output', text: 'first' }], {
            kind: 'output',
            text: 'second',
        })
    ).toEqual([{ kind: 'output', text: 'firstsecond' }]);
});
