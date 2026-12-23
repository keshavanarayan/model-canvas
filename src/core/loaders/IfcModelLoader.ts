import * as THREE from 'three';
import { GeometryProcessor, decodeInstancedShard } from '@ifc-lite/geometry';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import type { DocUserText } from '../../shared/Types';

/**
 * Loads Industry Foundation Classes (.ifc) models using @ifc-lite
 * with multi-core parallel streaming Web Workers and GLB caching.
 */
export class IfcModelLoader {
    private gltfLoader: GLTFLoader;
    private gltfExporter: GLTFExporter;
    private processorPromise: Promise<GeometryProcessor> | null = null;

    constructor() {
        this.gltfLoader = new GLTFLoader();
        this.gltfExporter = new GLTFExporter();
        if (typeof window !== 'undefined') {
            this.prewarm();
        }
    }

    private async getGeometryProcessor(): Promise<GeometryProcessor> {
        if (!this.processorPromise) {
            this.processorPromise = (async () => {
                const processor = new GeometryProcessor({
                    enableInstancing: true,
                    tessellationQuality: 'medium',
                    skipSmallCuts: true
                });
                await processor.init();
                return processor;
            })();
        }
        return this.processorPromise;
    }

    /**
     * Pre-warms the IFC-Lite WASM module and worker pool.
     */
    public prewarm(): void {
        try {
            this.getGeometryProcessor().catch(() => {});
        } catch { }
    }

    public isRawIfcText(buffer: ArrayBuffer): boolean {
        if (!buffer || buffer.byteLength < 10) return false;
        const checkLen = Math.min(buffer.byteLength, 2048);
        const headerBytes = new Uint8Array(buffer, 0, checkLen);
        const headerStr = String.fromCharCode(...headerBytes).toUpperCase();
        return (
            headerStr.includes('ISO-10303-21') ||
            headerStr.includes('HEADER;') ||
            headerStr.includes('FILE_DESCRIPTION') ||
            headerStr.includes('FILE_SCHEMA')
        );
    }

    public extractIfcCategories(buffer: ArrayBuffer): Array<{ index: number; name: string; count: number; visible: boolean }> {
        if (!buffer || buffer.byteLength === 0) return [];
        const dec = new TextDecoder('latin1');
        const sampleLen = Math.min(buffer.byteLength, 25 * 1024 * 1024);
        const text = dec.decode(new Uint8Array(buffer, 0, sampleLen));

        const counts = new Map<string, number>();
        const regex = /= *([A-Za-z0-9_]+) *\(/g;
        let m: RegExpExecArray | null;
        while ((m = regex.exec(text)) !== null) {
            const raw = m[1];
            if (raw.startsWith('IFC') || raw.startsWith('Ifc')) {
                if (/^(IFCOWNERHISTORY|IFCPERSON|IFCORGANIZATION|IFCAPPLICATION|IFCUNIT|IFCSIUNIT|IFCMEASURE|IFCCARTESIAN|IFCDIRECTION|IFCAXIS2|IFCLOCAL|IFCPOLYLINE|IFCTRIMMED|IFCLINE|IFCPLANE|IFCGEOMETRIC|IFCPRODUCTDEFINITION|IFCREL|IFCPROPERTY|IFCCOLOUR|IFCMATERIAL|IFCSHAPEREPRESENTATION|IFCTEXTURE|IFCCONVERSATION|IFCPRESENTATION)/i.test(raw)) {
                    continue;
                }
                const normalized = raw.charAt(0).toUpperCase() + raw.slice(1);
                counts.set(normalized, (counts.get(normalized) || 0) + 1);
            }
        }

        const categories: Array<{ index: number; name: string; count: number; visible: boolean }> = [];
        let idx = 0;
        for (const [name, count] of counts.entries()) {
            categories.push({
                index: idx++,
                name,
                count,
                visible: true
            });
        }
        return categories;
    }

    public isIfcFile(fileIdentifier: string, buffer: ArrayBuffer): boolean {
        const clean = fileIdentifier.split('?')[0].split('#')[0].toLowerCase();
        if (clean.endsWith('.ifc') || clean.includes('.ifc') || clean.endsWith('.frag')) return true;

        if (buffer && buffer.byteLength > 16) {
            if (this.isRawIfcText(buffer)) {
                return true;
            }
        }
        return false;
    }

    public async load(
        buffer: ArrayBuffer,
        onProgress?: (msg: string, pct: number) => void,
        onChunk?: (chunkMeshes: THREE.Mesh[], count: number, total: number, root?: THREE.Object3D) => void,
        selectedCategories?: Set<string> | null
    ): Promise<{ model: THREE.Object3D, units: number, docStrings: DocUserText[], processedBuffer?: ArrayBuffer, exportGLB?: () => Promise<ArrayBuffer | undefined> }> {
        const isIfcText = this.isRawIfcText(buffer);

        // 1. Fast-path: If buffer is cached GLB (0x46546C67 = 'glTF')
        if (!isIfcText) {
            const isAlreadyGLB = buffer.byteLength > 12 && new DataView(buffer).getUint32(0, true) === 0x46546C67;
            if (isAlreadyGLB) {
                if (onProgress) onProgress('Loading cached building geometry...', 70);
                return new Promise((resolve, reject) => {
                    this.gltfLoader.parse(
                        buffer,
                        '',
                        (gltf) => {
                            const root = gltf.scene;
                            this.normalizeModel(root);
                            this.enrichMetadata(root);
                            if (selectedCategories) {
                                const toRemove: THREE.Object3D[] = [];
                                root.traverse((child: any) => {
                                    if (child instanceof THREE.Mesh) {
                                        const typeName = child.userData?.ifcType || child.name?.split('_')[0];
                                        if (typeName && !selectedCategories.has(typeName)) {
                                            toRemove.push(child);
                                        }
                                    }
                                });
                                toRemove.forEach((child) => {
                                    if (child.parent) child.parent.remove(child);
                                    if (child instanceof THREE.Mesh && child.geometry) {
                                        child.geometry.dispose();
                                    }
                                });
                            }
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
        }

        // 2. Parallel Streaming Parsing with @ifc-lite
        if (onProgress) onProgress('Initializing multi-core geometry workers...', 25);

        const processor = await this.getGeometryProcessor();
        const uint8 = new Uint8Array(buffer);
        const root = new THREE.Group();
        root.name = 'IFC_Model';
        root.rotation.x = Math.PI / 2;
        root.updateMatrixWorld(true);

        let currentProgressPct = 25;
        const reportProgress = (msg: string, targetPct: number) => {
            currentProgressPct = Math.max(currentProgressPct, targetPct);
            if (onProgress) onProgress(`${msg} ${currentProgressPct}%`, currentProgressPct);
        };

        const stream = processor.processAdaptive(uint8, {
            batchSize: 200
        });

        // Shared material pool to prevent 10,000+ shader re-compilations and draw call switches
        const materialCache = new Map<string, THREE.MeshStandardMaterial>();
        const getOrCreateMaterial = (colorArray?: [number, number, number, number] | number[] | null): THREE.MeshStandardMaterial => {
            const r = colorArray ? Math.round(colorArray[0] * 255) : 217;
            const g = colorArray ? Math.round(colorArray[1] * 255) : 217;
            const b = colorArray ? Math.round(colorArray[2] * 255) : 217;
            const a = colorArray ? Math.round(colorArray[3] * 100) / 100 : 1.0;
            const key = `${r}_${g}_${b}_${a}`;
            let mat = materialCache.get(key);
            if (!mat) {
                mat = new THREE.MeshStandardMaterial({
                    color: new THREE.Color(r / 255, g / 255, b / 255),
                    opacity: a,
                    transparent: a < 0.95,
                    roughness: 0.45,
                    metalness: 0.1,
                    side: THREE.DoubleSide
                });
                materialCache.set(key, mat);
            }
            return mat;
        };

        for await (const event of stream) {
            if (event.type === 'batch') {
                const batchMeshes: THREE.Mesh[] = [];
                if (event.meshes && event.meshes.length > 0) {
                    for (const meshData of event.meshes) {
                        if (!meshData.positions || meshData.positions.length === 0) continue;
                        if (selectedCategories && meshData.ifcType && !selectedCategories.has(meshData.ifcType)) continue;
                        const geom = new THREE.BufferGeometry();
                        geom.setAttribute('position', new THREE.BufferAttribute(meshData.positions, 3));
                        if (meshData.normals && meshData.normals.length === meshData.positions.length) {
                            geom.setAttribute('normal', new THREE.BufferAttribute(meshData.normals, 3));
                        } else {
                            geom.computeVertexNormals();
                        }
                        if (meshData.indices && meshData.indices.length > 0) {
                            geom.setIndex(new THREE.BufferAttribute(meshData.indices, 1));
                        }
                        if (meshData.origin) {
                            geom.translate(meshData.origin[0], meshData.origin[1], meshData.origin[2]);
                        }
                        const material = getOrCreateMaterial(meshData.color);
                        const mesh = new THREE.Mesh(geom, material);
                        mesh.userData.expressId = meshData.expressId;
                        mesh.userData.ifcType = meshData.ifcType || 'IfcElement';
                        mesh.name = `${meshData.ifcType || 'IfcElement'}_${meshData.expressId}`;
                        root.add(mesh);
                        batchMeshes.push(mesh);
                    }
                }

                if (event.instancedShards && event.instancedShards.length > 0) {
                    for (const shardBuffer of event.instancedShards) {
                        try {
                            const shard = decodeInstancedShard(shardBuffer);
                            for (let tIdx = 0; tIdx < shard.templates.length; tIdx++) {
                                const tmpl = shard.templates[tIdx];
                                if (!tmpl.positions || tmpl.positions.length === 0) continue;
                                const tmplGeom = new THREE.BufferGeometry();
                                tmplGeom.setAttribute('position', new THREE.BufferAttribute(tmpl.positions, 3));
                                if (tmpl.normals && tmpl.normals.length === tmpl.positions.length) {
                                    tmplGeom.setAttribute('normal', new THREE.BufferAttribute(tmpl.normals, 3));
                                } else {
                                    tmplGeom.computeVertexNormals();
                                }
                                if (tmpl.indices && tmpl.indices.length > 0) {
                                    tmplGeom.setIndex(new THREE.BufferAttribute(tmpl.indices, 1));
                                }
                                if (tmpl.origin) {
                                    tmplGeom.translate(tmpl.origin[0], tmpl.origin[1], tmpl.origin[2]);
                                }

                                const matchingInstances = shard.instances.filter(inst => inst.templateIndex === tIdx);
                                if (matchingInstances.length === 0) continue;

                                if (matchingInstances.length === 1) {
                                    const inst = matchingInstances[0];
                                    const mat = getOrCreateMaterial(inst.color);
                                    const singleMesh = new THREE.Mesh(tmplGeom, mat);
                                    const mat4 = new THREE.Matrix4().fromArray(inst.transform);
                                    singleMesh.applyMatrix4(mat4);
                                    singleMesh.userData.expressId = inst.entityId;
                                    singleMesh.userData.ifcType = 'IfcElement';
                                    singleMesh.name = `IfcElement_${inst.entityId}`;
                                    root.add(singleMesh);
                                    batchMeshes.push(singleMesh);
                                } else {
                                    const instMat = getOrCreateMaterial(matchingInstances[0].color);
                                    const instancedMesh = new THREE.InstancedMesh(tmplGeom, instMat, matchingInstances.length);
                                    instancedMesh.userData.expressIds = [];
                                    for (let i = 0; i < matchingInstances.length; i++) {
                                        const inst = matchingInstances[i];
                                        const mat4 = new THREE.Matrix4().fromArray(inst.transform);
                                        instancedMesh.setMatrixAt(i, mat4);
                                        if (inst.color) {
                                            instancedMesh.setColorAt(i, new THREE.Color(inst.color[0], inst.color[1], inst.color[2]));
                                        }
                                        instancedMesh.userData.expressIds.push(inst.entityId);
                                    }
                                    instancedMesh.instanceMatrix.needsUpdate = true;
                                    if (instancedMesh.instanceColor) instancedMesh.instanceColor.needsUpdate = true;
                                    instancedMesh.userData.ifcType = 'IfcElement';
                                    instancedMesh.name = `IfcInstancedGroup_${matchingInstances[0].entityId}`;
                                    root.add(instancedMesh);
                                    batchMeshes.push(instancedMesh);
                                }
                            }
                        } catch (shardErr) {
                            console.warn('[IfcModelLoader] Shard decode note:', shardErr);
                        }
                    }
                }

                const pct = Math.min(85, Math.round(30 + (event.totalSoFar / Math.max(1, event.totalSoFar + 50)) * 55));
                reportProgress(`Streaming building elements (${event.totalSoFar} meshes)...`, pct);
                if (batchMeshes.length > 0 && onChunk) {
                    onChunk(batchMeshes, event.totalSoFar, event.totalSoFar + 50, root);
                }
            } else if (event.type === 'complete') {
                reportProgress('Constructing 3D scene...', 88);
            }
        }

        // 3. Extract BIM Layers & Metadata
        reportProgress('Reading BIM classifications & levels...', 92);
        let extractedStoreys: Array<{ name: string; elevation: number; expressId: number }> = [];
        let elementStoreyMap = new Map<number, { name: string; elevation: number }>();
        if (isIfcText) {
            try {
                const extracted = this.extractIfcStoreys(buffer);
                extractedStoreys = extracted.storeys;
                elementStoreyMap = extracted.elementStoreyMap;
            } catch (err) {
                console.warn('[IfcModelLoader] Spatial storey extraction note:', err);
            }
        }
        this.enrichMetadata(root, extractedStoreys, elementStoreyMap);

        // 4. Enforce AEC Z-Up Orientation (+90 deg on X) and Double-Sided Rendering
        this.normalizeModel(root);

        const exportGLB = async (): Promise<ArrayBuffer | undefined> => {
            const clone = root.clone(true);
            clone.rotation.x = 0;
            clone.updateMatrixWorld(true);
            return this.exportToGLB(clone);
        };

        if (onProgress) onProgress('Ready', 100);

        return {
            model: root,
            units: 4, // IFC default meters
            docStrings: [],
            exportGLB
        };
    }

    private normalizeModel(root: THREE.Object3D): void {
        root.rotation.x = Math.PI / 2;
        root.updateMatrixWorld(true);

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
    }

    public extractIfcStoreys(buffer: ArrayBuffer): {
        storeys: Array<{ name: string; elevation: number; expressId: number }>;
        elementStoreyMap: Map<number, { name: string; elevation: number }>;
    } {
        const result = {
            storeys: [] as Array<{ name: string; elevation: number; expressId: number }>,
            elementStoreyMap: new Map<number, { name: string; elevation: number }>()
        };

        if (!buffer || buffer.byteLength === 0) return result;

        const dec = new TextDecoder('latin1');
        const maxScanBytes = Math.min(buffer.byteLength, 100 * 1024 * 1024);
        const text = dec.decode(new Uint8Array(buffer, 0, maxScanBytes));

        // 1. Determine length unit scale (meters)
        let lengthUnitScale = 1.0;
        const siUnitMatch = text.match(/IFCSIUNIT\s*\(\s*\*\s*,\s*\.LENGTHUNIT\.\s*,\s*(\.[A-Z0-9_]+\.|\$)\s*,\s*\.METRE\.\s*\)/i);
        if (siUnitMatch) {
            const prefix = siUnitMatch[1].toUpperCase();
            if (prefix.includes('MILLI')) lengthUnitScale = 0.001;
            else if (prefix.includes('CENTI')) lengthUnitScale = 0.01;
            else if (prefix.includes('DECI')) lengthUnitScale = 0.1;
            else if (prefix.includes('KILO')) lengthUnitScale = 1000.0;
        } else {
            const convUnitMatch = text.match(/IFCCONVERSIONBASEDUNIT\s*\([^,]+,\s*\.LENGTHUNIT\.\s*,\s*['"]([A-Za-z0-9_]+)['"]/i);
            if (convUnitMatch) {
                const uName = convUnitMatch[1].toUpperCase();
                if (uName.includes('FOOT') || uName.includes('FEET')) lengthUnitScale = 0.3048;
                else if (uName.includes('INCH')) lengthUnitScale = 0.0254;
            }
        }

        const parseStepArgs = (argsStr: string): string[] => {
            const args: string[] = [];
            let cur = '';
            let inStr = false;
            let depth = 0;
            for (let i = 0; i < argsStr.length; i++) {
                const c = argsStr[i];
                if (c === "'") {
                    if (inStr && argsStr[i + 1] === "'") {
                        cur += "'";
                        i++;
                    } else {
                        inStr = !inStr;
                    }
                } else if (!inStr && (c === '(' || c === '[')) {
                    depth++;
                    cur += c;
                } else if (!inStr && (c === ')' || c === ']')) {
                    depth--;
                    cur += c;
                } else if (!inStr && depth === 0 && c === ',') {
                    args.push(cur.trim());
                    cur = '';
                } else {
                    cur += c;
                }
            }
            if (cur.length > 0) args.push(cur.trim());
            return args;
        };

        // 2. Extract IFCBUILDINGSTOREY records
        const storeyRegex = /#(\d+)\s*=\s*IFCBUILDINGSTOREY\s*\(([^;]+)\);/gi;
        const storeyById = new Map<number, { name: string; elevation: number; expressId: number }>();
        let match: RegExpExecArray | null;

        while ((match = storeyRegex.exec(text)) !== null) {
            const expressId = parseInt(match[1], 10);
            const args = parseStepArgs(match[2]);

            const nameArg = args[2] && args[2] !== '$' ? args[2].replace(/^'|'$/g, '') : '';
            const longNameArg = args[7] && args[7] !== '$' ? args[7].replace(/^'|'$/g, '') : '';
            const name = nameArg || longNameArg || `Storey #${expressId}`;

            let elevation = 0;
            if (args[9] && args[9] !== '$') {
                const rawElev = parseFloat(args[9].replace(/[^0-9.-]/g, ''));
                if (!isNaN(rawElev)) {
                    elevation = rawElev * lengthUnitScale;
                }
            }

            const storeyData = { name, elevation, expressId };
            storeyById.set(expressId, storeyData);
            result.storeys.push(storeyData);
        }

        result.storeys.sort((a, b) => a.elevation - b.elevation);

        // 3. Extract IFCRELCONTAINEDINSPATIALSTRUCTURE records
        const relRegex = /= *IFCRELCONTAINEDINSPATIALSTRUCTURE\s*\(([^;]+)\);/gi;
        while ((match = relRegex.exec(text)) !== null) {
            const args = parseStepArgs(match[1]);
            if (args.length >= 6) {
                const relatedElementsArg = args[4];
                const relatingStructureArg = args[5];

                const storeyIdMatch = relatingStructureArg.match(/#(\d+)/);
                if (storeyIdMatch) {
                    const storeyId = parseInt(storeyIdMatch[1], 10);
                    const storey = storeyById.get(storeyId);
                    if (storey) {
                        const idRegex = /#(\d+)/g;
                        let elemMatch: RegExpExecArray | null;
                        while ((elemMatch = idRegex.exec(relatedElementsArg)) !== null) {
                            const elemId = parseInt(elemMatch[1], 10);
                            result.elementStoreyMap.set(elemId, storey);
                        }
                    }
                }
            }
        }

        return result;
    }

    private enrichMetadata(
        root: THREE.Object3D,
        storeys?: Array<{ name: string; elevation: number; expressId: number }>,
        elementStoreyMap?: Map<number, { name: string; elevation: number }>
    ): void {
        const layerMap = new Map<string, { id: number, name: string, color: string, visible: boolean }>();
        let nextLayerId = 0;

        const defaultPalette: Record<string, string> = {
            'IfcWall': '#e2e8f0',
            'IfcWallStandardCase': '#e2e8f0',
            'IfcSlab': '#94a3b8',
            'IfcDoor': '#b45309',
            'IfcWindow': '#38bdf8',
            'IfcColumn': '#64748b',
            'IfcBeam': '#475569',
            'IfcRoof': '#dc2626',
            'IfcStair': '#a8a29e',
            'IfcStairFlight': '#a8a29e',
            'IfcRailing': '#78716c',
            'IfcCovering': '#d6d3d1',
            'IfcCurtainWall': '#0284c7',
            'IfcPlate': '#64748b',
            'IfcMember': '#475569',
            'IfcFooting': '#71717a',
            'IfcSpace': '#fef08a',
            'IfcBuildingElementProxy': '#a1a1aa'
        };

        const hasStoreys = storeys && storeys.length > 0;
        const storeyList = hasStoreys ? storeys.map(s => ({ name: s.name, elevation: s.elevation })) : ((root.userData.storeys as any[]) || []);

        root.traverse((child: any) => {
            if (child instanceof THREE.Mesh) {
                let typeName = child.userData.ifcType;
                if (!typeName && child.name) {
                    const match = child.name.match(/^(Ifc[a-zA-Z0-9]+)/i);
                    if (match) {
                        typeName = match[1];
                        child.userData.ifcType = typeName;
                    }
                }
                typeName = typeName || 'IfcElement';

                if (!child.userData.expressId && child.name) {
                    const idMatch = child.name.match(/_([0-9]+)$/);
                    if (idMatch) {
                        child.userData.expressId = parseInt(idMatch[1], 10);
                    }
                }

                // Spatial Storey Assignment
                if (child.userData.expressId && elementStoreyMap && elementStoreyMap.has(child.userData.expressId)) {
                    const s = elementStoreyMap.get(child.userData.expressId)!;
                    child.userData.storey = s.name;
                    child.userData.storeyName = s.name;
                    child.userData.storeyElevation = s.elevation;
                } else if (hasStoreys && storeys.length > 0 && !child.userData.storeyName) {
                    if (!child.geometry.boundingBox) child.geometry.computeBoundingBox();
                    const bb = child.geometry.boundingBox;
                    if (bb) {
                        const midZ = (bb.min.z + bb.max.z) / 2;
                        let assigned = storeys[0];
                        for (let i = 0; i < storeys.length; i++) {
                            if (midZ >= storeys[i].elevation - 0.5) {
                                assigned = storeys[i];
                            } else {
                                break;
                            }
                        }
                        child.userData.storey = assigned.name;
                        child.userData.storeyName = assigned.name;
                        child.userData.storeyElevation = assigned.elevation;
                    }
                }

                if (!layerMap.has(typeName)) {
                    const color = defaultPalette[typeName] || '#94a3b8';
                    layerMap.set(typeName, {
                        id: nextLayerId++,
                        name: typeName,
                        color,
                        visible: true
                    });
                }
                const layerInfo = layerMap.get(typeName)!;
                child.userData.layerIndex = layerInfo.id;
                child.userData.attributes = {
                    name: child.name,
                    layerIndex: layerInfo.id,
                    expressId: child.userData.expressId,
                    storeyName: child.userData.storeyName,
                    storeyElevation: child.userData.storeyElevation
                };
            }
        });

        root.userData.layers = Array.from(layerMap.values());
        if (storeyList.length > 0) {
            root.userData.storeys = storeyList;
        }
    }

    private async exportToGLB(root: THREE.Object3D): Promise<ArrayBuffer | undefined> {
        return new Promise((resolve) => {
            try {
                const clone = root.clone(true);
                clone.traverse((child: any) => {
                    child.visible = true;
                });
                this.gltfExporter.parse(
                    clone,
                    (gltf) => {
                        if (gltf instanceof ArrayBuffer) {
                            resolve(gltf);
                        } else {
                            const blob = new Blob([JSON.stringify(gltf)], { type: 'model/gltf+json' });
                            blob.arrayBuffer().then(resolve).catch(() => resolve(undefined));
                        }
                    },
                    (error) => {
                        console.warn('[IfcModelLoader] GLB export note:', error);
                        resolve(undefined);
                    },
                    { binary: true, onlyVisible: false }
                );
            } catch {
                resolve(undefined);
            }
        });
    }
}
