import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { zipSync, strToU8 } from 'fflate';
import { IngetrazoModelLoader } from '../src/core/loaders/IngetrazoModelLoader';
import { BlendModelLoader } from '../src/core/loaders/BlendModelLoader';
import { isSupportedModelFile, extractFileExtension, getModelFormatLabel } from '../src/shared/Utilities';

describe('IngeTrazo & Blender Loaders Integration Tests', () => {
    describe('Utilities & Format Recognition', () => {
        it('identifies .igz and .blend as supported formats', () => {
            expect(isSupportedModelFile('project.igz')).toBe(true);
            expect(isSupportedModelFile('model.ingetrazo')).toBe(true);
            expect(isSupportedModelFile('scene.blend')).toBe(true);
            expect(isSupportedModelFile('https://example.com/models/test.blend?token=123')).toBe(true);
            expect(isSupportedModelFile('https://example.com/models/test.igz#preview')).toBe(true);
        });

        it('extracts correct extensions and format labels', () => {
            expect(extractFileExtension('house.igz')).toBe('.igz');
            expect(extractFileExtension('house.blend')).toBe('.blend');
            expect(getModelFormatLabel('house.igz')).toBe('IngeTrazo');
            expect(getModelFormatLabel('house.ingetrazo')).toBe('IngeTrazo');
            expect(getModelFormatLabel('character.blend')).toBe('Blender');
        });
    });

    describe('IngetrazoModelLoader', () => {
        const loader = new IngetrazoModelLoader();

        it('detects .igz files by extension and zip magic bytes', () => {
            expect(loader.isIgzFile('house.igz')).toBe(true);
            expect(loader.isIgzFile('building.ingetrazo')).toBe(true);

            // Test zip magic bytes PK\x03\x04 with document.json
            const sampleDoc = { name: 'Test', layers: ['Walls'], groups: [] };
            const zipBytes = zipSync({
                'document.json': strToU8(JSON.stringify(sampleDoc))
            });
            expect(loader.isIgzFile('unknown_file', zipBytes.buffer)).toBe(true);
            expect(loader.isIgzFile('test.txt', new ArrayBuffer(16))).toBe(false);
        });

        it('parses an IngeTrazo zip archive and builds Three.js meshes and layers', async () => {
            const documentData = {
                name: 'Casa Sample',
                layers: [
                    { name: 'Paredes', color: [0.8, 0.2, 0.2, 1.0], visible: true },
                    { name: 'Techo', color: '#336699', visible: true }
                ],
                groups: [
                    {
                        name: 'Muro_Sur',
                        layer: 'Paredes',
                        mesh: {
                            vertices: [
                                [0, 0, 0],
                                [4, 0, 0],
                                [4, 0, 2.5],
                                [0, 0, 2.5]
                            ],
                            faces: [
                                [0, 1, 2, 3] // Quad planar face
                            ]
                        }
                    }
                ],
                loose_mesh: {
                    vertices: [
                        [0, 0, 2.5],
                        [4, 0, 2.5],
                        [2, 2, 4.0]
                    ],
                    faces: [
                        [0, 1, 2] // Triangle roof
                    ]
                }
            };

            const zipData = zipSync({
                'document.json': strToU8(JSON.stringify(documentData))
            });

            const result = await loader.load(zipData.buffer);

            expect(result).toBeDefined();
            expect(result.model).toBeInstanceOf(THREE.Object3D);
            expect(result.units).toBe(4); // Meters

            // Verify layers populated
            expect(result.model.userData.layers).toBeDefined();
            expect(result.model.userData.layers.length).toBeGreaterThanOrEqual(2);
            expect(result.model.userData.layers.some((l: any) => l.name === 'Paredes')).toBe(true);

            // Verify meshes created
            let meshCount = 0;
            result.model.traverse((child) => {
                if (child instanceof THREE.Mesh) {
                    meshCount++;
                    expect(child.geometry.attributes.position).toBeDefined();
                    expect(child.userData.layerIndex).toBeDefined();
                    expect(child.userData.attributes).toBeDefined();
                }
            });
            expect(meshCount).toBe(2); // 1 from group, 1 from loose_mesh

            // Verify scene bounds
            expect(result.model.userData.sceneBounds).toBeDefined();
            expect(result.model.userData.sceneBounds.min).toBeDefined();
            expect(result.model.userData.sceneBounds.max).toBeDefined();
        });
    });

    describe('BlendModelLoader', () => {
        const loader = new BlendModelLoader();

        it('detects .blend files by extension and BLENDER header', () => {
            expect(loader.isBlendFile('model.blend')).toBe(true);
            expect(loader.isBlendFile('https://example.com/asset.blend')).toBe(true);

            // Construct minimal BLENDER header: BLENDER-v300
            const headerBuf = new Uint8Array(16);
            const headerStr = 'BLENDER-v300';
            for (let i = 0; i < headerStr.length; i++) {
                headerBuf[i] = headerStr.charCodeAt(i);
            }
            expect(loader.isBlendFile('unknown', headerBuf.buffer)).toBe(true);
            expect(loader.isBlendFile('random.bin', new ArrayBuffer(16))).toBe(false);
        });

        it('throws descriptive error on invalid or empty blend buffers', async () => {
            const emptyBuf = new ArrayBuffer(8);
            await expect(loader.load(emptyBuf)).rejects.toThrow();
        });
    });
});
