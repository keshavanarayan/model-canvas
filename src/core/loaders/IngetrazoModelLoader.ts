import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { unzipSync, strFromU8 } from 'fflate';
import type { DocUserText } from '../../shared/Types';

export interface IngetrazoParsedResult {
    model: THREE.Object3D;
    units: number;
    docStrings: DocUserText[];
    processedBuffer?: ArrayBuffer;
}

interface IngetrazoLayerMeta {
    id: string | number;
    index: number;
    name: string;
    color: string;
    visible: boolean;
}

/**
 * Loads and renders IngeTrazo (.igz, .ingetrazo) 3D architectural and engineering models in Prevue.
 * Unpacks the ZIP archive, decodes document.json scene hierarchy, materials, groups, and meshes,
 * and builds high-performance Three.js geometries following Z-Up AEC standards.
 */
export class IngetrazoModelLoader {
    private gltfLoader = new GLTFLoader();
    private gltfExporter = new GLTFExporter();

    /**
     * Pre-warms loader components.
     */
    public prewarm(): void {
        // Main-thread parser ready immediately
    }

    /**
     * Checks if a given file name, URL, or buffer matches the IngeTrazo (.igz) format.
     */
    public isIgzFile(fileIdentifier: string, buffer?: ArrayBuffer): boolean {
        const clean = fileIdentifier.split('?')[0].split('#')[0].toLowerCase();
        if (clean.endsWith('.igz') || clean.includes('.igz') || clean.endsWith('.ingetrazo') || clean.includes('.ingetrazo')) {
            return true;
        }

        if (buffer && buffer.byteLength >= 4) {
            const bytes = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 1024));
            // Check ZIP magic signature: PK\x03\x04 (0x50, 0x4B, 0x03, 0x04)
            if (bytes[0] === 0x50 && bytes[1] === 0x4B && bytes[2] === 0x03 && bytes[3] === 0x04) {
                const sliceStr = String.fromCharCode(...bytes);
                if (
                    sliceStr.includes('document.json') ||
                    sliceStr.includes('ingetrazo') ||
                    sliceStr.includes('scene.json') ||
                    sliceStr.includes('document_data')
                ) {
                    return true;
                }
            }
        }
        return false;
    }

    /**
     * Loads an IngeTrazo (.igz, .ingetrazo) model from an ArrayBuffer.
     * Restores directly from cached GLB buffer when available.
     */
    public async load(
        buffer: ArrayBuffer,
        onProgress?: (msg: string, pct: number) => void
    ): Promise<IngetrazoParsedResult> {
        if (onProgress) onProgress('Reading IngeTrazo package...', 10);

        // 1. Check if buffer is already a processed GLB cache
        if (buffer.byteLength >= 12) {
            const magic = new Uint32Array(buffer, 0, 1)[0];
            // 0x46546C67 is 'glTF' in little endian
            if (magic === 0x46546C67) {
                if (onProgress) onProgress('Restoring cached 3D model...', 40);
                return new Promise<IngetrazoParsedResult>((resolve, reject) => {
                    try {
                        this.gltfLoader.parse(
                            buffer,
                            '',
                            (gltf) => {
                                const model = gltf.scene || gltf.scenes[0];
                                model.traverse((child) => {
                                    if (child instanceof THREE.Mesh) {
                                        child.castShadow = true;
                                        child.receiveShadow = true;
                                        if (child.material) {
                                            child.material.side = THREE.DoubleSide;
                                        }
                                    }
                                });
                                if (onProgress) onProgress('Model ready.', 100);
                                resolve({
                                    model,
                                    units: 4, // Meters
                                    docStrings: [],
                                    processedBuffer: buffer
                                });
                            },
                            (err) => {
                                reject(err);
                            }
                        );
                    } catch (err) {
                        reject(err);
                    }
                });
            }
        }

        // 2. Unzip the .igz archive
        let unzipped: Record<string, Uint8Array>;
        try {
            unzipped = unzipSync(new Uint8Array(buffer));
        } catch (unzipErr: any) {
            throw new Error(`Failed to decompress IngeTrazo package: ${unzipErr?.message || unzipErr}`);
        }

        if (onProgress) onProgress('Parsing IngeTrazo document...', 35);

        // 3. Locate document.json inside archive
        let docJsonEntryKey: string | null = null;
        for (const key of Object.keys(unzipped)) {
            const lower = key.toLowerCase();
            if (lower === 'document.json' || lower.endsWith('/document.json') || lower.endsWith('\\document.json')) {
                docJsonEntryKey = key;
                break;
            }
        }

        if (!docJsonEntryKey) {
            // Check for scene.json fallback
            for (const key of Object.keys(unzipped)) {
                if (key.toLowerCase().endsWith('scene.json')) {
                    docJsonEntryKey = key;
                    break;
                }
            }
        }

        if (!docJsonEntryKey || !unzipped[docJsonEntryKey]) {
            throw new Error('Invalid IngeTrazo file: document.json not found in archive.');
        }

        let doc: any;
        try {
            const jsonText = strFromU8(unzipped[docJsonEntryKey]);
            doc = JSON.parse(jsonText);
        } catch (parseErr: any) {
            throw new Error(`Failed to parse IngeTrazo document.json: ${parseErr?.message || parseErr}`);
        }

        if (onProgress) onProgress('Constructing 3D geometry...', 55);

        // 4. Build Layers Registry
        const layerMap = new Map<string, IngetrazoLayerMeta>();
        const layersList: IngetrazoLayerMeta[] = [];

        const registerLayer = (name: string, rawColor?: any, visible: boolean = true): IngetrazoLayerMeta => {
            const cleanName = (name || 'Default').trim();
            if (layerMap.has(cleanName)) {
                return layerMap.get(cleanName)!;
            }
            const index = layersList.length;
            const colorHex = this.parseColorToHex(rawColor) || '#b8b5ad';
            const meta: IngetrazoLayerMeta = {
                id: `igz-layer-${index}`,
                index,
                name: cleanName,
                color: colorHex,
                visible: visible !== false
            };
            layerMap.set(cleanName, meta);
            layersList.push(meta);
            return meta;
        };

        // Pre-register defined document layers
        if (Array.isArray(doc.layers)) {
            doc.layers.forEach((l: any) => {
                if (typeof l === 'string') {
                    registerLayer(l);
                } else if (l && typeof l === 'object') {
                    registerLayer(l.name || l.title || `Layer ${layersList.length + 1}`, l.color, l.visible !== false);
                }
            });
        }

        if (layersList.length === 0) {
            registerLayer('Default', '#b8b5ad', true);
        }

        // 5. Build Material Cache
        const materialCache = new Map<string, THREE.Material>();
        const docMaterials = doc.materials || {};

        const getMaterial = (matDef?: any, defaultColorHex: string = '#d0cdc4'): THREE.Material => {
            let cacheKey = defaultColorHex;
            let diffuseColor = defaultColorHex;
            let opacity = 1.0;
            let transparent = false;

            if (typeof matDef === 'string') {
                if (matDef.startsWith('#') || matDef.startsWith('rgb')) {
                    diffuseColor = matDef;
                    cacheKey = matDef;
                } else if (docMaterials[matDef]) {
                    cacheKey = matDef;
                    const resolved = docMaterials[matDef];
                    if (resolved.color) {
                        diffuseColor = this.parseColorToHex(resolved.color) || defaultColorHex;
                    }
                    if (typeof resolved.opacity === 'number' && resolved.opacity < 1.0) {
                        opacity = resolved.opacity;
                        transparent = true;
                    }
                } else {
                    cacheKey = matDef;
                }
            } else if (matDef && typeof matDef === 'object') {
                if (matDef.color) {
                    diffuseColor = this.parseColorToHex(matDef.color) || defaultColorHex;
                }
                if (typeof matDef.opacity === 'number' && matDef.opacity < 1.0) {
                    opacity = matDef.opacity;
                    transparent = true;
                }
                cacheKey = `${diffuseColor}_${opacity}`;
            }

            if (materialCache.has(cacheKey)) {
                return materialCache.get(cacheKey)!;
            }

            const mat = new THREE.MeshStandardMaterial({
                color: new THREE.Color(diffuseColor),
                roughness: 0.65,
                metalness: 0.1,
                side: THREE.DoubleSide,
                transparent,
                opacity
            });
            materialCache.set(cacheKey, mat);
            return mat;
        };

        // 6. Build Scene Hierarchy
        const root = new THREE.Group();
        root.name = doc.name || 'IngeTrazo_Model';

        let meshCount = 0;

        // Helper to extract a 3D vertex coordinate tuple from varying schema layouts
        const getVertex = (vList: any, idx: number): [number, number, number] | null => {
            if (!vList) return null;
            if (Array.isArray(vList[idx])) {
                const row = vList[idx];
                return [Number(row[0]) || 0, Number(row[1]) || 0, Number(row[2]) || 0];
            }
            if (typeof vList[idx] === 'object' && vList[idx] !== null) {
                const item = vList[idx];
                return [Number(item.x) || 0, Number(item.y) || 0, Number(item.z) || 0];
            }
            if (typeof vList[idx * 3] === 'number') {
                return [vList[idx * 3], vList[idx * 3 + 1], vList[idx * 3 + 2]];
            }
            return null;
        };

        // Helper to parse a single mesh object into Three.js Mesh
        const parseMesh = (meshData: any, layerMeta: IngetrazoLayerMeta, groupName: string, groupMatDef?: any): THREE.Mesh | null => {
            if (!meshData) return null;

            const vertices = meshData.vertices || meshData.points || meshData.coords;
            const faces = meshData.faces || meshData.polygons || meshData.tris;

            if (!vertices || !faces || faces.length === 0) return null;

            const positions: number[] = [];

            for (const face of faces) {
                let vertexIndices: number[] = [];
                let directPoints: [number, number, number][] = [];

                if (Array.isArray(face)) {
                    if (face.length > 0 && typeof face[0] === 'number') {
                        vertexIndices = face;
                    } else if (face.length > 0 && (Array.isArray(face[0]) || typeof face[0] === 'object')) {
                        directPoints = face.map((p: any) => {
                            if (Array.isArray(p)) return [Number(p[0]) || 0, Number(p[1]) || 0, Number(p[2]) || 0];
                            return [Number(p.x) || 0, Number(p.y) || 0, Number(p.z) || 0];
                        });
                    }
                } else if (face && typeof face === 'object') {
                    const candidate = face.vertices || face.indices || face.points || face.loop;
                    if (Array.isArray(candidate)) {
                        if (candidate.length > 0 && typeof candidate[0] === 'number') {
                            vertexIndices = candidate;
                        } else if (candidate.length > 0) {
                            directPoints = candidate.map((p: any) => {
                                if (Array.isArray(p)) return [Number(p[0]) || 0, Number(p[1]) || 0, Number(p[2]) || 0];
                                return [Number(p.x) || 0, Number(p.y) || 0, Number(p.z) || 0];
                            });
                        }
                    }
                }

                // If vertex indices provided, map to 3D point tuples
                if (vertexIndices.length >= 3 && directPoints.length === 0) {
                    for (const idx of vertexIndices) {
                        const pt = getVertex(vertices, idx);
                        if (pt) directPoints.push(pt);
                    }
                }

                if (directPoints.length < 3) continue;

                // Triangulate polygon: fan triangulation for planar/convex faces
                const v0 = directPoints[0];
                for (let i = 1; i < directPoints.length - 1; i++) {
                    const v1 = directPoints[i];
                    const v2 = directPoints[i + 1];

                    positions.push(v0[0], v0[1], v0[2]);
                    positions.push(v1[0], v1[1], v1[2]);
                    positions.push(v2[0], v2[1], v2[2]);
                }
            }

            if (positions.length < 9) return null;

            const geometry = new THREE.BufferGeometry();
            geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
            geometry.computeVertexNormals();

            const matDef = meshData.material || groupMatDef;
            const material = getMaterial(matDef, layerMeta.color);

            const mesh = new THREE.Mesh(geometry, material);
            mesh.name = meshData.name || `${groupName}_Mesh`;
            mesh.castShadow = true;
            mesh.receiveShadow = true;

            // Prevue standard layer mapping
            mesh.userData.layerIndex = layerMeta.index;
            mesh.userData.attributes = {
                layerIndex: layerMeta.index,
                name: layerMeta.name,
                elementName: mesh.name
            };
            mesh.visible = layerMeta.visible;

            return mesh;
        };

        // 7. Parse Groups
        if (Array.isArray(doc.groups)) {
            for (const groupData of doc.groups) {
                if (!groupData) continue;
                const groupName = groupData.name || `Group_${meshCount + 1}`;
                const layerName = groupData.layer || 'Default';
                const layerMeta = registerLayer(layerName);

                const groupObj = new THREE.Group();
                groupObj.name = groupName;
                groupObj.visible = layerMeta.visible;

                // Handle nested or direct mesh
                const meshObj = parseMesh(groupData.mesh || groupData, layerMeta, groupName, groupData.material);
                if (meshObj) {
                    groupObj.add(meshObj);
                    meshCount++;
                }

                // Apply group transformation if specified (matrix or translation)
                if (Array.isArray(groupData.matrix) && groupData.matrix.length === 16) {
                    const m = new THREE.Matrix4().fromArray(groupData.matrix);
                    groupObj.applyMatrix4(m);
                } else if (Array.isArray(groupData.xform) && groupData.xform.length === 16) {
                    const m = new THREE.Matrix4().fromArray(groupData.xform);
                    groupObj.applyMatrix4(m);
                } else if (groupData.position || groupData.translation) {
                    const p = groupData.position || groupData.translation;
                    const x = Array.isArray(p) ? (Number(p[0]) || 0) : (Number(p.x) || 0);
                    const y = Array.isArray(p) ? (Number(p[1]) || 0) : (Number(p.y) || 0);
                    const z = Array.isArray(p) ? (Number(p[2]) || 0) : (Number(p.z) || 0);
                    groupObj.position.set(x, y, z);
                }

                if (groupObj.children.length > 0) {
                    root.add(groupObj);
                }
            }
        }

        // 8. Parse Loose Mesh (root-level geometry not enclosed in groups)
        const looseMeshData = doc.loose_mesh || doc.mesh || doc.scene_mesh;
        if (looseMeshData) {
            const defaultLayer = registerLayer('Default');
            const looseMesh = parseMesh(looseMeshData, defaultLayer, 'Loose_Geometry');
            if (looseMesh) {
                root.add(looseMesh);
                meshCount++;
            }
        }

        // 9. Parse BIM / Components definitions and instances
        if (Array.isArray(doc.components) || Array.isArray(doc.bim_elements)) {
            const elements = doc.components || doc.bim_elements;
            for (const el of elements) {
                if (!el) continue;
                const layerName = el.layer || el.category || el.type || 'Components';
                const layerMeta = registerLayer(layerName);
                const elMesh = parseMesh(el.mesh || el.geometry, layerMeta, el.name || 'Component');
                if (elMesh) {
                    if (Array.isArray(el.matrix) && el.matrix.length === 16) {
                        const m = new THREE.Matrix4().fromArray(el.matrix);
                        elMesh.applyMatrix4(m);
                    }
                    root.add(elMesh);
                    meshCount++;
                }
            }
        }

        if (onProgress) onProgress('Finalizing model metadata...', 85);

        // Populate Prevue Standard Layer and Metadata
        root.userData.layers = layersList;
        root.userData.format = 'igz';
        root.userData.units = 4; // Meters (AEC Standard)
        const docData = doc.document_data || doc;
        if (Array.isArray(docData?.prevue_levels)) {
            root.userData.embeddedLevels = docData.prevue_levels;
        }
        if (Array.isArray(docData?.prevue_rooms)) {
            root.userData.embeddedRooms = docData.prevue_rooms;
        }

        const box = new THREE.Box3().setFromObject(root);
        if (!box.isEmpty()) {
            root.userData.sceneBounds = {
                min: [box.min.x, box.min.y, box.min.z],
                max: [box.max.x, box.max.y, box.max.z]
            };
        }

        // Extract user doc strings / metadata
        const docStrings: DocUserText[] = [
            { key: 'Format', value: 'IngeTrazo (.igz)' },
            { key: 'Units', value: 'Meters' },
            { key: 'Coordinate System', value: 'Z-Up' },
            { key: 'Meshes', value: meshCount.toString() },
            { key: 'Layers', value: layersList.length.toString() }
        ];

        if (doc.author) docStrings.push({ key: 'Author', value: String(doc.author) });
        if (doc.version) docStrings.push({ key: 'Version', value: String(doc.version) });
        if (doc.title) docStrings.push({ key: 'Title', value: String(doc.title) });

        // Export to GLB buffer for fast IndexedDB caching
        let processedBuffer: ArrayBuffer | undefined;
        try {
            processedBuffer = await new Promise<ArrayBuffer>((resolve, reject) => {
                this.gltfExporter.parse(
                    root,
                    (glb) => resolve(glb as ArrayBuffer),
                    (err) => reject(err),
                    { binary: true }
                );
            });
        } catch { }

        if (onProgress) onProgress('IngeTrazo model ready.', 100);

        return {
            model: root,
            units: 4,
            docStrings,
            processedBuffer
        };
    }

    /**
     * Converts RGB/RGBA array, hex, or color object to standard hex string.
     */
    private parseColorToHex(color: any): string | null {
        if (!color) return null;
        if (typeof color === 'string') {
            if (color.startsWith('#')) return color;
            if (color.startsWith('rgb')) {
                const match = color.match(/\d+/g);
                if (match && match.length >= 3) {
                    const r = Number(match[0]);
                    const g = Number(match[1]);
                    const b = Number(match[2]);
                    return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
                }
            }
            return color;
        }
        if (Array.isArray(color) && color.length >= 3) {
            // Check if normalized [0..1] or [0..255]
            const isNormalized = color[0] <= 1.0 && color[1] <= 1.0 && color[2] <= 1.0;
            const r = Math.min(255, Math.round(isNormalized ? color[0] * 255 : color[0]));
            const g = Math.min(255, Math.round(isNormalized ? color[1] * 255 : color[1]));
            const b = Math.min(255, Math.round(isNormalized ? color[2] * 255 : color[2]));
            return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
        }
        if (typeof color === 'object' && color !== null) {
            const r = Math.min(255, Math.round(color.r > 1 ? color.r : color.r * 255));
            const g = Math.min(255, Math.round(color.g > 1 ? color.g : color.g * 255));
            const b = Math.min(255, Math.round(color.b > 1 ? color.b : color.b * 255));
            return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
        }
        return null;
    }
}
