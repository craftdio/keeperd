import ELK from 'elkjs/lib/elk.bundled.js';
import { computeBusinessMap } from './business-map-engine';
import { routeFixedGeometry } from './business-map-routing';
const elk = new ELK();
self.onmessage = async ({ data }) => {
    let lastStage = '',
        lastTime = 0;
    try {
        const result =
            data.mode === 'route'
                ? routeFixedGeometry(data.geometry, undefined, data.seeds)
                : await computeBusinessMap(
                      data.input,
                      (graph) => elk.layout(graph),
                      (stage, done, total) => {
                          const now = Date.now();
                          if (
                              stage === lastStage &&
                              now - lastTime < 100 &&
                              done !== total
                          )
                              return;
                          lastStage = stage;
                          lastTime = now;
                          self.postMessage({
                              type: 'progress',
                              stage,
                              done,
                              total,
                          });
                      }
                  );
        self.postMessage({ type: 'result', result });
    } catch {
        self.postMessage({ type: 'error', code: 'AI_LAYOUT_PLACEMENT_FAILED' });
    }
};
