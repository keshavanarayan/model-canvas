import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';
import { SceneClashVisualizer } from '../../../src/features/clash/SceneClashVisualizer';
import { eventBus } from '../../../src/shared/EventBus';

function createMockWorld(meshes: THREE.Object3D[]) {
    const sceneThree = new THREE.Scene();
    meshes.forEach(m => sceneThree.add(m));
    sceneThree.updateMatrixWorld(true);

    const fitToBox = vi.fn();
    const setOrbitPoint = vi.fn();
    const updateControls = vi.fn();
    const updateRenderer = vi.fn();
    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1000);

    return {
        world: {
            scene: { three: sceneThree },
            meshes: new Set(meshes),
            camera: {
                three: camera,
                controls: {
                    enabled: true,
                    fitToBox,
                    setOrbitPoint,
                    update: updateControls,
                },
            },
            renderer: {
                update: updateRenderer,
            },
        } as any,
        fitToBox,
        setOrbitPoint,
        updateRenderer,
        sceneThree,
    };
}

describe('SceneClashVisualizer', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('scales clash marker spheres to 0.1% of model size and ignores non-finite clashPoints', () => {
        const bigMesh = new THREE.Mesh(new THREE.BoxGeometry(100, 40, 20), new THREE.MeshBasicMaterial());
        const { world, sceneThree, fitToBox } = createMockWorld([bigMesh]);

        const viz = new SceneClashVisualizer(world);
        viz.highlightClashes(
            { model: bigMesh },
            {
                clashes: [
                    { clashPoint: [1, 2, 3], elementA: { uuid: bigMesh.uuid } },
                    { clashPoint: [NaN, 0, 0] },
                ],
            }
        );

        // 1 valid marker added (NaN skipped), marked as helper so exporters exclude it
        const markers = sceneThree.children.filter(c => c !== bigMesh) as THREE.Mesh[];
        expect(markers.length).toBe(1);
        expect(markers[0].position.toArray()).toEqual([1, 2, 3]);
        expect(markers[0].userData.isHelper).toBe(true);
        expect(markers[0].userData.isGizmo).toBe(true);

        // 0.1% of 100 = 0.1
        const geomParams = (markers[0].geometry as THREE.SphereGeometry).parameters;
        expect(geomParams.radius).toBeCloseTo(0.1, 4);
        expect(fitToBox).toHaveBeenCalledTimes(1);
    });

    it('keeps 2D lines and previously hidden annotations hidden during Ghost mode and restores cleanly', () => {
        const wallMat = new THREE.MeshStandardMaterial({ color: 0xcccccc });
        const wallA = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), wallMat);
        const contextWall = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), wallMat);

        const hiddenRoom = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), wallMat);
        hiddenRoom.visible = false;

        const modelLine = new THREE.LineSegments(
            new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 0, 0)]),
            new THREE.LineBasicMaterial()
        );
        modelLine.userData = { isModelLine: true };

        const { world, updateRenderer } = createMockWorld([wallA, contextWall, hiddenRoom, modelLine]);
        const viz = new SceneClashVisualizer(world);

        // Default isolation has ghost disabled (non-clashing context hidden)
        viz.isolateClash({
            clashPoint: [0, 0, 0],
            elementA: { uuid: wallA.uuid },
            elementB: { uuid: 'missing-uuid' },
        });
        expect(wallA.visible).toBe(true);
        expect(contextWall.visible).toBe(false);

        // Enable ghost mode explicitly
        viz.toggleGhost(true);

        expect(wallA.visible).toBe(true);
        expect(wallA.material).toBe(wallMat);

        // Context 3D mesh is ghosted
        expect(contextWall.visible).toBe(true);
        expect(contextWall.material).not.toBe(wallMat);

        // Previously hidden room and 2D line MUST stay hidden
        expect(hiddenRoom.visible).toBe(false);
        expect(modelLine.visible).toBe(false);
        expect(updateRenderer).toHaveBeenCalled();

        // Restore resets materials & visibility
        viz.restoreClashMaterialsAndVisibility();
        expect(contextWall.material).toBe(wallMat);
        expect(contextWall.visible).toBe(true);
        expect(hiddenRoom.visible).toBe(false);
        expect(modelLine.visible).toBe(true);
    });

    it('creates a section box around the isolated clash and clears it on restore', () => {
        const wallA = new THREE.Mesh(new THREE.BoxGeometry(4, 4, 4), new THREE.MeshBasicMaterial());
        const { world } = createMockWorld([wallA]);
        const viz = new SceneClashVisualizer(world);

        const restoredStates: any[] = [];
        let cleared = false;
        const unsubRestore = eventBus.on('RESTORE_SECTION_BOX_STATE', (s) => restoredStates.push(s));
        const unsubClear = eventBus.on('CLEAR_CLIPPING_PLANES', () => { cleared = true; });

        viz.isolateClash({
            clashPoint: [10, 20, 3],
            elementA: { uuid: wallA.uuid },
            elementB: { uuid: 'missing-uuid' },
        });

        expect(restoredStates.length).toBe(1);
        expect(restoredStates[0].enabled).toBe(true);
        expect(restoredStates[0].center).toEqual({ x: 10, y: 20, z: 3 });
        expect(restoredStates[0].halfExtents.x).toBeGreaterThanOrEqual(1.5);

        viz.restoreClashMaterialsAndVisibility();
        expect(cleared).toBe(true);

        unsubRestore();
        unsubClear();
    });
});
