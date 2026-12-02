import React, { useContext } from 'react';
import { act, render } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ChartDBProvider } from '@/context/chartdb-context/chartdb-provider';
import {
    chartDBContext,
    type ChartDBContext,
} from '@/context/chartdb-context/chartdb-context';
import { HistoryProvider } from '@/context/history-context/history-provider';
import {
    historyContext,
    type HistoryContext,
} from '@/context/history-context/history-context';
import { RedoUndoStackProvider } from '@/context/history-context/redo-undo-stack-provider';
import {
    redoUndoStackContext,
    type RedoUndoStackContext,
} from '@/context/history-context/redo-undo-stack-context';
import {
    storageContext,
    storageInitialValue,
} from '@/context/storage-context/storage-context';
import type { DBTable } from '@/lib/domain/db-table';
import type { Diagram } from '@/lib/domain/diagram';
import { arrangeDomainTables } from '@/lib/domain-layout';

vi.mock('@/context/diff-context/use-diff', () => ({
    useDiff: () => ({
        hasDiff: false,
        events: { useSubscription: () => undefined },
    }),
}));

const table = (id: string, color: string) =>
    ({
        id,
        name: id,
        color,
        x: 0,
        y: 0,
        isView: false,
        createdAt: Date.now(),
        fields: [],
        indexes: [],
    }) as DBTable;

it.each(['color', 'domain'] as const)(
    'saves a bulk %s change as one undoable and redoable action',
    async (mode) => {
        const putTable = vi.fn(async () => undefined);
        const updateDiagram = vi.fn(async () => undefined);
        const tables = [
            table('a', '#FF6363'),
            table('b', '#8EB7FF'),
            table('c', '#42E0C0'),
        ];
        const diagram = {
            id: 'diagram',
            name: 'Diagram',
            tables,
            relationships: [],
            dependencies: [],
            areas: [],
            notes: [],
        } as unknown as Diagram;
        let chart: ChartDBContext;
        let history: HistoryContext;
        let stack: RedoUndoStackContext;
        const Probe = () => {
            chart = useContext(chartDBContext);
            history = useContext(historyContext);
            stack = useContext(redoUndoStackContext);
            return null;
        };

        render(
            <storageContext.Provider
                value={{ ...storageInitialValue, putTable, updateDiagram }}
            >
                <RedoUndoStackProvider>
                    <ChartDBProvider diagram={diagram}>
                        <HistoryProvider>
                            <Probe />
                        </HistoryProvider>
                    </ChartDBProvider>
                </RedoUndoStackProvider>
            </storageContext.Provider>
        );

        const domainTables = arrangeDomainTables({
            tables,
            relationships: [],
            classification: {
                model: 'test',
                domains: [{ id: 'education', name: 'Education' }],
                assignments: tables.map((item) => ({
                    tableId: item.id,
                    domainId: 'education',
                    role: item.id === 'c' ? 'taxonomy' : 'core',
                    confidence: 'high',
                    reason: 'Education context',
                })),
            },
        }).tables;
        await act(async () => {
            await chart!.updateTablesState(
                (currentTables) =>
                    mode === 'domain'
                        ? domainTables
                        : currentTables.map((item) =>
                              item.id === 'a' || item.id === 'b'
                                  ? { ...item, color: '#0FA958' }
                                  : item
                          ),
                { updateHistory: true }
            );
        });
        const expectedColors =
            mode === 'domain'
                ? domainTables.map((item) => item.color)
                : ['#0FA958', '#0FA958', '#42E0C0'];
        expect(chart!.tables.map((item) => item.color)).toEqual(expectedColors);
        if (mode === 'color') expect(chart!.tables[2]).toBe(tables[2]);
        else expect(chart!.tables).toEqual(domainTables);
        expect(putTable).toHaveBeenCalledTimes(mode === 'domain' ? 3 : 2);
        expect(stack!.undoStack).toHaveLength(1);
        expect(stack!.undoStack[0].action).toBe('updateTablesState');
        expect(putTable).toHaveBeenCalledWith({
            diagramId: '',
            settleDomainPending: true,
            table: expect.objectContaining({
                id: 'a',
                color: expectedColors[0],
            }),
        });

        await act(async () => {
            await history!.undo();
        });
        expect(chart!.tables.map((item) => item.color)).toEqual([
            '#FF6363',
            '#8EB7FF',
            '#42E0C0',
        ]);
        expect(stack!.redoStack).toHaveLength(1);
        if (mode === 'domain') expect(chart!.tables).toEqual(tables);

        await act(async () => {
            await history!.redo();
        });
        expect(chart!.tables.map((item) => item.color)).toEqual(expectedColors);
        if (mode === 'domain') expect(chart!.tables).toEqual(domainTables);
    }
);
