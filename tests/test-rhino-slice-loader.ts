/**
 * ── Rhino Binary Slice & Loader Integration Test ─────────────────────────────
 * Validates ultra-fast binary slicing across single and multiple layer combinations
 * on 3DM models and tests OpenNURBS / Three.js decoding performance.
 */

import fs from 'fs';
import path from 'path';
import rhino3dm from 'rhino3dm';
import { sliceRhinoBufferByLayers, fastExtractRhinoLayers } from '../src/shared/RhinoUtils';

// Polyfill minimal browser globals for Node execution
if (typeof globalThis.ProgressEvent === 'undefined') {
    (globalThis as any).ProgressEvent = class ProgressEvent {
        constructor(type: string, init?: any) {
            Object.assign(this, init);
        }
    };
}

export async function runRhinoSliceTests(modelRelPath = 'test-models/3D_Hotel Palazzo_Existing and Proposed_Detailed_R2_RH7.3dm') {
    const fullPath = path.resolve(modelRelPath);
    if (!fs.existsSync(fullPath)) {
        console.error(`[Test] Model file not found at: ${fullPath}`);
        return false;
    }

    console.log(`[Test] Reading model file: ${path.basename(fullPath)}...`);
    const fileBuffer = fs.readFileSync(fullPath).buffer;
    console.log(`[Test] Source model size: ${Math.round(fileBuffer.byteLength / 1024 / 1024)} MB`);

    // 1. Fast Layer Table Extraction
    const tExtract0 = Date.now();
    const extractedLayers = fastExtractRhinoLayers(fileBuffer);
    const extractDuration = Date.now() - tExtract0;
    console.log(`[Test] Fast layer extraction completed in ${extractDuration} ms (${extractedLayers.length} layers found).`);

    // 2. Initialize WASM module
    console.log('[Test] Initializing rhino3dm WebAssembly module...');
    const rhino = await (rhino3dm as any)();

    // 3. Test Cases for Layer Slicing
    const testCases: { name: string; layers: Set<number> }[] = [
        { name: 'Layer 1 (Blocks)', layers: new Set([1]) },
        { name: 'Layers 1 & 41 (Blocks + Sheets)', layers: new Set([1, 41]) },
        { name: 'Layers 6, 8, 9 (3D Elements)', layers: new Set([6, 8, 9]) },
    ];

    console.log('\n--- Running Binary Slice & Parse Benchmarks ---');
    for (const tc of testCases) {
        const tSlice0 = Date.now();
        const sliced = sliceRhinoBufferByLayers(fileBuffer, tc.layers);
        const sliceDuration = Date.now() - tSlice0;

        const tParse0 = Date.now();
        const doc = rhino.File3dm.fromByteArray(new Uint8Array(sliced));
        const parseDuration = Date.now() - tParse0;

        const objCount = doc.objects().count;
        const layerCount = doc.layers().count;
        const slicedSizeKB = Math.round(sliced.byteLength / 1024);

        console.log(`\n• Test Case: ${tc.name}`);
        console.log(`  - Selected layer IDs: [${Array.from(tc.layers).join(', ')}]`);
        console.log(`  - Sliced size: ${slicedSizeKB.toLocaleString()} KB`);
        console.log(`  - Slicing time: ${sliceDuration} ms`);
        console.log(`  - WASM parse time: ${parseDuration} ms`);
        console.log(`  - Total first load: ${sliceDuration + parseDuration} ms`);
        console.log(`  - Extracted objects: ${objCount.toLocaleString()}`);
        console.log(`  - Preserved layers: ${layerCount} / ${extractedLayers.length}`);

        // Verify end-of-table and layer preservation invariants
        if (layerCount !== extractedLayers.length) {
            console.error(`  ❌ FAILED: Layer count mismatch! Expected ${extractedLayers.length}, got ${layerCount}`);
            return false;
        }
        if (objCount <= 0) {
            console.error(`  ❌ FAILED: Expected objects in sliced model, got 0`);
            return false;
        }

        doc.delete();
    }

    console.log('\n✅ All Rhino binary slice integration tests passed successfully!\n');
    return true;
}

// Run directly when invoked as a script
if (import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, '/')}`) {
    runRhinoSliceTests().then(ok => {
        if (!ok) process.exit(1);
    });
}

