let wasmEngine: any = null;
let wasmInitPromise: Promise<void> | null = null;

/**
 * Starts loading the mcp-wasm metrics engine once and returns it when ready.
 */
export async function ensureWasmMetricsEngine(): Promise<any> {
  if (wasmEngine) return wasmEngine;
  if (!wasmInitPromise) {
    wasmInitPromise = (async () => {
      try {
        const mod = await import('../../packages/mcp-wasm/mcp_wasm');
        if (typeof mod.default === 'function') {
          await mod.default({ module_or_path: '/pkg/mcp/mcp_wasm_bg.wasm' });
        }
        wasmEngine = new mod.McpEngine();
      } catch {
        wasmEngine = null;
        wasmInitPromise = null;
      }
    })();
  }
  await wasmInitPromise;
  return wasmEngine;
}

/**
 * Returns the initialized WASM engine synchronously (or null) while triggering lazy init.
 */
export function getWasmMetricsEngineSync(): any {
  if (!wasmEngine && !wasmInitPromise && typeof window !== 'undefined') {
    void ensureWasmMetricsEngine();
  }
  return wasmEngine;
}

/**
 * Computes triangle surface area and signed polyhedral volume in JS as a fallback to mcp-wasm.
 */
export function computeMetricsJs(
  positions: ArrayLike<number>,
  indices: ArrayLike<number> | null | undefined,
  scaleX: number = 1,
  scaleY: number = 1,
  scaleZ: number = 1
): { area: number; volume: number } {
  const count = indices ? indices.length : Math.floor(positions.length / 3);
  let area = 0;
  let vol = 0;

  for (let i = 0; i < count; i += 3) {
    const i0 = (indices ? indices[i] : i) * 3;
    const i1 = (indices ? indices[i + 1] : i + 1) * 3;
    const i2 = (indices ? indices[i + 2] : i + 2) * 3;

    const ax = positions[i0], ay = positions[i0 + 1], az = positions[i0 + 2];
    const bx = positions[i1], by = positions[i1 + 1], bz = positions[i1 + 2];
    const cx = positions[i2], cy = positions[i2 + 1], cz = positions[i2 + 2];

    const abx = bx - ax, aby = by - ay, abz = bz - az;
    const acx = cx - ax, acy = cy - ay, acz = cz - az;
    const crossX = aby * acz - abz * acy;
    const crossY = abz * acx - abx * acz;
    const crossZ = abx * acy - aby * acx;

    area += 0.5 * Math.hypot(crossX, crossY, crossZ);

    const bcCrossX = by * cz - bz * cy;
    const bcCrossY = bz * cx - bx * cz;
    const bcCrossZ = bx * cy - by * cx;
    vol += (ax * bcCrossX + ay * bcCrossY + az * bcCrossZ) / 6.0;
  }

  const sx = Math.abs(scaleX);
  const sy = Math.abs(scaleY);
  const sz = Math.abs(scaleZ);
  const scaleArea = (sx * sy + sy * sz + sz * sx) / 3;
  const scaleVol = sx * sy * sz;

  return {
    area: area * scaleArea,
    volume: Math.abs(vol) * scaleVol,
  };
}
