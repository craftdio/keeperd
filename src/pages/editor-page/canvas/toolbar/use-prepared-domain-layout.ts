import { useEffect, useMemo, useState } from 'react';
import type { BusinessMapInput } from '@/lib/business-map-engine';
import { arrangeBusinessMap } from '@/lib/business-map-worker';
export function usePreparedDomainLayout(input: BusinessMapInput | undefined) {
    const [state, setState] = useState<{
        input: BusinessMapInput;
        result: Awaited<ReturnType<typeof arrangeBusinessMap>>;
    }>();
    const [progress, setProgress] = useState<{
        stage: string;
        done?: number;
        total?: number;
        input: BusinessMapInput;
    }>();
    const [failure, setFailure] = useState<{
        input: BusinessMapInput;
        code: string;
    }>();
    useEffect(() => {
        if (!input) return;
        const controller = new AbortController();
        void arrangeBusinessMap(
            input,
            controller.signal,
            (stage, done, total) => {
                if (!controller.signal.aborted)
                    setProgress({ input, stage, done, total });
            }
        )
            .then((result) => {
                if (!controller.signal.aborted) setState({ input, result });
            })
            .catch(() => {
                if (!controller.signal.aborted)
                    setFailure({ input, code: 'AI_LAYOUT_PLACEMENT_FAILED' });
            });
        return () => controller.abort();
    }, [input]);
    return useMemo(
        () => ({
            prepared: state?.input === input ? state?.result : undefined,
            placing:
                !!input && state?.input !== input && failure?.input !== input,
            error: failure?.input === input ? failure?.code : undefined,
            progress: progress?.input === input ? progress : undefined,
        }),
        [input, state, failure, progress]
    );
}
