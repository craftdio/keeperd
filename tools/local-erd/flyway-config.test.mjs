import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    selectSchemaSource,
    isSchemaInputFile,
    flywayDockerArguments,
} from './schema-replay.mjs';
const files = (config) =>
    new Map([
        ['service/flyway.toml', config],
        [
            'service/changes/V1__users.sql',
            'CREATE TABLE ${appSchema}.users(id bigint PRIMARY KEY);',
        ],
    ]);
const config =
    '[flyway]\nlocations=["filesystem:changes"]\nschemas=["tenant"]\ndefaultSchema="tenant"\n[flyway.placeholders]\nappSchema="tenant"\n[environments.dev]\nurl="jdbc:postgresql://remote.invalid/production"';
test('discovers static Flyway settings and custom locations without a repository allowlist or remote DB use', () => {
    const source = selectSchemaSource(
        files(config),
        'https://github.com/example/backend.git'
    );
    assert.equal(source.kind, 'flyway');
    assert.equal(source.runner, 'flyway');
    assert.equal(source.databaseType, 'postgresql');
    assert.deepEqual(source.files, ['service/changes/V1__users.sql']);
    assert.equal(source.profile.defaultSchema, 'tenant');
    const args = flywayDockerArguments({
        profile: source.profile,
        network: 'container:owned',
        databaseHost: 'localhost',
        database: 'fixture',
        migrationDirectory: '/private/fixture',
    });
    assert.ok(
        args.includes('-locations=filesystem:/flyway/sql/service/changes')
    );
    assert.ok(args.includes('-placeholders.appSchema=tenant'));
    assert.ok(!args.join(' ').includes('remote.invalid'));
    assert.ok(args.includes('-url=jdbc:postgresql://localhost:5432/fixture'));
    assert.equal(isSchemaInputFile('service/flyway.toml'), true);
    assert.equal(isSchemaInputFile('flyway.conf'), true);
});
test('supports a static properties file and reports unsupported or ambiguous Flyway configuration accurately', () => {
    const input = new Map([
        [
            'flyway.conf',
            'flyway.locations=filesystem:changes\nflyway.schemas=tenant\nflyway.url=jdbc:postgresql://remote.invalid/prod',
        ],
        ['changes/V1__users.sql', 'CREATE TABLE users(id bigint);'],
    ]);
    assert.equal(selectSchemaSource(input).profile.defaultSchema, 'tenant');
    for (const bad of [
        config.replace('filesystem:changes', 'classpath:changes'),
        config +
            '\n[environments.prod]\nurl="jdbc:postgresql://other.invalid/prod"',
        config.replace(
            'tenant"\n[flyway.placeholders]',
            '${SCHEMA}"\n[flyway.placeholders]'
        ),
        config + '\n[flyway]\ncallbacks=["unsafe"]',
    ])
        assert.throws(() => selectSchemaSource(files(bad)), {
            code: 'SCHEMA_CONFIGURATION_MISSING',
        });
    assert.throws(
        () =>
            selectSchemaSource(
                new Map([
                    [
                        'migrations/V1__base.sql',
                        'CREATE TABLE users(id bigint);',
                    ],
                ])
            ),
        (e) =>
            e.code === 'SCHEMA_METHOD_UNSUPPORTED' && /Flyway/.test(e.message)
    );
});

test('reads Spring Flyway classpath locations and standard validation flags without a fixed repository profile', () => {
    const source = selectSchemaSource(
        new Map([
            [
                'src/main/resources/application.yaml',
                'spring:\n  flyway:\n    enabled: true\n    locations: classpath:db/migration\n    baseline-on-migrate: false\n    clean-disabled: true\n    fail-on-missing-locations: true\n    validate-migration-naming: true\n    validate-on-migrate: true\n',
            ],
            [
                'src/main/resources/db/migration/V1__base.sql',
                'CREATE TABLE users(id bigint PRIMARY KEY);',
            ],
        ]),
        'https://github.com/example/spring-service.git'
    );
    assert.equal(source.runner, 'flyway');
    assert.equal(source.profile.generic, true);
    assert.equal(source.path, 'src/main/resources/application.yaml');
    assert.deepEqual(source.profile.locations, [
        'src/main/resources/db/migration',
    ]);
    assert.deepEqual(source.profile.options, {
        baselineOnMigrate: 'false',
        validateOnMigrate: 'true',
    });
});

test('infers a fixed Spring JDBC driver while discarding dynamic destinations and credentials', () => {
    const source = selectSchemaSource(
        new Map([
            [
                'src/main/resources/application.yaml',
                'spring:\n  datasource:\n    url: jdbc:postgresql://${HOST}:${PORT}/${DB}\n  flyway:\n    locations: classpath:db/migration\n',
            ],
            [
                'src/main/resources/db/migration/V1__base.sql',
                'CREATE TABLE users(id bigint);',
            ],
        ])
    );
    assert.equal(source.databaseType, 'postgresql');
    assert.equal(JSON.stringify(source).includes('${HOST}'), false);
});

test('does not fall back to a fixed repository profile when Spring Flyway uses unsupported anchors', () => {
    const files = new Map([
        ['src/main/resources/application.yaml', 'spring:\n  flyway: *shared\n'],
        [
            'src/main/resources/db/migration/V1__init.sql',
            'CREATE TABLE users(id int);',
        ],
    ]);
    assert.throws(
        () =>
            selectSchemaSource(
                files,
                'https://github.com/nangmanazit/myhouse-agent-backend.git'
            ),
        { code: 'SCHEMA_CONFIGURATION_MISSING' }
    );
});

test('uses the Spring default SQL location and excludes test configuration candidates', () => {
    for (const configuration of [
        'src/main/resources/application.yaml',
        'config/application.yaml',
    ]) {
        const source = selectSchemaSource(
            new Map([
                [
                    configuration,
                    'spring:\n  flyway:\n    schemas: application\n',
                ],
                [
                    'src/main/resources/db/migration/V1__users.sql',
                    'CREATE TABLE users(id bigint);',
                ],
                [
                    'src/test/resources/application.yaml',
                    'spring:\n  flyway:\n    schemas: test_schema\n',
                ],
            ])
        );
        assert.deepEqual(source.profile.locations, [
            'src/main/resources/db/migration',
        ]);
        assert.equal(source.profile.defaultSchema, 'application');
    }
    assert.equal(
        isSchemaInputFile('src/test/resources/application.yaml'),
        false
    );
    assert.equal(isSchemaInputFile('tests/flyway.toml'), false);
});

test('rejects multi-document and conditional Spring configuration instead of merging profiles', () => {
    const base =
        'spring:\n  flyway:\n    locations: classpath:db/migration\n  jpa:\n    open-in-view: false\n';
    for (const yaml of [
        base + '---\nspring:\n  flyway:\n    schemas: test_schema\n',
        base + '---\nspring:\n  flyway:\n    enabled: false\n',
        'spring:\n  config:\n    activate:\n      on-profile: test\n  flyway:\n    locations: classpath:db/migration\n',
    ]) {
        assert.throws(
            () =>
                selectSchemaSource(
                    new Map([
                        ['src/main/resources/application.yaml', yaml],
                        [
                            'src/main/resources/db/migration/V1__init.sql',
                            'CREATE TABLE users(id bigint);',
                        ],
                    ]),
                    'https://github.com/nangmanazit/nangmanazit-data-batch.git'
                ),
            { code: 'SCHEMA_CONFIGURATION_MISSING' }
        );
    }
});

test('rejects unsupported TOML Flyway environment overrides and prioritizes supported environment schemas', () => {
    const toml =
        '[flyway]\nlocations=["filesystem:sql"]\nschemas=["global"]\n[environments.dev]\nurl="jdbc:postgresql://not-contacted.invalid/db"\nschemas=["dev_schema"]\n';
    const make = (config) =>
        new Map([
            ['flyway.toml', config],
            ['sql/V1__init.sql', 'CREATE TABLE users(id bigint);'],
            ['dev-sql/V1__init.sql', 'CREATE TABLE different(id bigint);'],
        ]);
    assert.deepEqual(selectSchemaSource(make(toml)).profile.schemas, [
        'dev_schema',
    ]);
    for (const setting of [
        'locations=["filesystem:dev-sql"]',
        'defaultSchema="dev_schema"',
    ])
        assert.throws(
            () =>
                selectSchemaSource(
                    make(toml + '[environments.dev.flyway]\n' + setting)
                ),
            { code: 'SCHEMA_CONFIGURATION_MISSING' }
        );
});

test('does not discard colliding Spring base settings or execute incomplete profile overlays', async () => {
    const { flywaySources } = await import('./flyway-config.mjs');
    const sql = [
        'src/main/resources/db/migration/V1__init.sql',
        'CREATE TABLE users(id int);',
    ];
    const base = [
        'src/main/resources/application.yml',
        'spring:\n  flyway:\n    schemas: app\n',
    ];
    const collision = new Map([
        base,
        [
            'config/application.yml',
            'spring:\n  flyway:\n    url: jdbc:postgresql://not-contacted.invalid/db\n',
        ],
        sql,
    ]);
    const candidates = flywaySources(collision);
    assert.equal(candidates.length, 2);
    assert.equal(new Set(candidates.map((c) => c.id)).size, 2);
    for (const candidate of candidates) {
        assert.match(candidate.problem, /여러 Spring 기본 설정/);
        assert.throws(() => selectSchemaSource(collision, '', candidate.id), {
            code: 'SCHEMA_CONFIGURATION_MISSING',
        });
    }
    for (const profile of ['local', 'test']) {
        const input = new Map([
            base,
            [
                `src/main/resources/application-${profile}.yml`,
                'spring:\n  flyway:\n    baseline-on-migrate: true\n',
            ],
            sql,
        ]);
        const choices = flywaySources(input);
        const overlay = choices.find((c) => c.path.includes('-' + profile));
        assert.match(overlay.problem, /프로필 오버레이/);
        assert.throws(() => selectSchemaSource(input, '', overlay.id), {
            code: 'SCHEMA_CONFIGURATION_MISSING',
        });
        const main = choices.find((c) => c.path === base[0]);
        assert.equal(
            selectSchemaSource(input, '', main.id).profile.defaultSchema,
            'app'
        );
    }
});

test('captures classpath Java and Kotlin migration sentinels and refuses SQL-only partial replay', () => {
    for (const [language, extension] of [
        ['java', 'java'],
        ['kotlin', 'kt'],
    ]) {
        const name = `module/src/main/${language}/db/migration/V2__custom.${extension}`;
        assert.ok(isSchemaInputFile(name));
        const input = new Map([
            [
                'module/src/main/resources/application.yml',
                'spring:\n  flyway:\n    schemas: app\n',
            ],
            [
                'module/src/main/resources/db/migration/V1__base.sql',
                'CREATE TABLE users(id int);',
            ],
            [name, 'not executed'],
        ]);
        assert.throws(
            () => selectSchemaSource(input),
            (error) =>
                error.code === 'SCHEMA_CONFIGURATION_MISSING' &&
                /Java\/Kotlin/.test(error.message)
        );
    }
});

test('nested classpath config conflicts with a saved base choice and unrelated health keys do not add overlays', async () => {
    const { flywaySources } = await import('./flyway-config.mjs');
    const base = [
        'module/src/main/resources/application.yml',
        'spring:\n  flyway:\n    schemas: app\n',
    ];
    const sql = [
        'module/src/main/resources/db/migration/V1__init.sql',
        'CREATE TABLE users(id int);',
    ];
    const input = new Map([base, sql]);
    const selected = selectSchemaSource(input);
    input.set(
        'module/src/main/resources/config/application.yml',
        'spring:\n  flyway:\n    schemas: override_schema\n'
    );
    assert.equal(flywaySources(input).length, 2);
    assert.throws(
        () => selectSchemaSource(input, '', selected.id),
        (error) =>
            error.code === 'SCHEMA_CONFIGURATION_MISSING' &&
            /여러 Spring 기본 설정/.test(error.message)
    );
    input.delete('module/src/main/resources/config/application.yml');
    input.set(
        'module/src/main/resources/application-local.yml',
        'management:\n  health:\n    flyway:\n      enabled: true\n'
    );
    assert.equal(flywaySources(input).length, 1);
    assert.equal(selectSchemaSource(input).id, selected.id);
    // Explicitly disabled Flyway must not silently enable a legacy profile.
    const disabled = new Map([
        [
            'src/main/resources/application.yml',
            'spring:\n  flyway:\n    enabled: false\n',
        ],
        ['src/main/resources/db/migration/V1__init.sql', sql[1]],
    ]);
    assert.throws(
        () =>
            selectSchemaSource(
                disabled,
                'https://github.com/nangmanazit/myhouse-agent-backend.git'
            ),
        { code: 'SCHEMA_CONFIGURATION_MISSING' }
    );
});

test('disabled Spring Flyway suppresses only the compatibility runner and leaves independent SQL automatic', () => {
    const input = new Map([
        [
            'src/main/resources/application.yml',
            'spring:\n  flyway:\n    enabled: false\n',
        ],
        ['schema.sql', 'CREATE TABLE users(id int);'],
    ]);
    const selected = selectSchemaSource(input);
    assert.deepEqual(selected.files, ['schema.sql']);
    assert.notEqual(selected.kind, 'flyway');
    input.delete('schema.sql');
    input.set(
        'src/main/resources/db/migration/V1__base.sql',
        'CREATE TABLE users(id int);'
    );
    assert.throws(
        () =>
            selectSchemaSource(
                input,
                'https://github.com/nangmanazit/myhouse-agent-backend.git'
            ),
        (error) =>
            error.code === 'SCHEMA_CONFIGURATION_MISSING' &&
            /비활성화/.test(error.message)
    );
});

test('enabled-only Spring uses the default location while dynamic enabled is rejected', () => {
    const input = new Map([
        [
            'src/main/resources/application.yml',
            'spring:\n  flyway:\n    enabled: true\n',
        ],
        [
            'src/main/resources/db/migration/V1__base.sql',
            'CREATE TABLE users(id int);',
        ],
    ]);
    assert.deepEqual(selectSchemaSource(input).profile.locations, [
        'src/main/resources/db/migration',
    ]);
    input.set(
        'src/main/resources/application.yml',
        'spring:\n  flyway:\n    enabled: ${FLYWAY_ENABLED}\n'
    );
    assert.throws(() => selectSchemaSource(input), {
        code: 'SCHEMA_CONFIGURATION_MISSING',
    });
});
