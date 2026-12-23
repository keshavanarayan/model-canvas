import * as THREE from 'three';
import { Rhino3dmLoader } from 'three/examples/jsm/loaders/3DMLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { getUnitIdFromRhino, prewarmRhinoWasm, extractRhinoMetadata, fastExtractRhinoLayers, sliceRhinoBufferByLayers } from '../../shared/RhinoUtils';
import type { DocUserText, RhinoLayer, RhinoTextDot } from '../../shared/Types';

/**
 * Loads Rhino (.3dm) models using Rhino3dmLoader with multi-worker parallelism and geometry caching.
 */
export class RhinoModelLoader {
    private rhinoLoader: Rhino3dmLoader;
    private gltfLoader: GLTFLoader;
    private activeSelectedLayers: Set<number> | null = null;

    constructor() {
        this.rhinoLoader = new Rhino3dmLoader();
        this.rhinoLoader.setLibraryPath('/');

        // Fast-path: Hook _createGeometry to pre-filter objects before main-thread mesh conversion
        const originalCreateGeometry = (this.rhinoLoader as any)._createGeometry.bind(this.rhinoLoader);
        (this.rhinoLoader as any)._createGeometry = (data: any) => {
            if (this.activeSelectedLayers && data && Array.isArray(data.objects)) {
                const selected = this.activeSelectedLayers;
                const totalBefore = data.objects.length;
                data.objects = data.objects.filter((obj: any) => {
                    if (!obj) return false;
                    if (obj.objectType === 'InstanceDefinition') return true;
                    const attrs = obj.attributes;
                    if (!attrs) return false;
                    if (attrs.isInstanceDefinitionObject) return true;
                    const layerIdx = attrs.layerIndex;
                    return typeof layerIdx === 'number' && selected.has(layerIdx);
                });
                console.info(`[RhinoModelLoader] Pre-filtered objects from ${totalBefore} to ${data.objects.length} for selected layers`);
            }
            return originalCreateGeometry(data);
        };

        // Fast-path: O(1) material caching to eliminate quadratic JSON.stringify comparisons
        const materialMap = new Map<string, any>();
        (this.rhinoLoader as any)._compareMaterials = function(material: any) {
            if (!material) return material;
            const col = material.color ? `${material.color.r}_${material.color.g}_${material.color.b}` : 'none';
            const key = `${material.name || ''}_${material.type || ''}_${col}_${material.vertexColors || false}_${material.opacity || 1}`;
            let existing = materialMap.get(key);
            if (!existing) {
                materialMap.set(key, material);
                this.materials.push(material);
                return material;
            }
            return existing;
        };
        
        // Optimize worker concurrency across all available CPU cores
        if (typeof navigator !== 'undefined') {
            const cores = navigator.hardwareConcurrency || 4;
            this.rhinoLoader.setWorkerLimit(Math.min(Math.max(cores, 2), 8));
        }

        this.gltfLoader = new GLTFLoader();

        // Pre-warm the Web Worker and WASM compilation during idle time
        if (typeof window !== 'undefined') {
            const schedule = (window as any).requestIdleCallback || ((cb: () => void) => setTimeout(cb, 300));
            schedule(() => this.prewarm());
        }
    }

    /**
     * Pre-warms the Rhino3dm Web Worker and WASM module so first load has zero cold-start delay.
     */
    public prewarm(): void {
        try {
            prewarmRhinoWasm().catch(() => {});
            if ((this.rhinoLoader as any)._getWorker) {
                (this.rhinoLoader as any)._getWorker(0).catch(() => {});
            }
        } catch {
            // Non-critical background optimization
        }
    }

    public isRhinoFile(fileIdentifier: string, buffer: ArrayBuffer): boolean {
        const clean = fileIdentifier.split('?')[0].split('#')[0].toLowerCase();
        if (clean.endsWith('.3dm') || clean.includes('.3dm')) return true;

        if (buffer && buffer.byteLength > 16) {
            const checkLen = Math.min(buffer.byteLength, 256);
            const checkBytes = new Uint8Array(buffer, 0, checkLen);
            const checkStr = String.fromCharCode(...checkBytes);
            if (
                checkStr.includes('3D Geometry') ||
                checkStr.includes('3D Model') ||
                checkStr.includes('Rhinoceros')
            ) {
                return true;
            }
        }
        return false;
    }

    /**
     * Universal instant layer extractor for Rhino (.3dm) models.
     * Uses binary chunk parsing first (< 2 ms), falling back to official rhino3dm if needed.
     */
    public async extractLayers(buffer: ArrayBuffer): Promise<RhinoLayer[]> {
        if (!buffer || buffer.byteLength === 0) return [];
        const fast = fastExtractRhinoLayers(buffer);
        if (fast && fast.length > 0) return fast;
        const meta = await extractRhinoMetadata(buffer, { includeObjects: false });
        return meta.layers || [];
    }

    public async load(
        buffer: ArrayBuffer,
        onProgress?: (msg: string, pct: number) => void,
        onChunk?: (chunk: THREE.Mesh[], loaded: number, total: number, root?: THREE.Object3D) => void,
        selectedLayers?: Set<number> | null
    ): Promise<{ model: THREE.Object3D, units: number, docStrings: DocUserText[], processedBuffer?: ArrayBuffer, exportGLB?: () => Promise<ArrayBuffer | undefined> }> {
        this.activeSelectedLayers = selectedLayers || null;
        try {
        // 1. Fast-path: Check if input buffer is already a cached pre-processed GLB (0x46546C67 = 'glTF')
        const isAlreadyGLB = buffer.byteLength > 12 && new DataView(buffer).getUint32(0, true) === 0x46546C67;
        if (isAlreadyGLB) {
            if (onProgress) onProgress('Loading cached geometry...', 60);
            return new Promise((resolve, reject) => {
                this.gltfLoader.parse(
                    buffer,
                    '',
                    (gltf) => {
                        const root = gltf.scene;
                        // Reset cached node scales and offsets so ProjectManager unit factor is not double-applied
                        root.position.set(0, 0, 0);
                        root.rotation.set(0, 0, 0);
                        root.scale.set(1, 1, 1);
                        root.traverse((child: any) => {
                            if (child !== root && child.scale && (child.scale.x !== 1 || child.scale.y !== 1 || child.scale.z !== 1)) {
                                child.scale.set(1, 1, 1);
                            }
                            if (child !== root && (child.name === 'RhinoModel' || child.name === root.name)) {
                                child.position.set(0, 0, 0);
                                child.rotation.set(0, 0, 0);
                            }
                        });

                        const visitedMaterials = new Set<THREE.Material>();
                        root.traverse((child: any) => {
                            child.matrixAutoUpdate = false;
                            if (child instanceof THREE.Mesh) {
                                child.frustumCulled = true;
                                if (child.material) {
                                    const mats = Array.isArray(child.material) ? child.material : [child.material];
                                    mats.forEach((m: THREE.Material) => {
                                        if (!visitedMaterials.has(m)) {
                                            visitedMaterials.add(m);
                                            m.side = THREE.DoubleSide;
                                        }
                                    });
                                }
                            }
                        });
                        this.enrichMetadata(root, gltf);
                        if (selectedLayers) {
                            const toRemove: any[] = [];
                            root.traverse((child: any) => {
                                if (child instanceof THREE.Mesh) {
                                    const lIdx = child.userData?.layerIndex ?? child.userData?.attributes?.layerIndex;
                                    if (lIdx !== undefined && !selectedLayers.has(lIdx)) {
                                        toRemove.push(child);
                                    }
                                }
                            });
                            toRemove.forEach((child) => {
                                if (child.parent) child.parent.remove(child);
                                if (child.geometry) child.geometry.dispose();
                            });
                        }
                        root.updateMatrixWorld(true);
                        resolve({
                            model: root,
                            units: root.userData.units ?? 4,
                            docStrings: root.userData.docStrings || [],
                            processedBuffer: buffer
                        });
                    },
                    reject
                );
            });
        }

        const bufferToParse = (selectedLayers && selectedLayers.size > 0)
            ? sliceRhinoBufferByLayers(buffer, selectedLayers)
            : buffer;

        if (onProgress) onProgress('Opening model...', 40);

        // Parse geometry via multi-worker pool without main-thread blocking
        const model = await new Promise<THREE.Object3D>((resolve, reject) => {
            (this.rhinoLoader as any).parse(bufferToParse, (loadedModel: any) => {
                if (onProgress) onProgress('Preparing 3D view...', 85);
                resolve(loadedModel as THREE.Object3D);
            }, reject);
        });

        // Fast-path: read metadata already extracted by worker pool to prevent main-thread freeze
        let layers: RhinoLayer[] = model.userData?.layers || [];
        let unitId = getUnitIdFromRhino(model.userData?.settings?.modelUnitSystem ?? model.userData?.settings?.unitSystem) || 4;
        const docStrings: DocUserText[] = [];
        const rawStrings = model.userData?.strings || model.userData?.settings?.strings;
        if (Array.isArray(rawStrings)) {
            for (const item of rawStrings) {
                if (Array.isArray(item) && item.length >= 2) {
                    docStrings.push({ key: String(item[0]), value: String(item[1]) });
                }
            }
        }
        let textDots: RhinoTextDot[] = [];

        // Fallback: parse metadata on main thread only if worker did not populate layers
        if (!layers || layers.length === 0) {
            const meta = await extractRhinoMetadata(buffer);
            if (meta.unitId !== 4) unitId = meta.unitId;
            if (meta.docStrings.length > 0) docStrings.push(...meta.docStrings);
            layers = meta.layers;
            textDots = meta.textDots;
        }

        // Material pooling and block instance attribute normalization
        const materialPool = new Map<string, THREE.Material>();

        model.traverse((child: any) => {
            child.matrixAutoUpdate = false;
            // Hide raw canvas sprites only when TextDotManager renders crisp CSS2D badges
            if ((child as any).isSprite || child.constructor?.name === 'Sprite') {
                child.visible = textDots.length === 0;
                return;
            }
            const isRenderable = (child as any).isMesh || (child as any).isLine || (child as any).isPoints || child instanceof THREE.Mesh || child instanceof THREE.Line || child instanceof THREE.Points;
            if (isRenderable) {
                child.frustumCulled = true;
                const attrs = child.userData?.attributes || {};
                const blockDef = child.parent?.userData?.name || child.parent?.name || attrs.instanceDefinitionName;
                if (blockDef && !attrs.definitionName) {
                    attrs.definitionName = blockDef;
                    child.userData.definitionName = blockDef;
                }
                child.userData.attributes = attrs;

                if (child instanceof THREE.Mesh && child.material) {
                    const mat = child.material as THREE.MeshStandardMaterial;
                    const c = mat.color ? mat.color.getHexString() : 'cccccc';
                    const key = `${c}_${mat.roughness ?? 0.5}_${mat.metalness ?? 0.1}_${mat.opacity ?? 1}_${mat.transparent}`;
                    
                    let pooled = materialPool.get(key);
                    if (!pooled) {
                        mat.side = THREE.DoubleSide;
                        (mat as any).clippingPlanes = null;
                        mat.needsUpdate = true;
                        materialPool.set(key, mat);
                    } else {
                        child.material = pooled;
                    }
                }
            }
        });

        model.updateMatrixWorld(true);

        // Store units, docStrings, layers, and textDots on model
        model.userData.units = unitId;
        model.userData.docStrings = docStrings;
        model.userData.layers = layers;
        model.userData.textDots = textDots;

        this.enrichMetadata(model);

        if (selectedLayers) {
            const toRemove: any[] = [];
            model.traverse((child: any) => {
                if (child instanceof THREE.Mesh) {
                    const lIdx = child.userData?.layerIndex ?? child.userData?.attributes?.layerIndex;
                    if (lIdx !== undefined && !selectedLayers.has(lIdx)) {
                        toRemove.push(child);
                    }
                }
            });
            toRemove.forEach((child) => {
                if (child.parent) child.parent.remove(child);
                if (child.geometry) child.geometry.dispose();
            });
        }

        if (onChunk) {
            const meshes: THREE.Mesh[] = [];
            model.traverse((c: any) => {
                if (c instanceof THREE.Mesh) {
                    meshes.push(c);
                }
            });
            if (meshes.length > 0) {
                const batchSize = 150;
                for (let i = 0; i < meshes.length; i += batchSize) {
                    const chunk = meshes.slice(i, i + batchSize);
                    onChunk(chunk, Math.min(i + batchSize, meshes.length), meshes.length, model);
                }
            }
        }

        // Export processed geometry to GLB for background IndexedDB caching (for files under 80MB)
        const exportGLB = async (): Promise<ArrayBuffer | undefined> => {
            let totalVertices = 0;
            model.traverse((child: any) => {
                if (child.geometry?.attributes?.position) {
                    totalVertices += child.geometry.attributes.position.count;
                }
            });
            if (totalVertices > 3_000_000) return undefined;
            try {
                // Ensure model.userData contains clean, serializable properties for extras
                const serializedLayers = JSON.parse(JSON.stringify(layers));
                const serializedTextDots = JSON.parse(JSON.stringify(textDots));
                const serializedDocStrings = JSON.parse(JSON.stringify(docStrings));

                // Clone with normalized scale (1,1,1) and position (0,0,0) so active model is never detached or double-scaled
                const exportModel = model.clone(true);
                exportModel.position.set(0, 0, 0);
                exportModel.rotation.set(0, 0, 0);
                exportModel.scale.set(1, 1, 1);
                exportModel.traverse((child: any) => {
                    child.visible = true;
                });
                exportModel.updateMatrix();
                exportModel.updateMatrixWorld(true);

                exportModel.userData = {
                    layers: serializedLayers,
                    textDots: serializedTextDots,
                    units: unitId,
                    docStrings: serializedDocStrings
                };

                // Wrap in a Scene so GLTFExporter populates scenes[0].extras
                const exportScene = new THREE.Scene();
                exportScene.name = model.name || 'RhinoModel';
                exportScene.userData = {
                    layers: serializedLayers,
                    textDots: serializedTextDots,
                    units: unitId,
                    docStrings: serializedDocStrings
                };
                exportScene.add(exportModel);

                const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
                const exporter = new GLTFExporter();
                const glb = await new Promise<ArrayBuffer>((resolve) => {
                    exporter.parse(
                        exportScene,
                        (res) => resolve(res as ArrayBuffer),
                        () => resolve(undefined as any),
                        { binary: true, onlyVisible: false }
                    );
                });

                // Dispose temporary exportScene and exportModel wrapper
                exportScene.remove(exportModel);
                return glb;
            } catch {
                return undefined;
            }
        };

        return {
            model,
            units: unitId,
            docStrings,
            exportGLB
        };
        } finally {
            this.activeSelectedLayers = null;
        }
        return {
            model: null as any,
            units: 4,
            docStrings: []
        };
    }

    private enrichMetadata(root: THREE.Object3D, gltf?: any): void {
        let jsonExtras = (gltf?.parser?.json as any)?.extras || 
                         (gltf?.parser?.json as any)?.scenes?.[0]?.extras || 
                         root.userData || 
                         gltf?.userData;

        // GLTFExporter saves Group extras to nodes[0].extras when root is a Group
        if ((!jsonExtras?.layers || jsonExtras.layers.length === 0) && gltf?.parser?.json?.nodes) {
            const nodeWithLayers = gltf.parser.json.nodes.find((n: any) => n?.extras?.layers && Array.isArray(n.extras.layers) && n.extras.layers.length > 0);
            if (nodeWithLayers) {
                jsonExtras = nodeWithLayers.extras;
            }
        }

        // Also check if any immediate or descendant child under root carries the layers array
        if (!jsonExtras?.layers || jsonExtras.layers.length === 0) {
            root.traverse((c: any) => {
                if ((!jsonExtras?.layers || jsonExtras.layers.length === 0) && Array.isArray(c.userData?.layers) && c.userData.layers.length > 0) {
                    jsonExtras = c.userData;
                }
            });
        }

        if (jsonExtras?.layers && Array.isArray(jsonExtras.layers) && jsonExtras.layers.length > 0) {
            root.userData.layers = jsonExtras.layers;
        }
        if (jsonExtras?.textDots && Array.isArray(jsonExtras.textDots)) {
            root.userData.textDots = jsonExtras.textDots;
        }
        if (jsonExtras?.units !== undefined && root.userData.units === undefined) {
            root.userData.units = jsonExtras.units;
        }
        if (jsonExtras?.docStrings && (!root.userData.docStrings || root.userData.docStrings.length === 0)) {
            root.userData.docStrings = jsonExtras.docStrings;
        }

        const layerMap = new Map<number, { id: string | number, name: string, color: any, visible: boolean, index: number }>();
        if (Array.isArray(root.userData?.layers)) {
            root.userData.layers.forEach((l: any, idx: number) => {
                const id = l.index !== undefined ? l.index : idx;
                layerMap.set(id, l);
                if (l.originalIndex !== undefined) {
                    layerMap.set(l.originalIndex, l);
                }
            });
        }

        let meshIdxOrder = 0;
        root.traverse((child: any) => {
            const isRenderable = (child as any).isMesh || (child as any).isLine || (child as any).isPoints || child instanceof THREE.Mesh || child instanceof THREE.Line || child instanceof THREE.Points;
            if (isRenderable) {
                let attrs = child.userData?.attributes || {};
                let layerIdx = child.userData?.layerIndex ?? attrs?.layerIndex ?? attrs?.LayerIndex;

                if (layerIdx === undefined && child.parent?.userData?.attributes?.layerIndex !== undefined) {
                    layerIdx = child.parent.userData.attributes.layerIndex;
                }

                if (layerIdx === undefined && child.name) {
                    const nameMatch = child.name?.match(/layer[_-]?(\d+)/i);
                    if (nameMatch) {
                        layerIdx = parseInt(nameMatch[1], 10);
                    }
                }

                if (layerIdx === undefined) {
                    layerIdx = 0;
                }

                let layerObj = layerMap.get(layerIdx);
                if (!layerObj && typeof layerIdx === 'number' && (root.userData?.layers as any[])?.[layerIdx]) {
                    layerObj = (root.userData.layers as any[])[layerIdx];
                }

                if (!layerObj) {
                    // Recover original layer name preserved in mesh attributes or child userData
                    const recoveredName = attrs?.layerName || child.userData?.layer || (child.name && !child.name.toLowerCase().startsWith('object_') && !child.name.toLowerCase().startsWith('layer') ? child.name : null);
                    const matColor = child.material?.color ? { r: Math.round(child.material.color.r * 255), g: Math.round(child.material.color.g * 255), b: Math.round(child.material.color.b * 255) } : { r: 200, g: 200, b: 200 };

                    layerObj = {
                        id: `layer-${layerIdx}`,
                        index: layerIdx,
                        name: recoveredName || `Layer ${layerIdx}`,
                        color: matColor,
                        visible: true
                    };
                    layerMap.set(layerIdx, layerObj);
                }

                const layerName = layerObj.name;
                const layerId = String(layerObj.id);

                child.userData.layerIndex = layerIdx;
                child.userData.layer = layerName;
                child.userData.layerId = layerId;

                attrs.layerIndex = layerIdx;
                attrs.layerName = layerName;
                attrs.layerId = layerId;
                if (!attrs.name) {
                    attrs.name = child.name || `Object_${meshIdxOrder++}`;
                }
                child.userData.attributes = attrs;
            }
        });

        if (!root.userData.layers || root.userData.layers.length === 0) {
            root.userData.layers = Array.from(layerMap.values());
        }
    }
}


