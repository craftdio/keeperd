import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    prepareDomainTask,
    estimateDomainTokens,
} from './domain-layout-budget.mjs';
import { validateDomainInput, classifyDomains } from './domain-layout.mjs';
const input = () => ({
    tables: [0, 1, 2].map((i) => ({
        id: `long-internal-table-id-${i}`,
        name: `business_${i}`,
        fields: [
            { id: `long-internal-field-id-${i}`, name: 'id', type: 'bigint' },
        ],
    })),
    relationships: [],
    guidance: '',
    language: 'en',
});
test('short aliases round trip every table and anchor back to original IDs', async () => {
    const raw = input();
    raw.relationships = [
        {
            sourceTableId: raw.tables[1].id,
            sourceFieldId: raw.tables[1].fields[0].id,
            targetTableId: raw.tables[0].id,
            targetFieldId: raw.tables[0].fields[0].id,
        },
    ];
    const out = await classifyDomains(raw, {
        execute: async (_selection, task) => {
            assert.deepEqual(
                task.input.schema_data.tables.map((t) => t.id),
                ['t0', 't1', 't2']
            );
            assert.equal(task.input.schema_data.relationships[0][1], 'f0');
            assert.deepEqual(
                task.input.schema_data.tables[0].fields[0].slice(0, 3),
                ['f0', 0, 0]
            );
            assert.equal(task.input.schema_data.fieldNames[0], 'id');
            assert.equal(task.input.schema_data.fieldTypes[0], 'bigint');
            return {
                domains: [{ id: 'work', name: 'Work' }],
                assignments: task.input.schema_data.tables.map((t, i) => ({
                    tableId: t.id,
                    domainId: 'work',
                    role: 'core',
                    confidence: 'high',
                    reason: 'Evidence',
                    layoutRole: i ? 'detail' : 'root',
                    anchorTableId: i ? 't0' : null,
                })),
            };
        },
    });
    assert.deepEqual(
        out.assignments.map((a) => a.tableId),
        raw.tables.map((t) => t.id)
    );
    assert.equal(out.assignments[1].anchorTableId, raw.tables[0].id);
});
test('compacts the current preview while retaining previous user messages as context and the complete prior assignment state', () => {
    const raw = input();
    const previousResult = {
        domains: [{ id: 'work', name: 'Work' }],
        assignments: raw.tables.map((t) => ({
            tableId: t.id,
            domainId: 'work',
            role: 'core',
            confidence: 'high',
            reason: 'Long repeated rationale '.repeat(30),
        })),
    };
    raw.currentLayout = {
        source: 'preview',
        tables: raw.tables.map((t, i) => ({
            tableId: t.id,
            x: i * 400,
            y: 100,
            width: 300,
            height: 150,
            color: '#123456',
            domain: { id: 'work', name: 'Work' },
        })),
    };
    raw.refinement = {
        sessionId: 'session',
        instructions: ['Older request', 'Latest correction'],
        previousResult,
    };
    const prepared = prepareDomainTask(validateDomainInput(raw));
    assert.equal(prepared.input.current_layout.domains.length, 1);
    assert.equal(
        prepared.input.current_layout.tables.length,
        raw.tables.length
    );
    assert.equal(
        prepared.input.refinement_request.previousResult.assignments.length,
        raw.tables.length
    );
    assert.deepEqual(prepared.input.refinement_request.instructions, [
        'Latest correction',
    ]);
    assert.deepEqual(prepared.input.refinement_request.previousInstructions, [
        'Older request',
    ]);
    assert(!JSON.stringify(prepared.input).includes('Long repeated rationale'));
    assert(estimateDomainTokens(prepared.input) < estimateDomainTokens(raw));
    assert(prepared.estimatedTokens <= prepared.inputLimit);
    assert(prepared.estimatedTokens + prepared.outputTokens + 8000 <= 128000);
});
test('drops optional comments when needed while retaining every table, column and FK', () => {
    const raw = input();
    raw.tables = Array.from({ length: 60 }, (_, i) => ({
        id: `table-${i}`,
        name: `business_${i}`,
        comments: 'Explanation '.repeat(250),
        fields: Array.from({ length: 4 }, (_, j) => ({
            id: `f${j}`,
            name: `attribute_${j}`,
            type: 'text',
            comments: 'Meaning '.repeat(300),
        })),
    }));
    const prepared = prepareDomainTask(validateDomainInput(raw));
    assert(prepared.commentsOmitted);
    assert.equal(prepared.input.schema_data.tables.length, 60);
    assert(
        prepared.input.schema_data.tables.every(
            (t) =>
                t.fields.length === 4 &&
                !('comments' in t) &&
                t.fields.every((f) => !('comments' in f))
        )
    );
    assert(prepared.estimatedTokens <= prepared.inputLimit);
});
test('rejects a large complete schema before preflight, context checks or paid calls', async () => {
    const raw = input();
    raw.tables = [
        {
            id: 'big',
            name: 'large',
            fields: Array.from({ length: 500 }, (_, i) => ({
                id: `f${i}`,
                name: `field_${i}_` + 'x'.repeat(450),
                type: 'text',
            })),
        },
    ];
    raw.guidance = 'Business context';
    let calls = 0,
        probes = 0;
    await assert.rejects(
        () =>
            classifyDomains(raw, {
                execute: async () => {
                    calls++;
                },
                preflight: async () => {
                    probes++;
                },
            }),
        { code: 'AI_LAYOUT_CONTEXT_TOO_LARGE' }
    );
    assert.equal(calls, 0);
    assert.equal(probes, 0);
});
test('alias output still rejects missing and invented table assignments', async () => {
    const raw = input();
    for (const malformed of ['missing', 'invented', 'null'])
        await assert.rejects(
            () =>
                classifyDomains(raw, {
                    execute: async (_selection, task) => ({
                        domains: [{ id: 'work', name: 'Work' }],
                        assignments: task.input.schema_data.tables
                            .slice(malformed === 'missing' ? 1 : 0)
                            .map((t, i) =>
                                malformed === 'null' && i === 0
                                    ? null
                                    : {
                                          tableId:
                                              malformed === 'invented' &&
                                              i === 0
                                                  ? 't9999'
                                                  : t.id,
                                          domainId: 'work',
                                          role: 'core',
                                          confidence: 'high',
                                          reason: 'Evidence',
                                      }
                            ),
                    }),
                }),
            { code: 'AI_LAYOUT_INVALID_RESULT' }
        );
});

const mediumInput = () => ({
    tables: Array.from({ length: 300 }, (_, i) => ({
        id: `long-internal-table-id-${i}`,
        name: `business_entity_${i}`,
        schema: 'public',
        fields: Array.from({ length: 10 }, (_, j) => ({
            id: `long-internal-field-id-${i}-${j}`,
            name: [
                'id',
                'parent_id',
                'created_at',
                'updated_at',
                'status',
                'display_name',
                'description',
                'external_reference',
                'owner_id',
                'is_active',
            ][j],
            type:
                j < 2 ? 'bigint' : j < 4 ? 'timestamp with time zone' : 'text',
            primaryKey: j === 0,
        })),
    })),
    relationships: Array.from({ length: 299 }, (_, i) => ({
        sourceTableId: `long-internal-table-id-${i + 1}`,
        sourceFieldId: `long-internal-field-id-${i + 1}-1`,
        targetTableId: `long-internal-table-id-${i}`,
        targetFieldId: `long-internal-field-id-${i}-0`,
    })),
    currentLayout: {
        source: 'diagram',
        tables: Array.from({ length: 300 }, (_, i) => ({
            tableId: `long-internal-table-id-${i}`,
            x: i * 400,
            y: 0,
            width: 300,
            height: 400,
            color: '#123456',
        })),
    },
    guidance: 'Keep independent business responsibilities distinct',
    language: 'en',
});
test('losslessly fits 300-table full and incremental requests without dropping columns or FKs', () => {
    for (const incremental of [false, true]) {
        const raw = mediumInput();
        if (incremental)
            Object.assign(raw, {
                mode: 'incremental',
                targetTableIds: [raw.tables[299].id],
                knownDomains: [
                    { id: 'business', name: 'Business', color: '#123456' },
                ],
                existingAssignments: raw.tables.slice(0, -1).map((t) => ({
                    tableId: t.id,
                    domainId: 'business',
                    placementGroup: { id: 'business', name: 'Business' },
                })),
            });
        const prepared = prepareDomainTask(validateDomainInput(raw));
        const schema = prepared.input.schema_data;
        assert.equal(schema.tables.length, 300);
        assert.equal(schema.relationships.length, 299);
        for (let i = 0; i < 300; i++) {
            assert.equal(schema.tables[i].fields.length, 10);
            for (let j = 0; j < 10; j++) {
                const row = schema.tables[i].fields[j];
                assert.equal(
                    schema.fieldNames[row[1]],
                    raw.tables[i].fields[j].name
                );
                assert.equal(
                    schema.fieldTypes[row[2]],
                    raw.tables[i].fields[j].type
                );
                assert.equal(row[3], raw.tables[i].fields[j].primaryKey);
            }
        }
        assert(prepared.estimatedTokens <= prepared.inputLimit);
        assert(
            prepared.estimatedTokens + prepared.outputTokens + 8000 <= 128000
        );
        assert.equal(prepared.input.current_layout.tables.length, 300);
        if (incremental) assert.equal(schema.existingAssignments.length, 299);
    }
});
test('a user request has no separate context-check ceiling', () => {
    const raw = mediumInput();
    delete raw.currentLayout;
    raw.tables.forEach((t) => {
        t.name += '_'.repeat(65);
    });
    const prepared = prepareDomainTask(validateDomainInput(raw));
    assert.equal(prepared.input.business_guidance, raw.guidance);
    assert.equal(prepared.input.schema_data.tables.length, 300);
    assert(prepared.estimatedTokens <= prepared.inputLimit);
});

test('fits a complete 300-table follow-up by referencing exactly matching preview assignments', async () => {
    const raw = mediumInput();
    raw.guidance = '';
    raw.currentLayout.source = 'preview';
    const domain = { id: 'business', name: 'Business' };
    raw.currentLayout.tables = raw.currentLayout.tables.map((t) => ({
        ...t,
        domain,
        placementGroup: domain,
        role: 'core',
        layoutRole: 'root',
        anchorTableId: null,
    }));
    raw.refinement = {
        sessionId: 'follow-up',
        instructions: ['Keep unrelated assignments unchanged'],
        previousResult: {
            domains: [domain],
            placementGroups: [domain],
            assignments: raw.tables.map((t) => ({
                tableId: t.id,
                domainId: domain.id,
                placementGroupId: domain.id,
                role: 'core',
                layoutRole: 'root',
                anchorTableId: null,
                reason: 'Business record',
                confidence: 'high',
            })),
        },
    };
    const prepared = prepareDomainTask(validateDomainInput(raw));
    assert.equal(
        prepared.input.refinement_request.previousResult.assignmentsFrom,
        'current_layout.tables'
    );
    assert.equal(
        prepared.input.refinement_request.previousResult.assignments,
        undefined
    );
    assert.equal(prepared.input.current_layout.tables.length, 300);
    assert(prepared.estimatedTokens <= prepared.inputLimit);
    assert(prepared.estimatedTokens + prepared.outputTokens + 8000 <= 128000);
    const out = await classifyDomains(raw, {
        execute: async (_selection, task) => {
            const { current_layout: map, refinement_request: prior } =
                task.input;
            assert.equal(
                prior.previousResult.assignmentsFrom,
                'current_layout.tables'
            );
            return {
                domains: prior.previousResult.domains,
                placementGroups: prior.previousResult.placementGroups,
                assignments: map.tables.map((row) => {
                    const t = Object.fromEntries(
                        map.columns.map((column, i) => [column, row[i]])
                    );
                    return {
                        tableId: t.tableId,
                        domainId: t.domainId,
                        placementGroupId: t.placementGroupId,
                        role: t.role,
                        layoutRole: t.layoutRole,
                        anchorTableId: t.anchorTableId,
                        reason: 'Business record',
                        confidence: 'high',
                    };
                }),
            };
        },
    });
    assert.deepEqual(
        out.assignments,
        raw.refinement.previousResult.assignments
    );
});
test('does not replace prior assignments with a preview reference when any semantic field differs', () => {
    const raw = input();
    const domain = { id: 'work', name: 'Work' };
    raw.refinement = {
        sessionId: 'test',
        instructions: ['Keep work separate'],
        previousResult: {
            domains: [domain],
            assignments: raw.tables.map((t) => ({
                tableId: t.id,
                domainId: 'work',
                role: 'core',
                reason: 'Business record',
                confidence: 'high',
            })),
        },
    };
    raw.currentLayout = {
        source: 'preview',
        tables: raw.tables.map((t) => ({
            tableId: t.id,
            x: 0,
            y: 0,
            width: 300,
            height: 300,
            color: '#123456',
            domain,
            role: 'core',
        })),
    };
    assert.equal(
        prepareDomainTask(validateDomainInput(raw)).input.refinement_request
            .previousResult.assignmentsFrom,
        'current_layout.tables'
    );
    for (const changed of [
        { domain: { id: 'other', name: 'Other' } },
        { placementGroup: { id: 'other', name: 'Other' } },
        { role: 'association' },
        { layoutRole: 'detail' },
        { anchorTableId: raw.tables[1].id },
    ]) {
        const mismatch = structuredClone(raw);
        Object.assign(mismatch.currentLayout.tables[0], changed);
        const prior = prepareDomainTask(validateDomainInput(mismatch)).input
            .refinement_request.previousResult;
        assert.equal(prior.assignmentsFrom, undefined);
        assert.equal(prior.assignments.length, 3);
    }
});

test('keeps more than eight previous requests while checking the entire conversation budget before inference', async () => {
    const raw = input();
    raw.refinement = {
        sessionId: 'window',
        instructions: Array.from({ length: 40 }, (_, i) => `Request ${i}`),
        previousResult: {
            domains: [{ id: 'work', name: 'Work' }],
            assignments: raw.tables.map((t) => ({
                tableId: t.id,
                domainId: 'work',
                role: 'core',
                confidence: 'high',
                reason: 'Business records',
            })),
        },
    };
    const prepared = prepareDomainTask(validateDomainInput(raw));
    assert.equal(
        prepared.input.refinement_request.previousInstructions.length,
        39
    );
    assert.deepEqual(prepared.input.refinement_request.instructions, [
        'Request 39',
    ]);
    assert(prepared.estimatedTokens <= prepared.inputLimit);
    raw.refinement.instructions = Array(40).fill('요구사항'.repeat(950));
    let calls = 0,
        probes = 0;
    await assert.rejects(
        () =>
            classifyDomains(raw, {
                execute: async () => {
                    calls++;
                },
                preflight: async () => {
                    probes++;
                },
            }),
        { code: 'AI_LAYOUT_CONTEXT_TOO_LARGE' }
    );
    assert.equal(calls, 0);
    assert.equal(probes, 0);
});

test('constrains generated assignment and anchor IDs to requested aliases and budgets the actual schema', async () => {
    const raw = input();
    raw.mode = 'incremental';
    raw.targetTableIds = [raw.tables[1].id];
    raw.knownDomains = [{ id: 'known', name: 'Known' }];
    raw.existingAssignments = [
        { tableId: raw.tables[0].id, domainId: 'known' },
    ];
    const prepared = prepareDomainTask(validateDomainInput(raw));
    const properties = prepared.schema.properties.assignments.items.properties;
    assert.deepEqual(properties.tableId.enum, ['t1']);
    assert.deepEqual(properties.anchorTableId.enum, [null, 't1']);
    assert.equal(properties.reason.enum, undefined);
    assert.equal(
        prepared.schema.properties.domains.items.properties.name.enum,
        undefined
    );
    assert.equal(
        prepared.estimatedTokens,
        estimateDomainTokens({
            system: (await import('./domain-layout-prompt.mjs'))
                .domainLayoutPrompt,
            input: prepared.input,
            schema: prepared.schema,
        })
    );
    await classifyDomains(raw, {
        execute: async (_selection, task) => {
            assert.deepEqual(task.schema, prepared.schema);
            return {
                domains: [{ id: 'known', name: 'Known' }],
                assignments: [
                    {
                        tableId: 't1',
                        domainId: 'known',
                        role: 'core',
                        confidence: 'high',
                        reason: 'Same capability',
                        layoutRole: 'detail',
                        anchorTableId: null,
                    },
                ],
            };
        },
    });
    const full = prepareDomainTask(validateDomainInput(input()));
    assert.equal(
        full.schema.properties.assignments.items.properties.tableId.enum,
        undefined
    );
    // Per-request schemas must not narrow the shared schema or another request.
    assert.equal(
        (await import('./domain-layout-prompt.mjs')).domainLayoutOutputSchema
            .properties.assignments.items.properties.tableId.enum,
        undefined
    );
});
