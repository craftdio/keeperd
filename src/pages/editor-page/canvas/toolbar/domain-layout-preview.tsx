import type { BusinessRoute } from '@/lib/business-map-routing';
import { routePath } from '@/lib/business-map-routing';
import {
    TABLE_FIELD_START_Y,
    TABLE_FIELD_HEIGHT,
} from '../table-node/table-overview-handles';
import React, {
    useCallback,
    useEffect,
    useId,
    useMemo,
    useRef,
    useState,
} from 'react';
import { Maximize, Minus, Plus } from 'lucide-react';
import { getSmoothStepPath, Position } from '@xyflow/react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/button/button';
import { getTableDimensions } from '@/lib/domain/db-table';
import {
    tableVisibleFields,
    nearestHorizontalSides,
} from '@/lib/table-visible-fields';
import type { DBTable } from '@/lib/domain/db-table';
import type { DBRelationship } from '@/lib/domain/db-relationship';
import type { Area } from '@/lib/domain/area';
import type { Note } from '@/lib/domain/note';
import type { DomainCluster } from '@/lib/domain-layout';
import { previewTableLabels } from '@/lib/preview-table-labels';

interface View {
    x: number;
    y: number;
    width: number;
    height: number;
}
interface Props {
    fill?: boolean;
    routes?: BusinessRoute[];
    tables: DBTable[];
    relationships: DBRelationship[];
    areas: Area[];
    notes: Note[];
    clusters: DomainCluster[];
    domains: { id: string; name: string }[];
    colors: ReadonlyMap<string, string>;
}

// A separate, read-only viewport: no editor provider, persistence, selection or
// AI requests. Coordinates come from the very same prepared candidate as Apply.
export const DomainLayoutPreview: React.FC<Props> = React.memo(
    ({
        tables,
        relationships,
        areas,
        notes,
        clusters,
        domains,
        routes,
        fill,
    }) => {
        const { t } = useTranslation();
        const svg = useRef<SVGSVGElement>(null);
        const prefix = useId().replace(/:/g, '');
        const [size, setSize] = useState({ width: 960, height: 400 });
        const bounds = useMemo(() => {
            const boxes = [
                ...tables.map((table) => ({
                    ...table,
                    ...getTableDimensions(table),
                })),
                ...areas,
                ...notes,
            ];
            if (!boxes.length)
                return { x: -60, y: -60, width: 120, height: 120 };
            const x = Math.min(...boxes.map((b) => b.x)) - 60,
                y = Math.min(...boxes.map((b) => b.y)) - 60;
            return {
                x,
                y,
                width: Math.max(...boxes.map((b) => b.x + b.width)) - x + 60,
                height: Math.max(...boxes.map((b) => b.y + b.height)) - y + 60,
            };
        }, [tables, areas, notes]);
        const fitted = useMemo(() => {
            const scale = Math.max(
                bounds.width / size.width,
                bounds.height / size.height
            );
            const width = size.width * scale,
                height = size.height * scale;
            return {
                x: bounds.x + (bounds.width - width) / 2,
                y: bounds.y + (bounds.height - height) / 2,
                width,
                height,
            };
        }, [bounds, size]);
        const [view, setView] = useState<View>(fitted);
        const drag = useRef<{ id: number; x: number; y: number; view: View }>();
        const [dragging, setDragging] = useState(false);
        const endDrag = () => {
            drag.current = undefined;
            setDragging(false);
        };
        const interacted = useRef(false);
        useEffect(() => {
            if (!interacted.current) setView(fitted);
        }, [fitted]);
        const fit = () => {
            interacted.current = false;
            setView(fitted);
        };
        useEffect(() => {
            if (interacted.current)
                setView((current) => ({
                    ...current,
                    height: (current.width * size.height) / size.width,
                }));
        }, [size]);
        useEffect(() => {
            const node = svg.current;
            if (!node || typeof ResizeObserver === 'undefined') return;
            const observer = new ResizeObserver(([entry]) => {
                if (entry.contentRect.width && entry.contentRect.height)
                    setSize({
                        width: entry.contentRect.width,
                        height: entry.contentRect.height,
                    });
            });
            observer.observe(node);
            return () => observer.disconnect();
        }, []);
        const zoom = useCallback(
            (factor: number, point = { x: 0.5, y: 0.5 }) => {
                interacted.current = true;
                setView((current) => {
                    const minWidth = size.width / 2.5,
                        maxWidth = Math.max(fitted.width * 2, minWidth);
                    const width = Math.min(
                        maxWidth,
                        Math.max(minWidth, current.width / factor)
                    );
                    const height = (width * size.height) / size.width;
                    return {
                        x: current.x + (current.width - width) * point.x,
                        y: current.y + (current.height - height) * point.y,
                        width,
                        height,
                    };
                });
            },
            [size, fitted]
        );
        useEffect(() => {
            const node = svg.current;
            if (!node) return;
            const wheel = (event: WheelEvent) => {
                event.preventDefault();
                event.stopPropagation();
                const rect = node.getBoundingClientRect();
                zoom(
                    Math.exp(
                        -Math.max(
                            -100,
                            Math.min(
                                100,
                                event.deltaY *
                                    (event.deltaMode === 1
                                        ? 16
                                        : event.deltaMode === 2
                                          ? size.height
                                          : 1)
                            )
                        ) * 0.005
                    ),
                    {
                        x: (event.clientX - rect.left) / rect.width,
                        y: (event.clientY - rect.top) / rect.height,
                    }
                );
            };
            node.addEventListener('wheel', wheel, { passive: false });
            return () => node.removeEventListener('wheel', wheel);
        }, [zoom, size.height]);
        const visibleById = useMemo(() => {
            const fieldIds = new Set(
                relationships.flatMap((rel) => [
                    rel.sourceFieldId,
                    rel.targetFieldId,
                ])
            );
            return new Map(
                tables.map((table) => [
                    table.id,
                    tableVisibleFields(
                        table.fields,
                        !!table.expanded,
                        fieldIds
                    ),
                ])
            );
        }, [tables, relationships]);
        const rendered = useMemo(() => {
            const byId = new Map(tables.map((table) => [table.id, table]));
            return relationships.flatMap((rel) => {
                const planned = routes?.find((route) => route.id === rel.id);
                if (planned)
                    return [{ id: rel.id, path: routePath(planned.points) }];
                const source = byId.get(rel.sourceTableId),
                    target = byId.get(rel.targetTableId);
                if (!source || !target) return [];
                const si = visibleById
                        .get(source.id)!
                        .findIndex((f) => f.id === rel.sourceFieldId),
                    ti = visibleById
                        .get(target.id)!
                        .findIndex((f) => f.id === rel.targetFieldId);
                if (
                    !source.fields.some((f) => f.id === rel.sourceFieldId) ||
                    !target.fields.some((f) => f.id === rel.targetFieldId)
                )
                    return [];
                const sd = getTableDimensions(source),
                    td = getTableDimensions(target);
                const { sourceSide, targetSide } = nearestHorizontalSides(
                    source.x,
                    source.x + sd.width,
                    target.x,
                    target.x + td.width
                );
                const fieldY = (table: DBTable, index: number) =>
                    table.y +
                    TABLE_FIELD_START_Y +
                    (index < 0
                        ? (visibleById.get(table.id)!.length *
                              TABLE_FIELD_HEIGHT) /
                          2
                        : index * TABLE_FIELD_HEIGHT + TABLE_FIELD_HEIGHT / 2);
                const [path] = getSmoothStepPath({
                    sourceX: source.x + (sourceSide === 'right' ? sd.width : 0),
                    sourceY: fieldY(source, si),
                    targetX: target.x + (targetSide === 'right' ? td.width : 0),
                    targetY: fieldY(target, ti),
                    sourcePosition:
                        sourceSide === 'right' ? Position.Right : Position.Left,
                    targetPosition:
                        targetSide === 'right' ? Position.Right : Position.Left,
                    borderRadius: 8,
                });
                return [{ id: rel.id, path }];
            });
        }, [tables, relationships, visibleById, routes]);
        const scale = size.width / view.width;
        const names = new Map(domains.map((d) => [d.id, d.name]));
        const labels = useMemo(
            () =>
                previewTableLabels(
                    tables.map((table) => {
                        const dimensions = getTableDimensions(table);
                        return {
                            ...table,
                            ...dimensions,
                            labelHeight:
                                scale >= 0.65
                                    ? Math.min(
                                          dimensions.height,
                                          TABLE_FIELD_START_Y
                                      )
                                    : dimensions.height,
                        };
                    }),
                    view,
                    size,
                    [
                        ...notes,
                        ...areas.map((a) => ({ ...a, height: 36 })),
                        ...clusters.map((c) => ({ ...c, height: 40 })),
                    ]
                ),
            [tables, view, size, notes, areas, clusters, scale]
        );
        const labelsById = new Map(labels.map((label) => [label.id, label]));
        return (
            <section
                aria-label={t('ai_domain_layout.erd_preview')}
                className={
                    fill
                        ? 'flex min-h-[300px] flex-1 flex-col gap-2 overflow-hidden rounded-lg border bg-muted/10 p-2'
                        : 'space-y-2 rounded-lg border bg-muted/10 p-2'
                }
            >
                <div className="flex items-center justify-between gap-2 px-1">
                    <h3 className="text-sm font-medium">
                        {t('ai_domain_layout.erd_preview')}
                    </h3>
                    <div className="flex items-center gap-1">
                        <span
                            aria-live="off"
                            className="mr-1 text-xs tabular-nums text-muted-foreground"
                        >
                            {Math.round(scale * 100)}%
                        </span>
                        <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="size-7"
                            aria-label={t('ai_domain_layout.preview_zoom_out')}
                            onClick={() => zoom(1 / 1.4)}
                        >
                            <Minus className="size-4" />
                        </Button>
                        <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="size-7"
                            aria-label={t('ai_domain_layout.preview_zoom_in')}
                            onClick={() => zoom(1.4)}
                        >
                            <Plus className="size-4" />
                        </Button>
                        <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="size-7"
                            aria-label={t('ai_domain_layout.preview_fit')}
                            onClick={fit}
                        >
                            <Maximize className="size-4" />
                        </Button>
                    </div>
                </div>
                <svg
                    ref={svg}
                    data-testid="domain-layout-map"
                    role="group"
                    aria-label={t('ai_domain_layout.erd_preview')}
                    aria-describedby={`${prefix}-help`}
                    tabIndex={0}
                    className={`${fill ? 'min-h-0 flex-1' : 'h-[400px]'} w-full touch-none select-none rounded-md bg-background outline-none focus-visible:ring-2 focus-visible:ring-ring`}
                    style={{ cursor: dragging ? 'grabbing' : 'grab' }}
                    viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`}
                    onPointerDown={(event) => {
                        if (event.button !== 0) return;
                        event.stopPropagation();
                        event.currentTarget.focus();
                        event.currentTarget.setPointerCapture(event.pointerId);
                        setDragging(true);
                        drag.current = {
                            id: event.pointerId,
                            x: event.clientX,
                            y: event.clientY,
                            view,
                        };
                    }}
                    onPointerMove={(event) => {
                        const start = drag.current;
                        if (!start || start.id !== event.pointerId) return;
                        interacted.current = true;
                        const rect =
                            event.currentTarget.getBoundingClientRect();
                        setView({
                            ...start.view,
                            x:
                                start.view.x -
                                ((event.clientX - start.x) * start.view.width) /
                                    rect.width,
                            y:
                                start.view.y -
                                ((event.clientY - start.y) *
                                    start.view.height) /
                                    rect.height,
                        });
                    }}
                    onPointerUp={endDrag}
                    onPointerCancel={endDrag}
                    onLostPointerCapture={endDrag}
                    onKeyDown={(event) => {
                        if (event.ctrlKey || event.metaKey || event.altKey)
                            return;
                        const moves: Record<string, [number, number]> = {
                            ArrowLeft: [-1, 0],
                            ArrowRight: [1, 0],
                            ArrowUp: [0, -1],
                            ArrowDown: [0, 1],
                        };
                        if (
                            ![
                                '+',
                                '=',
                                '-',
                                '0',
                                ...Object.keys(moves),
                            ].includes(event.key)
                        )
                            return;
                        event.preventDefault();
                        event.stopPropagation();
                        interacted.current = true;
                        if (event.key === '0') fit();
                        else if (event.key === '+' || event.key === '=')
                            zoom(1.4);
                        else if (event.key === '-') zoom(1 / 1.4);
                        else
                            setView((v) => ({
                                ...v,
                                x: v.x + moves[event.key][0] * v.width * 0.1,
                                y: v.y + moves[event.key][1] * v.height * 0.1,
                            }));
                    }}
                >
                    <title>{t('ai_domain_layout.preview_help')}</title>
                    {areas.map((area) => (
                        <g key={area.id}>
                            <rect
                                x={area.x}
                                y={area.y}
                                width={area.width}
                                height={area.height}
                                fill={area.color}
                                fillOpacity={0.06}
                                stroke={area.color}
                                strokeOpacity={scale < 0.2 ? 0.2 : 0.4}
                            />
                            <text
                                x={area.x + 12}
                                y={area.y + 24}
                                fontSize={16}
                                fill="currentColor"
                            >
                                {area.name}
                            </text>
                        </g>
                    ))}
                    {clusters.map((cluster) => (
                        <g key={cluster.id}>
                            <title>
                                {cluster.name ?? names.get(cluster.id)}
                            </title>
                            <rect
                                x={cluster.x}
                                y={cluster.y}
                                width={cluster.width}
                                height={cluster.height}
                                rx={12}
                                fill="currentColor"
                                fillOpacity={0.025}
                                stroke="currentColor"
                                strokeOpacity={0.2}
                                strokeDasharray="6 6"
                            />
                            <text
                                x={cluster.x + 16}
                                y={cluster.y + 28}
                                fontSize={17}
                                fill="currentColor"
                            >
                                {cluster.name ?? names.get(cluster.id)}
                            </text>
                        </g>
                    ))}
                    <g
                        fill="none"
                        stroke="currentColor"
                        strokeOpacity={scale < 0.2 ? 0.2 : 0.4}
                        strokeWidth={1}
                    >
                        {rendered.map((edge) => (
                            <path
                                key={edge.id}
                                data-preview-relationship={edge.id}
                                d={edge.path}
                                vectorEffect="non-scaling-stroke"
                                strokeWidth={scale < 0.2 ? 0.7 : 1}
                            />
                        ))}
                    </g>
                    {tables.map((table, index) => {
                        const d = getTableDimensions(table),
                            clip = `${prefix}-${index}`;
                        const detailed =
                            scale >= 0.65 &&
                            table.x + d.width >= view.x &&
                            table.x <= view.x + view.width &&
                            table.y + d.height >= view.y &&
                            table.y <= view.y + view.height;
                        const fields = visibleById.get(table.id)!;
                        const label = labelsById.get(table.id);
                        return (
                            <g
                                key={table.id}
                                data-preview-table={table.id}
                                data-x={table.x}
                                data-y={table.y}
                                transform={`translate(${table.x} ${table.y})`}
                            >
                                <title>{`${table.schema ? table.schema + '.' : ''}${table.name}`}</title>
                                <rect
                                    width={d.width}
                                    height={d.height}
                                    rx={5}
                                    className={
                                        scale < 0.2
                                            ? undefined
                                            : 'fill-background'
                                    }
                                    fill={scale < 0.2 ? table.color : undefined}
                                    fillOpacity={scale < 0.2 ? 0.85 : 1}
                                    stroke={table.color}
                                    strokeWidth={scale < 0.2 ? 0.6 : 1.5}
                                    vectorEffect="non-scaling-stroke"
                                />
                                <rect
                                    width={d.width}
                                    height={5}
                                    rx={2}
                                    fill={table.color}
                                />
                                <defs>
                                    <clipPath id={clip}>
                                        <rect
                                            x={8}
                                            y={6}
                                            width={Math.max(1, d.width - 16)}
                                            height={d.height - 6}
                                        />
                                    </clipPath>
                                </defs>
                                <g
                                    clipPath={`url(#${clip})`}
                                    fill="currentColor"
                                    fontFamily="system-ui"
                                    fontSize={12}
                                >
                                    {label && (
                                        <text
                                            data-preview-table-label={label.id}
                                            textAnchor="middle"
                                            fontSize={label.fontSize / scale}
                                            fontWeight={600}
                                            strokeWidth={2 / scale}
                                            paintOrder="stroke"
                                            className="stroke-background"
                                        >
                                            <title>{label.fullName}</title>
                                            {label.lines.map((line, i) => (
                                                <tspan
                                                    key={i}
                                                    x={d.width / 2}
                                                    y={
                                                        view.y -
                                                        table.y +
                                                        (label.y +
                                                            label.fontSize +
                                                            i *
                                                                label.lineHeight) /
                                                            scale
                                                    }
                                                >
                                                    {line}
                                                </tspan>
                                            ))}
                                        </text>
                                    )}
                                    {detailed &&
                                        fields.map((field, i) => (
                                            <g key={field.id}>
                                                <line
                                                    x1={0}
                                                    x2={d.width}
                                                    y1={
                                                        TABLE_FIELD_START_Y +
                                                        i * TABLE_FIELD_HEIGHT
                                                    }
                                                    y2={
                                                        TABLE_FIELD_START_Y +
                                                        i * TABLE_FIELD_HEIGHT
                                                    }
                                                    stroke="currentColor"
                                                    strokeOpacity={0.1}
                                                />
                                                <text
                                                    x={12}
                                                    y={
                                                        TABLE_FIELD_START_Y +
                                                        21 +
                                                        i * TABLE_FIELD_HEIGHT
                                                    }
                                                >
                                                    {field.name}
                                                </text>
                                                <text
                                                    x={d.width - 12}
                                                    y={
                                                        TABLE_FIELD_START_Y +
                                                        21 +
                                                        i * TABLE_FIELD_HEIGHT
                                                    }
                                                    textAnchor="end"
                                                    opacity={0.5}
                                                >
                                                    {field.type?.name}
                                                </text>
                                            </g>
                                        ))}
                                </g>
                            </g>
                        );
                    })}
                    {notes.map((note) => (
                        <g key={note.id}>
                            <rect
                                x={note.x}
                                y={note.y}
                                width={note.width}
                                height={note.height}
                                fill={note.color}
                                fillOpacity={0.12}
                                stroke={note.color}
                                strokeOpacity={scale < 0.2 ? 0.2 : 0.4}
                            />
                            <text
                                x={note.x + 10}
                                y={note.y + 24}
                                fontSize={12}
                                fill="currentColor"
                            >
                                {note.content.slice(0, 80)}
                            </text>
                        </g>
                    ))}
                </svg>
                <p
                    id={`${prefix}-help`}
                    className="px-1 text-xs text-muted-foreground"
                >
                    {t('ai_domain_layout.preview_help')}
                </p>
            </section>
        );
    }
);
DomainLayoutPreview.displayName = 'DomainLayoutPreview';
