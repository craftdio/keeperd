import type { BusinessMapInput } from './business-map-engine';
import type { computeBusinessMap } from './business-map-engine';
import { routeKey } from './business-map-routing';
import type { BusinessRoute, RouteGeometry } from './business-map-routing';
export type BusinessMapResult = Awaited<ReturnType<typeof computeBusinessMap>>;
const cache = new Map<string, BusinessRoute[]>();
export const cachedRoutes = (geometry: RouteGeometry) =>
    cache.get(routeKey(geometry));
function remember(geometry: RouteGeometry, routes: BusinessRoute[]) {
    const key = routeKey(geometry);
    cache.delete(key);
    cache.set(key, routes);
    while (cache.size > 4) cache.delete(cache.keys().next().value!);
}
function work<T>(
    message: unknown,
    signal?: AbortSignal,
    onProgress?: (stage: string, done?: number, total?: number) => void
): Promise<T> {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(new Error('AI_LAYOUT_CANCELLED'));
            return;
        }
        const worker = new Worker(
            new URL('./business-map.worker.ts', import.meta.url),
            { type: 'module' }
        );
        let settled = false;
        const finish = (error?: Error, result?: T) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            signal?.removeEventListener('abort', abort);
            worker.terminate();
            if (error) reject(error);
            else resolve(result!);
        };
        const abort = () => finish(new Error('AI_LAYOUT_CANCELLED'));
        const timer = setTimeout(
            () => finish(new Error('AI_LAYOUT_PLACEMENT_FAILED')),
            60000
        );
        signal?.addEventListener('abort', abort, { once: true });
        worker.onmessage = ({ data }) => {
            if (data.type === 'progress')
                onProgress?.(data.stage, data.done, data.total);
            else if (data.type === 'result') finish(undefined, data.result);
            else if (data.type === 'error') finish(new Error(data.code));
        };
        worker.onerror = () => finish(new Error('AI_LAYOUT_PLACEMENT_FAILED'));
        worker.postMessage(message);
    });
}
export async function arrangeBusinessMap(
    input: BusinessMapInput,
    signal?: AbortSignal,
    onProgress?: (stage: string, done?: number, total?: number) => void
) {
    const result = await work<BusinessMapResult>(
        { mode: 'layout', input },
        signal,
        onProgress
    );
    remember(result.geometry, result.routes);
    return { ...result, colors: new Map(result.colors) };
}
export async function routeBusinessMap(
    geometry: RouteGeometry,
    signal?: AbortSignal,
    seeds: BusinessRoute[] = []
) {
    const found = cachedRoutes(geometry);
    if (found) return found;
    const routes = await work<BusinessRoute[]>(
        { mode: 'route', geometry, seeds },
        signal
    );
    remember(geometry, routes);
    return routes;
}
