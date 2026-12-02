import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useChartDB } from '@/hooks/use-chartdb';
import {
    routingGeometry,
    routeKey,
    validRouteSeeds,
} from '@/lib/business-map-routing';
import type { BusinessRoute, RouteGeometry } from '@/lib/business-map-routing';
import { cachedRoutes, routeBusinessMap } from '@/lib/business-map-worker';
import {
    businessRoutingContext,
    emptyBusinessRoutes,
} from './business-routing-context';
export const BusinessRoutingProvider: React.FC<React.PropsWithChildren> = ({
    children,
}) => {
    const { tables, relationships, notes } = useChartDB();
    const enabled = tables.some((t) => t.businessDomain);
    const geometry = useMemo(
        () =>
            enabled ? routingGeometry(tables, relationships, notes) : undefined,
        [enabled, tables, relationships, notes]
    );
    const key = useMemo(() => (geometry ? routeKey(geometry) : ''), [geometry]);
    const [ready, setReady] = useState<{
        key: string;
        routes: ReadonlyMap<string, BusinessRoute>;
    }>();
    const previous =
        useRef<ReadonlyMap<string, BusinessRoute>>(emptyBusinessRoutes);
    const previousGeometry = useRef<RouteGeometry>();
    const cached = useMemo(
        () => (geometry ? cachedRoutes(geometry) : undefined),
        [geometry]
    );
    const cachedMap = useMemo(
        () => (cached ? new Map(cached.map((r) => [r.id, r])) : undefined),
        [cached]
    );
    const seeds = useMemo(
        () =>
            geometry
                ? validRouteSeeds(
                      geometry,
                      previous.current.values(),
                      previousGeometry.current
                  )
                : [],
        [geometry]
    );
    const retained = useMemo(
        () => new Map(seeds.map((r) => [r.id, r])),
        [seeds]
    );
    const routes = enabled
        ? (cachedMap ?? (ready?.key === key ? ready.routes : retained))
        : emptyBusinessRoutes;
    previous.current = routes;
    previousGeometry.current = geometry;
    useEffect(() => {
        if (!geometry || cached || typeof Worker === 'undefined') return;
        const controller = new AbortController();
        const timer = setTimeout(() => {
            void routeBusinessMap(geometry, controller.signal, seeds)
                .then((result) => {
                    if (!controller.signal.aborted)
                        setReady({
                            key,
                            routes: new Map(result.map((r) => [r.id, r])),
                        });
                })
                .catch(() => {});
        }, 250);
        return () => {
            clearTimeout(timer);
            controller.abort();
        };
    }, [geometry, key, cached, seeds]);
    return (
        <businessRoutingContext.Provider value={routes}>
            {children}
        </businessRoutingContext.Provider>
    );
};
