import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { AIExecutionDetails } from './ai-execution-details';
import type { AIExecutionRun } from '@/lib/ai-execution';
vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));
const run = (): AIExecutionRun => ({
    id: 'one',
    number: 1,
    startedAt: Date.now(),
    instruction: 'Separate company ownership from job postings',
    events: [
        { kind: 'stage', stage: 'classification' },
        {
            kind: 'message',
            model: 'actual-model',
            text: 'I am checking the business boundaries between companies and job postings.',
        },
        {
            kind: 'activity',
            id: 'tool-1',
            event: 'completed',
            message: 'Read schema',
        },
        { kind: 'request', prompt: 'FULL_PRIVATE_SCHEMA_PROMPT' },
        { kind: 'output', text: '{"assignments":"FULL_JSON_RESULT"}' },
    ],
});
it('shows user requests, real public progress and tool activities as a conversation while keeping raw data folded', () => {
    render(<AIExecutionDetails runs={[run()]} active />);
    expect(screen.getByRole('log')).toHaveTextContent(
        'Separate company ownership'
    );
    expect(screen.getByRole('log')).toHaveTextContent(
        'I am checking the business boundaries'
    );
    expect(screen.getByRole('log')).toHaveTextContent('Read schema');
    expect(screen.getByText('actual-model')).toBeInTheDocument();
    expect(
        screen.queryByText('FULL_PRIVATE_SCHEMA_PROMPT')
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/FULL_JSON_RESULT/)).not.toBeInTheDocument();
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.execution.title' })
    );
    expect(screen.queryByRole('log')).not.toBeInTheDocument();
    expect(screen.getByText(/I am checking/)).toBeInTheDocument();
});
it('reveals prompt and JSON only when their nested details are opened', async () => {
    render(<AIExecutionDetails runs={[run()]} active={false} />);
    fireEvent.click(screen.getByText('ai_domain_layout.execution.raw'));
    await screen.findByText('ai_domain_layout.execution.result');
    expect(screen.queryByText(/FULL_JSON_RESULT/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('ai_domain_layout.execution.result'));
    await screen.findByText(/FULL_JSON_RESULT/);
    fireEvent.click(screen.getByText(/ai_domain_layout.execution.prompt/));
    await screen.findByText('FULL_PRIVATE_SCHEMA_PROMPT');
});
it('does not drag the reader to the bottom while they inspect earlier messages', () => {
    const value = run();
    const view = render(<AIExecutionDetails runs={[value]} active />);
    const log = screen.getByRole('log');
    Object.defineProperty(log, 'scrollHeight', {
        configurable: true,
        value: 1000,
    });
    Object.defineProperty(log, 'clientHeight', {
        configurable: true,
        value: 200,
    });
    log.scrollTop = 10;
    fireEvent.scroll(log);
    const updated = {
        ...value,
        events: [
            ...value.events,
            { kind: 'message' as const, text: 'Another public update' },
        ],
    };
    view.rerender(<AIExecutionDetails runs={[updated]} active />);
    expect(log.scrollTop).toBe(10);
    log.scrollTop = 800;
    fireEvent.scroll(log);
    view.rerender(
        <AIExecutionDetails
            runs={[
                {
                    ...updated,
                    events: [
                        ...updated.events,
                        { kind: 'message', text: 'Latest update' },
                    ],
                },
            ]}
            active
        />
    );
    expect(log.scrollTop).toBe(1000);
});
it('renders provider text literally and does not create executable HTML', async () => {
    const value = run();
    value.events = [
        {
            kind: 'message',
            text: '<script>bad()</script><img src=x onerror=bad()>',
        },
    ];
    const { container } = render(
        <AIExecutionDetails runs={[value]} active={false} />
    );
    await waitFor(() =>
        expect(screen.getByRole('log')).toHaveTextContent(
            '<script>bad()</script>'
        )
    );
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
});
