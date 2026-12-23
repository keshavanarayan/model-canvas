import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { SelectionManager } from '../../../src/features/interaction/SelectionManager';

describe('SelectionManager Fast Batch Selection', () => {
    let selectionManager: SelectionManager;
    let mockWorld: any;

    beforeEach(() => {
        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
        camera.position.set(0, 0, 10);

        mockWorld = {
            scene: { three: scene },
            camera: { three: camera },
            meshes: new Set(),
            renderer: {
                postproduction: {
                    _simpleOutlinePass: {
                        selectedObjects: []
                    },
                    update: () => {}
                }
            }
        };

        selectionManager = new SelectionManager(mockWorld);
    });

    it('should select multiple meshes in a single batch without repeated updates', () => {
        const meshes: THREE.Mesh[] = [];
        for (let i = 0; i < 50; i++) {
            const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
            m.position.set(i * 2, 0, 0);
            mockWorld.meshes.add(m);
            meshes.push(m);
        }

        selectionManager.selectBatch(meshes, false);

        expect(selectionManager.selectedMeshes.size).toBe(50);
        expect(meshes[0].userData.isSelected).toBe(true);
        expect(meshes[49].userData.isSelected).toBe(true);
    });

    it('should support multiSelect toggling in batch mode', () => {
        const meshA = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
        const meshB = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
        mockWorld.meshes.add(meshA);
        mockWorld.meshes.add(meshB);

        // Select A and B
        selectionManager.selectBatch([meshA, meshB], true);
        expect(selectionManager.selectedMeshes.has(meshA)).toBe(true);
        expect(selectionManager.selectedMeshes.has(meshB)).toBe(true);

        // Multi-select again toggles meshA off
        selectionManager.selectBatch([meshA], true);
        expect(selectionManager.selectedMeshes.has(meshA)).toBe(false);
        expect(selectionManager.selectedMeshes.has(meshB)).toBe(true);
    });

    it('should cap outlinePass selectedObjects to 80 to prevent GPU choke on massive selections', () => {
        const meshes: THREE.Mesh[] = [];
        for (let i = 0; i < 150; i++) {
            const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
            mockWorld.meshes.add(m);
            meshes.push(m);
        }

        selectionManager.selectBatch(meshes, false);

        expect(selectionManager.selectedMeshes.size).toBe(150);
        const outlinePass = mockWorld.renderer.postproduction._simpleOutlinePass;
        expect(outlinePass.selectedObjects.length).toBe(80);
    });
});
