import * as THREE from 'three';
import { DxfModelLoader } from './DxfModelLoader';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { DocUserText } from '../../shared/Types';

export interface CadModelData {
    layers: Array<{
        name: string;
        color_index: number;
        true_color?: number;
        is_visible: boolean;
        is_locked: boolean;
    }>;
    lines: Array<{
        start: { x: number; y: number; z: number };
        end: { x: number; y: number; z: number };
        layer: string;
        color_index?: number;
    }>;
    polylines: Array<{
        vertices: Array<{ x: number; y: number; z: number }>;
        is_closed: boolean;
        layer: string;
        color_index?: number;
    }>;
    circles: Array<{
        center: { x: number; y: number; z: number };
        radius: number;
        layer: string;
        color_index?: number;
    }>;
    arcs: Array<{
        center: { x: number; y: number; z: number };
        radius: number;
        start_angle: number;
        end_angle: number;
        layer: string;
        color_index?: number;
    }>;
    texts: Array<{
        text: string;
        raw_text: string;
        position: { x: number; y: number; z: number };
        height: number;
        rotation_deg: number;
        layer: string;
        color_index?: number;
        is_multiline: boolean;
    }>;
    insunits: number;
    total_entities: number;
}

interface LayerGeometryBucket {
    name: string;
    index: number;
    color: number;
    isAdaptive: boolean;
    aciColor: number;
    visible: boolean;
    linePositions: number[];
    textPlanes: THREE.Mesh[];
}

/**
 * Loads and renders Autodesk DWG binary CAD files in-browser.
 * Uses pure Rust WebAssembly (acadrust) and Three.js geometry batching.
 */
export class DwgModelLoader {
    private gltfLoader = new GLTFLoader();
    private warmWorker: Worker | null = null;
    private isWorkerBusy = false;

    constructor() {
        this.prewarm();
    }

    /**
     * Pre-warms the DWG Web Worker during idle browser time.
     */
    public prewarm(): void {
        if (typeof window === 'undefined') return;
        try {
            if (!this.warmWorker) {
                this.warmWorker = new Worker(new URL('./dwg.worker.ts', import.meta.url), { type: 'module' });
                this.warmWorker.postMessage({ type: 'PREWARM' });
            }
        } catch { }
    }

    /**
     * Checks if a given file name, URL, or buffer matches the Autodesk DWG format.
     */
    public isDwgFile(fileIdentifier: string, buffer?: ArrayBuffer): boolean {
        const clean = fileIdentifier.split('?')[0].split('#')[0].toLowerCase();
        if (clean.endsWith('.dwg') || clean.includes('.dwg')) return true;

        if (buffer && buffer.byteLength >= 6) {
            const bytes = new Uint8Array(buffer, 0, 6);
            if (bytes[0] === 0x41 && bytes[1] === 0x43 && bytes[2] === 0x31 && bytes[3] === 0x30) {
                return true;
            }
        }
        return false;
    }

    /**
     * Parses an ArrayBuffer of a DWG file (or cached GLB) and creates a Three.js scene.
     */
    public async load(
        buffer: ArrayBuffer,
        onProgress?: (msg: string, pct: number) => void
    ): Promise<{ model: THREE.Object3D; units: number; docStrings: DocUserText[]; processedBuffer?: ArrayBuffer }> {
        if (!buffer || typeof buffer.byteLength !== 'number' || buffer.byteLength === 0) {
            throw new Error('Invalid or empty file buffer provided for DWG loading.');
        }

        // Fast-path: If buffer is already cached GLB, parse via GLTFLoader
        if (buffer.byteLength > 12 && new DataView(buffer).getUint32(0, true) === 0x46546c67) {
            console.info('[DwgModelLoader] Buffer is cached GLB. Loading from GLTF cache.');
            return this.loadCachedGlb(buffer, onProgress);
        }

        console.info('[DwgModelLoader] Stage 1/3: Starting DWG parse via worker. Buffer size:', buffer.byteLength);
        if (onProgress) onProgress('Decoding DWG CAD binary...', 25);
        const cadData = await this.convertWithWorker(buffer, onProgress);
        console.info('[DwgModelLoader] Stage 2/3: Worker returned CAD data:', {
            layersCount: cadData.layers?.length,
            linesCount: cadData.lines?.length,
            polylinesCount: cadData.polylines?.length,
            circlesCount: cadData.circles?.length,
            arcsCount: cadData.arcs?.length,
            textsCount: cadData.texts?.length,
            insunits: cadData.insunits
        });

        if (onProgress) onProgress('Building 3D CAD scene...', 70);
        return this.buildScene(cadData, onProgress);
    }

    /**
     * Runs DWG decoding in a background Web Worker off the main UI thread.
     */
    private convertWithWorker(
        buffer: ArrayBuffer,
        onProgress?: (msg: string, pct: number) => void
    ): Promise<CadModelData> {
        return new Promise((resolve, reject) => {
            let worker: Worker;
            const usingWarm = Boolean(this.warmWorker && !this.isWorkerBusy);

            if (usingWarm) {
                worker = this.warmWorker!;
                this.isWorkerBusy = true;
            } else {
                try {
                    worker = new Worker(new URL('./dwg.worker.ts', import.meta.url), { type: 'module' });
                } catch (initErr) {
                    return reject(initErr);
                }
            }

            const cleanup = () => {
                try {
                    worker.terminate();
                } catch { }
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
                    resolve(data.cadData as CadModelData);
                } else if (data.type === 'ERROR') {
                    cleanup();
                    reject(new Error(data.error || 'DWG worker conversion error'));
                }
            };

            worker.onerror = (err) => {
                cleanup();
                reject(err);
            };

            const workerCopy = buffer.slice(0);
            worker.postMessage({ type: 'PARSE', buffer: workerCopy }, [workerCopy]);
        });
    }

    /**
     * Constructs the Three.js scene graph from decoded CadModelData.
     */
    private async buildScene(
        cadData: CadModelData,
        onProgress?: (msg: string, pct: number) => void
    ): Promise<{ model: THREE.Object3D; units: number; docStrings: DocUserText[]; processedBuffer?: ArrayBuffer }> {
        // Unit scale detection from AutoCAD $INSUNITS
        // 0=Unitless, 1=Inches, 2=Feet, 4=Millimeters, 5=Centimeters, 6=Meters
        let detectedUnitId = 4;
        if (cadData.insunits === 1) detectedUnitId = 8;
        else if (cadData.insunits === 2) detectedUnitId = 9;
        else if (cadData.insunits === 4) detectedUnitId = 2;
        else if (cadData.insunits === 5) detectedUnitId = 3;
        else if (cadData.insunits === 6) detectedUnitId = 4;

        const layerBuckets = new Map<string, LayerGeometryBucket>();
        const getOrCreateBucket = (layerName: string, colorIdx?: number, trueCol?: number): LayerGeometryBucket => {
            const key = layerName || '0';
            let bucket = layerBuckets.get(key);
            if (!bucket) {
                const resolved = DxfModelLoader.resolveColor(colorIdx, trueCol);
                bucket = {
                    name: key,
                    index: layerBuckets.size,
                    color: resolved.colorHex,
                    isAdaptive: resolved.isAdaptive,
                    aciColor: resolved.aci,
                    visible: true,
                    linePositions: [],
                    textPlanes: []
                };
                layerBuckets.set(key, bucket);
            }
            return bucket;
        };

        // 1. Populate layers from CAD table
        for (const layer of cadData.layers) {
            const b = getOrCreateBucket(layer.name, layer.color_index, layer.true_color);
            b.visible = layer.is_visible !== false;
        }

        // 2. Add line segments
        for (const line of cadData.lines) {
            const b = getOrCreateBucket(line.layer, line.color_index);
            b.linePositions.push(line.start.x, line.start.y, line.start.z, line.end.x, line.end.y, line.end.z);
        }

        // 3. Add polylines
        for (const poly of cadData.polylines) {
            const b = getOrCreateBucket(poly.layer, poly.color_index);
            const v = poly.vertices;
            if (v.length >= 2) {
                for (let i = 0; i < v.length - 1; i++) {
                    b.linePositions.push(v[i].x, v[i].y, v[i].z, v[i + 1].x, v[i + 1].y, v[i + 1].z);
                }
                if (poly.is_closed) {
                    b.linePositions.push(v[v.length - 1].x, v[v.length - 1].y, v[v.length - 1].z, v[0].x, v[0].y, v[0].z);
                }
            }
        }

        // 4. Add circles
        for (const circ of cadData.circles) {
            const b = getOrCreateBucket(circ.layer, circ.color_index);
            if (circ.radius > 0) {
                const segs = 32;
                let prevX = circ.center.x + circ.radius;
                let prevY = circ.center.y;
                for (let i = 1; i <= segs; i++) {
                    const theta = (i / segs) * Math.PI * 2;
                    const currX = circ.center.x + Math.cos(theta) * circ.radius;
                    const currY = circ.center.y + Math.sin(theta) * circ.radius;
                    b.linePositions.push(prevX, prevY, circ.center.z, currX, currY, circ.center.z);
                    prevX = currX;
                    prevY = currY;
                }
            }
        }

        // 5. Add arcs
        for (const arc of cadData.arcs) {
            const b = getOrCreateBucket(arc.layer, arc.color_index);
            if (arc.radius > 0) {
                const segs = 24;
                let endAngle = arc.end_angle;
                if (endAngle < arc.start_angle) endAngle += Math.PI * 2;
                const span = endAngle - arc.start_angle;
                let prevX = arc.center.x + Math.cos(arc.start_angle) * arc.radius;
                let prevY = arc.center.y + Math.sin(arc.start_angle) * arc.radius;
                for (let i = 1; i <= segs; i++) {
                    const theta = arc.start_angle + (i / segs) * span;
                    const currX = arc.center.x + Math.cos(theta) * arc.radius;
                    const currY = arc.center.y + Math.sin(theta) * arc.radius;
                    b.linePositions.push(prevX, prevY, arc.center.z, currX, currY, arc.center.z);
                    prevX = currX;
                    prevY = currY;
                }
            }
        }

        // 6. Add texts
        for (const text of cadData.texts) {
            const cleanText = DxfModelLoader.cleanCadText(text.text);
            if (!cleanText) continue;
            const b = getOrCreateBucket(text.layer, text.color_index);
            const height = Math.max(text.height || 0.25, 0.05);
            const textPlane = DxfModelLoader.createCADTextPlane(cleanText, height, b.color);
            if (textPlane) {
                textPlane.position.set(text.position.x, text.position.y, text.position.z + 0.005);
                textPlane.rotation.z = (text.rotation_deg * Math.PI) / 180;
                textPlane.userData.isCadText = true;
                textPlane.name = `CAD_Text_${cleanText.slice(0, 16)}`;
                b.textPlanes.push(textPlane);
            }
        }

        // Ensure visibility: If all buckets containing geometry are hidden, force them to visible
        const bucketsWithGeometry = Array.from(layerBuckets.values()).filter(b => b.linePositions.length > 0 || b.textPlanes.length > 0);
        const hasVisibleBucket = bucketsWithGeometry.some(b => b.visible);
        if (!hasVisibleBucket && bucketsWithGeometry.length > 0) {
            bucketsWithGeometry.forEach(b => { b.visible = true; });
        }

        // Construct Three.js Scene Graph
        const root = new THREE.Group();
        root.name = 'DWG_Model_Root';
        const layersList: any[] = [];
        let totalPrimitives = 0;

        layerBuckets.forEach((bucket) => {
            const hexColor = `#${bucket.color.toString(16).padStart(6, '0')}`;
            layersList.push({
                id: bucket.index,
                index: bucket.index,
                name: bucket.name,
                color: hexColor,
                visible: bucket.visible
            });

            // Layer line geometry
            if (bucket.linePositions.length >= 6) {
                const lineGeom = new THREE.BufferGeometry();
                lineGeom.setAttribute('position', new THREE.Float32BufferAttribute(bucket.linePositions, 3));
                const lineMat = new THREE.LineBasicMaterial({
                    color: bucket.color,
                    depthWrite: true,
                    polygonOffset: true,
                    polygonOffsetFactor: -1,
                    polygonOffsetUnits: -4
                });
                const lineMesh = new THREE.LineSegments(lineGeom, lineMat);
                lineMesh.name = `DWG_Lines_${bucket.name}`;
                lineMesh.userData.layerIndex = bucket.index;
                lineMesh.userData.attributes = { layerIndex: bucket.index, name: bucket.name };
                lineMesh.userData.isAdaptiveCadColor = bucket.isAdaptive;
                lineMesh.userData.aciColor = bucket.aciColor;
                lineMesh.userData.origCadColor = bucket.color;
                lineMesh.visible = bucket.visible;
                root.add(lineMesh);
                totalPrimitives += bucket.linePositions.length / 6;
            }

            // Layer text planes
            for (const textMesh of bucket.textPlanes) {
                textMesh.userData.layerIndex = bucket.index;
                textMesh.userData.attributes = { layerIndex: bucket.index, name: bucket.name };
                textMesh.userData.isAdaptiveCadColor = bucket.isAdaptive;
                textMesh.userData.aciColor = bucket.aciColor;
                textMesh.userData.origCadColor = bucket.color;
                textMesh.visible = bucket.visible;
                root.add(textMesh);
                totalPrimitives++;
            }
        });

        // Populate Prevue Standard Metadata
        root.userData.layers = layersList;
        root.userData.format = 'dwg';
        root.userData.units = detectedUnitId;
        const box = new THREE.Box3().setFromObject(root);
        if (!box.isEmpty()) {
            root.userData.sceneBounds = {
                min: [box.min.x, box.min.y, box.min.z],
                max: [box.max.x, box.max.y, box.max.z]
            };
        }

        console.info('[DwgModelLoader] Stage 3/3: Scene graph built:', {
            totalPrimitives,
            layerBucketsCount: layerBuckets.size,
            activeLayers: layersList.map(l => ({ name: l.name, visible: l.visible, color: l.color })),
            sceneBounds: root.userData.sceneBounds
        });

        if (onProgress) onProgress('Finalizing CAD display...', 100);

        return {
            model: root,
            units: detectedUnitId,
            docStrings: [
                { key: 'Format', value: 'AutoCAD DWG (.dwg)' },
                { key: 'Layers', value: String(layersList.length) },
                { key: 'Primitives', value: String(totalPrimitives) }
            ]
        };
    }

    /**
     * Loads a cached GLB representation of a previously parsed DWG model.
     */
    private async loadCachedGlb(
        glbBuffer: ArrayBuffer,
        onProgress?: (msg: string, pct: number) => void
    ): Promise<{ model: THREE.Object3D; units: number; docStrings: DocUserText[]; processedBuffer?: ArrayBuffer }> {
        if (onProgress) onProgress('Loading cached CAD geometry...', 70);
        return new Promise((resolve, reject) => {
            this.gltfLoader.parse(
                glbBuffer,
                '',
                (gltf) => {
                    const root = gltf.scene;
                    root.traverse((child: any) => {
                        if (child.isMesh && (child.name?.startsWith('CAD_Text_') || child.userData?.isCadText)) {
                            child.userData.isCadText = true;
                            if (child.material) {
                                child.material.transparent = true;
                                child.material.alphaTest = 0.5;
                                child.material.depthWrite = false;
                                child.material.side = THREE.DoubleSide;
                                child.material.userData = { isCadText: true };
                                child.material.needsUpdate = true;
                            }
                        }
                    });
                    resolve({
                        model: root,
                        units: 4,
                        docStrings: [
                            { key: 'Format', value: 'AutoCAD DWG (.dwg)' },
                            { key: 'Cached', value: 'IndexedDB GLB' }
                        ],
                        processedBuffer: glbBuffer
                    });
                },
                (err) => reject(err)
            );
        });
    }
}
