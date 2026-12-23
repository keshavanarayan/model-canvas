import initWasm, {
    RvtWasmEngine,
    quickSummary,
    fileMetadata
} from '../../packages/rvt-wasm/rvt_wasm.js';
import type { RvtMetadataSection } from '../../shared/Types';
import { normalizeWasmValue } from '../../shared/WasmUtils';

export interface RvtWorkerMessage {
    type: 'PARSE' | 'PREWARM' | 'CLEAR_CACHE' | 'GET_SHEET_LINEWORK' | 'INIT_ENGINE';
    buffer?: ArrayBuffer;
    sheetId?: number;
    requestId?: string;
}

export interface RvtWorkerProgress {
    type: 'PROGRESS';
    msg: string;
    pct: number;
}

export interface RvtWorkerMetadata {
    type: 'METADATA';
    section: RvtMetadataSection;
    data: unknown;
}

export interface RvtWorkerMetadataComplete {
    type: 'METADATA_COMPLETE';
}

export interface RvtWorkerChunk {
    type: 'CHUNK';
    elements: any[];
    count: number;
    total: number;
}

export interface RvtWorkerSuccess {
    type: 'SUCCESS';
    rawElements: any[];
    columnarData?: any;
    metadata: any;
    sceneGraph?: any;
    grids?: any[];
    glb?: ArrayBuffer;
}

export interface RvtWorkerSheetLinework {
    type: 'SHEET_LINEWORK';
    sheetId: number;
    requestId?: string;
    linework: any | null;
}

export interface RvtWorkerError {
    type: 'ERROR';
    error: string;
}

let wasmInitialized = false;
let cachedEngine: RvtWasmEngine | null = null;

function clearEngineCache(): void {
    if (cachedEngine) {
        try {
            cachedEngine.clearCache();
            cachedEngine.free();
        } catch { }
        cachedEngine = null;
    }
}

function extractDeferredSheets(reportMetadata: (section: RvtMetadataSection, metadata: unknown) => void): void {
    try {
        cachedEngine?.extractSheets(reportMetadata);
    } catch (sheetErr) {
        console.warn('[RvtWorker] Sheets extraction warning:', sheetErr);
    }
    try {
        const schedules = cachedEngine?.extractSchedules?.();
        if (schedules !== undefined) reportMetadata('schedules', normalizeWasmValue(schedules));
    } catch (schedErr) {
        console.warn('[RvtWorker] Schedules extraction warning:', schedErr);
    } finally {
        self.postMessage({ type: 'METADATA_COMPLETE' } as RvtWorkerMetadataComplete);
    }
}

async function ensureWasm(): Promise<void> {
    if (wasmInitialized) return;
    try {
        await initWasm({ module_or_path: '/rvt_wasm_bg.wasm' });
        wasmInitialized = true;
        return;
    } catch {
        // Fallback for custom asset origins
    }
    try {
        const wasmUrl = new URL('../../packages/rvt-wasm/rvt_wasm_bg.wasm', import.meta.url).href;
        await initWasm({ module_or_path: wasmUrl });
        wasmInitialized = true;
        return;
    } catch {
        // Fallback to default path resolution
    }
    await initWasm();
    wasmInitialized = true;
}

function computeNormals(vertices: Float32Array, indices?: Uint32Array): Float32Array {
    const normals = new Float32Array(vertices.length);
    if (indices && indices.length > 0) {
        for (let i = 0; i < indices.length; i += 3) {
            const vA = indices[i] * 3;
            const vB = indices[i + 1] * 3;
            const vC = indices[i + 2] * 3;

            const ax = vertices[vA], ay = vertices[vA + 1], az = vertices[vA + 2];
            const bx = vertices[vB], by = vertices[vB + 1], bz = vertices[vB + 2];
            const cx = vertices[vC], cy = vertices[vC + 1], cz = vertices[vC + 2];

            const cbx = cx - bx, cby = cy - by, cbz = cz - bz;
            const abx = ax - bx, aby = ay - by, abz = az - bz;

            const nx = cby * abz - cbz * aby;
            const ny = cbz * abx - cbx * abz;
            const nz = cbx * aby - cby * abx;

            normals[vA] += nx; normals[vA + 1] += ny; normals[vA + 2] += nz;
            normals[vB] += nx; normals[vB + 1] += ny; normals[vB + 2] += nz;
            normals[vC] += nx; normals[vC + 1] += ny; normals[vC + 2] += nz;
        }
    } else {
        for (let i = 0; i < vertices.length; i += 9) {
            const ax = vertices[i], ay = vertices[i + 1], az = vertices[i + 2];
            const bx = vertices[i + 3], by = vertices[i + 4], bz = vertices[i + 5];
            const cx = vertices[i + 6], cy = vertices[i + 7], cz = vertices[i + 8];

            const cbx = cx - bx, cby = cy - by, cbz = cz - bz;
            const abx = ax - bx, aby = ay - by, abz = az - bz;

            const nx = cby * abz - cbz * aby;
            const ny = cbz * abx - cbx * abz;
            const nz = cbx * aby - cby * abx;

            normals[i] = nx; normals[i + 1] = ny; normals[i + 2] = nz;
            normals[i + 3] = nx; normals[i + 4] = ny; normals[i + 5] = nz;
            normals[i + 6] = nx; normals[i + 7] = ny; normals[i + 8] = nz;
        }
    }

    for (let i = 0; i < normals.length; i += 3) {
        const x = normals[i], y = normals[i + 1], z = normals[i + 2];
        const len = Math.hypot(x, y, z);
        if (len > 0.00001) {
            normals[i] = x / len;
            normals[i + 1] = y / len;
            normals[i + 2] = z / len;
        } else {
            normals[i + 2] = 1;
        }
    }

    return normals;
}

self.onmessage = async (e: MessageEvent<RvtWorkerMessage>) => {
    const data = e.data;
    if (!data) return;

    if (data.type === 'CLEAR_CACHE') {
        clearEngineCache();
        return;
    }

    if (data.type === 'PREWARM') {
        try {
            await ensureWasm();
        } catch { }
        return;
    }

    if (data.type === 'INIT_ENGINE' && data.buffer) {
        try {
            await ensureWasm();
            clearEngineCache();
            cachedEngine = new RvtWasmEngine(new Uint8Array(data.buffer));
            (self as any).postMessage({ type: 'ENGINE_READY', requestId: data.requestId });
        } catch (err: any) {
            (self as any).postMessage({
                type: 'ENGINE_READY',
                requestId: data.requestId,
                error: err?.message || String(err)
            });
        }
        return;
    }

    if (data.type === 'GET_SHEET_LINEWORK') {
        const sheetId = Number(data.sheetId);
        if (!cachedEngine || !Number.isFinite(sheetId)) {
            (self as any).postMessage({
                type: 'SHEET_LINEWORK',
                sheetId,
                requestId: data.requestId,
                linework: null
            } as RvtWorkerSheetLinework);
            return;
        }
        try {
            const linework = normalizeWasmValue(cachedEngine.extractSheetLinework(sheetId));
            (self as any).postMessage({ type: 'SHEET_LINEWORK', sheetId, requestId: data.requestId, linework } as RvtWorkerSheetLinework);
        } catch (lwErr) {
            console.warn('[RvtWorker] Sheet linework warning:', lwErr);
            (self as any).postMessage({ type: 'SHEET_LINEWORK', sheetId, requestId: data.requestId, linework: null } as RvtWorkerSheetLinework);
        }
        return;
    }

    if (data.type !== 'PARSE' || !data.buffer) return;

    try {
        const buffer = data.buffer;
        const uint8 = new Uint8Array(buffer);

        self.postMessage({
            type: 'PROGRESS',
            msg: 'Initializing Revit WebAssembly engine...',
            pct: 20
        } as RvtWorkerProgress);

        await ensureWasm();

        self.postMessage({
            type: 'PROGRESS',
            msg: 'Indexing Revit records...',
            pct: -1
        } as RvtWorkerProgress);

        // Fast metadata extraction (< 20 ms)
        let metadata: any = null;
        try {
            metadata = normalizeWasmValue(quickSummary(uint8));
        } catch (mErr) {
            console.warn('[RvtWorker] Fast summary warning:', mErr);
        }
        if (!metadata) {
            try {
                metadata = normalizeWasmValue(fileMetadata(uint8));
            } catch { }
        }

        // Initialize and cache in-memory WebAssembly engine
        clearEngineCache();
        cachedEngine = new RvtWasmEngine(uint8);

        if (!metadata) {
            try {
                metadata = normalizeWasmValue(cachedEngine.extractMetadata());
            } catch { }
        }

        const reportMetadata = (section: RvtMetadataSection, metadata: unknown) => {
            if (section === 'demolishedIds' || section === 'designOptions') return;
            self.postMessage({ type: 'METADATA', section, data: normalizeWasmValue(metadata) } as RvtWorkerMetadata);
        };

        // Keep only metadata that is not emitted by the GLB metadata callback.
        let sceneGraph: any = null;
        let grids: any[] = [];

        try {
            sceneGraph = normalizeWasmValue(cachedEngine.extractSceneGraph());
        } catch (sgErr) {
            console.warn('[RvtWorker] SceneGraph extraction warning:', sgErr);
        }

        try {
            const rawGrids = normalizeWasmValue(cachedEngine.extractGrids());
            if (Array.isArray(rawGrids)) {
                grids = rawGrids;
            } else if (rawGrids && Array.isArray((rawGrids as any).grids)) {
                grids = (rawGrids as any).grids;
            }
        } catch (gErr) {
            console.warn('[RvtWorker] Grids extraction warning:', gErr);
        }
        self.postMessage({
            type: 'PROGRESS',
            msg: 'Generating Revit geometry...',
            pct: 50
        } as RvtWorkerProgress);

        // Attempt 1: Direct GLB WebAssembly conversion with live progress
        let glbBuffer: ArrayBuffer | null = null;
        let lastProgress = 50;
        try {
            const reportProgress = (stage: string, pct: number, details?: string) => {
                const stageMap: Record<string, string> = {
                    'partition-scan': details ? `Reading building elements (${details})...` : 'Reading building elements...',
                    'elem-table': 'Cataloging model components...',
                    'tessellation': 'Generating 3D surfaces...',
                    'b-rep': 'Computing geometric shapes...',
                    'glb-pack': 'Preparing 3D scene...'
                };
                const message = stageMap[stage] || (details ? `Processing model components (${details})...` : 'Processing model components...');
                const normalizedPct = Number.isFinite(pct) ? Math.min(100, Math.max(0, pct)) : 0;
                lastProgress = Math.max(lastProgress, Math.min(82, Math.round(50 + normalizedPct * 0.32)));
                self.postMessage({
                    type: 'PROGRESS',
                    msg: message,
                    pct: lastProgress
                } as RvtWorkerProgress);
            };
            const glbArrayBuffer = cachedEngine.decodeGlbArrayBufferWithProgress(
                'geometry',
                reportProgress,
                reportMetadata
            );
            if (glbArrayBuffer && glbArrayBuffer.byteLength > 0) {
                glbBuffer = glbArrayBuffer;
            }
        } catch (glbErr) {
            console.warn('[RvtWorker] Direct GLB decode fallback to columnar/elements:', glbErr);
        }

        // Decode columnar buffers only when GLB conversion is unavailable.
        let columnarData: any = null;
        if (!glbBuffer) {
            try { reportMetadata('categories', cachedEngine.extractCategories()); } catch { }
            try { reportMetadata('levels', cachedEngine.extractLevels()); } catch { }
            try { reportMetadata('phases', cachedEngine.extractPhases()); } catch { }
            try { reportMetadata('views', cachedEngine.extractViews()); } catch { }
            try {
                let hasRooms = false;
                let hasSpaces = false;
                let hasAreas = false;
                const spatial = normalizeWasmValue(cachedEngine.extractSpatialMetadata()) as any;
                if (spatial && typeof spatial === 'object') {
                    if (Array.isArray(spatial.rooms) && spatial.rooms.length > 0) {
                        reportMetadata('rooms', spatial.rooms);
                        hasRooms = true;
                    }
                    if (Array.isArray(spatial.spaces) && spatial.spaces.length > 0) {
                        reportMetadata('spaces', spatial.spaces);
                        hasSpaces = true;
                    }
                    if (Array.isArray(spatial.areas) && spatial.areas.length > 0) {
                        reportMetadata('areas', spatial.areas);
                        hasAreas = true;
                    }
                }
                if (!hasRooms) { try { reportMetadata('rooms', cachedEngine.extractRooms()); } catch { } }
                if (!hasSpaces) { try { reportMetadata('spaces', cachedEngine.extractSpaces()); } catch { } }
                if (!hasAreas) { try { reportMetadata('areas', cachedEngine.extractAreas()); } catch { } }
            } catch {
                try { reportMetadata('rooms', cachedEngine.extractRooms()); } catch { }
                try { reportMetadata('spaces', cachedEngine.extractSpaces()); } catch { }
                try { reportMetadata('areas', cachedEngine.extractAreas()); } catch { }
            }
            try { reportMetadata('annotations', cachedEngine.extractAnnotations()); } catch { }
            try { reportMetadata('symbols', cachedEngine.extractSymbols()); } catch { }
            try {
                columnarData = cachedEngine.decodeGeometryBuffers({ mode: 'geometry' });
            } catch {
                try {
                    columnarData = cachedEngine.decodeGeometryBuffers({});
                } catch { }
            }
        }

        // If columnar data or GLB is available, transfer buffers to main thread
        if (columnarData || glbBuffer) {
            const transferables: Transferable[] = [];
            if (glbBuffer) {
                transferables.push(glbBuffer);
            }
            if (columnarData) {
                if (columnarData.positions?.buffer instanceof ArrayBuffer) {
                    transferables.push(columnarData.positions.buffer);
                }
                if (columnarData.normals?.buffer instanceof ArrayBuffer) {
                    transferables.push(columnarData.normals.buffer);
                }
                if (columnarData.indices?.buffer instanceof ArrayBuffer) {
                    transferables.push(columnarData.indices.buffer);
                }
                if (columnarData.colors?.buffer instanceof ArrayBuffer) {
                    transferables.push(columnarData.colors.buffer);
                }
                if (Array.isArray(columnarData.chunks)) {
                    for (const chunk of columnarData.chunks) {
                        if (chunk.positions?.buffer instanceof ArrayBuffer) transferables.push(chunk.positions.buffer);
                        if (chunk.normals?.buffer instanceof ArrayBuffer) transferables.push(chunk.normals.buffer);
                        if (chunk.indices?.buffer instanceof ArrayBuffer) transferables.push(chunk.indices.buffer);
                    }
                }
            }

            (self as any).postMessage({
                type: 'SUCCESS',
                columnarData,
                rawElements: [],
                metadata,
                sceneGraph,
                grids,
                glb: glbBuffer
            } as RvtWorkerSuccess, transferables);
            extractDeferredSheets(reportMetadata);
            return;
        }

        // Fallback: Decode discrete element records from cached engine
        let rawElements: any[] = [];
        try {
            rawElements = cachedEngine.decodeElementsWithOptions({ mode: 'geometry' }) as any[];
        } catch {
            rawElements = cachedEngine.decodeElements() as any[];
        }
        if (!Array.isArray(rawElements) || rawElements.length === 0) {
            rawElements = cachedEngine.decodeElements() as any[];
        }

        const CHUNK_SIZE = 500;
        let chunkElements: any[] = [];
        let chunkTransferables: Transferable[] = [];

        if (Array.isArray(rawElements)) {
            const total = rawElements.length;
            let count = 0;
            let lastReportTime = performance.now();

            for (const el of rawElements) {
                count++;

                // Ensure family and type separation
                if (!el.family && el.parameters) {
                    el.family = el.parameters['Family'] || el.parameters['Family Name'];
                }
                if (!el.type && el.parameters) {
                    el.type = el.parameters['Type'] || el.parameters['Type Name'] || el.parameters['Family and Type'];
                }
                if ((!el.family || !el.type) && el.name && el.name.includes(':')) {
                    const parts = el.name.split(':').map((s: string) => s.trim());
                    if (parts.length >= 2) {
                        if (!el.family) el.family = parts[0];
                        if (!el.type) el.type = parts[1];
                    }
                }

                if (el.geometry?.vertices) {
                    if (!(el.geometry.vertices instanceof Float32Array)) {
                        el.geometry.vertices = new Float32Array(el.geometry.vertices);
                    }
                    if (el.geometry.indices && el.geometry.indices.length > 0) {
                        if (!(el.geometry.indices instanceof Uint32Array)) {
                            el.geometry.indices = new Uint32Array(el.geometry.indices);
                        }
                    }

                    // Compute smooth normals off the main thread
                    const normals = computeNormals(el.geometry.vertices, el.geometry.indices);
                    el.geometry.normals = normals;

                    chunkTransferables.push(el.geometry.vertices.buffer);
                    if (el.geometry.indices && el.geometry.indices.length > 0) {
                        chunkTransferables.push(el.geometry.indices.buffer);
                    }
                    chunkTransferables.push(normals.buffer);
                }

                chunkElements.push(el);

                if (chunkElements.length >= CHUNK_SIZE) {
                    (self as any).postMessage({
                        type: 'CHUNK',
                        elements: chunkElements,
                        count,
                        total
                    } as RvtWorkerChunk, chunkTransferables);
                    chunkElements = [];
                    chunkTransferables = [];
                }

                const now = performance.now();
                if (now - lastReportTime > 200 || count === total) {
                    lastReportTime = now;
                    const pct = Math.min(88, Math.round(70 + (count / Math.max(total, 1)) * 18));
                    self.postMessage({
                        type: 'PROGRESS',
                        msg: `Streaming building geometry (${count.toLocaleString()}/${total.toLocaleString()})...`,
                        pct
                    } as RvtWorkerProgress);
                }
            }

            if (chunkElements.length > 0) {
                (self as any).postMessage({
                    type: 'CHUNK',
                    elements: chunkElements,
                    count,
                    total
                } as RvtWorkerChunk, chunkTransferables);
                chunkElements = [];
                chunkTransferables = [];
            }
        }

        (self as any).postMessage({
            type: 'SUCCESS',
            rawElements: [],
            metadata,
            sceneGraph,
            grids
        } as RvtWorkerSuccess);
        extractDeferredSheets(reportMetadata);

    } catch (err: any) {
        (self as any).postMessage({
            type: 'ERROR',
            error: err?.message || String(err)
        } as RvtWorkerError);
    }
};
