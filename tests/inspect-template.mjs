import fs from 'fs';
import path from 'path';
import initDwgWasm, { DwgWasmEngine } from '../src/packages/dwg-wasm/dwg_wasm.js';

async function inspect() {
  const wasmPath = path.resolve('src/packages/dwg-wasm/dwg_wasm_bg.wasm');
  const wasmBytes = fs.readFileSync(wasmPath);
  await initDwgWasm({ module_or_path: wasmBytes });

  const engine = new DwgWasmEngine();
  const fileBytes = fs.readFileSync('test-models/KGA - TEMPLATE.dwg');
  const cad = engine.parseDwg(fileBytes);

  console.log('Entities summary for KGA - TEMPLATE.dwg:');
  console.log('Total lines:', cad.lines.length);
  console.log('Total polylines:', cad.polylines.length);

  // Group by layer and compute bounding box
  const layerBounds = new Map();
  const update = (layer, x, y) => {
    let b = layerBounds.get(layer);
    if (!b) {
      b = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, count: 0 };
      layerBounds.set(layer, b);
    }
    b.count++;
    if (x < b.minX) b.minX = x;
    if (x > b.maxX) b.maxX = x;
    if (y < b.minY) b.minY = y;
    if (y > b.maxY) b.maxY = y;
  };

  for (const l of cad.lines) {
    update(l.layer, l.start.x, l.start.y);
    update(l.layer, l.end.x, l.end.y);
  }
  for (const p of cad.polylines) {
    for (const v of p.vertices) {
      update(p.layer, v.x, v.y);
    }
  }

  for (const [layer, b] of layerBounds.entries()) {
    console.log(`Layer ${layer}: count=${b.count}, X=[${b.minX.toFixed(1)}, ${b.maxX.toFixed(1)}], Y=[${b.minY.toFixed(1)}, ${b.maxY.toFixed(1)}]`);
  }
}

inspect();
