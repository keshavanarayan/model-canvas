import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DwgModelLoader } from '../../../src/core/loaders/DwgModelLoader';

describe('DwgModelLoader', () => {
    let loader: DwgModelLoader;

    beforeEach(() => {
        vi.restoreAllMocks();
        loader = new DwgModelLoader();
    });

    describe('isDwgFile', () => {
        it('identifies DWG files by filename extension', () => {
            expect(loader.isDwgFile('drawing.dwg')).toBe(true);
            expect(loader.isDwgFile('BUILDING.DWG')).toBe(true);
            expect(loader.isDwgFile('https://example.com/files/plan.dwg?token=123')).toBe(true);
            expect(loader.isDwgFile('model.3dm')).toBe(false);
            expect(loader.isDwgFile('model.ifc')).toBe(false);
        });

        it('identifies DWG files by binary AC10 header magic bytes', () => {
            // DWG binary header starts with 'AC10' (0x41, 0x43, 0x31, 0x30)
            const buffer = new ArrayBuffer(6);
            const view = new Uint8Array(buffer);
            view[0] = 0x41; // 'A'
            view[1] = 0x43; // 'C'
            view[2] = 0x31; // '1'
            view[3] = 0x30; // '0'
            view[4] = 0x32; // version
            view[5] = 0x34;

            expect(loader.isDwgFile('unknown-file', buffer)).toBe(true);
        });

        it('rejects non-DWG binary buffers', () => {
            const buffer = new ArrayBuffer(6);
            const view = new Uint8Array(buffer);
            view[0] = 0x00;
            view[1] = 0x01;
            view[2] = 0x02;
            view[3] = 0x03;

            expect(loader.isDwgFile('unknown-file', buffer)).toBe(false);
        });
    });

    describe('load cached buffer', () => {
        it('identifies glTF binary (GLB) cached buffers and parses via gltfLoader', async () => {
            // GLB magic number is 0x46546c67 ('glTF')
            const buffer = new ArrayBuffer(16);
            const view = new DataView(buffer);
            view.setUint32(0, 0x46546c67, true);

            const mockScene = {
                traverse: vi.fn()
            };
            vi.spyOn((loader as any).gltfLoader, 'parse').mockImplementation((_buf: any, _path: any, onLoad: any) => {
                onLoad({ scene: mockScene });
            });

            const result = await loader.load(buffer);
            expect((loader as any).gltfLoader.parse).toHaveBeenCalled();
            expect(result.model).toBe(mockScene);
        });
    });
});
