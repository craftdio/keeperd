import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, Terminal } from 'lucide-react';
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
    const [expanded, setExpanded] = useState(false);
    const [now, setNow] = useState(Date.now());
    useEffect(() => {
        if (!active) return;
        setNow(Date.now());
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
    }, [active]);
    const current = runs.at(-1);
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
    return (
        <section
            className="space-y-2 rounded-md border p-3"
            aria-label={t('ai_domain_layout.execution.title')}
        >
            <div className="flex items-center justify-between gap-2 text-xs">
                <span role="status">
                    {t(
                        `ai_domain_layout.execution.stages.${active ? phase : (current.outcome ?? 'ready')}`,
                        { defaultValue: phase }
                    )}
                </span>
                <span className="shrink-0 tabular-nums text-muted-foreground">
                    {Math.floor(seconds / 60)}:
                    {String(seconds % 60).padStart(2, '0')}
                </span>
            </div>
            <details
                className="group"
                onToggle={(e) => setExpanded(e.currentTarget.open)}
            >
                <summary className="flex cursor-pointer list-none items-center gap-2 text-sm [&::-webkit-details-marker]:hidden">
                    <Terminal className="size-3.5" />
                    {t('ai_domain_layout.execution.title')}
                    <ChevronDown className="ml-auto size-3.5 group-open:rotate-180" />
                </summary>
                {expanded && (
                    <>
                        <p className="my-3 text-xs leading-relaxed text-muted-foreground">
                            {t('ai_domain_layout.execution.session_help')}
                        </p>
                        <div
                            className="max-h-80 space-y-3 overflow-auto text-xs"
                            tabIndex={0}
                        >
                            {runs.map((run, index) => (
                                <section
                                    key={run.id}
                                    className="space-y-2 border-t pt-2"
                                >
                                    <p className="font-medium">
                                        {t('ai_domain_layout.execution.turn', {
                                            count: run.number ?? index + 1,
                                        })}{' '}
                                        {run.instruction &&
                                            `· ${run.instruction}`}
                                    </p>
                                    {run.events.map((event, i) =>
                                        event.kind === 'request' ? (
                                            <ExecutionRequest
                                                key={i}
                                                event={event}
                                            />
                                        ) : event.kind === 'output' ? (
                                            <pre
                                                key={i}
                                                className="whitespace-pre-wrap break-all rounded bg-muted/40 p-2 font-mono text-[11px]"
                                            >
                                                {event.text}
                                            </pre>
                                        ) : (
                                            <p
                                                key={i}
                                                className="break-words text-muted-foreground"
                                            >
                                                {event.model
                                                    ? `${event.connection ?? ''} · ${event.model} · `
                                                    : ''}
                                                {event.kind === 'stage'
                                                    ? t(
                                                          `ai_domain_layout.execution.stages.${event.stage}`,
                                                          {
                                                              defaultValue:
                                                                  event.stage,
                                                          }
                                                      )
                                                    : (event.message ??
                                                      event.event)}
                                            </p>
                                        )
                                    )}
                                </section>
                            ))}
                        </div>
                    </>
                )}
            </details>
        </section>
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
                onToggle={(e) => setOpen(e.currentTarget.open)}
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
