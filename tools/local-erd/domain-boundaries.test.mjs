import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classifyDomains, validateDomainResult } from './domain-layout.mjs';
import { domainLayoutPrompt } from './domain-layout-prompt.mjs';
import {
    fullBoundaryInput,
    fullBoundaryIssues,
    incrementalBoundaryInput,
    incrementalBoundaryIssues,
    referenceBoundaryResult,
    renamedBoundaryInput,
    renamedBoundaryIssues,
} from './fixtures/domain-boundaries.mjs';

test('cross-domain FKs survive classification without merging company, publication and application owners', async () => {
    const expected = referenceBoundaryResult();
    const result = await classifyDomains(fullBoundaryInput(), {
        execute: async (_selection, task) => {
            assert.equal(task.system, domainLayoutPrompt);
            assert.equal(task.input.schema_data.relationships.length, 8);
            return expected;
        },
    });
    assert.deepEqual(fullBoundaryIssues(result), []);
    assert.deepEqual(result.assignments, expected.assignments);
});

test('missing FKs and comments do not force separate domains for records of one business owner', async () => {
    const input = fullBoundaryInput({
        withRelationships: false,
        withComments: false,
    });
    assert.equal(input.relationships.length, 0);
    assert.ok(input.tables.every((table) => !table.comments));
    const result = await classifyDomains(input, {
        execute: async () => referenceBoundaryResult(),
    });
    assert.deepEqual(fullBoundaryIssues(result), []);
});

test('the boundary evaluation also supports renamed tables with misleading account/user/company prefixes', async () => {
    const input = renamedBoundaryInput();
    const expected = referenceBoundaryResult();
    expected.assignments = expected.assignments.map((item, index) => ({
        ...item,
        tableId: input.tables[index].id,
    }));
    const result = await classifyDomains(input, {
        execute: async () => expected,
    });
    assert.deepEqual(renamedBoundaryIssues(result), []);
    assert.ok(
        !input.tables.some((table) =>
            ['companies', 'job_postings', 'job_applications'].includes(
                table.name
            )
        )
    );
});

test('semantic evaluation rejects the former broad recruitment grouping even with valid coverage', () => {
    const coarse = referenceBoundaryResult();
    for (const item of coarse.assignments)
        if (
            [
                'companies',
                'job_postings',
                'job_applications',
                'application_statuses',
            ].includes(item.tableId)
        )
            item.domainId = 'recruitment';
    coarse.domains = coarse.domains.filter((domain) =>
        ['identity', 'education'].includes(domain.id)
    );
    coarse.domains.push({
        id: 'recruitment',
        name: 'Companies and recruitment',
    });
    assert.doesNotThrow(() =>
        validateDomainResult(coarse, fullBoundaryInput().tables)
    );
    assert.deepEqual(fullBoundaryIssues(coarse), [
        'Expected separate business owners: companies, job_postings',
        'Expected separate business owners: companies, job_applications',
        'Expected separate business owners: job_postings, job_applications',
    ]);
});

test('incremental classification reuses capability owners and creates billing without changing existing assignments', async () => {
    const full = referenceBoundaryResult();
    const expected = {
        domains: [
            ...full.domains.filter((domain) =>
                ['company-profile', 'job-publication'].includes(domain.id)
            ),
            { id: 'billing', name: 'Billing' },
        ],
        assignments: [
            ['company_contact_channels', 'company-profile'],
            ['job_posting_locations', 'job-publication'],
            ['invoices', 'billing'],
            ['invoice_lines', 'billing'],
        ].map(([tableId, domainId]) => ({
            tableId,
            domainId,
            role: 'core',
            confidence: 'high',
            reason: 'Own business purpose',
        })),
    };
    const input = incrementalBoundaryInput(full);
    const result = await classifyDomains(input, {
        execute: async () => expected,
    });
    assert.deepEqual(incrementalBoundaryIssues(result, full), []);
    const wrong = structuredClone(result);
    wrong.assignments.find(
        (item) => item.tableId === 'company_contact_channels'
    ).domainId = 'job-publication';
    assert.ok(
        incrementalBoundaryIssues(wrong, full).includes(
            'Expected existing owner of companies: company_contact_channels'
        )
    );
});
