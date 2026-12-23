import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import initWasm, { RvtWasmEngine, quickSummary, fileMetadata } from '../../packages/rvt-wasm/rvt_wasm.js';
import type {
    DocUserText,
    RoomTagMetadata,
    RvtAnnotation,
    RvtCachedMetadata,
    RvtPhase,
    RvtSheet,
    RvtSheetLinework,
    RvtMetadataSection,
    RvtSpatialElement,
    RvtSymbol,
    RvtView
} from '../../shared/Types';
import { eventBus } from '../../shared/EventBus';
import { normalizeWasmValue as normalizeWasmMetadata } from '../../shared/WasmUtils';

const FT_TO_M = 0.3048;

export interface ParsedRvtResult {
    rawElements: any[];
    columnarData?: any;
    metadata: any;
    sceneGraph?: any;
    categories?: any[];
    levels?: any[];
    grids?: any[];
    sheets?: RvtSheet[];
    phases?: RvtPhase[];
    views?: RvtView[];
    rooms?: RvtSpatialElement[];
    spaces?: RvtSpatialElement[];
    areas?: RvtSpatialElement[];
    annotations?: RvtAnnotation[];
    symbols?: RvtSymbol[];
    glb?: ArrayBuffer;
}

/**
 * Loads Autodesk Revit (.rvt) models directly in-browser using the Rust WebAssembly engine.
 */
export class RvtModelLoader {
    private wasmInitialized = false;
    private gltfLoader = new GLTFLoader();
    private gltfExporter = new GLTFExporter();
    private warmWorker: Worker | null = null;
    private isWorkerBusy = false;
    private mainThreadEngine: RvtWasmEngine | null = null;
    private activeWorker: Worker | null = null;
    private pendingLineworkRequests = new Map<string, (linework: RvtSheetLinework | null) => void>();

    constructor() {
        eventBus.on('PROJECT_UNLOADED', () => this.clearCache());
        eventBus.on('UI_NAVIGATE_HOME', () => this.clearCache());
    }

    /**
     * Clears in-memory WebAssembly model cache to reclaim memory.
     */
    public clearCache(): void {
        this.pendingLineworkRequests.forEach((resolve) => resolve(null));
        this.pendingLineworkRequests.clear();
        if (this.activeWorker) {
            try {
                this.activeWorker.postMessage({ type: 'CLEAR_CACHE' });
                this.activeWorker.terminate();
            } catch { }
            this.activeWorker = null;
        }
        if (this.warmWorker) {
            try {
                this.warmWorker.postMessage({ type: 'CLEAR_CACHE' });
            } catch { }
        }
        if (this.mainThreadEngine) {
            try {
                this.mainThreadEngine.clearCache();
                this.mainThreadEngine.free();
            } catch { }
            this.mainThreadEngine = null;
        }
    }

    public async ensureSheetEngine(rvtBuffer: ArrayBuffer): Promise<boolean> {
        if (this.activeWorker || this.mainThreadEngine) return true;
        if (!rvtBuffer || rvtBuffer.byteLength === 0) return false;
        return new Promise((resolve) => {
            try {
                const worker = new Worker(new URL('./rvt.worker.ts', import.meta.url), { type: 'module' });
                const requestId = `init_${Date.now()}_${Math.random().toString(36).slice(2)}`;
                worker.onmessage = (e: MessageEvent<any>) => {
                    const data = e.data;
                    if (!data) return;
                    if (data.type === 'ENGINE_READY' && data.requestId === requestId) {
                        if (data.error) {
                            try { worker.terminate(); } catch { }
                            resolve(false);
                        } else {
                            this.activeWorker = worker;
                            this.attachSheetWorkerListener(worker);
                            resolve(true);
                        }
                    }
                };
                worker.onerror = () => {
                    try { worker.terminate(); } catch { }
                    resolve(false);
                };
                const copy = rvtBuffer.slice(0);
                worker.postMessage({ type: 'INIT_ENGINE', buffer: copy, requestId }, [copy]);
            } catch {
                resolve(false);
            }
        });
    }

    public async getSheetLinework(sheetId: number): Promise<RvtSheetLinework | null> {
        if (this.activeWorker) {
            return new Promise((resolve) => {
                const requestId = `lw_${sheetId}_${Date.now()}_${Math.random().toString(36).slice(2)}`;
                this.pendingLineworkRequests.set(requestId, resolve);
                this.activeWorker!.postMessage({ type: 'GET_SHEET_LINEWORK', sheetId, requestId });
            });
        }
        if (this.mainThreadEngine && typeof (this.mainThreadEngine as any).extractSheetLinework === 'function') {
            try {
                return normalizeWasmMetadata((this.mainThreadEngine as any).extractSheetLinework(sheetId)) as RvtSheetLinework;
            } catch {
                return null;
            }
        }
        return null;
    }

    private attachSheetWorkerListener(worker: Worker): void {
        worker.onmessage = (e: MessageEvent<any>) => {
            const data = e.data;
            if (!data || data.type !== 'SHEET_LINEWORK') return;
            const resolve = data.requestId ? this.pendingLineworkRequests.get(data.requestId) : undefined;
            if (resolve && data.requestId) {
                this.pendingLineworkRequests.delete(data.requestId);
                resolve(data.linework ? normalizeWasmMetadata(data.linework) : null);
            }
        };
    }

    /**
     * Pre-warms the Revit web worker so the browser downloads and compiles the WebAssembly worker bundle.
     */
    public prewarm(): void {
        try {
            if (!this.warmWorker) {
                this.warmWorker = new Worker(new URL('./rvt.worker.ts', import.meta.url), { type: 'module' });
                this.warmWorker.postMessage({ type: 'PREWARM' });
            }
        } catch { }

        if (!this.wasmInitialized && typeof window !== 'undefined') {
            const schedule = (window as any).requestIdleCallback || ((cb: () => void) => setTimeout(cb, 1000));
            schedule(async () => {
                try {
                    await initWasm({ module_or_path: '/rvt_wasm_bg.wasm' });
                    this.wasmInitialized = true;
                } catch { }
            });
        }
    }

    /**
     * Checks if a given file name, URL, or buffer matches the Autodesk Revit (.rvt) format.
     */
    public isRvtFile(fileIdentifier: string, buffer: ArrayBuffer): boolean {
        const clean = fileIdentifier.split('?')[0].split('#')[0].toLowerCase();
        if (clean.endsWith('.rvt') || clean.includes('.rvt')) return true;

        if (buffer && buffer.byteLength >= 8) {
            const h = new Uint8Array(buffer, 0, 8);
            // Compound File Binary Format magic header: D0 CF 11 E0 A1 B1 1A E1
            const isCFBF = h[0] === 0xd0 && h[1] === 0xcf && h[2] === 0x11 && h[3] === 0xe0 &&
                   h[4] === 0xa1 && h[5] === 0xb1 && h[6] === 0x1a && h[7] === 0xe1;
            if (isCFBF) {
                // Inspect first 8KB of CFBF container for authentic Revit stream signatures
                const sampleLen = Math.min(buffer.byteLength, 8192);
                const bytes = new Uint8Array(buffer, 0, sampleLen);
                let asciiStr = '';
                for (let i = 0; i < sampleLen; i++) {
                    const b = bytes[i];
                    if (b >= 32 && b <= 126) asciiStr += String.fromCharCode(b);
                }
                if (asciiStr.includes('BasicFileInfo') || asciiStr.includes('RevitPreview') || asciiStr.includes('TransmissionData')) {
                    return true;
                }
            }
        }
        return false;
    }

    /**
     * Parses an RVT ArrayBuffer and produces a Three.js scene graph.
     */
    public async load(
        buffer: ArrayBuffer,
        onProgress?: (msg: string, pct: number) => void,
        onChunk?: (chunkMeshes: THREE.Mesh[], count: number, total: number, root?: THREE.Object3D) => void,
        onProcessedBuffer?: (buffer: ArrayBuffer) => void,
        onMetadata?: (section: RvtMetadataSection, data: unknown) => void,
        transferBufferToWorker = false
    ): Promise<{ model: THREE.Object3D, units: number, docStrings: DocUserText[], processedBuffer?: ArrayBuffer, exportGLB?: () => Promise<ArrayBuffer | undefined> }> {
        // 1. Fast-path: Check if input buffer is already a cached pre-processed GLB (0x46546C67 = 'glTF')
        const isAlreadyGLB = buffer.byteLength > 12 && new DataView(buffer).getUint32(0, true) === 0x46546C67;
        if (isAlreadyGLB) {
            if (onProgress) onProgress('Loading cached building geometry...', 70);
            return new Promise((resolve, reject) => {
                this.gltfLoader.parse(
                    buffer,
                    '',
                    (gltf) => {
                        try {
                            const root = gltf.scene;
                            const docStrings: DocUserText[] = root.userData?.docStrings || [];
                            if (!docStrings.some(d => d.key === 'Format')) {
                                docStrings.unshift({ key: 'Format', value: 'Revit (.rvt)' });
                            }
                            root.traverse((child: any) => {
                                if (child instanceof THREE.Mesh) {
                                    child.frustumCulled = true;
                                    if (child.material) {
                                        const mats = Array.isArray(child.material) ? child.material : [child.material];
                                        mats.forEach((m: THREE.Material) => {
                                            m.side = THREE.DoubleSide;
                                        });
                                    }
                                }
                            });
                            this.stripRawLevelExtentMeshes(root);
                            if (Array.isArray(root.userData?.annotations) && !root.getObjectByName('RVT_Model_Lines')) {
                                const linesGroup = this.buildModelLines(root.userData.annotations);
                                if (linesGroup) root.add(linesGroup);
                            }
                            this.enrichMetadata(root, root.userData?.categories, root.userData?.sceneGraph, root.userData?.storeys);
                            if (root.userData?.grids && Array.isArray(root.userData.grids) && root.userData.grids.length > 0) {
                                const gridGroup = this.buildStructuralGrids(root.userData.grids);
                                if (gridGroup) {
                                    root.add(gridGroup);
                                }
                            }
                            root.userData.format = 'rvt';
                            // Reorient glTF Y-up to Prevue AEC standard Z-up (+90 deg on X)
                            root.rotation.x = Math.PI / 2;
                            root.updateMatrixWorld(true);
                            resolve({
                                model: root,
                                units: root.userData?.units ?? 4,
                                docStrings,
                                processedBuffer: buffer
                            });
                        } catch (parseErr) {
                            console.error('[RvtModelLoader] Error processing cached GLB scene:', parseErr);
                            reject(parseErr);
                        }
                    },
                    (loadErr) => reject(loadErr)
                );
            });
        }

        const root = new THREE.Group();
        root.name = 'RVT_Model';
        let metadataTarget: THREE.Object3D = root;
        // Reorient glTF Y-up to Prevue AEC standard Z-up (+90 deg on X)
        root.rotation.x = Math.PI / 2;
        root.userData.format = 'rvt';
        root.updateMatrixWorld(true);

        // Authentic materials from Revit file (NO BLUE)
        const materialCache = new Map<string, THREE.MeshStandardMaterial>();

        const resolveMaterial = (_cat: string, _materialName?: string, color?: [number, number, number, number]): THREE.MeshStandardMaterial => {
            if (color && color.length >= 3) {
                const [r, g, b] = color;
                const a = color.length > 3 ? color[3] : 1.0;
                const col = new THREE.Color(r, g, b);
                const cacheKey = `rvt_col_${col.getHexString()}_${a}`;
                if (!materialCache.has(cacheKey)) {
                    materialCache.set(cacheKey, new THREE.MeshStandardMaterial({
                        color: col,
                        roughness: 0.65,
                        metalness: 0.1,
                        opacity: a,
                        transparent: a < 0.99,
                        side: THREE.DoubleSide
                    }));
                }
                return materialCache.get(cacheKey)!;
            }

            const defaultKey = 'rvt_mat_default';
            if (!materialCache.has(defaultKey)) {
                materialCache.set(defaultKey, new THREE.MeshStandardMaterial({
                    color: 0xd8d6d0,
                    roughness: 0.75,
                    metalness: 0.05,
                    side: THREE.DoubleSide
                }));
            }
            return materialCache.get(defaultKey)!;
        };

        const handleChunk = (elements: any[], count: number, total: number) => {
            const chunkMeshes: THREE.Mesh[] = [];
            for (const el of elements) {
                const mesh = this.buildMeshFromElement(el, resolveMaterial);
                if (mesh) {
                    root.add(mesh);
                    chunkMeshes.push(mesh);
                }
            }
            if (chunkMeshes.length > 0 && onChunk) {
                onChunk(chunkMeshes, count, total, root);
            }
        };
        const handleMetadata = (section: RvtMetadataSection, data: unknown) => {
            onMetadata?.(section, data);
            if (section === 'sheets' && Array.isArray(data)) {
                metadataTarget.userData.sheets = data;
                eventBus.emit('PROJECT_METADATA_UPDATED', { model: metadataTarget, section });
            }
        };

        // Offload heavy WebAssembly parsing and B-Rep decoding to Web Worker
        let parsed: ParsedRvtResult;
        const inputByteLength = buffer.byteLength;
        // Keep a fallback copy only for files that can be parsed on the main thread.
        const mainThreadFallbackBuffer = transferBufferToWorker && inputByteLength <= 15 * 1024 * 1024
            ? buffer.slice(0)
            : buffer;
        try {
            parsed = await this.parseWithWorker(
                buffer,
                onProgress,
                handleChunk,
                onProcessedBuffer,
                handleMetadata,
                transferBufferToWorker
            );
        } catch (wErr: any) {
            console.warn('[RvtModelLoader] Web Worker parse failed. Checking main thread fallback:', wErr);
            if (inputByteLength > 15 * 1024 * 1024) {
                throw new Error(
                    `Revit WebAssembly worker failed: ${wErr?.message || 'Out of memory or complex B-Rep geometry'}. Model is too complex to process on the main thread.`
                );
            }
            parsed = await this.parseOnMainThread(mainThreadFallbackBuffer, onProgress);
        }

        const { metadata, glb, grids, columnarData } = parsed;

        if (glb) {
            if (onProgress) onProgress('Loading authentic building geometry...', 85);
            return new Promise((resolve, reject) => {
                this.gltfLoader.parse(
                    glb,
                    '',
                    (gltf) => {
                        try {
                            const gltfRoot = gltf.scene;
                            metadataTarget = gltfRoot;
                            gltfRoot.name = 'RVT_Model';
                            // Reorient glTF Y-up to Prevue AEC standard Z-up (+90 deg on X)
                            gltfRoot.rotation.x = Math.PI / 2;
                            gltfRoot.updateMatrixWorld(true);

                            const docStrings: DocUserText[] = [
                                { key: 'Format', value: 'Revit (.rvt)' }
                            ];
                            if (metadata) {
                                if (metadata.format) docStrings.push({ key: 'RevitFormat', value: metadata.format });
                                if (metadata.build) docStrings.push({ key: 'RevitBuild', value: metadata.build });
                                if (metadata.preview_image) gltfRoot.userData.previewImage = metadata.preview_image;
                            }

                            if (parsed.sceneGraph) {
                                gltfRoot.userData.sceneGraph = parsed.sceneGraph;
                            }
                            if (parsed.categories) {
                                gltfRoot.userData.categories = parsed.categories;
                            }
                            if (parsed.levels) {
                                gltfRoot.userData.levels = parsed.levels;
                            }
                            if (parsed.sheets) {
                                gltfRoot.userData.sheets = parsed.sheets;
                            }
                            this.applyRvtMetadata(gltfRoot, parsed);
                            if (grids && grids.length > 0) {
                                gltfRoot.userData.grids = grids;
                                gltfRoot.userData.structuralGrids = grids;
                                const gridGroup = this.buildStructuralGrids(grids);
                                if (gridGroup) gltfRoot.add(gridGroup);
                            }

                            gltfRoot.traverse((child: any) => {
                                if (child instanceof THREE.Mesh) {
                                    child.frustumCulled = true;
                                    if (child.material) {
                                        const mats = Array.isArray(child.material) ? child.material : [child.material];
                                        mats.forEach((m: THREE.Material) => {
                                            m.side = THREE.DoubleSide;
                                        });
                                    }
                                }
                            });

                            this.stripRawLevelExtentMeshes(gltfRoot);
                            gltfRoot.updateMatrixWorld(true);

                            resolve({
                                model: gltfRoot,
                                units: 4,
                                docStrings,
                                processedBuffer: glb
                            });
                        } catch (finalizeErr) {
                            console.error('[RvtModelLoader] Error finalizing Revit GLB scene:', finalizeErr);
                            reject(finalizeErr);
                        }
                    },
                    (loadErr) => reject(loadErr)
                );
            });
        }

        if (columnarData) {
            const columnarMeshes = this.buildMeshesFromColumnarData(columnarData, resolveMaterial);
            for (const mesh of columnarMeshes) {
                root.add(mesh);
            }
            if (columnarMeshes.length > 0 && onChunk) {
                onChunk(columnarMeshes, columnarMeshes.length, columnarMeshes.length, root);
            }
        } else {
            const fallbackMeshes: THREE.Mesh[] = [];
            for (const el of parsed.rawElements) {
                const mesh = this.buildMeshFromElement(el, resolveMaterial);
                if (mesh) {
                    root.add(mesh);
                    fallbackMeshes.push(mesh);
                }
            }
            if (fallbackMeshes.length > 0 && onChunk) {
                onChunk(fallbackMeshes, parsed.rawElements.length, parsed.rawElements.length, root);
            }
        }

        if (grids && grids.length > 0) {
            root.userData.grids = grids;
            root.userData.structuralGrids = grids;
            const gridGroup = this.buildStructuralGrids(grids);
            if (gridGroup) root.add(gridGroup);
        }

        const docStrings: DocUserText[] = [
            { key: 'Format', value: 'Revit (.rvt)' }
        ];
        if (metadata) {
            if (metadata.format) docStrings.push({ key: 'RevitFormat', value: metadata.format });
            if (metadata.build) docStrings.push({ key: 'RevitBuild', value: metadata.build });
            if (metadata.preview_image) root.userData.previewImage = metadata.preview_image;
        }
        root.userData.elementCount = root.children.length;

        if (parsed.sceneGraph) {
            root.userData.sceneGraph = parsed.sceneGraph;
        }
        if (parsed.categories) {
            root.userData.categories = parsed.categories;
        }
        if (parsed.levels) {
            root.userData.levels = parsed.levels;
        }
        if (parsed.sheets) {
            root.userData.sheets = parsed.sheets;
        }
        this.applyRvtMetadata(root, parsed);
        this.stripRawLevelExtentMeshes(root);

        root.updateMatrixWorld(true);

        // Export to binary GLB for background IndexedDB caching
        const exportGLB = async (): Promise<ArrayBuffer | undefined> => {
            try {
                const clone = root.clone(true);
                clone.rotation.x = 0;
                clone.traverse((child: any) => {
                    child.visible = true;
                });
                clone.updateMatrixWorld(true);
                clone.userData.units = 4;
                clone.userData.docStrings = docStrings;
                if (root.userData.storeys) clone.userData.storeys = root.userData.storeys;
                if (root.userData.categories) clone.userData.categories = root.userData.categories;
                if (root.userData.sceneGraph) clone.userData.sceneGraph = root.userData.sceneGraph;
                if (root.userData.grids) clone.userData.grids = root.userData.grids;
                if (root.userData.families) clone.userData.families = root.userData.families;
                if (root.userData.phases) clone.userData.phases = root.userData.phases;
                if (root.userData.views) clone.userData.views = root.userData.views;
                if (root.userData.rooms) clone.userData.rooms = root.userData.rooms;
                if (root.userData.spaces) clone.userData.spaces = root.userData.spaces;
                if (root.userData.areas) clone.userData.areas = root.userData.areas;
                if (root.userData.annotations) clone.userData.annotations = root.userData.annotations;
                if (root.userData.symbols) clone.userData.symbols = root.userData.symbols;
                if (root.userData.schedules) clone.userData.schedules = root.userData.schedules;
                if (root.userData.embeddedRooms) clone.userData.embeddedRooms = root.userData.embeddedRooms;
                return await new Promise<ArrayBuffer>((resolve) => {
                    this.gltfExporter.parse(
                        clone,
                        (glb) => resolve(glb as ArrayBuffer),
                        () => resolve(undefined as any),
                        { binary: true, onlyVisible: false }
                    );
                });
            } catch {
                return undefined;
            }
        };

        return {
            model: root,
            units: 4, // Revit models are parsed in meters
            docStrings,
            exportGLB
        };
    }

    private buildMeshFromElement(
        el: any,
        resolveMaterial: (cat: string, materialName?: string, color?: [number, number, number, number]) => THREE.MeshStandardMaterial
    ): THREE.Mesh | null {
        if (!el.geometry?.vertices || el.geometry.vertices.length === 0) return null;

        const geom = new THREE.BufferGeometry();
        const pos = el.geometry.vertices instanceof Float32Array 
            ? el.geometry.vertices 
            : new Float32Array(el.geometry.vertices);
        geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        if (el.geometry.indices && el.geometry.indices.length > 0) {
            const idx = el.geometry.indices instanceof Uint32Array 
                ? el.geometry.indices 
                : new Uint32Array(el.geometry.indices);
            geom.setIndex(new THREE.BufferAttribute(idx, 1));
        }
        if (el.geometry.normals && el.geometry.normals.length > 0) {
            const norm = el.geometry.normals instanceof Float32Array
                ? el.geometry.normals
                : new Float32Array(el.geometry.normals);
            geom.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
        } else {
            geom.computeVertexNormals();
        }

        // Direct WebAssembly precomputed bounding box and sphere (bypasses JS vertex scanning)
        if (el.bounding_box?.min && el.bounding_box?.max) {
            const bMin = el.bounding_box.min;
            const bMax = el.bounding_box.max;
            geom.boundingBox = new THREE.Box3(
                new THREE.Vector3(bMin.x, bMin.y, bMin.z),
                new THREE.Vector3(bMax.x, bMax.y, bMax.z)
            );
            const center = new THREE.Vector3(
                (bMin.x + bMax.x) * 0.5,
                (bMin.y + bMax.y) * 0.5,
                (bMin.z + bMax.z) * 0.5
            );
            const radius = geom.boundingBox.min.distanceTo(geom.boundingBox.max) * 0.5;
            geom.boundingSphere = new THREE.Sphere(center, radius);
        }

        const mat = resolveMaterial(el.category, el.material, el.color);
        const mesh = new THREE.Mesh(geom, mat);
        mesh.matrixAutoUpdate = false;
        mesh.name = el.name || `${el.category}_${el.id}`;
        mesh.userData.id = el.id;
        mesh.userData.category = el.category;
        mesh.userData.rvtStream = el.stream_name;
        if (el.parameters) {
            mesh.userData.parameters = el.parameters;
        }
        if (el.storey) {
            mesh.userData.storey = el.storey;
        }

        // Family and Type Separation
        let family = el.family || el.familyName || el.family_name;
        if (!family && el.parameters) {
            family = el.parameters['Family'] || el.parameters['Family Name'];
        }
        let typeName = el.type || el.typeName || el.type_name;
        if (!typeName && el.parameters) {
            typeName = el.parameters['Type'] || el.parameters['Type Name'] || el.parameters['Family and Type'];
        }
        if ((!family || !typeName) && el.name && el.name.includes(':')) {
            const parts = el.name.split(':').map((s: string) => s.trim());
            if (parts.length >= 2) {
                if (!family) family = parts[0];
                if (!typeName) typeName = parts[1];
            }
        }
        if (!family) family = el.category || 'Standard';
        if (!typeName) typeName = el.name || family;

        mesh.userData.family = family;
        mesh.userData.type = typeName;
        mesh.userData.familyName = family;
        mesh.userData.typeName = typeName;
        return mesh;
    }

    private buildMeshesFromColumnarData(
        columnarData: any,
        resolveMaterial: (cat: string, materialName?: string, color?: [number, number, number, number]) => THREE.MeshStandardMaterial
    ): THREE.Mesh[] {
        const meshes: THREE.Mesh[] = [];
        if (!columnarData) return meshes;

        const chunks = Array.isArray(columnarData)
            ? columnarData
            : (Array.isArray(columnarData.chunks) ? columnarData.chunks : null);

        if (chunks && chunks.length > 0) {
            for (const chunk of chunks) {
                const chunkMeshes = this.buildMeshesFromColumnarData(chunk, resolveMaterial);
                for (const m of chunkMeshes) meshes.push(m);
            }
            return meshes;
        }

        const positions = columnarData.positions || columnarData.vertices;
        if (!positions || positions.length === 0) return meshes;

        const posArray = positions instanceof Float32Array ? positions : new Float32Array(positions);
        const normArray = columnarData.normals
            ? (columnarData.normals instanceof Float32Array ? columnarData.normals : new Float32Array(columnarData.normals))
            : null;
        const idxArray = columnarData.indices
            ? (columnarData.indices instanceof Uint32Array ? columnarData.indices : new Uint32Array(columnarData.indices))
            : null;

        const elements = Array.isArray(columnarData.elements) ? columnarData.elements : [];

        if (elements.length > 0) {
            for (const el of elements) {
                const geom = new THREE.BufferGeometry();
                const startV = el.start_vertex ?? el.startVertex ?? el.vertexOffset ?? 0;
                const countV = el.vertex_count ?? el.vertexCount ?? el.vertexLength ?? 0;

                const startI = el.start_index ?? el.startIndex ?? el.indexOffset;
                const countI = el.index_count ?? el.indexCount ?? el.indexLength;

                if (idxArray && startI !== undefined && countI && countI > 0) {
                    const subIdx = idxArray.subarray(startI, startI + countI);
                    geom.setAttribute('position', new THREE.BufferAttribute(posArray, 3));
                    if (normArray) {
                        geom.setAttribute('normal', new THREE.BufferAttribute(normArray, 3));
                    }
                    geom.setIndex(new THREE.BufferAttribute(subIdx, 1));
                } else if (countV > 0) {
                    const subPos = posArray.subarray(startV * 3, (startV + countV) * 3);
                    geom.setAttribute('position', new THREE.BufferAttribute(subPos, 3));
                    if (normArray) {
                        const subNorm = normArray.subarray(startV * 3, (startV + countV) * 3);
                        geom.setAttribute('normal', new THREE.BufferAttribute(subNorm, 3));
                    }
                } else {
                    continue;
                }

                if (!geom.getAttribute('normal')) {
                    geom.computeVertexNormals();
                }

                if (el.bounding_box?.min && el.bounding_box?.max) {
                    const bMin = el.bounding_box.min;
                    const bMax = el.bounding_box.max;
                    geom.boundingBox = new THREE.Box3(
                        new THREE.Vector3(bMin.x, bMin.y, bMin.z),
                        new THREE.Vector3(bMax.x, bMax.y, bMax.z)
                    );
                    const center = new THREE.Vector3(
                        (bMin.x + bMax.x) * 0.5,
                        (bMin.y + bMax.y) * 0.5,
                        (bMin.z + bMax.z) * 0.5
                    );
                    const radius = geom.boundingBox.min.distanceTo(geom.boundingBox.max) * 0.5;
                    geom.boundingSphere = new THREE.Sphere(center, radius);
                }

                const mat = resolveMaterial(el.category, el.material, el.color);
                const mesh = new THREE.Mesh(geom, mat);
                mesh.matrixAutoUpdate = false;
                mesh.name = el.name || `${el.category || 'Element'}_${el.id}`;
                mesh.userData.id = el.id;
                mesh.userData.category = el.category;
                mesh.userData.storey = el.storey;
                mesh.userData.parameters = el.parameters;

                // Family & Type Separation
                let family = el.family || el.familyName || el.family_name;
                if (!family && el.parameters) {
                    family = el.parameters['Family'] || el.parameters['Family Name'];
                }
                let typeName = el.type || el.typeName || el.type_name;
                if (!typeName && el.parameters) {
                    typeName = el.parameters['Type'] || el.parameters['Type Name'] || el.parameters['Family and Type'];
                }
                if ((!family || !typeName) && el.name && el.name.includes(':')) {
                    const parts = el.name.split(':').map((s: string) => s.trim());
                    if (parts.length >= 2) {
                        if (!family) family = parts[0];
                        if (!typeName) typeName = parts[1];
                    }
                }
                if (!family) family = el.category || 'Standard';
                if (!typeName) typeName = el.name || family;

                mesh.userData.family = family;
                mesh.userData.type = typeName;
                mesh.userData.familyName = family;
                mesh.userData.typeName = typeName;

                meshes.push(mesh);
            }
        } else {
            const geom = new THREE.BufferGeometry();
            geom.setAttribute('position', new THREE.BufferAttribute(posArray, 3));
            if (normArray) {
                geom.setAttribute('normal', new THREE.BufferAttribute(normArray, 3));
            } else {
                geom.computeVertexNormals();
            }
            if (idxArray && idxArray.length > 0) {
                geom.setIndex(new THREE.BufferAttribute(idxArray, 1));
            }
            const mat = resolveMaterial('General');
            const mesh = new THREE.Mesh(geom, mat);
            mesh.matrixAutoUpdate = false;
            mesh.name = 'RVT_Columnar_Mesh';
            meshes.push(mesh);
        }

        return meshes;
    }

    private buildStructuralGrids(grids: any[]): THREE.Group | null {
        if (!Array.isArray(grids) || grids.length === 0) return null;

        const gridGroup = new THREE.Group();
        gridGroup.name = 'Structural_Grids';
        gridGroup.userData = { isGridGroup: true, format: 'rvt' };

        for (const grid of grids) {
            let x1 = 0, y1 = 0, z1 = 0;
            let x2 = 0, y2 = 0, z2 = 0;

            const start = grid.start || grid.start_point || grid.startPoint || grid.p1;
            const end = grid.end || grid.end_point || grid.endPoint || grid.p2;
            if (!start || !end) continue;

            if (Array.isArray(start) && start.length >= 2) {
                x1 = Number(start[0]) || 0;
                y1 = Number(start[1]) || 0;
                z1 = start.length >= 3 ? (Number(start[2]) || 0) : 0;
            } else if (start && typeof start === 'object') {
                x1 = Number(start.x) || 0;
                y1 = Number(start.y) || 0;
                z1 = Number(start.z) || 0;
            }

            if (Array.isArray(end) && end.length >= 2) {
                x2 = Number(end[0]) || 0;
                y2 = Number(end[1]) || 0;
                z2 = end.length >= 3 ? (Number(end[2]) || 0) : 0;
            } else if (end && typeof end === 'object') {
                x2 = Number(end.x) || 0;
                y2 = Number(end.y) || 0;
                z2 = Number(end.z) || 0;
            }

            const spanSq = (x2 - x1) * (x2 - x1) + (y2 - y1) * (y2 - y1) + (z2 - z1) * (z2 - z1);
            if (spanSq < 1e-6) continue;

            const name = String(grid.name || grid.label || grid.Name || grid.id || '').trim();

            const geom = new THREE.BufferGeometry().setFromPoints([
                new THREE.Vector3(x1, y1, z1),
                new THREE.Vector3(x2, y2, z2)
            ]);

            const lineMat = new THREE.LineBasicMaterial({
                color: 0x71717a,
                transparent: true,
                opacity: 0.85,
                depthTest: true
            });

            const line = new THREE.Line(geom, lineMat);
            line.name = name ? `Grid_${name}` : 'Grid_Line';
            line.userData = {
                isGridLine: true,
                gridName: name,
                start: [x1, y1, z1],
                end: [x2, y2, z2]
            };
            gridGroup.add(line);

            // Ring bubble at end
            const radius = 0.4;
            const ringGeom = new THREE.RingGeometry(radius * 0.75, radius, 24);
            const ringMat = new THREE.MeshBasicMaterial({
                color: 0x52525b,
                side: THREE.DoubleSide
            });
            const bubble = new THREE.Mesh(ringGeom, ringMat);
            bubble.position.set(x2, y2, z2);
            bubble.name = `GridBubble_${name}`;
            bubble.userData = { isGridBubble: true, gridName: name };
            gridGroup.add(bubble);
        }

        return gridGroup.children.length > 0 ? gridGroup : null;
    }

    /**
     * Removes raw Revit GLB "Levels" extent meshes so Prevue renders a single
     * unified level datum frame via Level3DManager instead of blue per-level boxes.
     */
    private stripRawLevelExtentMeshes(root: THREE.Object3D): void {
        const toRemove: THREE.Object3D[] = [];
        root.traverse((child: any) => {
            if (child === root) return;
            const isRenderable = Boolean(
                child.isMesh ||
                child.isLine ||
                child.isLineSegments ||
                child.isLineLoop
            );
            if (!isRenderable) return;
            const cat = String(child.userData?.category || child.userData?.layer || '').trim().toLowerCase();
            const matName = String(child.material?.name || '').trim().toLowerCase();
            if (cat === 'levels' || matName === 'levels') {
                toRemove.push(child);
            }
        });
        for (const obj of toRemove) {
            if (obj.parent) obj.parent.remove(obj);
            if ((obj as any).geometry) (obj as any).geometry.dispose();
            const mat = (obj as any).material;
            if (Array.isArray(mat)) {
                mat.forEach((m: THREE.Material) => m?.dispose?.());
            } else if (mat) {
                mat.dispose?.();
            }
        }
    }

    private buildModelLines(annotations: RvtAnnotation[]): THREE.Group | null {
        const allowedKinds = new Set(['ModelLine', 'BoundaryLine', 'SeparationLine', 'FilledRegion']);
        const modelLines = annotations.filter((a) => {
            if (!a || !allowedKinds.has(a.kind)) return false;
            const hasPolys = Array.isArray(a.polylines_ft) && a.polylines_ft.length > 0;
            const hasLoops = Array.isArray(a.loops_ft) && a.loops_ft.length > 0;
            return hasPolys || hasLoops;
        });
        if (modelLines.length === 0) return null;

        const group = new THREE.Group();
        group.name = 'RVT_Model_Lines';
        group.userData = { isModelLinesGroup: true, format: 'rvt', category: 'Model lines', skipSilhouette: true };

        const byBucket = new Map<string, { category: string; color: number; positions: number[] }>();
        for (const ann of modelLines) {
            const category = ann.category || 'Model lines';
            let hex = 0x52525b;
            if (Array.isArray(ann.color_rgb) && ann.color_rgb.length >= 3) {
                const [r, g, b] = ann.color_rgb;
                hex = ((r & 0xff) << 16) | ((g & 0xff) << 8) | (b & 0xff);
            } else if (ann.kind === 'SeparationLine') {
                hex = 0x22c55e;
            }
            const key = `${category}::${hex}`;
            let bucket = byBucket.get(key);
            if (!bucket) {
                bucket = { category, color: hex, positions: [] };
                byBucket.set(key, bucket);
            }
            for (const poly of ann.polylines_ft || []) {
                for (let i = 0; i + 1 < poly.length; i++) {
                    const a = poly[i];
                    const b = poly[i + 1];
                    if (!a || !b || a.length < 3 || b.length < 3) continue;
                    bucket.positions.push(
                        a[0] * FT_TO_M, a[2] * FT_TO_M, -a[1] * FT_TO_M,
                        b[0] * FT_TO_M, b[2] * FT_TO_M, -b[1] * FT_TO_M
                    );
                }
            }
            for (const loop of ann.loops_ft || []) {
                if (loop.length < 2) continue;
                for (let i = 0; i < loop.length; i++) {
                    const a = loop[i];
                    const b = loop[(i + 1) % loop.length];
                    if (!a || !b || a.length < 3 || b.length < 3) continue;
                    bucket.positions.push(
                        a[0] * FT_TO_M, a[2] * FT_TO_M, -a[1] * FT_TO_M,
                        b[0] * FT_TO_M, b[2] * FT_TO_M, -b[1] * FT_TO_M
                    );
                }
            }

            if (ann.kind === 'FilledRegion' && Array.isArray(ann.loops_ft) && ann.loops_ft.length > 0) {
                const allPts: Array<[number, number, number]> = [];
                const contour: THREE.Vector2[] = [];
                const holes: THREE.Vector2[][] = [];
                ann.loops_ft.forEach((loop, li) => {
                    if (!Array.isArray(loop) || loop.length < 3) return;
                    const vecs: THREE.Vector2[] = [];
                    for (const p of loop) {
                        if (!p || p.length < 3) continue;
                        allPts.push(p);
                        vecs.push(new THREE.Vector2(p[0], p[1]));
                    }
                    if (vecs.length < 3) return;
                    if (li === 0) contour.push(...vecs);
                    else holes.push(vecs);
                });
                if (contour.length >= 3) {
                    const faces = THREE.ShapeUtils.triangulateShape(contour, holes);
                    if (faces.length > 0) {
                        const triPos: number[] = [];
                        for (const [ia, ib, ic] of faces) {
                            const pa = allPts[ia];
                            const pb = allPts[ib];
                            const pc = allPts[ic];
                            if (!pa || !pb || !pc) continue;
                            triPos.push(
                                pa[0] * FT_TO_M, pa[2] * FT_TO_M, -pa[1] * FT_TO_M,
                                pb[0] * FT_TO_M, pb[2] * FT_TO_M, -pb[1] * FT_TO_M,
                                pc[0] * FT_TO_M, pc[2] * FT_TO_M, -pc[1] * FT_TO_M
                            );
                        }
                        if (triPos.length >= 9) {
                            const hasBrightColor =
                                Array.isArray(ann.color_rgb) &&
                                ann.color_rgb.length >= 3 &&
                                (ann.color_rgb[0] + ann.color_rgb[1] + ann.color_rgb[2]) >= 45;
                            const fillHex = hasBrightColor ? hex : 0x84a98c;
                            const fGeom = new THREE.BufferGeometry();
                            fGeom.setAttribute('position', new THREE.Float32BufferAttribute(triPos, 3));
                            fGeom.computeVertexNormals();
                            const fMat = new THREE.MeshStandardMaterial({
                                color: fillHex,
                                roughness: 0.85,
                                metalness: 0.05,
                                side: THREE.DoubleSide,
                                transparent: true,
                                opacity: 0.85,
                                polygonOffset: true,
                                polygonOffsetFactor: 1,
                                polygonOffsetUnits: 1
                            });
                            const fMesh = new THREE.Mesh(fGeom, fMat);
                            fMesh.name = `${category.replace(/\s+/g, '_')}_Fill`;
                            fMesh.userData = { isFilledRegion: true, category, layerName: category, skipSilhouette: true };
                            group.add(fMesh);
                        }
                    }
                }
            }
        }

        for (const { category, color, positions } of byBucket.values()) {
            if (positions.length < 6) continue;
            const geom = new THREE.BufferGeometry();
            geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
            const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.9 });
            const segs = new THREE.LineSegments(geom, mat);
            segs.name = category.replace(/\s+/g, '_');
            segs.userData = { isModelLine: true, category, layerName: category, isAnnotation: category !== 'Model lines', skipSilhouette: true };
            group.add(segs);
        }
        return group.children.length > 0 ? group : null;
    }

    /**
     * Attaches extracted Revit metadata (phases, views, spatial zones, annotations, symbols)
     * onto the model root and enriches child meshes.
     */
    public applyRvtMetadata(
        root: THREE.Object3D,
        meta?: RvtCachedMetadata | null,
        rebuildDerivedMetadata = true
    ): void {
        if (!root || !meta) return;
        if (Array.isArray(meta.phases)) root.userData.phases = meta.phases;
        if (Array.isArray(meta.views)) root.userData.views = meta.views;
        if (Array.isArray(meta.rooms)) root.userData.rooms = meta.rooms;
        if (Array.isArray(meta.spaces)) root.userData.spaces = meta.spaces;
        if (Array.isArray(meta.areas)) root.userData.areas = meta.areas;
        if (Array.isArray(meta.annotations)) root.userData.annotations = meta.annotations;
        if (Array.isArray(meta.symbols)) root.userData.symbols = meta.symbols;

        const phaseMap = new Map<number, string>();
        for (const p of (root.userData.phases as RvtPhase[] | undefined) || []) {
            if (typeof p?.id === 'number' && p?.name) phaseMap.set(p.id, p.name);
        }
        const symbolMap = new Map<number, RvtSymbol>();
        for (const s of (root.userData.symbols as RvtSymbol[] | undefined) || []) {
            if (typeof s?.id === 'number') symbolMap.set(s.id, s);
        }
        const annotationMap = new Map<number, RvtAnnotation>();
        for (const a of (root.userData.annotations as RvtAnnotation[] | undefined) || []) {
            if (typeof a?.id === 'number') annotationMap.set(a.id, a);
        }

        const existingSpatialIds = new Set<number>();
        root.traverse((child: any) => {
            if (!(child instanceof THREE.Mesh)) return;
            const ud = child.userData || {};
            const elId = typeof ud.elementId === 'number' ? ud.elementId : (typeof ud.id === 'number' ? ud.id : undefined);

            if (ud.spatialKind || String(ud.category || '').toLowerCase() === 'rooms' || String(ud.category || '').toLowerCase() === 'spaces' || String(ud.category || '').toLowerCase() === 'areas') {
                if (elId !== undefined) existingSpatialIds.add(elId);
            }
            if (!ud.phaseCreated && typeof ud.phaseCreatedId === 'number' && phaseMap.has(ud.phaseCreatedId)) {
                ud.phaseCreated = phaseMap.get(ud.phaseCreatedId);
            }
            if (typeof ud.symbolId === 'number' && symbolMap.has(ud.symbolId)) {
                const sym = symbolMap.get(ud.symbolId)!;
                if (sym.family_name && (!ud.familyName || ud.familyName === 'Standard' || ud.familyName === ud.category)) {
                    ud.familyName = sym.family_name;
                    ud.family = sym.family_name;
                }
                if (typeof sym.family_id === 'number' && ud.familyId === undefined) {
                    ud.familyId = sym.family_id;
                }
                if (!ud.symbolName && sym.name) ud.symbolName = sym.name;
                if (!ud.typeName && sym.name) ud.typeName = sym.name;
                if (!ud.type && sym.name) ud.type = sym.name;
                if (sym.is_annotation && ud.isAnnotation === undefined) ud.isAnnotation = true;
            }
            if (elId !== undefined && annotationMap.has(elId)) {
                const ann = annotationMap.get(elId)!;
                if (!ud.annotationKind && ann.kind) ud.annotationKind = ann.kind;
                if (!ud.text && ann.text) ud.text = ann.text;
                if (!ud.curveKind && ann.curve_kind) ud.curveKind = ann.curve_kind;
                if (!ud.fillPattern && ann.fill_pattern) ud.fillPattern = ann.fill_pattern;
                if (!ud.colorRgb && Array.isArray(ann.color_rgb)) ud.colorRgb = ann.color_rgb;
                if (!ud.polylinesFt && Array.isArray(ann.polylines_ft)) ud.polylinesFt = ann.polylines_ft;
                if (!ud.loopsFt && Array.isArray(ann.loops_ft)) ud.loopsFt = ann.loops_ft;
                if (ud.ownerViewId === undefined && typeof ann.owner_view_id === 'number') ud.ownerViewId = ann.owner_view_id;
                if (ud.taggedElementId === undefined && typeof ann.tagged_element_id === 'number') ud.taggedElementId = ann.tagged_element_id;
                if (ud.isAnnotation === undefined) ud.isAnnotation = true;
            }
            if (ud.attributes && typeof ud.attributes === 'object') {
                if (ud.phaseCreated) ud.attributes.phaseCreated = ud.phaseCreated;
                if (ud.familyName) ud.attributes.familyName = ud.familyName;
                if (ud.family) ud.attributes.family = ud.family;
                if (ud.symbolName) ud.attributes.symbolName = ud.symbolName;
                if (ud.annotationKind) ud.attributes.annotationKind = ud.annotationKind;
                if (ud.curveKind) ud.attributes.curveKind = ud.curveKind;
                if (ud.fillPattern) ud.attributes.fillPattern = ud.fillPattern;
                if (ud.text) ud.attributes.text = ud.text;
                if (ud.spatialKind) ud.attributes.spatialKind = ud.spatialKind;
            }
        });

        const fallbackSpatial: RoomTagMetadata[] = [];
        const addSpatialList = (items: RvtSpatialElement[] | undefined, defaultKind: 'Room' | 'Space' | 'Area', color: string) => {
            if (!Array.isArray(items)) return;
            for (const item of items) {
                if (!item || typeof item.id !== 'number') continue;
                if (existingSpatialIds.has(item.id)) continue;
                if (item.is_placed === false) continue;
                if (typeof item.design_option_id === 'number' && item.design_option_id > 0) continue;

                let xFt: number | undefined;
                let yFt: number | undefined;
                let zFt: number | undefined;
                if (Array.isArray(item.point_ft) && item.point_ft.length >= 2) {
                    xFt = item.point_ft[0];
                    yFt = item.point_ft[1];
                    zFt = item.point_ft.length >= 3 ? item.point_ft[2] : item.base_elevation_ft;
                } else if (Array.isArray(item.bbox_ft) && item.bbox_ft.length >= 6) {
                    xFt = (item.bbox_ft[0] + item.bbox_ft[3]) * 0.5;
                    yFt = (item.bbox_ft[1] + item.bbox_ft[4]) * 0.5;
                    zFt = (item.bbox_ft[2] + item.bbox_ft[5]) * 0.5;
                }
                if (xFt === undefined || yFt === undefined || !Number.isFinite(xFt) || !Number.isFinite(yFt)) continue;
                const zVal = Number.isFinite(zFt as number) ? (zFt as number) : 0;
                const kind = item.kind || defaultKind;
                const phaseName = typeof item.phase_id === 'number' ? phaseMap.get(item.phase_id) : undefined;
                const areaSqM = typeof item.area_sqm === 'number' ? item.area_sqm : undefined;
                const volCuM = typeof item.volume_cum === 'number' ? item.volume_cum : undefined;

                fallbackSpatial.push({
                    id: `model_room_${item.id}`,
                    name: String(item.name || kind).trim() || kind,
                    number: item.number ? String(item.number).trim() : undefined,
                    area: areaSqM !== undefined ? `${areaSqM.toFixed(2)} m²` : undefined,
                    volume: volCuM !== undefined ? `${volCuM.toFixed(1)} m³` : undefined,
                    perimeter: typeof item.perimeter_ft === 'number' ? `${(item.perimeter_ft * FT_TO_M).toFixed(1)} m` : undefined,
                    height: typeof item.height_ft === 'number' ? `${(item.height_ft * FT_TO_M).toFixed(2)} m` : undefined,
                    level: item.level_name ? String(item.level_name) : undefined,
                    color,
                    spatialKind: kind,
                    phase: phaseName,
                    x: Number((xFt * FT_TO_M).toFixed(4)),
                    y: Number((yFt * FT_TO_M).toFixed(4)),
                    z: Number(((zVal + (typeof item.height_ft === 'number' ? item.height_ft * 0.5 : 1.5)) * FT_TO_M).toFixed(4)),
                    data: {
                        Kind: kind,
                        ...(phaseName ? { Phase: phaseName } : {})
                    }
                });
            }
        };

        addSpatialList(root.userData.rooms, 'Room', 'emerald');
        addSpatialList(root.userData.spaces, 'Space', 'amber');
        addSpatialList(root.userData.areas, 'Area', 'slate');

        if (fallbackSpatial.length > 0) {
            const existing = Array.isArray(root.userData.embeddedRooms) ? root.userData.embeddedRooms : [];
            const seenIds = new Set(existing.map((r: RoomTagMetadata) => r.id));
            root.userData.embeddedRooms = [
                ...existing,
                ...fallbackSpatial.filter((r) => !seenIds.has(r.id))
            ];
        }

        if (Array.isArray(root.userData.annotations) && !root.getObjectByName('RVT_Model_Lines')) {
            const linesGroup = this.buildModelLines(root.userData.annotations);
            if (linesGroup) root.add(linesGroup);
        }

        if (rebuildDerivedMetadata) {
            this.enrichMetadata(root, root.userData.categories, root.userData.sceneGraph, root.userData.levels);
        }
    }

    private enrichMetadata(root: THREE.Object3D, parsedCategories?: any[], sceneGraph?: any, levels?: any[]): void {
        const layerMap = new Map<string, { id: number, name: string, color: string, visible: boolean, isAnnotation?: boolean }>();
        const familyMap = new Map<string, { name: string, category: string, types: Set<string>, count: number }>();
        const storeySet = new Set<string>();
        let nextLayerId = 0;

        // Process distinct levels/storeys with elevations
        const levelElevationMap = new Map<string, number>();
        const levelList: Array<{ name: string; elevation?: number }> = [];
        const seenLevels = new Set<string>();

        const normalizedLevels = normalizeWasmMetadata(levels);
        if (Array.isArray(normalizedLevels) && normalizedLevels.length > 0) {
            for (const lvl of normalizedLevels) {
                const rawName = typeof lvl === 'string'
                    ? lvl
                    : (lvl && typeof lvl === 'object' ? (lvl.name || lvl.Name || lvl.level_name) : undefined);
                const name = typeof rawName === 'string' ? rawName.trim() : '';
                const elevation = lvl && typeof lvl === 'object'
                    ? (typeof lvl.elevation === 'number'
                        ? lvl.elevation
                        : (typeof lvl.elevation_meters === 'number'
                            ? lvl.elevation_meters
                            : (typeof lvl.elevation_feet === 'number'
                                ? lvl.elevation_feet * FT_TO_M
                                : (typeof lvl.elevation_ft === 'number' ? lvl.elevation_ft * FT_TO_M : undefined))))
                    : undefined;
                const key = name.toLowerCase();
                if (name && !seenLevels.has(key)) {
                    seenLevels.add(key);
                    levelList.push({ name, elevation });
                    if (elevation !== undefined) {
                        levelElevationMap.set(name, elevation);
                        levelElevationMap.set(key, elevation);
                    }
                }
            }
        }

        // 1. Build IFC type to Category name map
        const ifcToCatMap = new Map<string, string>([
            ['IFCWALL', 'Walls'],
            ['IFCWALLSTANDARDCASE', 'Walls'],
            ['IFCSLAB', 'Floors'],
            ['IFCBEAM', 'Structural Framing'],
            ['IFCMEMBER', 'Structural Framing'],
            ['IFCCOLUMN', 'Columns'],
            ['IFCFOOTING', 'Structural Foundations'],
            ['IFCDOOR', 'Doors'],
            ['IFCWINDOW', 'Windows'],
            ['IFCROOF', 'Roofs'],
            ['IFCSTAIR', 'Stairs'],
            ['IFCSTAIRFLIGHT', 'Stairs'],
            ['IFCRAILING', 'Railings'],
            ['IFCCOVERING', 'Ceilings'],
            ['IFCFURNITURE', 'Furniture'],
            ['IFCSANITARYTERMINAL', 'Plumbing Fixtures'],
            ['IFCSPACE', 'Rooms'],
            ['IFCLIGHTFIXTURE', 'Lighting Fixtures'],
            ['IFCPLATE', 'Structural Plates'],
            ['IFCCURTAINWALL', 'Curtain Walls'],
            ['IFCBUILDINGELEMENTPROXY', 'Generic Models']
        ]);

        const ignoredCategories = new Set(['design options', 'demolished elements']);
        if (Array.isArray(parsedCategories)) {
            for (const cat of parsedCategories) {
                const catName = String(cat?.category || '').trim();
                if (!catName || ignoredCategories.has(catName.toLowerCase())) continue;
                if (cat.ifc_type) {
                    ifcToCatMap.set(String(cat.ifc_type).toUpperCase(), catName);
                }
            }
        }

        // 2. Build entity index to Storey map from sceneGraph
        const entityToStoreyMap = new Map<number, string>();
        const sg = sceneGraph || root.userData?.sceneGraph;
        if (sg?.children && Array.isArray(sg.children)) {
            const scanNode = (node: any, currentStorey?: string) => {
                let storeyName = currentStorey;
                if (node.ifc_type === 'IFCBUILDINGSTOREY') {
                    storeyName = node.name || currentStorey;
                    const cleanNodeName = node.name ? String(node.name).trim() : '';
                    const nodeKey = cleanNodeName.toLowerCase();
                    if (cleanNodeName && !seenLevels.has(nodeKey)) {
                        seenLevels.add(nodeKey);
                        const elev = typeof node.elevation === 'number'
                            ? node.elevation
                            : (typeof node.elevation_meters === 'number' ? node.elevation_meters : undefined);
                        levelList.push({ name: cleanNodeName, elevation: elev });
                        if (elev !== undefined) {
                            levelElevationMap.set(cleanNodeName, elev);
                            levelElevationMap.set(nodeKey, elev);
                        }
                    }
                }
                if (node.entity_index !== undefined && storeyName) {
                    entityToStoreyMap.set(node.entity_index, storeyName);
                }
                if (Array.isArray(node.children)) {
                    node.children.forEach((c: any) => scanNode(c, storeyName));
                }
            };
            sg.children.forEach((c: any) => scanNode(c));
        }

        levelList.sort((a, b) => {
            if (a.elevation !== undefined && b.elevation !== undefined) {
                return a.elevation - b.elevation;
            }
            return 0;
        });

        const defaultPaletteLower: Record<string, string> = {
            'walls': '#d8d6d0',
            'wall': '#d8d6d0',
            'wall sweeps': '#c7c4bc',
            'floors': '#c2c0ba',
            'floor': '#c2c0ba',
            'pads': '#b8b5ad',
            'slab edges': '#a8a59d',
            'structural framing': '#474a51',
            'beam': '#474a51',
            'rebar': '#b45309',
            'columns': '#5a5d64',
            'column': '#5a5d64',
            'structural columns': '#5a5d64',
            'structural foundations': '#70737a',
            'footing': '#70737a',
            'structural plates': '#63686e',
            'plate': '#63686e',
            'roofs': '#8c4338',
            'roof': '#8c4338',
            'doors': '#8b5a2b',
            'door': '#8b5a2b',
            'windows': '#a0aab2',
            'window': '#a0aab2',
            'ceilings': '#f5f5f4',
            'ceiling': '#f5f5f4',
            'stairs': '#9f4a3c',
            'ramps': '#8f5246',
            'railings': '#474a51',
            'railing': '#474a51',
            'curtain walls': '#50555c',
            'curtain wall': '#50555c',
            'curtainwallpanels': '#dde6ed',
            'curtain panels': '#dde6ed',
            'curtainwallmullions': '#474a51',
            'curtain wall mullions': '#474a51',
            'generic models': '#b5b7ba',
            'generic model': '#b5b7ba',
            'genericmodels': '#b5b7ba',
            'other family instances': '#a8aaad',
            'other elements': '#9ca3af',
            'mass': '#d6d3d1',
            'plumbing fixtures': '#eeece8',
            'plumbing fixture': '#eeece8',
            'furniture': '#8a6240',
            'furniture and casework': '#8a6240',
            'lighting fixtures': '#e8e0c8',
            'lightfixture': '#e8e0c8',
            'electrical equipment and fixtures': '#d97706',
            'mep equipment and terminals': '#0f766e',
            'cable trays and conduits': '#b45309',
            'ducts': '#0d9488',
            'pipes': '#65a30d',
            'pipe fittings': '#4d7c0f',
            'duct fittings': '#14b8a6',
            'site': '#65a30d',
            'topography': '#84a98c',
            'planting': '#4d7c0f',
            'parking': '#52525b',
            'entourage': '#a16207',
            'rooms': '#22c55e',
            'room': '#22c55e',
            'spaces': '#d97706',
            'space': '#d97706',
            'areas': '#71717a',
            'area': '#71717a',
            'annotations': '#71717a',
            'generic annotations': '#71717a',
            'detail items': '#78716c',
            'dimensions': '#f59e0b',
            'text notes': '#a1a1aa',
            'room tags': '#22c55e',
            'area boundary lines': '#78716c',
            'room separation lines': '#22c55e',
            'model lines': '#a1a1aa'
        };

        const inferCategory = (name: string): string | null => {
            if (!name) return null;
            const clean = name.toLowerCase();
            if (clean.includes('wall')) return 'Walls';
            if (clean.includes('floor') || clean.includes('slab')) return 'Floors';
            if (clean.includes('column')) return 'Columns';
            if (clean.includes('beam') || clean.startsWith('ub') || clean.startsWith('uc') || clean.includes('framing')) return 'Structural Framing';
            if (clean.includes('footing') || clean.includes('pile') || clean.includes('foundation')) return 'Structural Foundations';
            if (clean.includes('door')) return 'Doors';
            if (clean.includes('window')) return 'Windows';
            if (clean.includes('roof')) return 'Roofs';
            if (clean.includes('stair')) return 'Stairs';
            if (clean.includes('railing')) return 'Railings';
            if (clean.includes('ceiling')) return 'Ceilings';
            return null;
        };

        root.traverse((child) => {
            if (child instanceof THREE.Mesh) {
                let category = child.userData.category;
                if (!category && child.userData.ifcType) {
                    category = ifcToCatMap.get(String(child.userData.ifcType).toUpperCase());
                }
                if (!category && child.name) {
                    category = inferCategory(child.name);
                }
                if (!category) {
                    category = 'General';
                }

                // Resolve Storey Level
                const entityIndex = child.userData.entityIndex ?? child.userData.id;
                let storey = child.userData.storey;
                if (!storey && entityIndex !== undefined && entityToStoreyMap.has(entityIndex)) {
                    storey = entityToStoreyMap.get(entityIndex);
                }
                if (!storey) {
                    storey = child.userData.parameters?.['Level'] ||
                             child.userData.parameters?.['Schedule Level'] ||
                             child.userData.parameters?.['Base Constraint'];
                }
                if (!storey && levelList.length > 0 && child.geometry) {
                    if (!child.geometry.boundingSphere) child.geometry.computeBoundingSphere();
                    const center = child.geometry.boundingSphere ? child.geometry.boundingSphere.center : null;
                    if (center) {
                        const meshZ = center.z;
                        let bestLevel: { name: string; elevation?: number } | null = null;
                        for (const lvl of levelList) {
                            if (lvl.elevation !== undefined && lvl.elevation <= meshZ + 0.5) {
                                bestLevel = lvl;
                            }
                        }
                        if (bestLevel) {
                            storey = bestLevel.name;
                        }
                    }
                }
                if (storey && typeof storey === 'string') {
                    const cleanStorey = storey.trim();
                    storeySet.add(cleanStorey);
                    child.userData.storey = cleanStorey;
                    child.userData.storeyName = cleanStorey;
                    const elev = levelElevationMap.get(cleanStorey) ?? levelElevationMap.get(cleanStorey.toLowerCase());
                    if (elev !== undefined) {
                        child.userData.storeyElevation = elev;
                    } else if (typeof child.userData.storeyElevation === 'number' && Number.isFinite(child.userData.storeyElevation)) {
                        levelElevationMap.set(cleanStorey, child.userData.storeyElevation);
                        levelElevationMap.set(cleanStorey.toLowerCase(), child.userData.storeyElevation);
                    }
                }

                if (!layerMap.has(category)) {
                    layerMap.set(category, {
                        id: nextLayerId++,
                        name: category,
                        color: defaultPaletteLower[category.toLowerCase()] || '#d8d6d0',
                        visible: true,
                        isAnnotation: Boolean(child.userData.isAnnotation)
                    });
                }

                const layer = layerMap.get(category)!;
                if (child.userData.isAnnotation) {
                    layer.isAnnotation = true;
                }
                child.userData.layer = category;
                child.userData.category = category;
                child.userData.layerIndex = layer.id;

                // Family and Type Separation
                let family = child.userData.family || child.userData.familyName;
                let typeName = child.userData.type || child.userData.typeName || child.userData.symbolName;
                if (!family && child.userData.parameters) {
                    family = child.userData.parameters['Family'] || child.userData.parameters['Family Name'];
                }
                if (!typeName && child.userData.parameters) {
                    typeName = child.userData.parameters['Type'] || child.userData.parameters['Type Name'] || child.userData.parameters['Family and Type'];
                }
                if ((!family || !typeName) && child.name && child.name.includes(':')) {
                    const parts = child.name.split(':').map((s: string) => s.trim());
                    if (parts.length >= 2) {
                        if (!family) family = parts[0];
                        if (!typeName) typeName = parts[1];
                    }
                }
                if (!family) family = category || 'Standard';
                if (!typeName) typeName = child.name || family;

                child.userData.family = family;
                child.userData.type = typeName;
                child.userData.familyName = family;
                child.userData.typeName = typeName;

                const famKey = `${category}::${family}`;
                if (!familyMap.has(famKey)) {
                    familyMap.set(famKey, {
                        name: family,
                        category: category,
                        types: new Set<string>(),
                        count: 0
                    });
                }
                const famEntry = familyMap.get(famKey)!;
                famEntry.types.add(typeName);
                famEntry.count++;

                child.userData.attributes = {
                    ...(child.userData.attributes || {}),
                    name: child.name,
                    layerIndex: layer.id,
                    layerName: category,
                    category: category,
                    family: family,
                    type: typeName,
                    familyName: family,
                    typeName: typeName,
                    symbolName: child.userData.symbolName,
                    phaseCreated: child.userData.phaseCreated,
                    annotationKind: child.userData.annotationKind,
                    text: child.userData.text,
                    spatialKind: child.userData.spatialKind,
                    elementId: child.userData.id ?? child.userData.entityIndex,
                    parameters: child.userData.parameters
                };
            } else if (child instanceof THREE.LineSegments && child.userData?.isModelLine) {
                const category = String(child.userData.category || 'Model lines');
                if (!layerMap.has(category)) {
                    layerMap.set(category, {
                        id: nextLayerId++,
                        name: category,
                        color: defaultPaletteLower[category.toLowerCase()] || '#a1a1aa',
                        visible: true,
                        isAnnotation: Boolean(child.userData.isAnnotation)
                    });
                }
                const layer = layerMap.get(category)!;
                child.userData.layer = category;
                child.userData.layerIndex = layer.id;
            }
        });

        root.userData.layers = Array.from(layerMap.values());
        root.userData.families = Array.from(familyMap.values()).map(f => ({
            name: f.name,
            category: f.category,
            types: Array.from(f.types),
            count: f.count
        }));
        if (levelList.length > 0) {
            root.userData.storeys = levelList;
        } else if (root.userData.sceneGraph?.storeys && Array.isArray(root.userData.sceneGraph.storeys)) {
            const sgStoreys = root.userData.sceneGraph.storeys.map((s: any) => ({
                name: s.name || s.Name || String(s),
                elevation: typeof s.elevation === 'number' ? s.elevation : undefined
            }));
            if (sgStoreys.length > 0) {
                root.userData.storeys = sgStoreys;
            }
        }
        if (!root.userData.storeys && storeySet.size > 0) {
            root.userData.storeys = Array.from(storeySet).map(name => ({
                name,
                elevation: levelElevationMap.get(name) ?? levelElevationMap.get(name.toLowerCase())
            }));
        }
    }

    /**
     * Executes authentic Revit WebAssembly parsing in a dedicated background Web Worker.
     */
    private parseWithWorker(
        buffer: ArrayBuffer,
        onProgress?: (msg: string, pct: number) => void,
        onChunk?: (elements: any[], count: number, total: number) => void,
        onProcessedBuffer?: (buffer: ArrayBuffer) => void,
        onMetadata?: (section: RvtMetadataSection, data: unknown) => void,
        transferBufferToWorker = false
    ): Promise<ParsedRvtResult> {
        if (this.activeWorker) {
            try {
                this.activeWorker.postMessage({ type: 'CLEAR_CACHE' });
                this.activeWorker.terminate();
            } catch { }
            this.activeWorker = null;
        }
        return new Promise((resolve, reject) => {
            const progressiveMetadata: Partial<ParsedRvtResult> = {};
            let parsedResult: ParsedRvtResult | null = null;
            let worker: Worker;
            const usingWarm = Boolean(this.warmWorker && !this.isWorkerBusy);
            if (usingWarm) {
                worker = this.warmWorker!;
                this.isWorkerBusy = true;
            } else {
                try {
                    worker = new Worker(new URL('./rvt.worker.ts', import.meta.url), { type: 'module' });
                } catch (err) {
                    return reject(err);
                }
            }

            const cleanup = (keepForSheets = false) => {
                if (keepForSheets) {
                    this.activeWorker = worker;
                    this.attachSheetWorkerListener(worker);
                } else {
                    try { worker.terminate(); } catch { }
                }
                if (usingWarm) {
                    this.warmWorker = null;
                    this.isWorkerBusy = false;
                    setTimeout(() => this.prewarm(), 500);
                }
            };

            worker.onmessage = (e: MessageEvent<any>) => {
                const data = e.data;
                if (!data) return;

                if (data.type === 'METADATA') {
                    switch (data.section as RvtMetadataSection) {
                        case 'phases':
                            progressiveMetadata.phases = Array.isArray(data.data) ? normalizeWasmMetadata(data.data) as RvtPhase[] : [];
                            break;
                        case 'views':
                            progressiveMetadata.views = Array.isArray(data.data) ? normalizeWasmMetadata(data.data) as RvtView[] : [];
                            break;
                        case 'rooms':
                            progressiveMetadata.rooms = Array.isArray(data.data) ? normalizeWasmMetadata(data.data) as RvtSpatialElement[] : [];
                            break;
                        case 'spaces':
                            progressiveMetadata.spaces = Array.isArray(data.data) ? normalizeWasmMetadata(data.data) as RvtSpatialElement[] : [];
                            break;
                        case 'areas':
                            progressiveMetadata.areas = Array.isArray(data.data) ? normalizeWasmMetadata(data.data) as RvtSpatialElement[] : [];
                            break;
                        case 'annotations':
                            progressiveMetadata.annotations = Array.isArray(data.data) ? normalizeWasmMetadata(data.data) as RvtAnnotation[] : [];
                            break;
                        case 'symbols':
                            progressiveMetadata.symbols = Array.isArray(data.data) ? normalizeWasmMetadata(data.data) as RvtSymbol[] : [];
                            break;
                        case 'demolishedIds':
                        case 'designOptions':
                            // Ignore design options and demolished elements per AGENTS.md
                            break;
                        case 'levels':
                            progressiveMetadata.levels = Array.isArray(data.data) ? normalizeWasmMetadata(data.data) : [];
                            break;
                        case 'categories':
                            progressiveMetadata.categories = Array.isArray(data.data) ? normalizeWasmMetadata(data.data) : [];
                            break;
                        case 'sheets':
                            progressiveMetadata.sheets = Array.isArray(data.data) ? normalizeWasmMetadata(data.data) as RvtSheet[] : [];
                            if (parsedResult) parsedResult.sheets = progressiveMetadata.sheets;
                            break;
                    }
                    try {
                        onMetadata?.(data.section, data.data);
                    } catch (metadataErr) {
                        cleanup(false);
                        reject(metadataErr);
                    }
                } else if (data.type === 'CHUNK') {
                    if (onChunk && data.elements) {
                        onChunk(data.elements, data.count, data.total);
                    }
                } else if (data.type === 'PROGRESS') {
                    if (onProgress) onProgress(data.msg, data.pct);
                } else if (data.type === 'SUCCESS') {
                    if (data.glb) onProcessedBuffer?.(data.glb);
                    parsedResult = {
                        rawElements: data.rawElements || [],
                        columnarData: data.columnarData,
                        metadata: normalizeWasmMetadata(data.metadata),
                        sceneGraph: normalizeWasmMetadata(data.sceneGraph),
                        categories: progressiveMetadata.categories || normalizeWasmMetadata(data.categories),
                        levels: progressiveMetadata.levels || normalizeWasmMetadata(data.levels),
                        grids: normalizeWasmMetadata(data.grids) || [],
                        sheets: progressiveMetadata.sheets || normalizeWasmMetadata(data.sheets) || [],
                        phases: progressiveMetadata.phases || normalizeWasmMetadata(data.phases) || [],
                        views: progressiveMetadata.views || normalizeWasmMetadata(data.views) || [],
                        rooms: progressiveMetadata.rooms || normalizeWasmMetadata(data.rooms) || [],
                        spaces: progressiveMetadata.spaces || normalizeWasmMetadata(data.spaces) || [],
                        areas: progressiveMetadata.areas || normalizeWasmMetadata(data.areas) || [],
                        annotations: progressiveMetadata.annotations || normalizeWasmMetadata(data.annotations) || [],
                        symbols: progressiveMetadata.symbols || normalizeWasmMetadata(data.symbols) || [],
                        glb: data.glb
                    };
                    resolve(parsedResult);
                } else if (data.type === 'METADATA_COMPLETE') {
                    cleanup(Boolean(progressiveMetadata.sheets?.length));
                } else if (data.type === 'ERROR') {
                    console.error('[RvtWorker Error]', data.error);
                    cleanup(false);
                    reject(new Error(data.error || 'Revit worker parse error'));
                }
            };

            worker.onerror = (err) => {
                console.error('[RvtWorker Script/Runtime Error]', err);
                cleanup();
                reject(err);
            };

            const workerBuffer = transferBufferToWorker ? buffer : buffer.slice(0);
            worker.postMessage({ type: 'PARSE', buffer: workerBuffer }, [workerBuffer]);
        });
    }

    /**
     * Fallback main-thread Revit parser if Web Workers are restricted in the host environment.
     */
    private async parseOnMainThread(
        buffer: ArrayBuffer,
        onProgress?: (msg: string, pct: number) => void,
        onChunk?: (chunkMeshes: THREE.Mesh[], count: number, total: number, root?: THREE.Object3D) => void
    ): Promise<ParsedRvtResult> {
        void onChunk;
        if (!this.wasmInitialized) {
            try {
                await initWasm({ module_or_path: '/rvt_wasm_bg.wasm' });
                this.wasmInitialized = true;
            } catch {
                try {
                    await initWasm({ module_or_path: '/pkg/rvt/rvt_wasm_bg.wasm' });
                    this.wasmInitialized = true;
                } catch {
                    await initWasm();
                    this.wasmInitialized = true;
                }
            }
        }

        if (onProgress) onProgress('Parsing authentic Revit records...', 45);
        const uint8 = new Uint8Array(buffer);

        if (this.mainThreadEngine) {
            try {
                this.mainThreadEngine.clearCache();
                this.mainThreadEngine.free();
            } catch { }
        }
        this.mainThreadEngine = new RvtWasmEngine(uint8);

        let metadata: any = null;
        try {
            metadata = normalizeWasmMetadata(quickSummary(uint8));
        } catch (e) {
            console.warn('[RvtModelLoader] Metadata extraction warning:', e);
        }
        if (!metadata) {
            try {
                metadata = normalizeWasmMetadata(fileMetadata(uint8));
            } catch { }
        }
        if (!metadata) {
            try {
                metadata = normalizeWasmMetadata(this.mainThreadEngine.extractMetadata());
            } catch { }
        }

        let sceneGraph: any = null;
        let categories: any = null;
        let levels: any = null;
        let grids: any[] = [];
        let sheets: RvtSheet[] = [];
        let phases: RvtPhase[] = [];
        let views: RvtView[] = [];
        let rooms: RvtSpatialElement[] = [];
        let spaces: RvtSpatialElement[] = [];
        let areas: RvtSpatialElement[] = [];
        let annotations: RvtAnnotation[] = [];
        let symbols: RvtSymbol[] = [];
        try {
            categories = normalizeWasmMetadata(this.mainThreadEngine.extractCategories());
            sceneGraph = normalizeWasmMetadata(this.mainThreadEngine.extractSceneGraph());
            try {
                levels = normalizeWasmMetadata(this.mainThreadEngine.extractLevels());
            } catch (lErr) {
                console.warn('[RvtModelLoader] Main thread levels extraction warning:', lErr);
            }
            try {
                const rawGrids = normalizeWasmMetadata(this.mainThreadEngine.extractGrids());
                if (Array.isArray(rawGrids)) {
                    grids = rawGrids;
                } else if (rawGrids && Array.isArray((rawGrids as any).grids)) {
                    grids = (rawGrids as any).grids;
                }
            } catch (gErr) {
                console.warn('[RvtModelLoader] Main thread grids extraction warning:', gErr);
            }
            try {
                const rawSheets = normalizeWasmMetadata(this.mainThreadEngine.extractSheets());
                if (Array.isArray(rawSheets)) sheets = rawSheets;
            } catch (shErr) {
                console.warn('[RvtModelLoader] Main thread sheets extraction warning:', shErr);
            }
            try {
                const rawPhases = normalizeWasmMetadata(this.mainThreadEngine.extractPhases());
                if (Array.isArray(rawPhases)) phases = rawPhases;
            } catch (phErr) {
                console.warn('[RvtModelLoader] Main thread phases extraction warning:', phErr);
            }
            try {
                const rawViews = normalizeWasmMetadata(this.mainThreadEngine.extractViews());
                if (Array.isArray(rawViews)) views = rawViews;
            } catch (vErr) {
                console.warn('[RvtModelLoader] Main thread views extraction warning:', vErr);
            }
            try {
                const spatial = normalizeWasmMetadata(this.mainThreadEngine.extractSpatialMetadata());
                if (spatial && typeof spatial === 'object') {
                    if (Array.isArray(spatial.rooms)) rooms = spatial.rooms;
                    if (Array.isArray(spatial.spaces)) spaces = spatial.spaces;
                    if (Array.isArray(spatial.areas)) areas = spatial.areas;
                }
            } catch (spatialErr) {
                console.warn('[RvtModelLoader] Main thread spatial metadata extraction warning:', spatialErr);
            }
            if (rooms.length === 0) {
                try {
                    const rawRooms = normalizeWasmMetadata(this.mainThreadEngine.extractRooms());
                    if (Array.isArray(rawRooms)) rooms = rawRooms;
                } catch { }
            }
            if (spaces.length === 0) {
                try {
                    const rawSpaces = normalizeWasmMetadata(this.mainThreadEngine.extractSpaces());
                    if (Array.isArray(rawSpaces)) spaces = rawSpaces;
                } catch { }
            }
            if (areas.length === 0) {
                try {
                    const rawAreas = normalizeWasmMetadata(this.mainThreadEngine.extractAreas());
                    if (Array.isArray(rawAreas)) areas = rawAreas;
                } catch { }
            }
            try {
                const rawAnnotations = normalizeWasmMetadata(this.mainThreadEngine.extractAnnotations());
                if (Array.isArray(rawAnnotations)) annotations = rawAnnotations;
            } catch (anErr) {
                console.warn('[RvtModelLoader] Main thread annotations extraction warning:', anErr);
            }
            try {
                const rawSymbols = normalizeWasmMetadata(this.mainThreadEngine.extractSymbols());
                if (Array.isArray(rawSymbols)) symbols = rawSymbols;
            } catch (syErr) {
                console.warn('[RvtModelLoader] Main thread symbols extraction warning:', syErr);
            }
        } catch (sgErr) {
            console.warn('[RvtModelLoader] Main thread sceneGraph/category warning:', sgErr);
        }

        if (onProgress) onProgress('Reconstructing 3D building geometry...', 70);

        let columnarData: any = null;
        try {
            columnarData = this.mainThreadEngine.decodeGeometryBuffers({ mode: 'geometry' });
        } catch {
            try {
                columnarData = this.mainThreadEngine.decodeGeometryBuffers({});
            } catch { }
        }

        let glb: ArrayBuffer | undefined;
        if (!columnarData) {
            try {
                let glbBytes: Uint8Array | undefined;
                try {
                    glbBytes = this.mainThreadEngine.decodeGlbWithOptions({ mode: 'geometry' });
                } catch {
                    glbBytes = this.mainThreadEngine.decodeGlb();
                }
                if (!glbBytes || glbBytes.byteLength === 0) {
                    glbBytes = this.mainThreadEngine.decodeGlb();
                }
                if (glbBytes && glbBytes.byteLength > 0) {
                    glb = glbBytes.buffer.slice(glbBytes.byteOffset, glbBytes.byteOffset + glbBytes.byteLength) as ArrayBuffer;
                }
            } catch { }
        }

        let rawElements: any[] = [];
        if (!glb && !columnarData) {
            try {
                rawElements = this.mainThreadEngine.decodeElementsWithOptions({ mode: 'geometry' }) as any[];
            } catch {
                rawElements = this.mainThreadEngine.decodeElements() as any[];
            }
            if (!Array.isArray(rawElements) || rawElements.length === 0) {
                rawElements = this.mainThreadEngine.decodeElements() as any[];
            }
        }
        return { rawElements, columnarData, metadata, sceneGraph, categories, levels, grids, sheets, phases, views, rooms, spaces, areas, annotations, symbols, glb };
    }
}
