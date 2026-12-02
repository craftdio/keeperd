import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, RefreshCw } from 'lucide-react';
import { Button } from '@/components/button/button';
import { Input } from '@/components/input/input';
import { canUseSelection, lightSelection } from '@/lib/ai-connections';
import type {
    AIConnection,
    AIConnectionId,
    AISelection,
} from '@/lib/ai-connections';

export const AIModelSelect: React.FC<{
    label: string;
    connections: AIConnection[];
    value?: AISelection;
    disabled?: boolean;
    automatic?: AISelection;
    lightweight?: boolean;
    onChange: (value?: AISelection) => void;
}> = ({
    label,
    connections,
    value,
    disabled,
    automatic,
    lightweight,
    onChange,
}) => {
    const { t } = useTranslation();
    const resolved = value ?? automatic;
    const active = connections.find(
        (entry) => entry.id === resolved?.connection
    );
    const usable = (entry: AIConnection) =>
        ['ready', 'detected'].includes(entry.status) && entry.models.length > 0;
    const available = resolved && canUseSelection(connections, resolved);
    const unavailable = value && connections.length > 0 && !available;
    const connectionLabel = (entry: AIConnection) =>
        entry.kind === 'cli' && !/CLI/i.test(entry.label)
            ? `${entry.label} · CLI`
            : entry.label;
    const modelLabel = (model: { id: string; name: string }) =>
        model.name === 'CLI default' || model.id === 'default'
            ? t('ai_domain_layout.cli_default')
            : model.name;
    const selectClass =
        'h-9 min-w-0 w-full rounded-md border bg-background px-2.5 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring';
    return (
        <fieldset className="min-w-0 space-y-1.5 text-sm">
            <legend className="font-medium">{label}</legend>
            <div className="grid grid-cols-2 gap-2">
                <label className="min-w-0 space-y-1">
                    <span className="text-xs text-muted-foreground">
                        {t('ai_domain_layout.connection_choice')}
                    </span>
                    <select
                        aria-label={`${label} · ${t('ai_domain_layout.connection_choice')}`}
                        className={selectClass}
                        value={value?.connection ?? ''}
                        disabled={disabled || !connections.length}
                        onChange={(event) => {
                            if (!event.target.value) {
                                onChange(undefined);
                                return;
                            }
                            const entry = connections.find(
                                (item) => item.id === event.target.value
                            );
                            if (!entry || !usable(entry)) return;
                            const previous =
                                value?.connection === entry.id &&
                                entry.models.some(
                                    (item) => item.id === value.model
                                )
                                    ? value
                                    : undefined;
                            const preferred =
                                previous ??
                                (lightweight
                                    ? lightSelection(connections, entry.id)
                                    : entry.models.some(
                                            (model) =>
                                                model.id === 'gpt-6.1-sol'
                                        )
                                      ? {
                                            connection: entry.id,
                                            model: 'gpt-6.1-sol',
                                        }
                                      : {
                                            connection: entry.id,
                                            model:
                                                entry.models.find((model) =>
                                                    /sonnet/i.test(model.id)
                                                )?.id ??
                                                entry.models.find(
                                                    (model) =>
                                                        !/haiku|flash|luna|mini|nano|default/i.test(
                                                            model.id
                                                        )
                                                )?.id ??
                                                entry.models[0].id,
                                        });
                            onChange(
                                preferred ?? {
                                    connection: entry.id,
                                    model: entry.models[0].id,
                                }
                            );
                        }}
                    >
                        <option value="" disabled={!automatic}>
                            {!connections.length
                                ? t('ai_domain_layout.checking')
                                : automatic
                                  ? `${t('ai_domain_layout.connection_recommended')} · ${connections.find((entry) => entry.id === automatic.connection)?.label ?? automatic.connection}`
                                  : t('ai_domain_layout.choose_connection')}
                        </option>
                        {value && !active && (
                            <option value={value.connection} disabled>
                                {!connections.length
                                    ? t('ai_domain_layout.checking')
                                    : t(
                                          'ai_domain_layout.unavailable_selection',
                                          { model: value.connection }
                                      )}
                            </option>
                        )}
                        {connections.map((entry) => (
                            <option
                                key={entry.id}
                                value={entry.id}
                                disabled={!usable(entry)}
                            >
                                {connectionLabel(entry)}
                                {!usable(entry)
                                    ? ` · ${t(`ai_domain_layout.connection_status.${entry.status}`)}`
                                    : ''}
                            </option>
                        ))}
                    </select>
                </label>
                <label className="min-w-0 space-y-1">
                    <span className="text-xs text-muted-foreground">
                        {t('ai_domain_layout.model_label')}
                    </span>
                    <select
                        aria-label={`${label} · ${t('ai_domain_layout.model_label')}`}
                        className={selectClass}
                        value={resolved?.model ?? ''}
                        disabled={disabled || !active || !usable(active)}
                        onChange={(event) => {
                            if (
                                active &&
                                usable(active) &&
                                active.models.some(
                                    (model) => model.id === event.target.value
                                )
                            )
                                onChange({
                                    connection: active.id,
                                    model: event.target.value,
                                });
                        }}
                    >
                        <option value="" disabled>
                            {!connections.length
                                ? t('ai_domain_layout.checking')
                                : t('ai_domain_layout.choose_model')}
                        </option>
                        {resolved &&
                            (!active ||
                                !active.models.some(
                                    (model) => model.id === resolved.model
                                )) && (
                                <option value={resolved.model} disabled>
                                    {!connections.length
                                        ? t('ai_domain_layout.checking')
                                        : t(
                                              'ai_domain_layout.unavailable_selection',
                                              { model: resolved.model }
                                          )}
                                </option>
                            )}
                        {active?.models.map((model) => (
                            <option key={model.id} value={model.id}>
                                {modelLabel(model)}
                            </option>
                        ))}
                    </select>
                </label>
            </div>
            {unavailable && (
                <span className="block text-xs text-destructive">
                    {t('ai_domain_layout.choose_available_model')}
                </span>
            )}
        </fieldset>
    );
};

export const AIConnectionsPanel: React.FC<{
    connections: AIConnection[];
    disabled: boolean;
    loading: boolean;
    onRefresh: () => void;
    onSaveKey: (connection: AIConnectionId, key: string) => Promise<void>;
}> = ({ connections, disabled, loading, onRefresh, onSaveKey }) => {
    const { t } = useTranslation();
    const [editing, setEditing] = useState<AIConnectionId>();
    const [key, setKey] = useState('');
    const [saving, setSaving] = useState(false);
    const [failed, setFailed] = useState(false);
    const save = async (value: string) => {
        if (!editing) return;
        setSaving(true);
        setFailed(false);
        try {
            await onSaveKey(editing, value);
            setKey('');
            setEditing(undefined);
        } catch {
            setFailed(true);
        } finally {
            setSaving(false);
        }
    };
    return (
        <details
            className="group rounded-md border"
            onToggle={(event) => {
                if (!event.currentTarget.open) {
                    setKey('');
                    setEditing(undefined);
                }
            }}
        >
            <summary className="flex cursor-pointer list-none items-center justify-between px-3 py-2 text-sm font-medium [&::-webkit-details-marker]:hidden">
                {t('ai_domain_layout.connections')}
                <ChevronDown className="size-4 text-muted-foreground transition-transform group-open:rotate-180" />
            </summary>
            <div className="space-y-3 border-t p-3">
                <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
                    <p>{t('ai_domain_layout.discovery_help')}</p>
                    <Button
                        variant="ghost"
                        size="sm"
                        disabled={disabled || loading || saving}
                        onClick={onRefresh}
                    >
                        <RefreshCw
                            className={`mr-1.5 size-3.5 ${loading ? 'animate-spin' : ''}`}
                        />
                        {t('ai_domain_layout.refresh_connections')}
                    </Button>
                </div>
                <div className="divide-y">
                    {connections.map((connection) => (
                        <div
                            key={connection.id}
                            className="flex items-center justify-between gap-3 py-2 text-sm"
                        >
                            <div className="min-w-0">
                                <p>{connection.label}</p>
                                <p className="text-xs text-muted-foreground">
                                    {t(
                                        `ai_domain_layout.connection_status.${connection.status}`
                                    )}
                                    {connection.source === 'cli_aliases'
                                        ? ` · ${t('ai_domain_layout.cli_aliases')}`
                                        : ''}
                                </p>
                                {connection.id === 'gemini-api' && (
                                    <p className="text-xs text-muted-foreground">
                                        {t(
                                            'ai_domain_layout.google_login_help'
                                        )}
                                    </p>
                                )}
                            </div>
                            {connection.kind === 'api' ? (
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    disabled={disabled || saving}
                                    onClick={() => {
                                        setKey('');
                                        setFailed(false);
                                        setEditing(connection.id);
                                    }}
                                >
                                    {t('ai_domain_layout.set_key')}
                                </Button>
                            ) : (
                                <code className="shrink-0 rounded bg-muted px-2 py-1 text-xs">
                                    {connection.id === 'codex-cli'
                                        ? 'codex login'
                                        : connection.id === 'claude-cli'
                                          ? 'claude auth login'
                                          : connection.command}
                                </code>
                            )}
                        </div>
                    ))}
                </div>
                {editing && (
                    <form
                        className="space-y-2 rounded-md bg-muted/40 p-3"
                        onSubmit={(event) => {
                            event.preventDefault();
                            void save(key);
                        }}
                    >
                        <label className="block space-y-1.5 text-sm">
                            <span>
                                {
                                    connections.find(
                                        (connection) =>
                                            connection.id === editing
                                    )?.label
                                }{' '}
                                · {t('ai_domain_layout.api_key')}
                            </span>
                            <Input
                                type="password"
                                value={key}
                                onChange={(event) =>
                                    setKey(event.target.value.trim())
                                }
                                autoComplete="off"
                                maxLength={8192}
                                disabled={saving}
                                placeholder={t(
                                    'ai_domain_layout.key_placeholder'
                                )}
                            />
                        </label>
                        <p className="text-xs text-muted-foreground">
                            {t('ai_domain_layout.local_key_help')}
                        </p>
                        {failed && (
                            <p
                                role="alert"
                                className="text-xs text-destructive"
                            >
                                {t('ai_domain_layout.key_save_failed')}
                            </p>
                        )}
                        <div className="flex items-center justify-end gap-2">
                            <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                disabled={saving}
                                onClick={() => void save('')}
                            >
                                {t('ai_domain_layout.remove_saved_key')}
                            </Button>
                            <Button
                                type="submit"
                                size="sm"
                                disabled={saving || !key}
                            >
                                {t('ai_domain_layout.save_key')}
                            </Button>
                        </div>
                    </form>
                )}
            </div>
        </details>
    );
};
