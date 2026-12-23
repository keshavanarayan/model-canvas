import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { buildInstancedScene, toInstancedGLB } from 'openskp';
import type { DocUserText } from '../../shared/Types';

/**
 * Loads SketchUp (.skp) models via OpenSKP and GLTFLoader.
 */
export class SkpModelLoader {
    private gltfLoader: GLTFLoader;
    private warmWorker: Worker | null = null;
    private isWorkerBusy = false;

    constructor() {
        this.gltfLoader = new GLTFLoader();
        if (typeof window !== 'undefined') {
            this.prewarm();
        }
    }

    /**
     * Pre-warms the SketchUp web worker so browser downloads and compiles worker bundle.
     */
    public prewarm(): void {
        try {
            if (!this.warmWorker) {
                this.warmWorker = new Worker(new URL('./skp.worker.ts', import.meta.url), { type: 'module' });
            }
        } catch { }
    }

    public isSkpFile(fileIdentifier: string, buffer: ArrayBuffer): boolean {
        const clean = fileIdentifier.split('?')[0].split('#')[0].toLowerCase();

        // Reject if explicitly marked as another supported 3D model format
        if (clean.endsWith('.rvt') || clean.endsWith('.3dm') || clean.endsWith('.ifc')) {
            return false;
        }

        if (clean.endsWith('.skp') || clean.includes('.skp')) return true;

        if (buffer && buffer.byteLength > 8) {
            const byteLen = Math.min(buffer.byteLength, 1024);
            const headerBytes = new Uint8Array(buffer, 0, byteLen);

            // 1. Check for modern SketchUp (2021+) Zip archive format: PK\x03\x04 (0x50, 0x4B, 0x03, 0x04)
            if (headerBytes[0] === 0x50 && headerBytes[1] === 0x4B && headerBytes[2] === 0x03 && headerBytes[3] === 0x04) {
                // Inspect first 1KB of the zip archive for SketchUp document markers (document.xml, schema, skp)
                const zipSliceStr = String.fromCharCode(...headerBytes);
                if (
                    zipSliceStr.includes('sketchup') ||
                    zipSliceStr.includes('document.xml') ||
                    zipSliceStr.includes('schema.xml') ||
                    zipSliceStr.includes('model') ||
                    zipSliceStr.includes('version.txt')
                ) {
                    return true;
                }
            }

            // 2. Scan first 1024 bytes for string markers: "SketchUp" or "VFF"
            const sampleLen = Math.min(buffer.byteLength, 1024);
            let headerStr = '';
            for (let i = 0; i < sampleLen; i++) {
                const b = headerBytes[i];
                if (b >= 32 && b <= 126) {
                    headerStr += String.fromCharCode(b);
                } else {
                    headerStr += ' ';
                }
            }
            if (headerStr.includes('SketchUp') || headerStr.includes('VFF')) {
                return true;
            }

            // 3. For legacy SketchUp OLE Compound Document: 0xD0 0xCF 0x11 0xE0 0xA1 0xB1 0x1A 0xE1
            // Ensure this is not a Revit model (Revit files contain "BasicFileInfo" or "RevitPreview" streams)
            if (headerBytes[0] === 0xD0 && headerBytes[1] === 0xCF && headerBytes[2] === 0x11 && headerBytes[3] === 0xE0) {
                const sampleWide = Math.min(buffer.byteLength, 4096);
                const wideBytes = new Uint8Array(buffer, 0, sampleWide);
                let wideStr = '';
                for (let i = 0; i < sampleWide; i++) {
                    const b = wideBytes[i];
                    if (b >= 32 && b <= 126) wideStr += String.fromCharCode(b);
                }
                if (wideStr.includes('BasicFileInfo') || wideStr.includes('RevitPreview') || wideStr.includes('TransmissionData')) {
                    return false;
                }
                // Only treat CFBF as SketchUp if it contains SketchUp markers or has .skp identifier
                if (clean.includes('.skp') || wideStr.includes('SketchUp') || wideStr.includes('VFF')) {
                    return true;
                }
            }
        }
        return false;
    }

    public async load(
        buffer: ArrayBuffer,
        onProgress?: (msg: string, pct: number) => void
    ): Promise<{ model: THREE.Object3D, units: number, docStrings: DocUserText[], processedBuffer?: ArrayBuffer }> {
        if (onProgress) onProgress('Opening model...', 40);

        let glbBuffer: ArrayBuffer;
        let meshIndex: Record<string, { definitionName?: string, layer?: string }> | null = null;
        let layerNames: string[] = [];
        let primitiveLayers: string[] = [];
        let primitivesCount = 0;
        let bounds: { min: [number, number, number], max: [number, number, number] } | null = null;

        // Check if input buffer is already a valid converted GLB (starts with 'glTF' 0x46546C67)
        const isAlreadyGLB = buffer.byteLength > 12 && new DataView(buffer).getUint32(0, true) === 0x46546C67;
        const initialByteLength = buffer.byteLength;

        if (isAlreadyGLB) {
            glbBuffer = buffer;
        } else {
            try {
                // Run in dedicated Web Worker off the main UI thread (buffer preserved via structured clone)
                const workerResult = await this.parseWithWorker(buffer, onProgress);
                glbBuffer = workerResult.glbBuffer;
                meshIndex = workerResult.meshIndex;
                layerNames = workerResult.layerNames;
                primitiveLayers = workerResult.primitiveLayers || [];
                primitivesCount = workerResult.primitivesCount;
                bounds = workerResult.bounds || null;
            } catch (workerErr: any) {
                console.warn('[SkpModelLoader] Web Worker failed. Attempting fallback on main thread:', workerErr);
                if (buffer.byteLength === 0 || initialByteLength > 15 * 1024 * 1024) {
                    throw new Error(
                        `SketchUp background worker failed: ${workerErr?.message || 'Worker error'}. Model is too complex to process on the main thread.`
                    );
                }
                try {
                    const fallbackResult = await this.parseOnMainThread(buffer, onProgress);
                    glbBuffer = fallbackResult.glbBuffer;
                    meshIndex = fallbackResult.meshIndex;
                    layerNames = fallbackResult.layerNames;
                    primitiveLayers = fallbackResult.primitiveLayers || [];
                    primitivesCount = fallbackResult.primitivesCount;
                } catch (fallbackErr: any) {
                    const errText = String(fallbackErr?.message || workerErr?.message || '');
                    console.error('[SkpModelLoader] SketchUp parsing failure detail:', errText, fallbackErr);
                    throw new Error(
                        `This SketchUp file could not be parsed: ${errText || 'Incompatible file format'}. Supported versions: SketchUp 2014–2018, 2020, 2021, 2025.`
                    );
                }
            }
        }

        if (onProgress) onProgress('Parsing 3D scene...', 91);
        // Yield to browser event loop so UI renders "Parsing 3D scene..." before synchronous parsing
        await new Promise((resolve) => setTimeout(resolve, 60));

        const parseStart = performance.now();
        return new Promise((resolve, reject) => {
            this.gltfLoader.parse(
                glbBuffer,
                '',
                (gltf) => {
                    console.log(`[SkpModelLoader] gltfLoader.parse completed in ${(performance.now() - parseStart).toFixed(1)} ms`);
                    try {
                        const root = gltf.scene;

                        // Reorient Y-up GLTF to standard Rhino/AEC Z-up coordinate system (+90 deg on X)
                        root.rotation.x = Math.PI / 2;
                        root.updateMatrixWorld(true);

                        if (bounds) {
                            root.userData.sceneBounds = bounds;
                        }

                        // Enrich mesh metadata and layers directly on parse (takes ~20ms)
                        this.enrichMetadata(root, gltf, layerNames, primitiveLayers, meshIndex);

                        if (onProgress) onProgress('Finalizing display...', 97);

                        resolve({
                            model: root,
                            units: 4,
                            docStrings: [
                                { key: 'Format', value: 'SketchUp (.skp)' },
                                { key: 'Layers', value: String(root.userData?.layers?.length || layerNames.length) },
                                { key: 'Primitives', value: String(primitivesCount) }
                            ],
                            processedBuffer: glbBuffer
                        });
                    } catch (finalizeErr) {
                        console.error('[SkpModelLoader] Error finalizing SketchUp scene:', finalizeErr);
                        reject(finalizeErr);
                    }
                },
                (parseErr) => {
                    console.error('[SkpModelLoader] gltfLoader.parse error:', parseErr);
                    reject(parseErr);
                }
            );
        });
    }

    private parseWithWorker(
        buffer: ArrayBuffer,
        onProgress?: (msg: string, pct: number) => void
    ): Promise<{
        glbBuffer: ArrayBuffer;
        meshIndex: Record<string, { layer?: string }> | null;
        layerNames: string[];
        primitiveLayers: string[];
        primitivesCount: number;
        bounds?: { min: [number, number, number], max: [number, number, number] } | null;
    }> {
        return new Promise((resolve, reject) => {
            let worker: Worker;
            const usingWarm = Boolean(this.warmWorker && !this.isWorkerBusy);
            if (usingWarm) {
                worker = this.warmWorker!;
                this.isWorkerBusy = true;
            } else {
                try {
                    worker = new Worker(new URL('./skp.worker.ts', import.meta.url), { type: 'module' });
                } catch (initErr) {
                    return reject(initErr);
                }
            }

            const cleanup = () => {
                try { worker.terminate(); } catch { }
                if (usingWarm) {
                    this.warmWorker = null;
                    this.isWorkerBusy = false;
                    setTimeout(() => this.prewarm(), 500);
                }
            };

            worker.onmessage = (e: MessageEvent<any>) => {
                const data = e.data;
                if (!data) return;

                if (data.type === 'PROGRESS') {
                    if (onProgress) onProgress(data.msg, data.pct);
                } else if (data.type === 'SUCCESS') {
                    cleanup();
                    resolve({
                        glbBuffer: data.glbBuffer,
                        meshIndex: data.meshIndex,
                        layerNames: data.layerNames,
                        primitiveLayers: data.primitiveLayers || [],
                        primitivesCount: data.primitivesCount,
                        bounds: data.bounds || null
                    });
                } else if (data.type === 'ERROR') {
                    console.error('[SkpWorker Error]', data.error);
                    cleanup();
                    reject(new Error(data.error || 'Worker parse error'));
                }
            };

            worker.onerror = (err) => {
                console.error('[SkpWorker Script/Runtime Error]', err);
                cleanup();
                reject(err);
            };

            // Post buffer: transfer ownership for large models (>15MB) or clone for small models
            if (buffer.byteLength > 15 * 1024 * 1024) {
                // Transfer ArrayBuffer ownership directly to worker to eliminate memory duplication for large models
                worker.postMessage({ type: 'PARSE', buffer }, [buffer]);
            } else {
                // For small models (<= 15MB), preserve buffer for main thread fallback if worker fails
                worker.postMessage({ type: 'PARSE', buffer });
            }
        });
    }

    private async parseOnMainThread(
        buffer: ArrayBuffer,
        onProgress?: (msg: string, pct: number) => void
    ): Promise<{
        glbBuffer: ArrayBuffer;
        meshIndex: Record<string, { layer?: string }> | null;
        layerNames: string[];
        primitiveLayers: string[];
        primitivesCount: number;
    }> {
        if (onProgress) onProgress('Opening model...', 45);

        const instancedScene = buildInstancedScene(buffer, {
            respectEdgeVisibility: true,
            onProgress: (info) => {
                const pct = Math.min(80, Math.round(45 + (info.current / (info.total || 1)) * 35));
                if (onProgress) onProgress('Processing model...', pct);
            }
        });

        if (onProgress) onProgress('Preparing 3D view...', 82);
        const glbUint8 = toInstancedGLB(instancedScene, { textures: true });
        const glbBuffer = glbUint8.buffer.slice(glbUint8.byteOffset, glbUint8.byteOffset + glbUint8.byteLength) as ArrayBuffer;

        const layerSet = new Set<string>();
        if (instancedScene.layerHidden) {
            for (const l of Object.keys(instancedScene.layerHidden)) {
                if (l) layerSet.add(l);
            }
        }
        const walkLayers = (node: any, inherited?: string) => {
            const currentLayer = node.layer || inherited;
            if (currentLayer) layerSet.add(currentLayer);
            if (node.children) {
                for (const child of node.children) {
                    walkLayers(child, currentLayer);
                }
            }
        };
        if (instancedScene.sceneHierarchy) {
            walkLayers(instancedScene.sceneHierarchy, 'Layer0');
        }

        return {
            glbBuffer,
            meshIndex: null,
            layerNames: Array.from(layerSet),
            primitiveLayers: [],
            primitivesCount: instancedScene.meshResources?.length || 0
        };
    }

    private normalizeMaterial(material: THREE.Material, meshName?: string, layerName?: string) {
        (material as any).clippingPlanes = null;

        const combinedName = `${material.name || ''} ${meshName || ''} ${layerName || ''}`.toLowerCase();
        const isGlassNamed = combinedName.includes('glass') || 
            combinedName.includes('glazing') || 
            combinedName.includes('window') || 
            combinedName.includes('translucent') ||
            combinedName.includes('vitrage') ||
            combinedName.includes('vidro');

        if (material instanceof THREE.MeshStandardMaterial) {
            const matName = (material.name || meshName || '').toLowerCase();
            // Normalize OpenSKP default reddish material to off-white without affecting user-assigned reds
            const isDefaultName = !material.name || 
                matName === 'default' || 
                matName === '[default]' || 
                matName.includes('defaultmaterial') ||
                matName === 'layer0';
            
            // If default material with red dominant tint and no texture, normalize to off-white
            if (isDefaultName && !material.map && material.color) {
                const { r, g } = material.color;
                if (r > 0.45 && (r > g * 1.25 || g < 0.3)) {
                    material.color.setRGB(0.96, 0.96, 0.96); // Clean architectural off-white
                }
            }

            // If name or layer indicates glass, or opacity is less than 0.98
            const isTransparent = isGlassNamed || material.opacity < 0.98 || material.transparent;
            if (isTransparent) {
                material.transparent = true;
                if (material.opacity >= 0.95) {
                    material.opacity = 0.35; // Default clear architectural glass opacity
                }
                material.roughness = 0.1;
                material.metalness = 0.1;
                material.depthWrite = false; // Prevents transparent sorting occlusions
                material.alphaTest = 0;
                material.side = THREE.FrontSide; // Prevent double-side occlusion from overlapping reverse faces
                material.shadowSide = THREE.FrontSide;
            } else {
                // Fully opaque architectural material
                material.transparent = false;
                material.opacity = 1.0;
                material.depthWrite = true;
                material.side = THREE.DoubleSide;
                material.shadowSide = THREE.DoubleSide;
                if (material.roughness === undefined || material.roughness === 1) {
                    material.roughness = 0.65;
                }
                if (material.metalness === undefined) {
                    material.metalness = 0.05;
                }
            }
        } else {
            material.side = THREE.DoubleSide;
            material.shadowSide = THREE.DoubleSide;
        }

        material.needsUpdate = true;
    }

    private enrichMetadata(
        root: THREE.Object3D,
        gltf?: any,
        layerNames: string[] = [],
        primitiveLayers: string[] = [],
        meshIndex: Record<string, { definitionName?: string, layer?: string }> | null = null
    ): void {
        const jsonExtras = (gltf?.parser?.json as any)?.extras || (gltf?.parser?.json as any)?.scenes?.[0]?.extras || gltf?.userData;
        if (jsonExtras?.layers && Array.isArray(jsonExtras.layers) && jsonExtras.layers.length > 0) {
            root.userData.layers = jsonExtras.layers;
        }

        const layerMap = new Map<string, { id: string, name: string, color: any, visible: boolean, index: number }>();
        if (layerNames.length > 0) {
            layerNames.forEach((name, idx) => {
                layerMap.set(name, {
                    id: `skp-layer-${idx}`,
                    index: idx,
                    name: name || `Layer ${idx + 1}`,
                    color: { r: 200, g: 200, b: 200 },
                    visible: true
                });
            });
        } else if (Array.isArray(root.userData?.layers)) {
            root.userData.layers.forEach((l: any, idx: number) => {
                const name = l.name || `Layer ${idx + 1}`;
                layerMap.set(name, {
                    id: l.id || `skp-layer-${idx}`,
                    index: l.index !== undefined ? l.index : idx,
                    name,
                    color: l.color || { r: 200, g: 200, b: 200 },
                    visible: l.visible !== false
                });
            });
        }

        const visitedMaterials = new Set<THREE.Material>();
        let meshIndexOrder = 0;

        root.traverse((child: any) => {
            child.matrixAutoUpdate = false;

            const isRenderable = (child as any).isMesh || (child as any).isLine || (child as any).isPoints || child instanceof THREE.Mesh || child instanceof THREE.Line || child instanceof THREE.Points;
            if (isRenderable) {
                child.frustumCulled = true;

                const vertCount = child.geometry?.attributes?.position?.count ?? 0;
                child.castShadow = vertCount > 12;
                child.receiveShadow = true;

                const currentMeshIdx = meshIndexOrder++;
                const primLayer = primitiveLayers[currentMeshIdx];
                const meta = meshIndex ? (meshIndex[child.name] || (child.userData?.name && meshIndex[child.userData.name])) : null;

                let layerName = primLayer || meta?.layer || child.userData?.layer || child.userData?.attributes?.layerName;
                if (!layerName) {
                    if (meshIndex) {
                        let p = child.parent;
                        while (p && p !== root) {
                            const pMeta = meshIndex[p.name] || (p.userData?.name && meshIndex[p.userData.name]);
                            if (pMeta?.layer) {
                                layerName = pMeta.layer;
                                break;
                            }
                            p = p.parent;
                        }
                    }
                    if (!layerName) {
                        if (child.name && child.name.includes('_')) {
                            const prefix = child.name.split('_')[0];
                            if (prefix && prefix !== 'mesh' && prefix !== 'Group' && prefix !== 'Component' && layerMap.has(prefix)) {
                                layerName = prefix;
                            }
                        }
                    }
                }
                const defaultLayer = layerNames.find(l => l.toLowerCase() === 'layer0') || layerNames[0] || 'Layer0';
                layerName = layerName || defaultLayer;

                if (!layerMap.has(layerName)) {
                    const newIdx = layerMap.size;
                    layerMap.set(layerName, {
                        id: `skp-layer-${newIdx}`,
                        index: newIdx,
                        name: layerName,
                        color: { r: 200, g: 200, b: 200 },
                        visible: true
                    });
                }

                const layerObj = layerMap.get(layerName)!;
                const lIdx = layerObj.index;
                const defName = meta?.definitionName || (child.parent && meshIndex ? meshIndex[child.parent.name]?.definitionName : undefined) || child.userData?.definitionName;

                child.userData.layer = layerName;
                child.userData.layerIndex = lIdx;
                if (defName) {
                    child.userData.definitionName = defName;
                    if (defName.startsWith('PrevueLevel|')) {
                        const parts = defName.split('|');
                        const elev = parseFloat(parts[2] ?? '0');
                        if (!isNaN(elev)) {
                            root.userData.embeddedLevels = root.userData.embeddedLevels || [];
                            root.userData.embeddedLevels.push({
                                id: `skp-lvl-${root.userData.embeddedLevels.length + 1}`,
                                name: parts[1] || `Level ${root.userData.embeddedLevels.length + 1}`,
                                elevation: elev
                            });
                        }
                        child.visible = false;
                    } else if (defName.startsWith('PrevueRoom|')) {
                        const parts = defName.split('|');
                        const worldPos = new THREE.Vector3();
                        child.getWorldPosition(worldPos);
                        root.userData.embeddedRooms = root.userData.embeddedRooms || [];
                        root.userData.embeddedRooms.push({
                            id: `skp-room-${root.userData.embeddedRooms.length + 1}`,
                            name: parts[1] || 'Room',
                            area: parts[2] || undefined,
                            color: parts[3] || 'emerald',
                            x: Number(worldPos.x.toFixed(4)),
                            y: Number(worldPos.y.toFixed(4)),
                            z: Number(worldPos.z.toFixed(4))
                        });
                        child.visible = false;
                    }
                }
                child.userData.attributes = {
                    layerIndex: lIdx,
                    name: child.name || `${layerName}_${currentMeshIdx}`,
                    definitionName: defName || child.name || undefined
                };

                if (child.material) {
                    const mats: THREE.Material[] = Array.isArray(child.material) ? child.material : [child.material];
                    for (const m of mats) {
                        if (!visitedMaterials.has(m)) {
                            visitedMaterials.add(m);
                            this.normalizeMaterial(m, child.name, layerName);
                        }
                    }
                    const isTransparent = mats.some((m: THREE.Material) => (m as any).transparent);
                    if (isTransparent) {
                        child.castShadow = false;
                        child.renderOrder = 1;
                    }
                }
            }
        });

        root.userData.layers = Array.from(layerMap.values());
    }
}
