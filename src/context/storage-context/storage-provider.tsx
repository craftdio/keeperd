import { ServerStorageProvider } from './server-storage-provider';
import React, { useCallback, useMemo } from 'react';
import { coalescedSave } from '@/lib/coalesced-save';
import type { StorageContext } from './storage-context';
import { storageContext } from './storage-context';
import Dexie, { type EntityTable } from 'dexie';
import type { Diagram } from '@/lib/domain/diagram';
import type { DBTable } from '@/lib/domain/db-table';
import type { DBRelationship } from '@/lib/domain/db-relationship';
import { determineCardinalities } from '@/lib/domain/db-relationship';
import type { ChartDBConfig } from '@/lib/domain/config';
import type { DBDependency } from '@/lib/domain/db-dependency';
import type { Area } from '@/lib/domain/area';
import type { DBCustomType } from '@/lib/domain/db-custom-type';
import type { DiagramFilter } from '@/lib/domain/diagram-filter/diagram-filter';
import type { Note } from '@/lib/domain/note';
import { mergeBranchDiagram } from '@/lib/local-branch-merge';
import { businessDomainCatalog } from '@/lib/domain/business-domain';
import {
    migrateLocalErdBackups,
    type LocalErdBackup,
} from '@/lib/local-erd-backups';
import {
    applyRepositoryLayout,
    captureRepositoryLayout,
    repositoryKey,
    type RepositoryLayout,
} from '@/lib/repository-layout';

export const BrowserStorageProvider: React.FC<React.PropsWithChildren> = ({
    children,
}) => {
    const db = useMemo(() => {
        const dexieDB = new Dexie('ChartDB') as Dexie & {
            local_erd_backups: EntityTable<LocalErdBackup, 'key'>;
            repository_layouts: EntityTable<RepositoryLayout, 'id'>;
            saveRepositoryLayout: (diagramId: string) => Promise<void>;
            getDomainLayoutScope: StorageContext['getDomainLayoutScope'];
            diagrams: EntityTable<
                Diagram,
                'id' // primary key "id" (for the typings only)
            >;
            db_tables: EntityTable<
                DBTable & { diagramId: string },
                'id' // primary key "id" (for the typings only)
            >;
            db_relationships: EntityTable<
                DBRelationship & { diagramId: string },
                'id' // primary key "id" (for the typings only)
            >;
            db_dependencies: EntityTable<
                DBDependency & { diagramId: string },
                'id' // primary key "id" (for the typings only)
            >;
            areas: EntityTable<
                Area & { diagramId: string },
                'id' // primary key "id" (for the typings only)
            >;
            db_custom_types: EntityTable<
                DBCustomType & { diagramId: string },
                'id' // primary key "id" (for the typings only)
            >;
            notes: EntityTable<
                Note & { diagramId: string },
                'id' // primary key "id" (for the typings only)
            >;
            config: EntityTable<
                ChartDBConfig & { id: number },
                'id' // primary key "id" (for the typings only)
            >;
            diagram_filters: EntityTable<
                DiagramFilter & { diagramId: string },
                'diagramId' // primary key "id" (for the typings only)
            >;
        };

        // Schema declaration:
        dexieDB.version(1).stores({
            diagrams: '++id, name, databaseType, createdAt, updatedAt',
            db_tables:
                '++id, diagramId, name, x, y, fields, indexes, color, createdAt, width',
            db_relationships:
                '++id, diagramId, name, sourceTableId, targetTableId, sourceFieldId, targetFieldId, type, createdAt',
            config: '++id, defaultDiagramId',
        });

        dexieDB.version(2).upgrade((tx) =>
            tx
                .table<DBTable & { diagramId: string }>('db_tables')
                .toCollection()
                .modify((table) => {
                    for (const field of table.fields) {
                        field.type = {
                            // @ts-expect-error string before
                            id: (field.type as string).split(' ').join('_'),
                            // @ts-expect-error string before
                            name: field.type,
                        };
                    }
                })
        );

        dexieDB.version(3).stores({
            diagrams:
                '++id, name, databaseType, databaseEdition, createdAt, updatedAt',
            db_tables:
                '++id, diagramId, name, x, y, fields, indexes, color, createdAt, width',
            db_relationships:
                '++id, diagramId, name, sourceTableId, targetTableId, sourceFieldId, targetFieldId, type, createdAt',
            config: '++id, defaultDiagramId',
        });

        dexieDB.version(4).stores({
            diagrams:
                '++id, name, databaseType, databaseEdition, createdAt, updatedAt',
            db_tables:
                '++id, diagramId, name, x, y, fields, indexes, color, createdAt, width, comment',
            db_relationships:
                '++id, diagramId, name, sourceTableId, targetTableId, sourceFieldId, targetFieldId, type, createdAt',
            config: '++id, defaultDiagramId',
        });

        dexieDB.version(5).stores({
            diagrams:
                '++id, name, databaseType, databaseEdition, createdAt, updatedAt',
            db_tables:
                '++id, diagramId, name, schema, x, y, fields, indexes, color, createdAt, width, comment',
            db_relationships:
                '++id, diagramId, name, sourceSchema, sourceTableId, targetSchema, targetTableId, sourceFieldId, targetFieldId, type, createdAt',
            config: '++id, defaultDiagramId',
        });

        dexieDB.version(6).upgrade((tx) =>
            tx
                .table<DBRelationship & { diagramId: string }>(
                    'db_relationships'
                )
                .toCollection()
                .modify((relationship, ref) => {
                    const { sourceCardinality, targetCardinality } =
                        determineCardinalities(
                            // @ts-expect-error string before
                            relationship.type ?? 'one_to_one'
                        );

                    relationship.sourceCardinality = sourceCardinality;
                    relationship.targetCardinality = targetCardinality;

                    // @ts-expect-error string before
                    delete ref.value.type;
                })
        );

        dexieDB.version(7).stores({
            diagrams:
                '++id, name, databaseType, databaseEdition, createdAt, updatedAt',
            db_tables:
                '++id, diagramId, name, schema, x, y, fields, indexes, color, createdAt, width, comment',
            db_relationships:
                '++id, diagramId, name, sourceSchema, sourceTableId, targetSchema, targetTableId, sourceFieldId, targetFieldId, type, createdAt',
            db_dependencies:
                '++id, diagramId, schema, tableId, dependentSchema, dependentTableId, createdAt',
            config: '++id, defaultDiagramId',
        });

        dexieDB.version(8).stores({
            diagrams:
                '++id, name, databaseType, databaseEdition, createdAt, updatedAt',
            db_tables:
                '++id, diagramId, name, schema, x, y, fields, indexes, color, createdAt, width, comment, isView, isMaterializedView, order',
            db_relationships:
                '++id, diagramId, name, sourceSchema, sourceTableId, targetSchema, targetTableId, sourceFieldId, targetFieldId, type, createdAt',
            db_dependencies:
                '++id, diagramId, schema, tableId, dependentSchema, dependentTableId, createdAt',
            config: '++id, defaultDiagramId',
        });

        dexieDB.version(9).upgrade((tx) =>
            tx
                .table<DBTable & { diagramId: string }>('db_tables')
                .toCollection()
                .modify((table) => {
                    for (const field of table.fields) {
                        if (typeof field.nullable === 'string') {
                            field.nullable =
                                (field.nullable as string).toLowerCase() ===
                                'true';
                        }
                    }
                })
        );

        dexieDB.version(10).stores({
            diagrams:
                '++id, name, databaseType, databaseEdition, createdAt, updatedAt',
            db_tables:
                '++id, diagramId, name, schema, x, y, fields, indexes, color, createdAt, width, comment, isView, isMaterializedView, order',
            db_relationships:
                '++id, diagramId, name, sourceSchema, sourceTableId, targetSchema, targetTableId, sourceFieldId, targetFieldId, type, createdAt',
            db_dependencies:
                '++id, diagramId, schema, tableId, dependentSchema, dependentTableId, createdAt',
            areas: '++id, diagramId, name, x, y, width, height, color',
            config: '++id, defaultDiagramId',
        });

        dexieDB.version(11).stores({
            diagrams:
                '++id, name, databaseType, databaseEdition, createdAt, updatedAt',
            db_tables:
                '++id, diagramId, name, schema, x, y, fields, indexes, color, createdAt, width, comment, isView, isMaterializedView, order',
            db_relationships:
                '++id, diagramId, name, sourceSchema, sourceTableId, targetSchema, targetTableId, sourceFieldId, targetFieldId, type, createdAt',
            db_dependencies:
                '++id, diagramId, schema, tableId, dependentSchema, dependentTableId, createdAt',
            areas: '++id, diagramId, name, x, y, width, height, color',
            db_custom_types:
                '++id, diagramId, schema, type, kind, values, fields',
            config: '++id, defaultDiagramId',
        });

        dexieDB
            .version(12)
            .stores({
                diagrams:
                    '++id, name, databaseType, databaseEdition, createdAt, updatedAt',
                db_tables:
                    '++id, diagramId, name, schema, x, y, fields, indexes, color, createdAt, width, comment, isView, isMaterializedView, order',
                db_relationships:
                    '++id, diagramId, name, sourceSchema, sourceTableId, targetSchema, targetTableId, sourceFieldId, targetFieldId, type, createdAt',
                db_dependencies:
                    '++id, diagramId, schema, tableId, dependentSchema, dependentTableId, createdAt',
                areas: '++id, diagramId, name, x, y, width, height, color',
                db_custom_types:
                    '++id, diagramId, schema, type, kind, values, fields',
                config: '++id, defaultDiagramId',
                diagram_filters: 'diagramId, tableIds, schemasIds',
            })
            .upgrade((tx) => {
                tx.table('config').clear();
            });

        dexieDB.version(13).stores({
            diagrams:
                '++id, name, databaseType, databaseEdition, createdAt, updatedAt',
            db_tables:
                '++id, diagramId, name, schema, x, y, fields, indexes, color, createdAt, width, comment, isView, isMaterializedView, order',
            db_relationships:
                '++id, diagramId, name, sourceSchema, sourceTableId, targetSchema, targetTableId, sourceFieldId, targetFieldId, type, createdAt',
            db_dependencies:
                '++id, diagramId, schema, tableId, dependentSchema, dependentTableId, createdAt',
            areas: '++id, diagramId, name, x, y, width, height, color',
            db_custom_types:
                '++id, diagramId, schema, type, kind, values, fields',
            config: '++id, defaultDiagramId',
            diagram_filters: 'diagramId, tableIds, schemasIds',
            notes: '++id, diagramId, content, x, y, width, height, color',
        });

        type LocalDB = typeof dexieDB;
        dexieDB.version(14).stores({ repository_layouts: 'id' });
        dexieDB.version(15).stores({ local_erd_backups: 'key, diagramId' });
        const repositoryIds = new Map<string, string>();
        dexieDB.getDomainLayoutScope = async (diagramId) => {
            const repository = repositoryIds.get(diagramId);
            const layout = repository
                ? await dexieDB.repository_layouts.get(repository)
                : undefined;
            const placements = layout
                ? Object.values(layout.tables)
                : await dexieDB.db_tables
                      .where('diagramId')
                      .equals(diagramId)
                      .toArray();
            return {
                key: repository ?? `diagram:${diagramId}`,
                managed: !!repository,
                preserveLayout: true,
                domains: businessDomainCatalog(
                    placements.map((table) => table.businessDomain)
                ),
            };
        };
        const readLayoutDiagram = async (
            diagramId: string,
            sourceDB: LocalDB = dexieDB
        ): Promise<Diagram | undefined> => {
            const diagram = await sourceDB.diagrams.get(diagramId);
            if (!diagram) return undefined;
            return {
                ...diagram,
                tables: await sourceDB.db_tables
                    .where('diagramId')
                    .equals(diagramId)
                    .toArray(),
                areas: await sourceDB.areas
                    .where('diagramId')
                    .equals(diagramId)
                    .toArray(),
                notes: await sourceDB.notes
                    .where('diagramId')
                    .equals(diagramId)
                    .toArray(),
            };
        };
        dexieDB.saveRepositoryLayout = coalescedSave(async (diagramId) => {
            const repositoryId = repositoryIds.get(diagramId);
            if (!repositoryId) return;
            await dexieDB.transaction(
                'rw',
                [
                    dexieDB.repository_layouts,
                    dexieDB.diagrams,
                    dexieDB.db_tables,
                    dexieDB.areas,
                    dexieDB.notes,
                ],
                async () => {
                    const diagram = await readLayoutDiagram(diagramId);
                    if (diagram)
                        await dexieDB.repository_layouts.put(
                            captureRepositoryLayout(
                                repositoryId,
                                diagram,
                                await dexieDB.repository_layouts.get(
                                    repositoryId
                                )
                            )
                        );
                }
            );
        });
        dexieDB.on('ready', async (readyDB) => {
            const dexieDB = readyDB as LocalDB;
            if (import.meta.env.VITE_LOCAL_ERD === 'true') {
                await migrateLocalErdBackups(
                    dexieDB.local_erd_backups,
                    localStorage
                );
                const response = await fetch('/data/snapshots.json', {
                    cache: 'no-store',
                });
                if (!response.ok)
                    throw new Error('Local ERD snapshots could not be loaded');
                const payload = (await response.json()) as {
                    snapshots: {
                        diagram: Diagram;
                        revision: string;
                        repositoryUrl?: string;
                    }[];
                };
                for (const snapshot of payload.snapshots) {
                    if (snapshot.repositoryUrl)
                        repositoryIds.set(
                            snapshot.diagram.id,
                            repositoryKey(snapshot.repositoryUrl)
                        );
                }
                // Seed from existing browser work, before importing server defaults.
                const existing = await dexieDB.diagrams.toArray();
                existing.sort(
                    (a, b) =>
                        new Date(a.updatedAt).getTime() -
                        new Date(b.updatedAt).getTime()
                );
                const openingId = decodeURIComponent(
                    window.location.pathname.replace(/^\/diagrams\//, '')
                );
                existing.sort(
                    (a, b) =>
                        Number(a.id === openingId) - Number(b.id === openingId)
                );
                const seeded = new Map<string, RepositoryLayout>();
                for (const saved of existing) {
                    const repo = repositoryIds.get(saved.id);
                    if (!repo) continue;
                    const stored = await dexieDB.repository_layouts.get(repo);
                    if (stored?.version === 2) continue;
                    let diagram = await readLayoutDiagram(saved.id, dexieDB);
                    // Recover a coherent table/Area snapshot, never union independent layouts.
                    const backup = (
                        await dexieDB.local_erd_backups.get(
                            `debut-repo-layout-migration:${saved.id}`
                        )
                    )?.value;
                    if (stored && backup) {
                        try {
                            const original = JSON.parse(backup) as Diagram;
                            if (
                                original.id === saved.id &&
                                Array.isArray(original.tables)
                            )
                                diagram = original;
                        } catch {
                            // Keep current work when an old backup cannot be read.
                        }
                    } else if (stored) {
                        // Do not use an already merged diagram to repair another backup.
                        continue;
                    }
                    if (diagram) {
                        if (!backup)
                            await dexieDB.local_erd_backups.put({
                                key: `debut-repo-layout-migration:${saved.id}`,
                                diagramId: saved.id,
                                value: JSON.stringify(diagram),
                            });
                        seeded.set(
                            repo,
                            captureRepositoryLayout(repo, diagram)
                        );
                    }
                }
                await dexieDB.repository_layouts.bulkPut([...seeded.values()]);
                for (const snapshot of payload.snapshots) {
                    const incoming = snapshot.diagram;
                    const importRevision = `v2:${snapshot.revision}`;
                    const revisionKey = `debut-erd-revision:${incoming.id}`;
                    if (
                        (await dexieDB.local_erd_backups.get(revisionKey))
                            ?.value === importRevision &&
                        (await dexieDB.diagrams.get(incoming.id))
                    )
                        continue;
                    incoming.createdAt = new Date(incoming.createdAt);
                    incoming.updatedAt = new Date(incoming.updatedAt);
                    const stored = await dexieDB.diagrams.get(incoming.id);
                    const previous = stored
                        ? {
                              ...stored,
                              tables: await dexieDB.db_tables
                                  .where('diagramId')
                                  .equals(incoming.id)
                                  .toArray(),
                              relationships: await dexieDB.db_relationships
                                  .where('diagramId')
                                  .equals(incoming.id)
                                  .toArray(),
                              areas: await dexieDB.areas
                                  .where('diagramId')
                                  .equals(incoming.id)
                                  .toArray(),
                              notes: await dexieDB.notes
                                  .where('diagramId')
                                  .equals(incoming.id)
                                  .toArray(),
                          }
                        : undefined;
                    if (previous)
                        await dexieDB.local_erd_backups.put({
                            key: `debut-erd-backup:${incoming.id}`,
                            diagramId: incoming.id,
                            value: JSON.stringify(previous),
                        });
                    const merged = mergeBranchDiagram(incoming, previous);
                    await dexieDB.transaction(
                        'rw',
                        [
                            dexieDB.diagrams,
                            dexieDB.db_tables,
                            dexieDB.db_relationships,
                            dexieDB.areas,
                        ],
                        async () => {
                            await dexieDB.db_tables
                                .where('diagramId')
                                .equals(incoming.id)
                                .delete();
                            await dexieDB.db_relationships
                                .where('diagramId')
                                .equals(incoming.id)
                                .delete();
                            await dexieDB.diagrams.put({
                                id: merged.id,
                                name: merged.name,
                                databaseType: merged.databaseType,
                                createdAt: merged.createdAt,
                                updatedAt: merged.updatedAt,
                            });
                            await dexieDB.db_tables.bulkPut(
                                (merged.tables ?? []).map((t) => ({
                                    ...t,
                                    diagramId: incoming.id,
                                }))
                            );
                            await dexieDB.db_relationships.bulkPut(
                                (merged.relationships ?? []).map((r) => ({
                                    ...r,
                                    diagramId: incoming.id,
                                }))
                            );
                            if (!previous)
                                await dexieDB.areas.bulkPut(
                                    (merged.areas ?? []).map((a) => ({
                                        ...a,
                                        diagramId: incoming.id,
                                    }))
                                );
                        }
                    );
                    await dexieDB.local_erd_backups.put({
                        key: revisionKey,
                        diagramId: incoming.id,
                        value: importRevision,
                    });
                }
                const activeId = decodeURIComponent(
                    window.location.pathname.replace(/^\/diagrams\//, '')
                );
                const activeRepo = repositoryIds.get(activeId);
                if (activeRepo) {
                    const diagram = await readLayoutDiagram(activeId, dexieDB);
                    const layout =
                        await dexieDB.repository_layouts.get(activeRepo);
                    if (diagram && layout) {
                        await dexieDB.local_erd_backups.put({
                            key: `debut-repo-layout-backup:${activeId}`,
                            diagramId: activeId,
                            value: JSON.stringify(diagram),
                        });
                        const shared = applyRepositoryLayout(diagram, layout);
                        await dexieDB.transaction(
                            'rw',
                            [dexieDB.db_tables, dexieDB.areas, dexieDB.notes],
                            async () => {
                                await dexieDB.db_tables.bulkPut(
                                    (shared.tables ?? []).map((t) => ({
                                        ...t,
                                        diagramId: activeId,
                                    }))
                                );
                                await dexieDB.areas
                                    .where('diagramId')
                                    .equals(activeId)
                                    .delete();
                                await dexieDB.notes
                                    .where('diagramId')
                                    .equals(activeId)
                                    .delete();
                                await dexieDB.areas.bulkPut(
                                    (shared.areas ?? []).map((a) => ({
                                        ...a,
                                        diagramId: activeId,
                                    }))
                                );
                                await dexieDB.notes.bulkPut(
                                    (shared.notes ?? []).map((n) => ({
                                        ...n,
                                        diagramId: activeId,
                                    }))
                                );
                            }
                        );
                    }
                    const current = await readLayoutDiagram(activeId, dexieDB);
                    if (current)
                        await dexieDB.repository_layouts.put(
                            captureRepositoryLayout(activeRepo, current, layout)
                        );
                }
            }
            const config = await dexieDB.config.get(1);

            if (!config) {
                const diagrams = await dexieDB.diagrams.toArray();

                await dexieDB.config.add({
                    id: 1,
                    defaultDiagramId: diagrams?.[0]?.id ?? '',
                });
            }
        });
        return dexieDB;
    }, []);

    const getConfig: StorageContext['getConfig'] =
        useCallback(async (): Promise<ChartDBConfig | undefined> => {
            return await db.config.get(1);
        }, [db]);

    const updateConfig: StorageContext['updateConfig'] = useCallback(
        async (config) => {
            await db.config.update(1, config);
        },
        [db]
    );

    const getDiagramFilter: StorageContext['getDiagramFilter'] = useCallback(
        async (diagramId: string): Promise<DiagramFilter | undefined> => {
            const filter = await db.diagram_filters.get({ diagramId });

            return filter;
        },
        [db]
    );

    const updateDiagramFilter: StorageContext['updateDiagramFilter'] =
        useCallback(
            async (diagramId, filter): Promise<void> => {
                await db.diagram_filters.put({
                    diagramId,
                    ...filter,
                });
            },
            [db]
        );

    const deleteDiagramFilter: StorageContext['deleteDiagramFilter'] =
        useCallback(
            async (diagramId: string): Promise<void> => {
                await db.diagram_filters.where({ diagramId }).delete();
            },
            [db]
        );

    const addTable: StorageContext['addTable'] = useCallback(
        async ({ diagramId, table }) => {
            await db.db_tables.add({
                ...table,
                diagramId,
            });
            await db.saveRepositoryLayout(diagramId);
        },
        [db]
    );

    const getTable: StorageContext['getTable'] = useCallback(
        async ({ id, diagramId }): Promise<DBTable | undefined> => {
            return await db.db_tables.get({ id, diagramId });
        },
        [db]
    );

    const deleteDiagramTables: StorageContext['deleteDiagramTables'] =
        useCallback(
            async (diagramId) => {
                await db.db_tables
                    .where('diagramId')
                    .equals(diagramId)
                    .delete();
            },
            [db]
        );

    const updateTable: StorageContext['updateTable'] = useCallback(
        async ({ id, attributes }) => {
            await db.db_tables.update(id, attributes);
            const saved = await db.db_tables.get(id);
            if (saved) await db.saveRepositoryLayout(saved.diagramId);
        },
        [db]
    );

    const putTable: StorageContext['putTable'] = useCallback(
        async ({ diagramId, table }) => {
            await db.db_tables.put({ ...table, diagramId });
            await db.saveRepositoryLayout(diagramId);
        },
        [db]
    );

    const deleteTable: StorageContext['deleteTable'] = useCallback(
        async ({ id, diagramId }) => {
            await db.db_tables.where({ id, diagramId }).delete();
        },
        [db]
    );

    const listTables: StorageContext['listTables'] = useCallback(
        async (diagramId): Promise<DBTable[]> => {
            // Fetch all tables associated with the diagram
            const tables = await db.db_tables
                .where('diagramId')
                .equals(diagramId)
                .toArray();

            return tables;
        },
        [db]
    );

    const addRelationship: StorageContext['addRelationship'] = useCallback(
        async ({ diagramId, relationship }) => {
            await db.db_relationships.add({
                ...relationship,
                diagramId,
            });
        },
        [db]
    );

    const deleteDiagramRelationships: StorageContext['deleteDiagramRelationships'] =
        useCallback(
            async (diagramId) => {
                await db.db_relationships
                    .where('diagramId')
                    .equals(diagramId)
                    .delete();
            },
            [db]
        );

    const getRelationship: StorageContext['getRelationship'] = useCallback(
        async ({ id, diagramId }): Promise<DBRelationship | undefined> => {
            return await db.db_relationships.get({ id, diagramId });
        },
        [db]
    );

    const updateRelationship: StorageContext['updateRelationship'] =
        useCallback(
            async ({ id, attributes }) => {
                await db.db_relationships.update(id, attributes);
            },
            [db]
        );

    const deleteRelationship: StorageContext['deleteRelationship'] =
        useCallback(
            async ({ id, diagramId }) => {
                await db.db_relationships.where({ id, diagramId }).delete();
            },
            [db]
        );

    const listRelationships: StorageContext['listRelationships'] = useCallback(
        async (diagramId): Promise<DBRelationship[]> => {
            // Sort relationships alphabetically
            return (
                await db.db_relationships
                    .where('diagramId')
                    .equals(diagramId)
                    .toArray()
            ).sort((a, b) => {
                return a.name.localeCompare(b.name);
            });
        },
        [db]
    );

    const addDependency: StorageContext['addDependency'] = useCallback(
        async ({ diagramId, dependency }) => {
            await db.db_dependencies.add({
                ...dependency,
                diagramId,
            });
        },
        [db]
    );

    const getDependency: StorageContext['getDependency'] = useCallback(
        async ({ diagramId, id }) => {
            return await db.db_dependencies.get({ id, diagramId });
        },
        [db]
    );

    const updateDependency: StorageContext['updateDependency'] = useCallback(
        async ({ id, attributes }) => {
            await db.db_dependencies.update(id, attributes);
        },
        [db]
    );

    const deleteDependency: StorageContext['deleteDependency'] = useCallback(
        async ({ diagramId, id }) => {
            await db.db_dependencies.where({ id, diagramId }).delete();
        },
        [db]
    );

    const listDependencies: StorageContext['listDependencies'] = useCallback(
        async (diagramId) => {
            return await db.db_dependencies
                .where('diagramId')
                .equals(diagramId)
                .toArray();
        },
        [db]
    );

    const deleteDiagramDependencies: StorageContext['deleteDiagramDependencies'] =
        useCallback(
            async (diagramId) => {
                await db.db_dependencies
                    .where('diagramId')
                    .equals(diagramId)
                    .delete();
            },
            [db]
        );

    const addArea: StorageContext['addArea'] = useCallback(
        async ({ area, diagramId }) => {
            await db.areas.add({
                ...area,
                diagramId,
            });
            await db.saveRepositoryLayout(diagramId);
        },
        [db]
    );

    const getArea: StorageContext['getArea'] = useCallback(
        async ({ diagramId, id }) => {
            return await db.areas.get({ id, diagramId });
        },
        [db]
    );

    const updateArea: StorageContext['updateArea'] = useCallback(
        async ({ id, attributes }) => {
            await db.areas.update(id, attributes);
            const saved = await db.areas.get(id);
            if (saved) await db.saveRepositoryLayout(saved.diagramId);
        },
        [db]
    );

    const deleteArea: StorageContext['deleteArea'] = useCallback(
        async ({ diagramId, id }) => {
            await db.areas.where({ id, diagramId }).delete();
            await db.saveRepositoryLayout(diagramId);
        },
        [db]
    );

    const listAreas: StorageContext['listAreas'] = useCallback(
        async (diagramId) => {
            return await db.areas
                .where('diagramId')
                .equals(diagramId)
                .toArray();
        },
        [db]
    );

    const deleteDiagramAreas: StorageContext['deleteDiagramAreas'] =
        useCallback(
            async (diagramId) => {
                await db.areas.where('diagramId').equals(diagramId).delete();
            },
            [db]
        );

    // Custom type operations
    const addCustomType: StorageContext['addCustomType'] = useCallback(
        async ({ diagramId, customType }) => {
            await db.db_custom_types.add({
                ...customType,
                diagramId,
            });
        },
        [db]
    );

    const getCustomType: StorageContext['getCustomType'] = useCallback(
        async ({ diagramId, id }): Promise<DBCustomType | undefined> => {
            return await db.db_custom_types.get({ id, diagramId });
        },
        [db]
    );

    const updateCustomType: StorageContext['updateCustomType'] = useCallback(
        async ({ id, attributes }) => {
            await db.db_custom_types.update(id, attributes);
        },
        [db]
    );

    const deleteCustomType: StorageContext['deleteCustomType'] = useCallback(
        async ({ diagramId, id }) => {
            await db.db_custom_types.where({ id, diagramId }).delete();
        },
        [db]
    );

    const listCustomTypes: StorageContext['listCustomTypes'] = useCallback(
        async (diagramId): Promise<DBCustomType[]> => {
            return (
                await db.db_custom_types
                    .where('diagramId')
                    .equals(diagramId)
                    .toArray()
            ).sort((a, b) => {
                return a.name.localeCompare(b.name);
            });
        },
        [db]
    );

    const deleteDiagramCustomTypes: StorageContext['deleteDiagramCustomTypes'] =
        useCallback(
            async (diagramId) => {
                await db.db_custom_types
                    .where('diagramId')
                    .equals(diagramId)
                    .delete();
            },
            [db]
        );

    // Note operations
    const addNote: StorageContext['addNote'] = useCallback(
        async ({ note, diagramId }) => {
            await db.notes.add({
                ...note,
                diagramId,
            });
            await db.saveRepositoryLayout(diagramId);
        },
        [db]
    );

    const getNote: StorageContext['getNote'] = useCallback(
        async ({ diagramId, id }) => {
            return await db.notes.get({ id, diagramId });
        },
        [db]
    );

    const updateNote: StorageContext['updateNote'] = useCallback(
        async ({ id, attributes }) => {
            await db.notes.update(id, attributes);
            const saved = await db.notes.get(id);
            if (saved) await db.saveRepositoryLayout(saved.diagramId);
        },
        [db]
    );

    const deleteNote: StorageContext['deleteNote'] = useCallback(
        async ({ diagramId, id }) => {
            await db.notes.where({ id, diagramId }).delete();
            await db.saveRepositoryLayout(diagramId);
        },
        [db]
    );

    const listNotes: StorageContext['listNotes'] = useCallback(
        async (diagramId) => {
            return await db.notes
                .where('diagramId')
                .equals(diagramId)
                .toArray();
        },
        [db]
    );

    const deleteDiagramNotes: StorageContext['deleteDiagramNotes'] =
        useCallback(
            async (diagramId) => {
                await db.notes.where('diagramId').equals(diagramId).delete();
            },
            [db]
        );

    const addDiagram: StorageContext['addDiagram'] = useCallback(
        async ({ diagram }) => {
            const promises = [];
            promises.push(
                db.diagrams.add({
                    id: diagram.id,
                    name: diagram.name,
                    databaseType: diagram.databaseType,
                    databaseEdition: diagram.databaseEdition,
                    createdAt: diagram.createdAt,
                    updatedAt: diagram.updatedAt,
                })
            );

            const tables = diagram.tables ?? [];
            promises.push(
                ...tables.map((table) =>
                    addTable({ diagramId: diagram.id, table })
                )
            );

            const relationships = diagram.relationships ?? [];
            promises.push(
                ...relationships.map((relationship) =>
                    addRelationship({ diagramId: diagram.id, relationship })
                )
            );

            const dependencies = diagram.dependencies ?? [];
            promises.push(
                ...dependencies.map((dependency) =>
                    addDependency({ diagramId: diagram.id, dependency })
                )
            );

            const areas = diagram.areas ?? [];
            promises.push(
                ...areas.map((area) => addArea({ diagramId: diagram.id, area }))
            );

            const customTypes = diagram.customTypes ?? [];
            promises.push(
                ...customTypes.map((customType) =>
                    addCustomType({ diagramId: diagram.id, customType })
                )
            );

            const notes = diagram.notes ?? [];
            promises.push(
                ...notes.map((note) => addNote({ diagramId: diagram.id, note }))
            );

            await Promise.all(promises);
        },
        [
            db,
            addArea,
            addCustomType,
            addDependency,
            addRelationship,
            addTable,
            addNote,
        ]
    );

    const listDiagrams: StorageContext['listDiagrams'] = useCallback(
        async (
            options = {
                includeRelationships: false,
                includeTables: false,
                includeDependencies: false,
                includeAreas: false,
                includeCustomTypes: false,
                includeNotes: false,
            }
        ): Promise<Diagram[]> => {
            let diagrams = await db.diagrams.toArray();

            if (options.includeTables) {
                diagrams = await Promise.all(
                    diagrams.map(async (diagram) => {
                        diagram.tables = await listTables(diagram.id);
                        return diagram;
                    })
                );
            }

            if (options.includeRelationships) {
                diagrams = await Promise.all(
                    diagrams.map(async (diagram) => {
                        diagram.relationships = await listRelationships(
                            diagram.id
                        );
                        return diagram;
                    })
                );
            }

            if (options.includeDependencies) {
                diagrams = await Promise.all(
                    diagrams.map(async (diagram) => {
                        diagram.dependencies = await listDependencies(
                            diagram.id
                        );
                        return diagram;
                    })
                );
            }

            if (options.includeAreas) {
                diagrams = await Promise.all(
                    diagrams.map(async (diagram) => {
                        diagram.areas = await listAreas(diagram.id);
                        return diagram;
                    })
                );
            }

            if (options.includeCustomTypes) {
                diagrams = await Promise.all(
                    diagrams.map(async (diagram) => {
                        diagram.customTypes = await listCustomTypes(diagram.id);
                        return diagram;
                    })
                );
            }

            if (options.includeNotes) {
                diagrams = await Promise.all(
                    diagrams.map(async (diagram) => {
                        diagram.notes = await listNotes(diagram.id);
                        return diagram;
                    })
                );
            }

            return diagrams;
        },
        [
            db,
            listAreas,
            listCustomTypes,
            listDependencies,
            listRelationships,
            listTables,
            listNotes,
        ]
    );

    const getDiagram: StorageContext['getDiagram'] = useCallback(
        async (
            id,
            options = {
                includeRelationships: false,
                includeTables: false,
                includeDependencies: false,
                includeAreas: false,
                includeCustomTypes: false,
                includeNotes: false,
            }
        ): Promise<Diagram | undefined> => {
            const diagram = await db.diagrams.get(id);

            if (!diagram) {
                return undefined;
            }

            if (options.includeTables) {
                diagram.tables = await listTables(id);
            }

            if (options.includeRelationships) {
                diagram.relationships = await listRelationships(id);
            }

            if (options.includeDependencies) {
                diagram.dependencies = await listDependencies(id);
            }

            if (options.includeAreas) {
                diagram.areas = await listAreas(id);
            }

            if (options.includeCustomTypes) {
                diagram.customTypes = await listCustomTypes(id);
            }

            if (options.includeNotes) {
                diagram.notes = await listNotes(id);
            }

            return diagram;
        },
        [
            db,
            listAreas,
            listCustomTypes,
            listDependencies,
            listRelationships,
            listTables,
            listNotes,
        ]
    );

    const updateDiagram: StorageContext['updateDiagram'] = useCallback(
        async ({ id, attributes }) => {
            await db.diagrams.update(id, attributes);

            if (attributes.id) {
                await Promise.all([
                    db.db_tables
                        .where('diagramId')
                        .equals(id)
                        .modify({ diagramId: attributes.id }),
                    db.db_relationships
                        .where('diagramId')
                        .equals(id)
                        .modify({ diagramId: attributes.id }),
                    db.db_dependencies
                        .where('diagramId')
                        .equals(id)
                        .modify({ diagramId: attributes.id }),
                    db.areas.where('diagramId').equals(id).modify({
                        diagramId: attributes.id,
                    }),
                    db.db_custom_types
                        .where('diagramId')
                        .equals(id)
                        .modify({ diagramId: attributes.id }),
                    db.notes.where('diagramId').equals(id).modify({
                        diagramId: attributes.id,
                    }),
                ]);
            }
        },
        [db]
    );

    const deleteDiagram: StorageContext['deleteDiagram'] = useCallback(
        async (id) => {
            await Promise.all([
                db.diagrams.delete(id),
                db.db_tables.where('diagramId').equals(id).delete(),
                db.db_relationships.where('diagramId').equals(id).delete(),
                db.db_dependencies.where('diagramId').equals(id).delete(),
                db.areas.where('diagramId').equals(id).delete(),
                db.db_custom_types.where('diagramId').equals(id).delete(),
                db.notes.where('diagramId').equals(id).delete(),
            ]);
        },
        [db]
    );

    return (
        <storageContext.Provider
            value={{
                getDomainLayoutScope: db.getDomainLayoutScope,
                getConfig,
                updateConfig,
                addDiagram,
                listDiagrams,
                getDiagram,
                updateDiagram,
                deleteDiagram,
                addTable,
                getTable,
                updateTable,
                putTable,
                deleteTable,
                listTables,
                addRelationship,
                getRelationship,
                updateRelationship,
                deleteRelationship,
                listRelationships,
                deleteDiagramTables,
                deleteDiagramRelationships,
                addDependency,
                getDependency,
                updateDependency,
                deleteDependency,
                listDependencies,
                deleteDiagramDependencies,
                addArea,
                getArea,
                updateArea,
                deleteArea,
                listAreas,
                deleteDiagramAreas,
                addCustomType,
                getCustomType,
                updateCustomType,
                deleteCustomType,
                listCustomTypes,
                deleteDiagramCustomTypes,
                addNote,
                getNote,
                updateNote,
                deleteNote,
                listNotes,
                deleteDiagramNotes,
                getDiagramFilter,
                updateDiagramFilter,
                deleteDiagramFilter,
            }}
        >
            {children}
        </storageContext.Provider>
    );
};

export const StorageProvider: React.FC<React.PropsWithChildren> = (props) =>
    import.meta.env.VITE_LOCAL_ERD === 'true' ? (
        <ServerStorageProvider {...props} />
    ) : (
        <BrowserStorageProvider {...props} />
    );
