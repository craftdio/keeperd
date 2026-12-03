import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
    Check,
    ChevronDown,
    Loader2,
    MessageSquare,
    Terminal,
    X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { AIExecutionEvent, AIExecutionRun } from '@/lib/ai-execution';

export function AIExecutionDetails({
    runs,
    active,
    stage,
}: {
    runs: AIExecutionRun[];
    active: boolean;
    stage?: string;
}) {
    const { t } = useTranslation();
    const [expanded, setExpanded] = useState(true);
    const [now, setNow] = useState(Date.now());
    const viewport = useRef<HTMLDivElement>(null);
    const pinned = useRef(true);
    const lastRun = useRef<string>();
    const current = runs.at(-1);
    const id = React.useId();
    useEffect(() => {
        if (!active) return;
        setNow(Date.now());
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
    }, [active]);
    useEffect(() => {
        if (lastRun.current !== current?.id) {
            lastRun.current = current?.id;
            pinned.current = true;
        }
        if (expanded && pinned.current && viewport.current)
            viewport.current.scrollTop = viewport.current.scrollHeight;
    }, [runs, current?.id, expanded, stage]);
    if (!current) return null;
    const seconds = Math.max(
        0,
        Math.floor(
            ((active ? now : (current.endedAt ?? now)) - current.startedAt) /
                1000
        )
    );
    const phase =
        stage ??
        [...current.events].reverse().find((e) => e.kind === 'stage')?.stage ??
        'preflight';
    const status = t(
        `ai_domain_layout.execution.stages.${active ? phase : (current.outcome ?? 'ready')}`,
        { defaultValue: phase }
    );
    const latest = [...current.events]
        .reverse()
        .find((e) => e.kind === 'message');
    return (
        <section
            className="space-y-2 rounded-lg border p-3"
            aria-label={t('ai_domain_layout.execution.title')}
        >
            <div className="flex items-center gap-2">
                <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-2 text-left text-sm font-medium"
                    aria-expanded={expanded}
                    aria-controls={id}
                    onClick={() => setExpanded((value) => !value)}
                >
                    <MessageSquare className="size-3.5 shrink-0" />
                    {t('ai_domain_layout.execution.title')}
                    <ChevronDown
                        className={`ml-auto size-3.5 shrink-0 ${expanded ? 'rotate-180' : ''}`}
                    />
                </button>
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                    {Math.floor(seconds / 60)}:
                    {String(seconds % 60).padStart(2, '0')}
                </span>
            </div>
            <p
                role="status"
                className="flex items-center gap-1.5 text-xs text-muted-foreground"
            >
                {active && <Loader2 className="size-3 animate-spin" />}
                {status}
            </p>
            {!expanded && latest?.text && (
                <p className="line-clamp-2 text-xs text-muted-foreground">
                    {latest.text}
                </p>
            )}
            {expanded && (
                <div
                    id={id}
                    ref={viewport}
                    data-testid="execution-conversation"
                    role="log"
                    aria-live="polite"
                    aria-relevant="additions text"
                    tabIndex={0}
                    onScroll={(e) => {
                        const n = e.currentTarget;
                        pinned.current =
                            n.scrollHeight - n.scrollTop - n.clientHeight < 48;
                    }}
                    className="max-h-80 space-y-5 overflow-y-auto overscroll-contain pr-1 text-xs"
                >
                    {runs.map((run, index) => {
                        const model = [...run.events]
                            .reverse()
                            .find((e) => e.model)?.model;
                        return (
                            <section key={run.id} className="space-y-3">
                                <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                                    <span>
                                        {t('ai_domain_layout.execution.turn', {
                                            count: run.number ?? index + 1,
                                        })}
                                    </span>
                                    {model && (
                                        <span
                                            className="truncate"
                                            title={model}
                                        >
                                            {model}
                                        </span>
                                    )}
                                </div>
                                <div className="ml-6 rounded-lg bg-muted/70 px-3 py-2 leading-relaxed">
                                    <span className="sr-only">
                                        {t('ai_domain_layout.execution.you')}
                                    </span>
                                    {run.instruction ??
                                        t(
                                            'ai_domain_layout.execution.initial_request'
                                        )}
                                </div>
                                <div className="space-y-2.5">
                                    {run.events.map((event, i) => (
                                        <ConversationEvent
                                            key={i}
                                            event={event}
                                        />
                                    ))}
                                    {run.outcome && run !== current && (
                                        <p
                                            className={`flex items-center gap-1.5 ${run.outcome === 'error' ? 'text-destructive' : 'text-muted-foreground'}`}
                                        >
                                            {run.outcome === 'ready' ? (
                                                <Check className="size-3.5" />
                                            ) : (
                                                <X className="size-3.5" />
                                            )}
                                            {t(
                                                `ai_domain_layout.execution.stages.${run.outcome}`
                                            )}
                                        </p>
                                    )}
                                    {run === current && active && (
                                        <p className="flex items-center gap-1.5 text-muted-foreground">
                                            <Loader2 className="size-3 animate-spin" />
                                            {phase === 'classification'
                                                ? t(
                                                      'ai_domain_layout.execution.waiting'
                                                  )
                                                : status}
                                        </p>
                                    )}
                                </div>
                                <ExecutionData events={run.events} />
                            </section>
                        );
                    })}
                </div>
            )}
        </section>
    );
}

function ConversationEvent({ event }: { event: AIExecutionEvent }) {
    const { t } = useTranslation();
    if (event.kind === 'message')
        return (
            <p className="whitespace-pre-wrap break-words leading-relaxed">
                {event.text}
            </p>
        );
    if (event.kind === 'stage')
        return (
            <p className="flex items-start gap-1.5 text-muted-foreground">
                <span
                    aria-hidden="true"
                    className="mt-1.5 size-1.5 shrink-0 rounded-full bg-muted-foreground/60"
                />
                {t(`ai_domain_layout.execution.stages.${event.stage}`, {
                    defaultValue: event.stage,
                })}
            </p>
        );
    if (event.kind === 'activity')
        return (
            <p className="flex items-start gap-1.5 text-muted-foreground">
                <Terminal className="mt-0.5 size-3 shrink-0" />
                <span className="min-w-0 break-words">
                    <span className="mr-1">
                        {t(
                            event.event === 'completed'
                                ? 'ai_domain_layout.execution.tool_completed'
                                : event.event === 'requested'
                                  ? 'ai_domain_layout.execution.tool_requested'
                                  : event.event === 'error'
                                    ? 'ai_domain_layout.execution.tool_failed'
                                    : 'ai_domain_layout.execution.tool_running'
                        )}
                    </span>
                    <code className="font-mono text-[11px]">
                        {event.message}
                    </code>
                </span>
            </p>
        );
    if (event.kind === 'process' && event.event === 'started')
        return (
            <p className="flex items-center gap-1.5 text-muted-foreground">
                <Terminal className="size-3" />
                {t('ai_domain_layout.execution.process')}
            </p>
        );
    if (event.kind === 'notice' && event.message === 'OUTPUT_LOG_TRUNCATED')
        return (
            <p className="text-muted-foreground">
                {t('ai_domain_layout.execution.truncated')}
            </p>
        );
    return null;
}

function ExecutionData({ events }: { events: AIExecutionEvent[] }) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const data = events.filter(
        (e) =>
            e.kind === 'request' || e.kind === 'output' || e.kind === 'notice'
    );
    if (!data.length) return null;
    return (
        <div className="border-t pt-2">
            <button
                type="button"
                aria-expanded={open}
                onClick={() => setOpen((value) => !value)}
                className="cursor-pointer text-left text-[11px] text-muted-foreground"
            >
                {t('ai_domain_layout.execution.raw')}
            </button>
            {open && (
                <div className="mt-2 space-y-2">
                    {data.map((event, i) =>
                        event.kind === 'request' ? (
                            <ExecutionRequest key={i} event={event} />
                        ) : event.kind === 'output' ? (
                            <ExecutionOutput key={i} text={event.text ?? ''} />
                        ) : (
                            <p
                                key={i}
                                className="whitespace-pre-wrap break-words text-[11px] text-muted-foreground"
                            >
                                {event.text ?? event.message}
                            </p>
                        )
                    )}
                </div>
            )}
        </div>
    );
}

function ExecutionOutput({ text }: { text: string }) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    return (
        <details
            className="rounded border p-2"
            onToggle={(e) => {
                if (e.target === e.currentTarget) setOpen(e.currentTarget.open);
            }}
        >
            <summary className="cursor-pointer text-xs">
                {t('ai_domain_layout.execution.result')}
            </summary>
            {open && (
                <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px]">
                    {text}
                </pre>
            )}
        </details>
    );
}

const ExecutionRequest = React.memo(
    ({ event }: { event: AIExecutionEvent }) => {
        const { t } = useTranslation();
        const [open, setOpen] = useState(false);
        const prompt = useMemo(
            () =>
                open
                    ? (event.prompt ??
                      JSON.stringify(
                          event.body ?? {
                              system: event.system,
                              input: event.input,
                              output_schema: event.schema,
                              max_output_tokens: event.maxOutputTokens,
                          },
                          null,
                          2
                      ))
                    : '',
            [open, event]
        );
        return (
            <details
                className="rounded border p-2"
                onToggle={(e) => {
                    if (e.target === e.currentTarget)
                        setOpen(e.currentTarget.open);
                }}
            >
                <summary className="cursor-pointer break-all">
                    {event.connection} · {event.model} ·{' '}
                    {t('ai_domain_layout.execution.prompt')}
                </summary>
                {open && (
                    <pre className="mt-2 whitespace-pre-wrap break-all font-mono text-[11px]">
                        {prompt}
                    </pre>
                )}
            </details>
        );
    }
);

ExecutionRequest.displayName = 'ExecutionRequest';
