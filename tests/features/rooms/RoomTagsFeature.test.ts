import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as THREE from 'three';

vi.mock('../../../src/core/ProjectService', () => ({
    getStoredRoomTags: vi.fn(() => []),
    updateProjectRoomTags: vi.fn(async () => {})
}));

import {
    RoomTagsFeature,
    applyRoomVolumeMaterials,
    ROOM_VOLUME_OPACITY
} from '../../../src/features/rooms';
import { LayersPanel } from '../../../src/features/layers/LayersPanel';
import { eventBus } from '../../../src/shared/EventBus';

function createMockWorld() {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(60, 1.5, 0.1, 1000);
    camera.position.set(10, 10, 10);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();

    return {
        scene: { three: scene },
        camera: {
            three: camera,
            controls: {
                mouseButtons: { left: 1, right: 2, middle: 16 },
                touches: { one: 32, two: 1024, three: 256 },
                addEventListener: () => {},
                removeEventListener: () => {},
                getPosition: (v: THREE.Vector3) => v.copy(camera.position),
                getTarget: (v: THREE.Vector3) => v.set(0, 0, 0),
                setLookAt: async () => {}
            }
        },
        meshes: new Set<THREE.Mesh>()
    } as any;
}

describe('Room geometry transparency and separate Room Tags CSS2D layer', () => {
    let cleanupFeature: (() => void) | null = null;
    let world: any;
    let container: HTMLElement;

    beforeEach(() => {
        document.body.innerHTML = `
            <div id="app">
                <div id="viewer-container"></div>
                <div id="layers-card">
                    <div id="layer-list"></div>
                    <button id="btn-tree-mode-layer"></button>
                    <button id="btn-tree-mode-storey"></button>
                    <input id="layer-search-input" />
                    <button id="btn-clear-layer-search"></button>
                    <button id="btn-layers-toggle-all"></button>
                </div>
            </div>
        `;
        container = document.getElementById('viewer-container')!;
        world = createMockWorld();
    });

    afterEach(() => {
        if (cleanupFeature) {
            cleanupFeature();
            cleanupFeature = null;
        }
    });

    it('makes room/space/area geometry transparent while leaving architectural meshes opaque', () => {
        const root = new THREE.Group();

        const wallMesh = new THREE.Mesh(
            new THREE.BoxGeometry(4, 0.3, 3),
            new THREE.MeshStandardMaterial({ color: 0xcccccc })
        );
        wallMesh.userData = { category: 'Walls', layer: 'Walls' };

        const roomMesh = new THREE.Mesh(
            new THREE.BoxGeometry(4, 4, 3),
            new THREE.MeshStandardMaterial({ color: 0xffffff })
        );
        roomMesh.castShadow = true;
        roomMesh.receiveShadow = true;
        roomMesh.userData = { category: 'Rooms', layer: 'Rooms', name: 'Living Room', number: '101' };

        const coloredSpaceMesh = new THREE.Mesh(
            new THREE.BoxGeometry(3, 3, 3),
            new THREE.MeshStandardMaterial({ color: 0x3b82f6 })
        );
        coloredSpaceMesh.userData = { ifcType: 'IfcSpace', layer: 'IfcSpace', name: 'Office' };

        root.add(wallMesh, roomMesh, coloredSpaceMesh);

        const styledCount = applyRoomVolumeMaterials(root);
        expect(styledCount).toBe(2);

        // Walls remain completely opaque and untouched
        const wallMat = wallMesh.material as THREE.MeshStandardMaterial;
        expect(wallMat.transparent).toBe(false);
        expect(wallMat.opacity).toBe(1);

        // Room geometry becomes transparent, double-sided, non-shadow-casting with polygon offset
        const roomMat = roomMesh.material as THREE.MeshStandardMaterial;
        expect(roomMat.transparent).toBe(true);
        expect(roomMat.opacity).toBeCloseTo(ROOM_VOLUME_OPACITY);
        expect(roomMat.depthWrite).toBe(false);
        expect(roomMat.side).toBe(THREE.DoubleSide);
        expect(roomMat.polygonOffset).toBe(true);
        expect(roomMesh.castShadow).toBe(false);
        expect(roomMesh.receiveShadow).toBe(false);
        expect(roomMesh.userData.isSpatial).toBe(true);

        // Distinct author room colors are preserved while remaining transparent
        const spaceMat = coloredSpaceMesh.material as THREE.MeshStandardMaterial;
        expect(spaceMat.transparent).toBe(true);
        expect(spaceMat.color.getHex()).toBe(0x3b82f6);
    });

    it('renders Rooms in Model Categories and a separate Room Tags CSS2D layer in Annotation Categories', () => {
        cleanupFeature = RoomTagsFeature.init({ world, container, components: {} as any }) as () => void;
        const layersPanel = new LayersPanel({ world, container, components: {} as any });

        const model = new THREE.Group();
        model.name = 'Sample Building';

        const wallMesh = new THREE.Mesh(
            new THREE.BoxGeometry(6, 0.2, 3),
            new THREE.MeshStandardMaterial({ color: 0xdddddd })
        );
        wallMesh.userData = { category: 'Walls', layer: 'Walls', layerIndex: 0 };

        const roomMesh = new THREE.Mesh(
            new THREE.BoxGeometry(4, 4, 3),
            new THREE.MeshStandardMaterial({ color: 0xe5e5e5 })
        );
        roomMesh.position.set(0, 0, 1.5);
        roomMesh.userData = {
            category: 'Rooms',
            layer: 'Rooms',
            layerIndex: 1,
            name: 'Living Room',
            number: '101',
            areaSqM: 24.5
        };

        model.add(wallMesh, roomMesh);
        model.userData = {
            layers: [
                { id: 0, index: 0, name: 'Walls', visible: true },
                { id: 1, index: 1, name: 'Rooms', visible: true }
            ]
        };

        const models = new Map<string, THREE.Object3D>([['proj-1', model]]);
        layersPanel.render(models);
        eventBus.emit('PROJECT_LOADED', { project: { id: 'proj-1', name: 'Sample Building' }, model });

        // Both room geometry and CSS2D room tags start hidden by default
        expect(roomMesh.visible).toBe(false);
        expect((roomMesh.material as THREE.MeshStandardMaterial).transparent).toBe(true);

        const modelGroup = document.querySelector('.layer-category-group[data-group="model"]')!;
        const annotationGroup = document.querySelector('.layer-category-group[data-group="annotation"]')!;
        expect(modelGroup).toBeTruthy();
        expect(annotationGroup).toBeTruthy();

        const modelLayerNames = Array.from(modelGroup.querySelectorAll('.layer-name')).map((el) => el.textContent);
        const annotationLayerNames = Array.from(annotationGroup.querySelectorAll('.layer-name')).map((el) => el.textContent);

        expect(modelLayerNames).toContain('Walls');
        expect(modelLayerNames).toContain('Rooms');
        expect(annotationLayerNames).toContain('Room Tags (1)');

        // Toggling Room Tags in Annotation Categories shows CSS2D pill ONLY, keeping 3D room mesh hidden
        const roomTagsRow = Array.from(annotationGroup.querySelectorAll<HTMLElement>('.layer-row')).find(
            (row) => row.textContent?.includes('Room Tags (1)')
        )!;
        roomTagsRow.click();

        const css2dMarkers = world.scene.three.children.filter(
            (obj: any) => obj?.isCSS2DObject && obj?.element?.classList?.contains('room-tag-pill')
        );
        expect(css2dMarkers.length).toBe(1);
        expect(css2dMarkers[0].visible).toBe(true);
        expect(css2dMarkers[0].element.classList.contains('hidden')).toBe(false);
        expect(roomMesh.visible).toBe(false);

        // Toggling Room Tags OFF hides CSS2D pill without affecting 3D room geometry
        roomTagsRow.click();
        expect(css2dMarkers[0].visible).toBe(false);

        // Toggling Rooms in Model Categories shows transparent 3D room geometry ONLY, keeping CSS2D tags hidden
        const roomsModelRow = Array.from(modelGroup.querySelectorAll<HTMLElement>('.layer-row')).find(
            (row) => row.querySelector('.layer-name')?.textContent === 'Rooms'
        )!;
        const roomsEyeBtn = roomsModelRow.querySelector<HTMLElement>('.layer-toggle')!;
        roomsEyeBtn.click();

        expect(roomMesh.visible).toBe(true);
        expect((roomMesh.material as THREE.MeshStandardMaterial).transparent).toBe(true);
        expect((roomMesh.material as THREE.MeshStandardMaterial).opacity).toBeCloseTo(ROOM_VOLUME_OPACITY);
        expect(css2dMarkers[0].visible).toBe(false);

        // Re-enforces transparency if a view mode (e.g. Arctic) overwrites the material
        roomMesh.material = new THREE.MeshLambertMaterial({ color: 0xf4f4f5 });
        eventBus.emit('VIEW_MODE_CHANGED', { name: 'Arctic' });
        expect((roomMesh.material as THREE.MeshStandardMaterial).transparent).toBe(true);
        expect((roomMesh.material as THREE.MeshStandardMaterial).opacity).toBeCloseTo(ROOM_VOLUME_OPACITY);

        // Returning Home clears CSS2D room tags
        eventBus.emit('UI_NAVIGATE_HOME');
        const remainingMarkers = world.scene.three.children.filter(
            (obj: any) => obj?.isCSS2DObject && obj?.element?.classList?.contains('room-tag-pill')
        );
        expect(remainingMarkers.length).toBe(0);
    });
});
