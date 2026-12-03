import { publicOutput, redactExecution } from './ai-execution.mjs';
import { readFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import path from 'node:path';
import { generateAPIJSON, validModelId } from './ai-api.mjs';
import { createAIConnections } from './ai-connections.mjs';
import { createAIKeyStore } from './ai-key-store.mjs';
import { prepareDomainTask } from './domain-layout-budget.mjs';
import {
    validLayoutSemantics,
    validPlacementIdentities,
    maxBusinessDomains,
} from './domain-layout-semantics.js';
import { domainLayoutPrompt } from './domain-layout-prompt.mjs';

export const domainModels = ['gpt-6.1-sol', 'gpt-6-luna'];
export const defaultDomainModel = 'gpt-6.1-sol';
const maxBodyBytes = 2 * 1024 * 1024;

import { DomainLayoutError } from './ai-errors.mjs';
export { DomainLayoutError } from './ai-errors.mjs';
const invalid = () =>
    new DomainLayoutError(
        400,
        'AI_LAYOUT_INVALID_INPUT',
        'Invalid schema metadata.'
    );
const validText = (value, max = 500) =>
    typeof value === 'string' && value.length > 0 && value.length <= max;
const optionalText = (value, max) =>
    value == null
        ? ''
        : validText(value, max) || value === ''
          ? value
          : (() => {
                throw invalid();
            })();
const commentText = (value) => {
    if (value == null) return '';
    if (typeof value !== 'string') throw invalid();
    return value.slice(0, 4000);
};

// Read only server-side variables. Never expose VITE_ credentials to the browser.
export async function domainCredentials(root, env = process.env) {
    let local = {};
    try {
        local = parseEnv(await readFile(path.join(root, '.env.local'), 'utf8'));
    } catch (error) {
        if (error.code !== 'ENOENT')
            throw new DomainLayoutError(
                503,
                'AI_LAYOUT_CONFIG_ERROR',
                'Cannot read local AI configuration.'
            );
    }
    const requestedModel =
        env.KEEPERD_AI_MODEL?.trim() || local.KEEPERD_AI_MODEL?.trim();
    return {
        apiKey:
            env.OPENAI_API_KEY?.trim() || local.OPENAI_API_KEY?.trim() || '',
        cliEnabled: (env.KEEPERD_AI_CLI ?? local.KEEPERD_AI_CLI) !== '0',
        keys: Object.fromEntries(
            ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY'].map(
                (name) => [name, env[name]?.trim() || local[name]?.trim() || '']
            )
        ),
        model: domainModels.includes(requestedModel)
            ? requestedModel
            : defaultDomainModel,
    };
}

export function validateDomainInput(input) {
    if (
        input?.connection !== undefined &&
        ![
            'openai-api',
            'anthropic-api',
            'gemini-api',
            'codex-cli',
            'claude-cli',
            'agy-cli',
        ].includes(input.connection)
    )
        throw invalid();
    if (
        input?.model !== undefined &&
        !(input?.connection
            ? validModelId(input.model)
            : domainModels.includes(input.model))
    )
        throw invalid();
    if (
        input?.contextCheck !== undefined &&
        (!input.contextCheck ||
            ![
                'openai-api',
                'anthropic-api',
                'gemini-api',
                'codex-cli',
                'claude-cli',
                'agy-cli',
            ].includes(input.contextCheck.connection) ||
            !validModelId(input.contextCheck.model))
    )
        throw invalid();
    if (
        !input ||
        !Array.isArray(input.tables) ||
        input.tables.length < 1 ||
        input.tables.length > 1000 ||
        !Array.isArray(input.relationships) ||
        input.relationships.length > 20000
    )
        throw invalid();
    const ids = new Set();
    const fields = new Map();
    const tables = input.tables.map((table) => {
        if (
            !table ||
            !validText(table.id, 1000) ||
            ids.has(table.id) ||
            !validText(table.name) ||
            !Array.isArray(table.fields) ||
            table.fields.length > 500
        )
            throw invalid();
        ids.add(table.id);
        const fieldIds = new Set();
        const columns = table.fields.map((field) => {
            if (
                !field ||
                !validText(field.id, 1000) ||
                fieldIds.has(field.id) ||
                !validText(field.name)
            )
                throw invalid();
            fieldIds.add(field.id);
            return {
                id: field.id,
                name: field.name,
                type: optionalText(field.type, 500),
                primaryKey: field.primaryKey === true,
                comments: commentText(field.comments),
            };
        });
        fields.set(table.id, fieldIds);
        return {
            id: table.id,
            name: table.name,
            schema: optionalText(table.schema, 500),
            comments: commentText(table.comments),
            fields: columns,
        };
    });
    const relationships = input.relationships.map((rel) => {
        if (
            !rel ||
            !ids.has(rel.sourceTableId) ||
            !ids.has(rel.targetTableId) ||
            !fields.get(rel.sourceTableId).has(rel.sourceFieldId) ||
            !fields.get(rel.targetTableId).has(rel.targetFieldId)
        )
            throw invalid();
        return {
            sourceTableId: rel.sourceTableId,
            targetTableId: rel.targetTableId,
            sourceFieldId: rel.sourceFieldId,
            targetFieldId: rel.targetFieldId,
        };
    });
    const areas = input.areas ?? [];
    if (!Array.isArray(areas) || areas.length > 1000) throw invalid();
    const cleanAreas = areas.map((area) => {
        if (
            !area ||
            !validText(area.name) ||
            !Array.isArray(area.tableIds) ||
            area.tableIds.length > tables.length ||
            area.tableIds.some((id) => !ids.has(id))
        )
            throw invalid();
        return { name: area.name, tableIds: [...new Set(area.tableIds)] };
    });
    let incremental = {};
    if (
        input.mode !== undefined &&
        !['full', 'incremental'].includes(input.mode)
    )
        throw invalid();
    if (input.mode === 'incremental') {
        const targets = input.targetTableIds;
        const known = input.knownDomains;
        if (
            !Array.isArray(targets) ||
            !targets.length ||
            targets.length > tables.length ||
            new Set(targets).size !== targets.length ||
            targets.some((id) => !ids.has(id)) ||
            !Array.isArray(known) ||
            known.length > 1000
        )
            throw invalid();
        const domainIds = new Set();
        const knownDomains = known.map((domain) => {
            if (
                !domain ||
                !validText(domain.id, 100) ||
                !validText(domain.name, 120) ||
                domainIds.has(domain.id)
            )
                throw invalid();
            domainIds.add(domain.id);
            return { id: domain.id, name: domain.name };
        });
        const assignments = input.existingAssignments ?? [];
        if (!Array.isArray(assignments) || assignments.length > tables.length)
            throw invalid();
        const assigned = new Set();
        const existingAssignments = assignments.map((item) => {
            if (
                !item ||
                !ids.has(item.tableId) ||
                targets.includes(item.tableId) ||
                assigned.has(item.tableId) ||
                !domainIds.has(item.domainId)
            )
                throw invalid();
            assigned.add(item.tableId);
            const placementGroup = item.placementGroup;
            if (
                placementGroup !== undefined &&
                (!placementGroup ||
                    !validText(placementGroup.id, 100) ||
                    !validText(placementGroup.name, 120))
            )
                throw invalid();
            return {
                tableId: item.tableId,
                domainId: item.domainId,
                ...(placementGroup
                    ? {
                          placementGroup: {
                              id: placementGroup.id,
                              name: placementGroup.name,
                          },
                      }
                    : {}),
            };
        });
        incremental = {
            mode: 'incremental',
            targetTableIds: [...targets],
            knownDomains,
            existingAssignments,
        };
    }
    let currentLayout;
    if (input.currentLayout !== undefined) {
        const value = input.currentLayout;
        if (
            !value ||
            !['diagram', 'preview'].includes(value.source) ||
            (value.source === 'preview' && !input.refinement) ||
            !Array.isArray(value.tables) ||
            value.tables.length !== tables.length
        )
            throw invalid();
        const seen = new Set();
        const identity = (item) => {
            if (!item || !validText(item.id, 100) || !validText(item.name, 120))
                throw invalid();
            return { id: item.id, name: item.name };
        };
        currentLayout = {
            source: value.source,
            tables: value.tables.map((item) => {
                if (
                    !item ||
                    !ids.has(item.tableId) ||
                    seen.has(item.tableId) ||
                    !['x', 'y', 'width', 'height'].every(
                        (k) =>
                            Number.isFinite(item[k]) && Math.abs(item[k]) <= 1e8
                    ) ||
                    item.width <= 0 ||
                    item.height <= 0 ||
                    !validText(item.color, 100) ||
                    (item.role !== undefined &&
                        !['core', 'association', 'taxonomy'].includes(
                            item.role
                        )) ||
                    (item.layoutRole !== undefined &&
                        ![
                            'root',
                            'detail',
                            'history',
                            'reference',
                            'bridge',
                        ].includes(item.layoutRole)) ||
                    (item.anchorTableId != null &&
                        (!ids.has(item.anchorTableId) ||
                            item.anchorTableId === item.tableId))
                )
                    throw invalid();
                seen.add(item.tableId);
                return {
                    tableId: item.tableId,
                    x: item.x,
                    y: item.y,
                    width: item.width,
                    height: item.height,
                    color: item.color,
                    ...(item.domain !== undefined
                        ? { domain: identity(item.domain) }
                        : {}),
                    ...(item.placementGroup !== undefined
                        ? { placementGroup: identity(item.placementGroup) }
                        : {}),
                    ...(item.role !== undefined ? { role: item.role } : {}),
                    ...(item.layoutRole !== undefined
                        ? { layoutRole: item.layoutRole }
                        : {}),
                    ...(item.anchorTableId !== undefined
                        ? { anchorTableId: item.anchorTableId }
                        : {}),
                };
            }),
        };
    }
    let refinement;
    if (input.refinement !== undefined) {
        const value = input.refinement;
        if (
            input.mode === 'incremental' ||
            !value ||
            !validText(value.sessionId, 100) ||
            !Array.isArray(value.instructions) ||
            !value.instructions.length ||
            value.instructions.some((text) => !validText(text, 4000))
        )
            throw invalid();
        refinement = {
            sessionId: value.sessionId,
            instructions: value.instructions.slice(),
            previousResult: validateDomainResult(value.previousResult, tables),
        };
    }
    return {
        tables,
        relationships,
        areas: cleanAreas,
        guidance: optionalText(input.guidance, 4000),
        language: optionalText(input.language, 40) || 'en',
        ...(input.model ? { model: input.model } : {}),
        ...(input.connection ? { connection: input.connection } : {}),
        ...(input.contextCheck
            ? {
                  contextCheck: {
                      connection: input.contextCheck.connection,
                      model: input.contextCheck.model,
                  },
              }
            : {}),
        ...incremental,
        ...(refinement ? { refinement } : {}),
        ...(currentLayout ? { currentLayout } : {}),
    };
}

export function validateDomainResult(result, tables) {
    const fail = () => {
        throw new DomainLayoutError(
            502,
            'AI_LAYOUT_INVALID_RESULT',
            'The model returned an incomplete or invalid classification. Retry without changing the diagram.'
        );
    };
    if (
        !result ||
        !Array.isArray(result.domains) ||
        !Array.isArray(result.assignments) ||
        !result.domains.length ||
        result.domains.length > Math.min(maxBusinessDomains, tables.length) ||
        result.assignments.length !== tables.length
    )
        fail();
    const domains = new Set();
    for (const domain of result.domains) {
        if (
            !domain ||
            !validText(domain.id, 100) ||
            domains.has(domain.id) ||
            !validText(domain.name, 120)
        )
            fail();
        domains.add(domain.id);
    }
    const groups =
        result.placementGroups === undefined
            ? result.domains
            : result.placementGroups;
    if (
        !Array.isArray(groups) ||
        !groups.length ||
        groups.length > Math.min(maxBusinessDomains, tables.length)
    )
        fail();
    const groupIds = new Set();
    for (const group of groups) {
        if (
            !group ||
            !validText(group.id, 100) ||
            !validText(group.name, 120) ||
            groupIds.has(group.id)
        )
            fail();
        groupIds.add(group.id);
    }
    const usedGroups = new Set();
    const remaining = new Set(tables.map((table) => table.id));
    const used = new Set();
    for (const item of result.assignments) {
        if (
            !item ||
            !remaining.delete(item.tableId) ||
            !domains.has(item.domainId) ||
            (item.placementGroupId !== undefined &&
                !validText(item.placementGroupId, 100)) ||
            !['core', 'association', 'taxonomy'].includes(item.role) ||
            !['high', 'medium', 'low'].includes(item.confidence) ||
            !validText(item.reason, 1000)
        )
            fail();
        used.add(item.domainId);
        const groupId = item.placementGroupId ?? item.domainId;
        if (!groupIds.has(groupId)) fail();
        usedGroups.add(groupId);
    }
    if (
        remaining.size ||
        used.size !== domains.size ||
        usedGroups.size !== groupIds.size ||
        !validLayoutSemantics(result.assignments)
    )
        fail();
    // Whitelist output too: provider metadata never reaches browser storage.
    return {
        domains: result.domains.map(({ id, name }) => ({ id, name })),
        ...(result.placementGroups !== undefined
            ? { placementGroups: groups.map(({ id, name }) => ({ id, name })) }
            : {}),
        assignments: result.assignments.map(
            ({
                tableId,
                domainId,
                placementGroupId,
                role,
                confidence,
                reason,
                layoutRole,
                anchorTableId,
            }) => ({
                tableId,
                domainId,
                ...(placementGroupId !== undefined ? { placementGroupId } : {}),
                role,
                confidence,
                reason,
                ...(layoutRole !== undefined ? { layoutRole } : {}),
                ...(anchorTableId !== undefined ? { anchorTableId } : {}),
            })
        ),
    };
}

export async function classifyDomains(
    input,
    {
        apiKey,
        keys = {},
        model = defaultDomainModel,
        fetchImpl = fetch,
        signal,
        execute,
        preflight,
        onExecution,
    } = {}
) {
    const clean = validateDomainInput(input);
    const connection = clean.connection ?? 'openai-api';
    const keyFor = (id) =>
        keys[
            {
                'openai-api': 'OPENAI_API_KEY',
                'anthropic-api': 'ANTHROPIC_API_KEY',
                'gemini-api': 'GEMINI_API_KEY',
            }[id]
        ] || (id === 'openai-api' ? apiKey : '');
    const executeTask =
        execute ??
        ((selection, task) =>
            generateAPIJSON({
                ...task,
                ...selection,
                key: keyFor(selection.connection),
                fetchImpl,
                signal,
            }));
    const run = async (selection, task) => {
        onExecution?.({
            kind: 'stage',
            stage: task.purpose === 'context' ? 'context' : 'classification',
            connection: selection.connection,
            model: selection.model,
        });
        if (!selection.connection.endsWith('-cli'))
            onExecution?.({
                kind: 'request',
                ...selection,
                system: task.system,
                input: task.input,
                schema: task.schema,
                maxOutputTokens: task.maxOutputTokens,
            });
        let emitted = false;
        let reportedModel;
        const result = await executeTask(selection, {
            ...task,
            ...(onExecution
                ? {
                      onProgress: (event) => {
                          if (event.kind === 'output') emitted = true;
                          if (typeof event.model === 'string' && event.model)
                              reportedModel = event.model;
                          onExecution({
                              ...event,
                              connection: selection.connection,
                              model: reportedModel ?? selection.model,
                          });
                      },
                  }
                : {}),
        });
        if (onExecution && !emitted)
            onExecution({ kind: 'output', text: JSON.stringify(result) });
        return result;
    };
    if (!execute && !keyFor(connection))
        throw new DomainLayoutError(
            503,
            'AI_LAYOUT_KEY_REQUIRED',
            'Configure the selected AI connection.'
        );
    model =
        clean.model ?? (clean.mode === 'incremental' ? 'gpt-6-luna' : model);
    // Budget both stages before discovery/preflight or any paid request.
    const prepared = prepareDomainTask(clean);
    onExecution?.({
        kind: 'notice',
        message: 'INPUT_BUDGET',
        text: `KeepERD input estimate: ${prepared.estimatedTokens}/${prepared.inputLimit} tokens; output reserved: ${prepared.outputTokens}.${prepared.commentsOmitted ? ' Optional schema comments omitted to fit; every table, column and FK is retained.' : ''}`,
    });
    if (preflight) await preflight({ connection, model });
    // User requirements are part of the task, not candidates for a relevance gate.
    const guidance = clean.guidance;
    const guidanceStatus = guidance.trim() ? 'applied' : 'not_provided';
    const result = await run(
        { connection, model },
        {
            system: domainLayoutPrompt,
            input: { ...prepared.input, business_guidance: guidance },
            schema: prepared.schema,
            maxOutputTokens: prepared.outputTokens,
        }
    );
    const targets = clean.targetTableIds
        ? new Set(clean.targetTableIds)
        : undefined;
    onExecution?.({ kind: 'stage', stage: 'validation' });
    const validated = validateDomainResult(
        prepared.restoreResult(result),
        targets
            ? clean.tables.filter((table) => targets.has(table.id))
            : clean.tables
    );
    if (targets) {
        if (
            !validPlacementIdentities(
                validated.placementGroups,
                clean.existingAssignments.flatMap((a) =>
                    a.placementGroup ? [a.placementGroup] : []
                )
            )
        ) {
            throw new DomainLayoutError(
                502,
                'AI_LAYOUT_INVALID_RESULT',
                'The model changed an existing spatial group. Retry without changing the diagram.'
            );
        }
        for (const domain of validated.domains) {
            const existing = clean.knownDomains.find(
                (item) => item.id === domain.id
            );
            const duplicateName = clean.knownDomains.some(
                (item) =>
                    item.name.trim().toLowerCase() ===
                    domain.name.trim().toLowerCase()
            );
            if (
                (existing && existing.name !== domain.name) ||
                (duplicateName && !existing)
            ) {
                throw new DomainLayoutError(
                    502,
                    'AI_LAYOUT_INVALID_RESULT',
                    'The model changed an existing domain. Retry without changing the diagram.'
                );
            }
        }
    }
    return {
        ...validated,
        model,
        guidanceStatus,
        ...(clean.connection ? { connection } : {}),
    };
}

export function createDomainLayoutApi({
    root,
    fetchImpl,
    keyStore = createAIKeyStore(),
    credentials = async () => {
        const environment = await domainCredentials(root);
        const saved = await keyStore.read();
        const keys = { ...environment.keys, ...saved };
        return { ...environment, apiKey: keys.OPENAI_API_KEY || '', keys };
    },
    connections = createAIConnections({ credentials, fetchImpl }),
}) {
    let busy = false;
    return async (req, res) => {
        let streaming = false,
            heartbeat,
            output;
        let secrets = [];
        const event = (value) => {
            if (res.destroyed || res.writableEnded) return;
            if (res.writableLength > 4 * 1024 * 1024) {
                res.destroy();
                return;
            }
            res.write(
                `data: ${redactExecution({ ...value, at: Date.now() }, secrets)}\n\n`
            );
        };
        const send = (status, body) =>
            res
                .writeHead(status, {
                    'Content-Type': 'application/json',
                    'Cache-Control': 'no-store',
                })
                .end(JSON.stringify(body));
        try {
            if (req.method === 'GET') {
                const { apiKey, model } = await credentials();
                const available = await connections.list(
                    new URL(
                        req.url ?? '/',
                        'http://localhost'
                    ).searchParams.get('refresh') === '1'
                );
                send(200, {
                    connections: available,
                    configured:
                        !!apiKey ||
                        available.some(
                            (item) =>
                                item.status === 'ready' ||
                                item.status === 'detected'
                        ),
                    model,
                    models: domainModels,
                });
                return;
            }
            if (req.method !== 'POST') {
                send(405, { code: 'METHOD_NOT_ALLOWED' });
                return;
            }
            if (
                req.headers['x-local-erd'] !== 'ai-layout' ||
                !req.headers['content-type']?.startsWith('application/json')
            ) {
                send(403, {
                    code: 'AI_LAYOUT_REQUEST_FORBIDDEN',
                    error: 'Use the KeepERD AI layout dialog.',
                });
                return;
            }
            if (busy) {
                send(409, {
                    code: 'AI_LAYOUT_BUSY',
                    error: 'An AI layout request is already running.',
                });
                return;
            }
            const tooLarge = () =>
                new DomainLayoutError(
                    413,
                    'AI_LAYOUT_TOO_LARGE',
                    'Schema metadata exceeds 2 MiB.'
                );
            if (Number(req.headers['content-length']) > maxBodyBytes) {
                // Consume the rejected upload without destroying the socket.
                req.on('error', () => {});
                req.resume();
                throw tooLarge();
            }
            busy = true;
            const abort = new AbortController();
            const cancel = () => {
                if (!res.writableEnded) abort.abort();
            };
            res.once('close', cancel);
            try {
                const body = await new Promise((resolve, reject) => {
                    let size = 0;
                    let oversized = false;
                    const chunks = [];
                    req.on('data', (chunk) => {
                        if (oversized) return;
                        size += chunk.length;
                        if (size > maxBodyBytes) {
                            oversized = true;
                            chunks.length = 0;
                            reject(tooLarge());
                            return;
                        }
                        chunks.push(chunk);
                    });
                    req.once('end', () => {
                        if (!oversized)
                            resolve(Buffer.concat(chunks).toString('utf8'));
                    });
                    req.once('error', reject);
                    req.once('aborted', () => reject(invalid()));
                });
                let input;
                try {
                    input = JSON.parse(body);
                } catch {
                    throw invalid();
                }
                if (input?.operation === 'save-key') {
                    await keyStore.set(input.connection, input.key);
                    await connections.list(true);
                    send(200, { saved: true });
                    return;
                }
                const configured = await credentials();
                secrets = [
                    configured.apiKey,
                    ...Object.values(configured.keys ?? {}),
                ].filter(Boolean);
                if (req.headers.accept?.includes('text/event-stream')) {
                    streaming = true;
                    res.writeHead(200, {
                        'Content-Type': 'text/event-stream; charset=utf-8',
                        'Cache-Control': 'no-store',
                        'X-Accel-Buffering': 'no',
                    });
                    res.flushHeaders();
                    heartbeat = setInterval(() => {
                        if (!res.destroyed) res.write(': keepalive\n\n');
                    }, 15000);
                    output = publicOutput(event, secrets);
                    event({ kind: 'stage', stage: 'preflight' });
                }
                const result = await classifyDomains(input, {
                    ...configured,
                    ...(streaming
                        ? {
                              onExecution: (value) =>
                                  value.kind === 'output'
                                      ? output(value.text)
                                      : event(value),
                          }
                        : {}),
                    fetchImpl,
                    signal: abort.signal,
                    ...(input.connection || input.contextCheck
                        ? {
                              preflight: async (primary, context) => {
                                  await Promise.all([
                                      connections.assertAvailable(primary),
                                      ...(context
                                          ? [
                                                connections.assertAvailable(
                                                    context
                                                ),
                                            ]
                                          : []),
                                  ]);
                              },
                              execute: (selection, task) =>
                                  connections.execute(selection, {
                                      ...task,
                                      signal: abort.signal,
                                  }),
                          }
                        : {}),
                });
                if (!res.destroyed) {
                    if (streaming) {
                        output('', true);
                        event({ kind: 'result', result });
                        res.end();
                    } else send(200, result);
                }
            } finally {
                res.off('close', cancel);
                busy = false;
            }
        } catch (error) {
            const safe =
                error instanceof DomainLayoutError
                    ? error
                    : new DomainLayoutError(
                          500,
                          'AI_LAYOUT_FAILED',
                          'AI layout could not be generated.'
                      );
            if (!res.destroyed) {
                if (streaming) {
                    output?.('', true);
                    event({ kind: 'error', code: safe.code });
                    res.end();
                } else
                    send(safe.status, { code: safe.code, error: safe.message });
            }
        } finally {
            clearInterval(heartbeat);
        }
    };
}
