import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { gunzipSync } from 'fflate';
import type { DocUserText } from '../../shared/Types';

export interface BlendParsedResult {
    model: THREE.Object3D;
    units: number;
    docStrings: DocUserText[];
    processedBuffer?: ArrayBuffer;
}

interface BlendBlock {
    code: string;
    size: number;
    oldAddress: string;
    sdnaIndex: number;
    count: number;
    dataOffset: number;
}

interface SdnaStructField {
    typeIndex: number;
    nameIndex: number;
    typeName: string;
    name: string;
    size: number;
    offset: number;
}

interface SdnaStruct {
    typeIndex: number;
    typeName: string;
    size: number;
    fields: SdnaStructField[];
    fieldMap: Map<string, SdnaStructField>;
}

interface SdnaSchema {
    names: string[];
    types: string[];
    typeLengths: number[];
    structs: SdnaStruct[];
    structByName: Map<string, SdnaStruct>;
}

/**
 * Loads and renders native Blender (.blend) 3D binary scene files directly in-browser.
 * Parses Blender file blocks, decodes embedded SDNA C-struct schemas,
 * and extracts meshes, transforms, and materials into Three.js geometries following Z-Up AEC standards.
 */
export class BlendModelLoader {
    private gltfLoader = new GLTFLoader();
    private gltfExporter = new GLTFExporter();

    /**
     * Pre-warms loader components.
     */
    public prewarm(): void {
        // Main-thread parser ready immediately
    }

    /**
     * Checks if a given file name, URL, or buffer matches the Blender (.blend) format.
     */
    public isBlendFile(fileIdentifier: string, buffer?: ArrayBuffer): boolean {
        const clean = fileIdentifier.split('?')[0].split('#')[0].toLowerCase();
        if (clean.endsWith('.blend') || clean.includes('.blend')) {
            return true;
        }

        if (buffer && buffer.byteLength >= 12) {
            const bytes = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 12));
            // Check for uncompressed Blender magic header: 'BLENDER' (0x42, 0x4C, 0x45, 0x4E, 0x44, 0x45, 0x52)
            if (
                bytes[0] === 0x42 &&
                bytes[1] === 0x4C &&
                bytes[2] === 0x45 &&
                bytes[3] === 0x4E &&
                bytes[4] === 0x44 &&
                bytes[5] === 0x45 &&
                bytes[6] === 0x52
            ) {
                return true;
            }
            // Check for gzip-compressed Blender file: 0x1F, 0x8B
            if (bytes[0] === 0x1F && bytes[1] === 0x8B && buffer.byteLength >= 24) {
                try {
                    const decompressed = gunzipSync(new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 1024)));
                    if (
                        decompressed[0] === 0x42 &&
                        decompressed[1] === 0x4C &&
                        decompressed[2] === 0x4E &&
                        decompressed[3] === 0x44 &&
                        decompressed[4] === 0x45 &&
                        decompressed[5] === 0x52
                    ) {
                        return true;
                    }
                } catch { }
            }
        }
        return false;
    }

    /**
     * Loads a Blender (.blend) model from an ArrayBuffer.
     * Restores directly from cached GLB buffer when available.
     */
    public async load(
        buffer: ArrayBuffer,
        onProgress?: (msg: string, pct: number) => void
    ): Promise<BlendParsedResult> {
        if (onProgress) onProgress('Reading Blender file...', 10);

        // 1. Check if buffer is already a processed GLB cache
        if (buffer.byteLength >= 12) {
            const magic = new Uint32Array(buffer, 0, 1)[0];
            // 0x46546C67 is 'glTF' in little endian
            if (magic === 0x46546C67) {
                if (onProgress) onProgress('Restoring cached 3D model...', 40);
                return new Promise<BlendParsedResult>((resolve, reject) => {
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
                            (err) => reject(err)
                        );
                    } catch (err) {
                        reject(err);
                    }
                });
            }
        }

        // 2. Check for compression (Gzip)
        let workingBuffer = buffer;
        const headCheck = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 4));
        if (headCheck[0] === 0x1F && headCheck[1] === 0x8B) {
            if (onProgress) onProgress('Decompressing Blender package...', 15);
            try {
                const decompressed = gunzipSync(new Uint8Array(buffer));
                workingBuffer = decompressed.buffer;
            } catch (decompErr: any) {
                throw new Error(`Failed to decompress Gzip Blender file: ${decompErr?.message || decompErr}`);
            }
        }

        // 3. Verify Blender header
        if (workingBuffer.byteLength < 12) {
            throw new Error('Invalid Blender file: buffer size too small.');
        }

        const headBytes = new Uint8Array(workingBuffer, 0, 12);
        const magicStr = String.fromCharCode(...headBytes.slice(0, 7));
        if (magicStr !== 'BLENDER') {
            throw new Error('Invalid Blender file: missing BLENDER header identifier.');
        }

        const ptrSize = headBytes[7] === 95 ? 4 : 8; // '_' = 4 bytes (32-bit), '-' = 8 bytes (64-bit)
        const isLittleEndian = headBytes[8] === 118; // 'v' = little-endian, 'V' = big-endian
        const versionStr = String.fromCharCode(headBytes[9], headBytes[10], headBytes[11]);

        if (onProgress) onProgress(`Parsing Blender v${versionStr} structures...`, 25);

        const view = new DataView(workingBuffer);

        // Helper to read pointers
        const readPointer = (offset: number): string => {
            if (ptrSize === 8) {
                if (typeof view.getBigUint64 === 'function') {
                    return view.getBigUint64(offset, isLittleEndian).toString(16);
                }
                const low = view.getUint32(offset + (isLittleEndian ? 0 : 4), isLittleEndian);
                const high = view.getUint32(offset + (isLittleEndian ? 4 : 0), isLittleEndian);
                return (BigInt(high) * 0x100000000n + BigInt(low)).toString(16);
            }
            return view.getUint32(offset, isLittleEndian).toString(16);
        };

        // 4. Scan all File Blocks
        const blocks: BlendBlock[] = [];
        const blockByAddress = new Map<string, BlendBlock>();
        const headerSize = 16 + ptrSize; // 4 (code) + 4 (size) + ptrSize + 4 (sdnaIndex) + 4 (count)

        let offset = 12;
        let dnaBlock: BlendBlock | null = null;

        while (offset + headerSize <= workingBuffer.byteLength) {
            let code = '';
            for (let i = 0; i < 4; i++) {
                const b = view.getUint8(offset + i);
                code += b ? String.fromCharCode(b) : '\0';
            }

            const size = view.getUint32(offset + 4, isLittleEndian);
            const oldAddress = readPointer(offset + 8);
            const sdnaIndex = view.getUint32(offset + 8 + ptrSize, isLittleEndian);
            const count = view.getUint32(offset + 12 + ptrSize, isLittleEndian);
            const dataOffset = offset + headerSize;

            const block: BlendBlock = {
                code,
                size,
                oldAddress,
                sdnaIndex,
                count,
                dataOffset
            };

            blocks.push(block);
            if (oldAddress !== '0') {
                blockByAddress.set(oldAddress, block);
            }

            if (code === 'DNA1') {
                dnaBlock = block;
            }

            offset += headerSize + size;
            if (code === 'ENDB') break;
        }

        if (!dnaBlock) {
            throw new Error('Invalid Blender file: DNA1 schema block not found.');
        }

        // 5. Parse SDNA (Struct DNA Schema)
        if (onProgress) onProgress('Compiling SDNA definitions...', 40);
        const sdna = this.parseSdna(view, dnaBlock.dataOffset, isLittleEndian, ptrSize);

        // 6. Build Three.js Scene from Objects and Meshes
        if (onProgress) onProgress('Building 3D meshes...', 60);

        const root = new THREE.Group();
        root.name = 'Blender_Scene';

        const layersList: Array<{
            id: string | number;
            index: number;
            name: string;
            color: string;
            visible: boolean;
        }> = [];

        const layerIndexMap = new Map<string, number>();

        const getLayerIndex = (layerName: string): number => {
            const clean = (layerName || 'Default').trim();
            if (layerIndexMap.has(clean)) {
                return layerIndexMap.get(clean)!;
            }
            const idx = layersList.length;
            layerIndexMap.set(clean, idx);
            layersList.push({
                id: `blend-layer-${idx}`,
                index: idx,
                name: clean,
                color: '#d0cdc4',
                visible: true
            });
            return idx;
        };

        // Cache materials
        const materialCache = new Map<string, THREE.Material>();

        const parseMaterial = (matBlock?: BlendBlock | null): THREE.Material => {
            if (!matBlock) {
                return new THREE.MeshStandardMaterial({
                    color: 0xd0cdc4,
                    roughness: 0.65,
                    metalness: 0.1,
                    side: THREE.DoubleSide
                });
            }

            if (materialCache.has(matBlock.oldAddress)) {
                return materialCache.get(matBlock.oldAddress)!;
            }

            let diffuseHex = 0xd0cdc4;
            const matStruct = sdna.structs[matBlock.sdnaIndex];
            if (matStruct) {
                const rField = matStruct.fieldMap.get('r');
                const gField = matStruct.fieldMap.get('g');
                const bField = matStruct.fieldMap.get('b');

                if (rField && gField && bField) {
                    const r = Math.min(1.0, Math.max(0.0, view.getFloat32(matBlock.dataOffset + rField.offset, isLittleEndian)));
                    const g = Math.min(1.0, Math.max(0.0, view.getFloat32(matBlock.dataOffset + gField.offset, isLittleEndian)));
                    const b = Math.min(1.0, Math.max(0.0, view.getFloat32(matBlock.dataOffset + bField.offset, isLittleEndian)));
                    diffuseHex = new THREE.Color(r, g, b).getHex();
                }
            }

            const mat = new THREE.MeshStandardMaterial({
                color: diffuseHex,
                roughness: 0.65,
                metalness: 0.1,
                side: THREE.DoubleSide
            });
            materialCache.set(matBlock.oldAddress, mat);
            return mat;
        };

        // Find all Object ('OB\0\0') and Mesh ('ME\0\0') blocks
        const objectBlocks = blocks.filter((b) => b.code.startsWith('OB'));
        const meshBlocks = blocks.filter((b) => b.code.startsWith('ME'));

        let totalMeshesCreated = 0;

        // Process Objects if available
        if (objectBlocks.length > 0) {
            for (const obBlock of objectBlocks) {
                const obStruct = sdna.structs[obBlock.sdnaIndex];
                if (!obStruct) continue;

                // Read object type: short type (1 = MESH)
                const typeField = obStruct.fieldMap.get('type');
                const obType = typeField ? view.getInt16(obBlock.dataOffset + typeField.offset, isLittleEndian) : 1;
                if (obType !== 1) continue; // Only process Mesh objects

                // Read pointer to mesh data (*data)
                const dataField = obStruct.fieldMap.get('*data');
                if (!dataField) continue;

                const meshAddress = readPointer(obBlock.dataOffset + dataField.offset);
                if (meshAddress === '0') continue;

                const meBlock = blockByAddress.get(meshAddress);
                if (!meBlock) continue;

                // Read Object Name (id.name)
                let obName = 'Object';
                const idField = obStruct.fieldMap.get('id');
                if (idField) {
                    obName = this.readNullTermString(view, obBlock.dataOffset + idField.offset + 2, 64) || 'Object';
                }

                // Read Object Transformation Matrix: float obmat[4][4]
                const obmatField = obStruct.fieldMap.get('obmat[4][4]');
                const transformMatrix = new THREE.Matrix4();
                if (obmatField) {
                    const mFloats: number[] = [];
                    for (let f = 0; f < 16; f++) {
                        mFloats.push(view.getFloat32(obBlock.dataOffset + obmatField.offset + f * 4, isLittleEndian));
                    }
                    transformMatrix.fromArray(mFloats);
                }

                // Parse Mesh
                const threeMesh = this.buildThreeMesh(
                    view,
                    meBlock,
                    sdna,
                    blockByAddress,
                    readPointer,
                    isLittleEndian,
                    ptrSize,
                    obName,
                    parseMaterial
                );

                if (threeMesh) {
                    threeMesh.applyMatrix4(transformMatrix);
                    const layerIdx = getLayerIndex('Geometry');
                    threeMesh.userData.layerIndex = layerIdx;
                    threeMesh.userData.attributes = {
                        layerIndex: layerIdx,
                        name: 'Geometry',
                        elementName: obName
                    };
                    root.add(threeMesh);
                    totalMeshesCreated++;
                }
            }
        }

        // If no objects created, parse Mesh blocks directly
        if (totalMeshesCreated === 0 && meshBlocks.length > 0) {
            for (const meBlock of meshBlocks) {
                const threeMesh = this.buildThreeMesh(
                    view,
                    meBlock,
                    sdna,
                    blockByAddress,
                    readPointer,
                    isLittleEndian,
                    ptrSize,
                    'Blender_Mesh',
                    parseMaterial
                );

                if (threeMesh) {
                    const layerIdx = getLayerIndex('Default');
                    threeMesh.userData.layerIndex = layerIdx;
                    threeMesh.userData.attributes = {
                        layerIndex: layerIdx,
                        name: 'Default',
                        elementName: threeMesh.name
                    };
                    root.add(threeMesh);
                    totalMeshesCreated++;
                }
            }
        }

        if (totalMeshesCreated === 0) {
            throw new Error('No valid 3D polygon meshes found in Blender file.');
        }

        if (layersList.length === 0) {
            getLayerIndex('Default');
        }

        // Populate Prevue Standard Layer and Metadata
        root.userData.layers = layersList;
        root.userData.format = 'blend';
        root.userData.units = 4; // Meters (AEC Standard)

        const box = new THREE.Box3().setFromObject(root);
        if (!box.isEmpty()) {
            root.userData.sceneBounds = {
                min: [box.min.x, box.min.y, box.min.z],
                max: [box.max.x, box.max.y, box.max.z]
            };
        }

        const docStrings: DocUserText[] = [
            { key: 'Format', value: `Blender (.blend v${versionStr})` },
            { key: 'Units', value: 'Meters' },
            { key: 'Coordinate System', value: 'Z-Up' },
            { key: 'Meshes', value: totalMeshesCreated.toString() }
        ];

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

        if (onProgress) onProgress('Blender model ready.', 100);

        return {
            model: root,
            units: 4,
            docStrings,
            processedBuffer
        };
    }

    /**
     * Builds a Three.js Mesh from a Blender Mesh (ME) data block.
     */
    private buildThreeMesh(
        view: DataView,
        meBlock: BlendBlock,
        sdna: SdnaSchema,
        blockByAddress: Map<string, BlendBlock>,
        readPointer: (offset: number) => string,
        isLittleEndian: boolean,
        ptrSize: number,
        elementName: string,
        parseMaterial: (matBlock?: BlendBlock | null) => THREE.Material
    ): THREE.Mesh | null {
        const meStruct = sdna.structs[meBlock.sdnaIndex];
        if (!meStruct) return null;

        // 1. Read vertex counts and pointer (*mvert)
        const totvertField = meStruct.fieldMap.get('totvert');
        const mvertField = meStruct.fieldMap.get('*mvert');

        const totvert = totvertField ? view.getInt32(meBlock.dataOffset + totvertField.offset, isLittleEndian) : 0;
        if (totvert <= 0 || !mvertField) return null;

        const mvertAddress = readPointer(meBlock.dataOffset + mvertField.offset);
        const mvertBlock = blockByAddress.get(mvertAddress);
        if (!mvertBlock) return null;

        const mvertStruct = sdna.structByName.get('MVert');
        const coField = mvertStruct?.fieldMap.get('co[3]');
        const mvertSize = mvertStruct?.size || 16;
        const coOffset = coField?.offset ?? 0;

        // Extract 3D vertices
        const vertices: [number, number, number][] = [];
        for (let v = 0; v < totvert; v++) {
            const vBase = mvertBlock.dataOffset + v * mvertSize + coOffset;
            const x = view.getFloat32(vBase, isLittleEndian);
            const y = view.getFloat32(vBase + 4, isLittleEndian);
            const z = view.getFloat32(vBase + 8, isLittleEndian);
            vertices.push([x, y, z]);
        }

        const positions: number[] = [];

        // 2. Try BMesh format: mpoly + mloop (Blender 2.8+)
        const totpolyField = meStruct.fieldMap.get('totpoly');
        const mpolyField = meStruct.fieldMap.get('*mpoly');
        const totloopField = meStruct.fieldMap.get('totloop');
        const mloopField = meStruct.fieldMap.get('*mloop');

        const totpoly = totpolyField ? view.getInt32(meBlock.dataOffset + totpolyField.offset, isLittleEndian) : 0;
        const totloop = totloopField ? view.getInt32(meBlock.dataOffset + totloopField.offset, isLittleEndian) : 0;

        let bmeshSucceeded = false;

        if (totpoly > 0 && totloop > 0 && mpolyField && mloopField) {
            const mpolyAddress = readPointer(meBlock.dataOffset + mpolyField.offset);
            const mloopAddress = readPointer(meBlock.dataOffset + mloopField.offset);

            const mpolyBlock = blockByAddress.get(mpolyAddress);
            const mloopBlock = blockByAddress.get(mloopAddress);

            if (mpolyBlock && mloopBlock) {
                const mpolyStruct = sdna.structByName.get('MPoly');
                const mloopStruct = sdna.structByName.get('MLoop');

                const mpolySize = mpolyStruct?.size || 16;
                const mloopSize = mloopStruct?.size || (ptrSize === 8 ? 8 : 4);

                const loopstartOffset = mpolyStruct?.fieldMap.get('loopstart')?.offset ?? 0;
                const polyTotloopOffset = mpolyStruct?.fieldMap.get('totloop')?.offset ?? 4;
                const vOffset = mloopStruct?.fieldMap.get('v')?.offset ?? 0;

                // Extract all loop vertex indices
                const loops: number[] = [];
                for (let l = 0; l < totloop; l++) {
                    const lBase = mloopBlock.dataOffset + l * mloopSize + vOffset;
                    loops.push(view.getUint32(lBase, isLittleEndian));
                }

                // Triangulate polygons
                for (let p = 0; p < totpoly; p++) {
                    const pBase = mpolyBlock.dataOffset + p * mpolySize;
                    const loopstart = view.getInt32(pBase + loopstartOffset, isLittleEndian);
                    const polyTotloop = view.getInt32(pBase + polyTotloopOffset, isLittleEndian);

                    if (polyTotloop < 3 || loopstart + polyTotloop > loops.length) continue;

                    const v0Idx = loops[loopstart];
                    const pt0 = vertices[v0Idx];
                    if (!pt0) continue;

                    for (let i = 1; i < polyTotloop - 1; i++) {
                        const v1Idx = loops[loopstart + i];
                        const v2Idx = loops[loopstart + i + 1];

                        const pt1 = vertices[v1Idx];
                        const pt2 = vertices[v2Idx];
                        if (!pt1 || !pt2) continue;

                        positions.push(pt0[0], pt0[1], pt0[2]);
                        positions.push(pt1[0], pt1[1], pt1[2]);
                        positions.push(pt2[0], pt2[1], pt2[2]);
                    }
                }
                bmeshSucceeded = positions.length >= 9;
            }
        }

        // 3. Fallback to Legacy MFace (Blender 2.7x and below)
        if (!bmeshSucceeded) {
            const totfaceField = meStruct.fieldMap.get('totface');
            const mfaceField = meStruct.fieldMap.get('*mface');

            const totface = totfaceField ? view.getInt32(meBlock.dataOffset + totfaceField.offset, isLittleEndian) : 0;
            if (totface > 0 && mfaceField) {
                const mfaceAddress = readPointer(meBlock.dataOffset + mfaceField.offset);
                const mfaceBlock = blockByAddress.get(mfaceAddress);

                if (mfaceBlock) {
                    const mfaceStruct = sdna.structByName.get('MFace');
                    const mfaceSize = mfaceStruct?.size || 20;

                    const v1Off = mfaceStruct?.fieldMap.get('v1')?.offset ?? 0;
                    const v2Off = mfaceStruct?.fieldMap.get('v2')?.offset ?? 4;
                    const v3Off = mfaceStruct?.fieldMap.get('v3')?.offset ?? 8;
                    const v4Off = mfaceStruct?.fieldMap.get('v4')?.offset ?? 12;

                    for (let f = 0; f < totface; f++) {
                        const fBase = mfaceBlock.dataOffset + f * mfaceSize;
                        const v1 = view.getUint32(fBase + v1Off, isLittleEndian);
                        const v2 = view.getUint32(fBase + v2Off, isLittleEndian);
                        const v3 = view.getUint32(fBase + v3Off, isLittleEndian);
                        const v4 = view.getUint32(fBase + v4Off, isLittleEndian);

                        const p1 = vertices[v1];
                        const p2 = vertices[v2];
                        const p3 = vertices[v3];
                        if (!p1 || !p2 || !p3) continue;

                        // Triangle 1: (v1, v2, v3)
                        positions.push(p1[0], p1[1], p1[2]);
                        positions.push(p2[0], p2[1], p2[2]);
                        positions.push(p3[0], p3[1], p3[2]);

                        // Triangle 2 (if quad): (v1, v3, v4)
                        if (v4 !== 0 && v4 !== v3) {
                            const p4 = vertices[v4];
                            if (p4) {
                                positions.push(p1[0], p1[1], p1[2]);
                                positions.push(p3[0], p3[1], p3[2]);
                                positions.push(p4[0], p4[1], p4[2]);
                            }
                        }
                    }
                }
            }
        }

        if (positions.length < 9) return null;

        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geometry.computeVertexNormals();

        // Read material pointer (*mat)
        let material = parseMaterial(null);
        const matPtrField = meStruct.fieldMap.get('**mat') || meStruct.fieldMap.get('*mat');
        if (matPtrField) {
            const matArrayAddress = readPointer(meBlock.dataOffset + matPtrField.offset);
            const matArrayBlock = blockByAddress.get(matArrayAddress);
            if (matArrayBlock) {
                const firstMatAddress = readPointer(matArrayBlock.dataOffset);
                const firstMatBlock = blockByAddress.get(firstMatAddress);
                if (firstMatBlock) {
                    material = parseMaterial(firstMatBlock);
                }
            }
        }

        const mesh = new THREE.Mesh(geometry, material);
        mesh.name = elementName || 'Blender_Mesh';
        mesh.castShadow = true;
        mesh.receiveShadow = true;

        return mesh;
    }

    /**
     * Parses the SDNA schema table from the DNA1 file block.
     */
    private parseSdna(view: DataView, offset: number, isLittleEndian: boolean, ptrSize: number): SdnaSchema {
        let cursor = offset;

        // Verify 'SDNA' identifier
        const sdnaId = this.readAscii(view, cursor, 4);
        cursor += 4;
        if (sdnaId !== 'SDNA') {
            throw new Error('Invalid DNA1 block: missing SDNA identifier.');
        }

        // 1. Read 'NAME' table
        const nameId = this.readAscii(view, cursor, 4);
        cursor += 4;
        if (nameId !== 'NAME') {
            throw new Error('Invalid SDNA: missing NAME table.');
        }
        const numNames = view.getUint32(cursor, isLittleEndian);
        cursor += 4;

        const names: string[] = [];
        for (let i = 0; i < numNames; i++) {
            let name = '';
            while (cursor < view.byteLength) {
                const b = view.getUint8(cursor++);
                if (b === 0) break;
                name += String.fromCharCode(b);
            }
            names.push(name);
        }
        cursor = (cursor + 3) & ~3; // 4-byte align

        // 2. Read 'TYPE' table
        const typeId = this.readAscii(view, cursor, 4);
        cursor += 4;
        if (typeId !== 'TYPE') {
            throw new Error('Invalid SDNA: missing TYPE table.');
        }
        const numTypes = view.getUint32(cursor, isLittleEndian);
        cursor += 4;

        const types: string[] = [];
        for (let i = 0; i < numTypes; i++) {
            let typeName = '';
            while (cursor < view.byteLength) {
                const b = view.getUint8(cursor++);
                if (b === 0) break;
                typeName += String.fromCharCode(b);
            }
            types.push(typeName);
        }
        cursor = (cursor + 3) & ~3; // 4-byte align

        // 3. Read 'TLEN' (type lengths) table
        const tlenId = this.readAscii(view, cursor, 4);
        cursor += 4;
        if (tlenId !== 'TLEN') {
            throw new Error('Invalid SDNA: missing TLEN table.');
        }
        const typeLengths: number[] = [];
        for (let i = 0; i < numTypes; i++) {
            typeLengths.push(view.getUint16(cursor, isLittleEndian));
            cursor += 2;
        }
        cursor = (cursor + 3) & ~3; // 4-byte align

        // 4. Read 'STRC' (struct definitions) table
        const strcId = this.readAscii(view, cursor, 4);
        cursor += 4;
        if (strcId !== 'STRC') {
            throw new Error('Invalid SDNA: missing STRC table.');
        }
        const numStructs = view.getUint32(cursor, isLittleEndian);
        cursor += 4;

        const structs: SdnaStruct[] = [];
        const structByName = new Map<string, SdnaStruct>();

        for (let s = 0; s < numStructs; s++) {
            const structTypeIndex = view.getUint16(cursor, isLittleEndian);
            cursor += 2;
            const numFields = view.getUint16(cursor, isLittleEndian);
            cursor += 2;

            const fields: SdnaStructField[] = [];
            const fieldMap = new Map<string, SdnaStructField>();
            let currentOffset = 0;

            for (let f = 0; f < numFields; f++) {
                const fieldTypeIdx = view.getUint16(cursor, isLittleEndian);
                cursor += 2;
                const fieldNameIdx = view.getUint16(cursor, isLittleEndian);
                cursor += 2;

                const typeName = types[fieldTypeIdx] || '';
                const name = names[fieldNameIdx] || '';

                // Calculate field byte size
                let fieldSize = typeLengths[fieldTypeIdx] || 4;
                if (name.startsWith('*')) {
                    fieldSize = ptrSize;
                }

                // Account for array dimensions: [N] or [M][N]
                const matches = name.match(/\[(\d+)\]/g);
                if (matches) {
                    let totalElements = 1;
                    for (const m of matches) {
                        const count = parseInt(m.replace(/[\[\]]/g, ''), 10);
                        if (!isNaN(count)) totalElements *= count;
                    }
                    if (name.includes('*')) {
                        fieldSize = totalElements * ptrSize;
                    } else {
                        fieldSize = totalElements * (typeLengths[fieldTypeIdx] || 4);
                    }
                }

                const fieldObj: SdnaStructField = {
                    typeIndex: fieldTypeIdx,
                    nameIndex: fieldNameIdx,
                    typeName,
                    name,
                    size: fieldSize,
                    offset: currentOffset
                };

                fields.push(fieldObj);
                fieldMap.set(name, fieldObj);
                currentOffset += fieldSize;
            }

            const structName = types[structTypeIndex] || `Struct_${s}`;
            const sdnaStruct: SdnaStruct = {
                typeIndex: structTypeIndex,
                typeName: structName,
                size: currentOffset,
                fields,
                fieldMap
            };

            structs.push(sdnaStruct);
            structByName.set(structName, sdnaStruct);
        }

        return {
            names,
            types,
            typeLengths,
            structs,
            structByName
        };
    }

    private readAscii(view: DataView, offset: number, length: number): string {
        let str = '';
        for (let i = 0; i < length; i++) {
            str += String.fromCharCode(view.getUint8(offset + i));
        }
        return str;
    }

    private readNullTermString(view: DataView, offset: number, maxLength: number): string {
        let str = '';
        for (let i = 0; i < maxLength; i++) {
            const b = view.getUint8(offset + i);
            if (b === 0) break;
            if (b >= 32 && b <= 126) {
                str += String.fromCharCode(b);
            }
        }
        return str.trim();
    }
}
