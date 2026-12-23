import initDwgWasm, { DwgWasmEngine } from '../../packages/dwg-wasm/dwg_wasm.js';

let wasmInitialized = false;

async function ensureWasm(): Promise<void> {
    if (wasmInitialized) return;
    try {
        await initDwgWasm({ module_or_path: '/dwg_wasm_bg.wasm' });
        wasmInitialized = true;
        return;
    } catch { }
    try {
        const wasmUrl = new URL('../../packages/dwg-wasm/dwg_wasm_bg.wasm', import.meta.url).href;
        await initDwgWasm({ module_or_path: wasmUrl });
        wasmInitialized = true;
        return;
    } catch { }
    await initDwgWasm();
    wasmInitialized = true;
}

self.onmessage = async (e: MessageEvent<any>) => {
    const data = e.data;
    if (!data) return;

    if (data.type === 'PREWARM') {
        try {
            await ensureWasm();
            self.postMessage({ type: 'PREWARMED' });
        } catch { }
        return;
    }

    if (data.type === 'PARSE') {
        try {
            console.info('[dwg.worker] Stage 1/4: Received buffer for DWG parsing. Byte length:', data.buffer?.byteLength);
            self.postMessage({ type: 'PROGRESS', msg: 'Initializing Rust DWG engine...', pct: 35 });
            await ensureWasm();
            console.info('[dwg.worker] Stage 2/4: WebAssembly engine initialized.');

            self.postMessage({ type: 'PROGRESS', msg: 'Decoding binary DWG entities...', pct: 60 });
            if (!data.buffer) {
                throw new Error('Worker received an empty buffer for DWG parsing.');
            }
            const engine = new DwgWasmEngine();
            const inputBytes = new Uint8Array(data.buffer);
            const startTime = performance.now();
            const cadData = engine.parseDwg(inputBytes);
            const elapsed = Math.round(performance.now() - startTime);

            if (!cadData) {
                throw new Error('DWG engine could not extract CAD entities from this file.');
            }
            console.info('[dwg.worker] Stage 3/4: Decoded CAD data in ' + elapsed + 'ms:', {
                layers: cadData.layers?.length,
                lines: cadData.lines?.length,
                polylines: cadData.polylines?.length,
                circles: cadData.circles?.length,
                arcs: cadData.arcs?.length,
                texts: cadData.texts?.length,
                total_entities: cadData.total_entities,
                insunits: cadData.insunits
            });

            self.postMessage({ type: 'PROGRESS', msg: 'Transferring CAD geometry...', pct: 85 });
            console.info('[dwg.worker] Stage 4/4: Posting SUCCESS with CAD data to main thread.');
            (self as any).postMessage({ type: 'SUCCESS', cadData });
        } catch (err: any) {
            self.postMessage({
                type: 'ERROR',
                error: err?.message || 'Failed to parse DWG file in worker.'
            });
        }
    }
};
