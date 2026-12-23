import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';
import { SectionBoxController } from '../../../src/features/clipping/SectionBoxController';

describe('SectionBoxController', () => {
    let controller: SectionBoxController;
    let mockWorld: any;
    let container: HTMLElement;
    let mockClippedEdgesManager: any;

    beforeEach(() => {
        document.body.innerHTML = '';
        container = document.createElement('div');
        container.id = 'viewer-container';
        document.body.appendChild(container);

        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
        camera.position.set(0, -20, 20);
        camera.lookAt(0, 0, 0);

        mockWorld = {
            scene: { three: scene },
            camera: {
                three: camera,
                controls: { enabled: true }
            },
            meshes: new Set()
        };

        mockClippedEdgesManager = {
            updatePlanes: vi.fn(),
            clear: vi.fn(),
            warmRemainingMeshes: vi.fn(),
            dispose: vi.fn()
        };

        controller = new SectionBoxController(mockWorld, container, mockClippedEdgesManager);
    });

    it('should initialize with 6 clipping planes adhering to inward-facing normals', () => {
        expect(controller.planes.length).toBe(6);

        // Normals: +X, -X, +Y, -Y, +Z, -Z
        expect(controller.planes[0].normal.x).toBe(-1);
        expect(controller.planes[1].normal.x).toBe(1);
        expect(controller.planes[2].normal.y).toBe(-1);
        expect(controller.planes[3].normal.y).toBe(1);
        expect(controller.planes[4].normal.z).toBe(-1);
        expect(controller.planes[5].normal.z).toBe(1);
    });

    it('should NOT enable slicing or show section box on initial load', () => {
        expect(controller.isSlicingEnabled).toBe(false);
        expect(controller.isActiveTool).toBe(false);
        expect(controller.boxGroup.visible).toBe(false);
    });

    it('should NOT enable slicing or show section box on model load from scene', () => {
        controller.setActive(true);
        expect(controller.isSlicingEnabled).toBe(true);

        // When a model is loaded, bounds are synced from scene
        controller.updateModelBoundsFromScene();

        expect(controller.isSlicingEnabled).toBe(false);
        expect(controller.isActiveTool).toBe(false);
        const boxGroup = (controller as any).boxGroup as THREE.Group;
        expect(boxGroup.visible).toBe(false);
        expect(mockClippedEdgesManager.clear).toHaveBeenCalled();
    });

    it('should toggle boxGroup visibility and slicing on setActive', () => {
        expect(controller.boxGroup.visible).toBe(false);

        controller.setActive(true);
        expect(controller.boxGroup.visible).toBe(true);
        expect(mockClippedEdgesManager.warmRemainingMeshes).toHaveBeenCalled();
        expect(controller.isSlicingEnabled).toBe(true);

        controller.setActive(false);
        expect(controller.boxGroup.visible).toBe(false);
        expect(controller.isSlicingEnabled).toBe(true);
        controller.setSlicingEnabled(false);
        expect(controller.isSlicingEnabled).toBe(false);
    });

    it('should update plane equations correctly when boxBounds changes', () => {
        controller.setSlicingEnabled(true);
        controller.boxBounds.min.set(-5, -10, 0);
        controller.boxBounds.max.set(15, 20, 10);
        controller.updatePlanes();

        // +X plane: normal (-1, 0, 0), constant max.x = 15
        expect(controller.planes[0].constant).toBe(15);
        // -X plane: normal (1, 0, 0), constant -min.x = 5
        expect(controller.planes[1].constant).toBe(5);
        // +Y plane: normal (0, -1, 0), constant max.y = 20
        expect(controller.planes[2].constant).toBe(20);
        // -Y plane: normal (0, 1, 0), constant -min.y = 10
        expect(controller.planes[3].constant).toBe(10);
        // +Z plane: normal (0, 0, -1), constant max.z = 10
        expect(controller.planes[4].constant).toBe(10);
        // -Z plane: normal (0, 0, 1), constant -min.z = 0
        expect(controller.planes[5].constant).toBe(0);

        expect(mockClippedEdgesManager.updatePlanes).toHaveBeenCalledWith(controller.planes);
    });

    it('should slice along Z when sliceStorey is called', () => {
        controller.modelBounds.min.set(-10, -10, -5);
        controller.modelBounds.max.set(10, 10, 25);

        // Slice downwards at 12m with default +1.4m cut offset
        controller.sliceStorey(12, 'Level 3', false);
        expect(controller.boxBounds.max.z).toBeCloseTo(13.4, 5);
        expect(controller.boxBounds.min.z).toBe(-5);

        // Slice upwards at 12m with 0m cut offset
        controller.sliceStorey(12, 'Level 3', true, 0);
        expect(controller.boxBounds.min.z).toBe(12);
        expect(controller.boxBounds.max.z).toBe(25);
    });

    it('should fit section box around specific target meshes with margin', () => {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 4, 6));
        mesh.position.set(10, 20, 30);
        mesh.updateMatrixWorld(true);

        controller.setActive(true);
        controller.fitSelection([mesh]);

        expect(controller.boxBounds.min.x).toBeLessThan(9);
        expect(controller.boxBounds.max.x).toBeGreaterThan(11);
        expect(controller.boxBounds.min.y).toBeLessThan(18);
        expect(controller.boxBounds.max.y).toBeGreaterThan(22);
        expect(controller.boxBounds.min.z).toBeLessThan(27);
        expect(controller.boxBounds.max.z).toBeGreaterThan(33);
        expect(controller.isSlicingEnabled).toBe(true);
    });

    it('should reset section box to model bounds on reset', () => {
        controller.setActive(true);
        controller.modelBounds.min.set(-20, -30, -5);
        controller.modelBounds.max.set(20, 30, 15);

        controller.boxBounds.min.set(0, 0, 0);
        controller.boxBounds.max.set(5, 5, 5);

        controller.reset();
        expect(controller.boxBounds.min.x).toBe(-20);
        expect(controller.boxBounds.max.x).toBe(20);
        expect(controller.isSlicingEnabled).toBe(true);
    });

    it('should rotate section box along 3 axes via rotateBy', () => {
        controller.boxBounds.min.set(-10, -10, -10);
        controller.boxBounds.max.set(10, 10, 10);
        controller.updatePlanes();

        // 1. Rotate 90 degrees around Z axis (Yaw)
        controller.rotateBy('z', 90);
        expect(Math.abs(controller.boxRotation.z - Math.PI / 2)).toBeLessThan(1e-4);

        // After +90 deg Z rotation, local X (1, 0, 0) maps to world (0, 1, 0).
        // +X plane inward normal (-1, 0, 0) rotates to (0, -1, 0)
        expect(Math.abs(controller.planes[0].normal.x)).toBeLessThan(1e-4);
        expect(controller.planes[0].normal.y).toBeCloseTo(-1, 4);

        // 2. Rotate 90 degrees around X axis (Pitch)
        controller.rotateBy('x', 90);
        expect(controller.boxQuaternion.equals(new THREE.Quaternion())).toBe(false);

        // 3. Reset rotation angle back to 0
        controller.resetRotation();
        expect(controller.boxRotation.x).toBe(0);
        expect(controller.boxRotation.y).toBe(0);
        expect(controller.boxRotation.z).toBe(0);
        expect(controller.planes[0].normal.x).toBeCloseTo(-1, 4);
    });

    it('should completely remove section box on remove call', () => {
        controller.setActive(true);
        controller.setSlicingEnabled(true);
        expect(controller.isActiveTool).toBe(true);
        expect(controller.isSlicingEnabled).toBe(true);

        controller.remove();

        expect(controller.isActiveTool).toBe(false);
        expect(controller.isSlicingEnabled).toBe(false);
        expect(controller.boxGroup.visible).toBe(false);
        expect(mockClippedEdgesManager.clear).toHaveBeenCalled();
    });

    it('should keep visualizer as pure wireframe with no face plane meshes', () => {
        const boxGroup = (controller as any).boxGroup as THREE.Group;
        expect(boxGroup).toBeTruthy();

        // Ensure no plane geometries exist on the boxGroup (pure wireframe and gizmos only)
        let planeMeshCount = 0;
        boxGroup.traverse((obj) => {
            if (obj instanceof THREE.Mesh && obj.geometry instanceof THREE.PlaneGeometry) {
                planeMeshCount++;
            }
        });
        expect(planeMeshCount).toBe(0);
    });

    it('should configure section box wireframe line outline as solid black', () => {
        const lineSegments = controller.wireframe.lineSegments;
        expect(lineSegments).toBeTruthy();
        const mat = lineSegments.material as THREE.LineBasicMaterial;
        expect(mat.color.getHex()).toBe(0x000000);
    });

    it('should toggle slicing state via toggleSlicing', () => {
        expect(controller.isSlicingEnabled).toBe(false);

        controller.toggleSlicing();
        expect(controller.isSlicingEnabled).toBe(true);

        controller.toggleSlicing();
        expect(controller.isSlicingEnabled).toBe(false);
    });
});
