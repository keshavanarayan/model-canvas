import fs from 'fs';
import path from 'path';
import initDwgWasm, { DwgWasmEngine } from '../src/packages/dwg-wasm/dwg_wasm.js';

async function inspect() {
  const wasmPath = path.resolve('src/packages/dwg-wasm/dwg_wasm_bg.wasm');
  const wasmBytes = fs.readFileSync(wasmPath);
  await initDwgWasm({ module_or_path: wasmBytes });

  const engine = new DwgWasmEngine();
  const fileBytes = fs.readFileSync('test-models/kga.dwg');
  const cad = engine.parseDwg(fileBytes);

  console.log('Entities summary for kga.dwg:');
  console.log('Total polylines:', cad.polylines.length);
  for (let i = 0; i < cad.polylines.length; i++) {
    const p = cad.polylines[i];
    const xs = p.vertices.map(v => v.x);
    const ys = p.vertices.map(v => v.y);
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minY = Math.min(...ys), maxY = Math.max(...ys);
    console.log(`Polyline ${i}: layer=${p.layer}, vertices=${p.vertices.length}, X=[${minX.toFixed(1)}, ${maxX.toFixed(1)}], Y=[${minY.toFixed(1)}, ${maxY.toFixed(1)}]`);
  }

  console.log('Total circles:', cad.circles.length);
  for (let i = 0; i < cad.circles.length; i++) {
    const c = cad.circles[i];
    console.log(`Circle ${i}: center=(${c.center.x.toFixed(1)}, ${c.center.y.toFixed(1)}, ${c.center.z.toFixed(1)}), radius=${c.radius.toFixed(1)}`);
  }
}

inspect();
