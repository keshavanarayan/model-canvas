import fs from 'fs';
import { initSync, DwgWasmEngine } from '../src/packages/dwg-wasm/dwg_wasm.js';

const wasmBytes = fs.readFileSync('public/dwg_wasm_bg.wasm');
initSync(wasmBytes);

const files = ['test-models/kga.dwg', 'test-models/KGA - TEMPLATE.dwg'];
for (const f of files) {
    console.log(`\nTesting ${f}...`);
    const buf = fs.readFileSync(f);
    const engine = new DwgWasmEngine();
    try {
        const data = engine.parseDwg(new Uint8Array(buf));
        console.log('Result:', {
            layers: data?.layers?.length,
            lines: data?.lines?.length,
            polylines: data?.polylines?.length,
            circles: data?.circles?.length,
            arcs: data?.arcs?.length,
            texts: data?.texts?.length,
            total_entities: data?.total_entities,
            insunits: data?.insunits
        });
        if (data?.layers) {
            console.log('Layers sample:', data.layers.slice(0, 10).map(l => ({ name: l.name, is_visible: l.is_visible, color: l.color_index })));
        }
        if (data?.lines?.length > 0) {
            console.log('First line:', data.lines[0]);
        }
        if (data?.polylines?.length > 0) {
            console.log('First polyline:', data.polylines[0]);
        }
    } catch (e) {
        console.error('Error parsing:', e);
    }
}
