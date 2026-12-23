// Web Worker for computing mesh surface area and solid volume off the main UI thread using mcp-wasm
import { ensureWasmMetricsEngine, computeMetricsJs } from './meshMetrics';

self.onmessage = async (e: MessageEvent) => {
  const { id, positions, indices, scale } = e.data;
  if (!positions) {
    self.postMessage({ id, area: 0, volume: 0 });
    return;
  }

  const scaleX = scale?.x ?? 1;
  const scaleY = scale?.y ?? 1;
  const scaleZ = scale?.z ?? 1;

  const engine = await ensureWasmMetricsEngine();
  if (engine) {
    try {
      const posF32 = positions instanceof Float32Array ? positions : new Float32Array(positions);
      const idxU32 = indices ? (indices instanceof Uint32Array ? indices : new Uint32Array(indices)) : undefined;
      const metrics = engine.compute_mesh_metrics(posF32, idxU32, scaleX, scaleY, scaleZ);
      self.postMessage({ id, area: metrics.area, volume: metrics.volume });
      return;
    } catch {
      // Fall back to JS implementation
    }
  }

  const fallback = computeMetricsJs(positions, indices, scaleX, scaleY, scaleZ);
  self.postMessage({ id, area: fallback.area, volume: fallback.volume });
};
