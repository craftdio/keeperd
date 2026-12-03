import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { AIConnectionsPanel, AIModelSelect } from './ai-connection-settings';
import type { AIConnection } from '@/lib/ai-connections';

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));
const connections: AIConnection[] = [
    {
        id: 'gemini-api',
        label: 'Gemini API',
        kind: 'api',
        status: 'not_configured',
        source: 'provider',
        models: [],
    },
];

it('shows discovery progress without a false missing-model warning before metadata arrives', () => {
    const view = render(
        <AIModelSelect
            label="AI"
            connections={[]}
            value={{ connection: 'openai-api', model: 'gpt-6.1-sol' }}
            onChange={vi.fn()}
        />
    );
    expect(
        screen.queryByText('ai_domain_layout.choose_available_model')
    ).not.toBeInTheDocument();
    expect(
        screen.getByRole('combobox', {
            name: 'AI · ai_domain_layout.connection_choice',
        })
    ).toBeDisabled();
    expect(
        screen.getByRole('combobox', {
            name: 'AI · ai_domain_layout.model_label',
        })
    ).toBeDisabled();
    view.rerender(
        <AIModelSelect
            label="AI"
            connections={connections}
            value={{ connection: 'openai-api', model: 'gpt-6.1-sol' }}
            onChange={vi.fn()}
        />
    );
    expect(
        screen.getByText('ai_domain_layout.choose_available_model')
    ).toBeInTheDocument();
});

it('disables restricted accounts and shows the connection reason without hiding other providers', () => {
    const change = vi.fn();
    render(
        <AIModelSelect
            label="AI"
            connections={[
                {
                    id: 'agy-cli',
                    label: 'Antigravity CLI',
                    kind: 'cli',
                    status: 'account_restricted',
                    source: 'provider',
                    models: [],
                },
                {
                    id: 'claude-cli',
                    label: 'Claude Code',
                    kind: 'cli',
                    status: 'ready',
                    source: 'cli_aliases',
                    models: [{ id: 'sonnet', name: 'Sonnet' }],
                },
            ]}
            onChange={change}
        />
    );
    expect(
        screen.getByRole('option', {
            name: 'Antigravity CLI · ai_domain_layout.connection_status.account_restricted',
        })
    ).toBeDisabled();
    expect(
        screen.getByRole('option', { name: 'Claude Code · CLI' })
    ).toBeEnabled();
    fireEvent.change(
        screen.getByRole('combobox', {
            name: 'AI · ai_domain_layout.connection_choice',
        }),
        { target: { value: 'claude-cli' } }
    );
    expect(change).toHaveBeenCalledWith({
        connection: 'claude-cli',
        model: 'sonnet',
    });
});

const readyConnections: AIConnection[] = [
    {
        id: 'openai-api',
        label: 'OpenAI API',
        kind: 'api',
        status: 'ready',
        source: 'provider',
        models: [
            { id: 'gpt-6.1-sol', name: 'GPT-6.1 Sol' },
            { id: 'gpt-6-luna', name: 'GPT-6 Luna' },
        ],
    },
    {
        id: 'claude-cli',
        label: 'Claude Code',
        kind: 'cli',
        status: 'ready',
        source: 'cli_aliases',
        models: [
            { id: 'sonnet', name: 'Sonnet' },
            { id: 'haiku', name: 'Haiku' },
        ],
    },
];

it('shows only the chosen connection models and changes the connection before choosing its model', () => {
    const onChange = vi.fn();
    const view = render(
        <AIModelSelect
            label="AI"
            connections={readyConnections}
            value={{ connection: 'openai-api', model: 'gpt-6.1-sol' }}
            onChange={onChange}
        />
    );
    const model = screen.getByRole('combobox', {
        name: 'AI · ai_domain_layout.model_label',
    });
    expect([...model.querySelectorAll('option')].map((o) => o.value)).toEqual([
        '',
        'gpt-6.1-sol',
        'gpt-6-luna',
    ]);
    expect(
        screen.queryByRole('option', { name: 'Sonnet' })
    ).not.toBeInTheDocument();
    fireEvent.change(
        screen.getByRole('combobox', {
            name: 'AI · ai_domain_layout.connection_choice',
        }),
        { target: { value: 'claude-cli' } }
    );
    const chosen = onChange.mock.calls[0][0];
    expect(chosen.connection).toBe('claude-cli');
    expect(chosen.model).toBe('sonnet');
    view.rerender(
        <AIModelSelect
            label="AI"
            connections={readyConnections}
            value={chosen}
            onChange={onChange}
        />
    );
    expect([...model.querySelectorAll('option')].map((o) => o.value)).toEqual([
        '',
        'sonnet',
        'haiku',
    ]);
    fireEvent.change(model, { target: { value: 'sonnet' } });
    expect(onChange).toHaveBeenLastCalledWith({
        connection: 'claude-cli',
        model: 'sonnet',
    });
});

it('keeps a missing saved model unavailable instead of silently switching it', () => {
    const onChange = vi.fn();
    render(
        <AIModelSelect
            label="AI"
            connections={readyConnections}
            value={{ connection: 'openai-api', model: 'removed-model' }}
            onChange={onChange}
        />
    );
    expect(
        screen.getByRole('combobox', {
            name: 'AI · ai_domain_layout.connection_choice',
        })
    ).toHaveValue('openai-api');
    expect(
        screen.getByRole('combobox', {
            name: 'AI · ai_domain_layout.model_label',
        })
    ).toHaveValue('removed-model');
    expect(
        screen.getByRole('option', {
            name: 'ai_domain_layout.unavailable_selection',
        })
    ).toBeDisabled();
    expect(onChange).not.toHaveBeenCalled();
});

it('shows the resolved recommended context model and allows an explicit model or lightweight connection choice', () => {
    const change = vi.fn();
    const recommended = {
        connection: 'openai-api' as const,
        model: 'gpt-6-luna',
    };
    render(
        <AIModelSelect
            label="Context"
            connections={readyConnections}
            automatic={recommended}
            lightweight
            onChange={change}
        />
    );
    const connection = screen.getByRole('combobox', {
        name: 'Context · ai_domain_layout.connection_choice',
    });
    const model = screen.getByRole('combobox', {
        name: 'Context · ai_domain_layout.model_label',
    });
    expect(connection).toHaveValue('');
    expect(model).toHaveValue('gpt-6-luna');
    fireEvent.change(model, { target: { value: 'gpt-6.1-sol' } });
    expect(change).toHaveBeenLastCalledWith({
        connection: 'openai-api',
        model: 'gpt-6.1-sol',
    });
    fireEvent.change(connection, { target: { value: 'claude-cli' } });
    expect(change).toHaveBeenLastCalledWith({
        connection: 'claude-cli',
        model: 'haiku',
    });
    fireEvent.change(connection, { target: { value: '' } });
    expect(change).toHaveBeenLastCalledWith(undefined);
});

it('uses a password field, saves only on submission and clears the key after saving', async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const { container } = render(
        <AIConnectionsPanel
            connections={connections}
            disabled={false}
            loading={false}
            onRefresh={vi.fn()}
            onSaveKey={save}
        />
    );
    expect(
        screen.getByText('ai_domain_layout.google_login_help')
    ).toBeInTheDocument();
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.set_key' })
    );
    const input = screen.getByPlaceholderText(
        'ai_domain_layout.key_placeholder'
    );
    expect(input).toHaveAttribute('type', 'password');
    fireEvent.change(input, { target: { value: 'synthetic-google-secret' } });
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.save_key' })
    );
    await waitFor(() =>
        expect(save).toHaveBeenCalledWith(
            'gemini-api',
            'synthetic-google-secret'
        )
    );
    await waitFor(() =>
        expect(container.querySelector('input[type=password]')).toBeNull()
    );
    expect(container).not.toHaveTextContent('synthetic-google-secret');
});

it('keeps a failed save editable and removes only the explicitly selected saved key', async () => {
    const save = vi
        .fn()
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValue(undefined);
    render(
        <AIConnectionsPanel
            connections={connections}
            disabled={false}
            loading={false}
            onRefresh={vi.fn()}
            onSaveKey={save}
        />
    );
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.set_key' })
    );
    fireEvent.change(
        screen.getByPlaceholderText('ai_domain_layout.key_placeholder'),
        { target: { value: 'synthetic-secret' } }
    );
    fireEvent.click(
        screen.getByRole('button', { name: 'ai_domain_layout.save_key' })
    );
    await screen.findByRole('alert');
    expect(
        screen.getByPlaceholderText('ai_domain_layout.key_placeholder')
    ).toHaveValue('synthetic-secret');
    fireEvent.click(
        screen.getByRole('button', {
            name: 'ai_domain_layout.remove_saved_key',
        })
    );
    await waitFor(() =>
        expect(save).toHaveBeenLastCalledWith('gemini-api', '')
    );
});
