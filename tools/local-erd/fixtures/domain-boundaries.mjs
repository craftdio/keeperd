// Quality-evaluation fixtures only. No table-name rules are applied at runtime.
const definitions = [
    ['users', ['id', 'email', 'created_at'], '로그인 계정과 인증 수명주기'],
    ['user_sessions', ['id', 'user_id', 'expires_at'], '계정 로그인 세션'],
    ['high_schools', ['id', 'name', 'region'], '고등학교 교육 기관'],
    [
        'user_highschool_educations',
        ['id', 'user_id', 'high_school_id', 'education_type_id'],
        '유저의 고교 학력 기록. 학교 입학·졸업과 학력 관리 업무에 속함',
    ],
    [
        'education_types',
        ['id', 'code', 'label'],
        '입학·졸업 학력 유형을 재사용하는 코드 분류표',
    ],
    ['companies', ['id', 'name', 'registration_number'], '채용하는 기업'],
    [
        'job_postings',
        ['id', 'company_id', 'title'],
        '기업 채용 공고의 모집 수명주기',
    ],
    [
        'job_applications',
        ['id', 'user_id', 'job_posting_id', 'status_id'],
        '채용 지원과 서류 심사 수명주기',
    ],
    [
        'application_statuses',
        ['id', 'code', 'label'],
        '채용 지원 상태에 사용하는 재사용 코드 분류표',
    ],
];
const table = ([id, columns, comments]) => ({
    id,
    name: id,
    schema: 'public',
    comments,
    fields: columns.map((name) => ({
        id: `${id}-${name}`,
        name,
        type:
            name === 'id' || name.endsWith('_id')
                ? 'bigint'
                : name.endsWith('_at')
                  ? 'timestamp'
                  : ['total_amount', 'amount'].includes(name)
                    ? 'numeric'
                    : 'varchar',
        primaryKey: name === 'id',
    })),
});
const fk = (source, field, target) => ({
    sourceTableId: source,
    sourceFieldId: `${source}-${field}`,
    targetTableId: target,
    targetFieldId: `${target}-id`,
});

export function fullBoundaryInput({
    withRelationships = true,
    withComments = true,
} = {}) {
    const tables = definitions.map(table);
    if (!withComments) for (const table of tables) delete table.comments;
    return {
        tables,
        guidance: '',
        language: 'ko',
        areas: [],
        relationships: withRelationships
            ? [
                  fk('user_sessions', 'user_id', 'users'),
                  fk('user_highschool_educations', 'user_id', 'users'),
                  fk(
                      'user_highschool_educations',
                      'high_school_id',
                      'high_schools'
                  ),
                  fk(
                      'user_highschool_educations',
                      'education_type_id',
                      'education_types'
                  ),
                  fk('job_postings', 'company_id', 'companies'),
                  fk('job_applications', 'user_id', 'users'),
                  fk('job_applications', 'job_posting_id', 'job_postings'),
                  fk('job_applications', 'status_id', 'application_statuses'),
              ]
            : [],
    };
}

const sameOwner = [
    ['users', 'user_sessions'],
    ['high_schools', 'user_highschool_educations'],
    ['high_schools', 'education_types'],
    ['job_applications', 'application_statuses'],
];
const roots = [
    'users',
    'high_schools',
    'companies',
    'job_postings',
    'job_applications',
];
const separateOwners = roots.flatMap((root, index) =>
    roots.slice(index + 1).map((other) => [root, other])
);

export function fullBoundaryIssues(result) {
    const byId = new Map(
        result.assignments.map((item) => [item.tableId, item])
    );
    const issues = [];
    for (const [a, b] of sameOwner)
        if (
            !byId.has(a) ||
            !byId.has(b) ||
            byId.get(a).domainId !== byId.get(b).domainId
        )
            issues.push(`Expected one business owner: ${a}, ${b}`);
    for (const [a, b] of separateOwners)
        if (
            !byId.has(a) ||
            !byId.has(b) ||
            byId.get(a).domainId === byId.get(b).domainId
        )
            issues.push(`Expected separate business owners: ${a}, ${b}`);
    for (const id of ['education_types', 'application_statuses'])
        if (byId.get(id)?.role !== 'taxonomy')
            issues.push(`Expected taxonomy: ${id}`);
    for (const id of ['companies', 'job_postings', 'job_applications'])
        if (byId.get(id)?.role !== 'core')
            issues.push(`Expected business root: ${id}`);
    return issues;
}

const aliases = [
    'principals',
    'login_grants',
    'secondary_institutions',
    'account_school_histories',
    'schooling_codes',
    'partner_accounts',
    'user_opportunities',
    'company_submissions',
    'submission_state_codes',
];
export function renamedBoundaryInput() {
    const input = fullBoundaryInput();
    const ids = new Map(
        input.tables.map((table, index) => [table.id, `entity-${index}`])
    );
    return {
        ...input,
        tables: input.tables.map((table, index) => ({
            ...table,
            id: ids.get(table.id),
            name: aliases[index],
            fields: table.fields.map((field) => ({
                ...field,
                id: `${ids.get(table.id)}-${field.name}`,
            })),
        })),
        relationships: input.relationships.map((relationship) => ({
            sourceTableId: ids.get(relationship.sourceTableId),
            targetTableId: ids.get(relationship.targetTableId),
            sourceFieldId: `${ids.get(relationship.sourceTableId)}-${relationship.sourceFieldId.slice(relationship.sourceTableId.length + 1)}`,
            targetFieldId: `${ids.get(relationship.targetTableId)}-id`,
        })),
    };
}

export function renamedBoundaryIssues(result) {
    return fullBoundaryIssues({
        ...result,
        assignments: result.assignments.map((item) => ({
            ...item,
            tableId:
                definitions[Number(item.tableId.replace('entity-', ''))]?.[0] ??
                item.tableId,
        })),
    });
}

export function incrementalBoundaryInput(full) {
    const base = fullBoundaryInput();
    const additions = [
        [
            'company_contact_channels',
            ['id', 'company_id', 'channel', 'address'],
            '기업 기본 프로필의 연락처 관리',
        ],
        [
            'job_posting_locations',
            ['id', 'job_posting_id', 'location'],
            '공고가 게시하는 근무 장소 상세',
        ],
        [
            'invoices',
            ['id', 'company_id', 'total_amount', 'issued_at'],
            '기업 요금 청구와 정산 수명주기',
        ],
        ['invoice_lines', ['id', 'invoice_id', 'amount'], '청구서 금액 항목'],
    ].map(table);
    return {
        ...base,
        mode: 'incremental',
        tables: [...base.tables, ...additions],
        relationships: [
            ...base.relationships,
            fk('company_contact_channels', 'company_id', 'companies'),
            fk('job_posting_locations', 'job_posting_id', 'job_postings'),
            fk('invoices', 'company_id', 'companies'),
            fk('invoice_lines', 'invoice_id', 'invoices'),
        ],
        targetTableIds: additions.map((item) => item.id),
        knownDomains: full.domains,
        existingAssignments: full.assignments.map(({ tableId, domainId }) => ({
            tableId,
            domainId,
        })),
    };
}

export function incrementalBoundaryIssues(result, full) {
    const assigned = new Map(
        result.assignments.map((item) => [item.tableId, item.domainId])
    );
    const previous = new Map(
        full.assignments.map((item) => [item.tableId, item.domainId])
    );
    const issues = [];
    for (const [target, owner] of [
        ['company_contact_channels', 'companies'],
        ['job_posting_locations', 'job_postings'],
    ])
        if (
            !assigned.has(target) ||
            assigned.get(target) !== previous.get(owner)
        )
            issues.push(`Expected existing owner of ${owner}: ${target}`);
    const invoice = assigned.get('invoices');
    if (
        !invoice ||
        invoice !== assigned.get('invoice_lines') ||
        full.domains.some((domain) => domain.id === invoice)
    )
        issues.push('Expected new billing owner despite company FK');
    const targets = new Set(incrementalBoundaryInput(full).targetTableIds);
    if (
        assigned.size !== targets.size ||
        [...assigned.keys()].some((id) => !targets.has(id))
    )
        issues.push('Only new target tables may be assigned');
    return issues;
}

export function referenceBoundaryResult() {
    const owners = {
        users: 'identity',
        user_sessions: 'identity',
        high_schools: 'education',
        user_highschool_educations: 'education',
        education_types: 'education',
        companies: 'company-profile',
        job_postings: 'job-publication',
        job_applications: 'applications',
        application_statuses: 'applications',
    };
    const names = {
        identity: 'Identity',
        education: 'School education',
        'company-profile': 'Company profiles',
        'job-publication': 'Job publication',
        applications: 'Application review',
    };
    return {
        domains: Object.entries(names).map(([id, name]) => ({ id, name })),
        assignments: Object.entries(owners).map(([tableId, domainId]) => ({
            tableId,
            domainId,
            role:
                tableId.endsWith('_types') || tableId.endsWith('_statuses')
                    ? 'taxonomy'
                    : 'core',
            confidence: 'high',
            reason: 'Own business purpose, independent of cross-domain references',
        })),
    };
}
