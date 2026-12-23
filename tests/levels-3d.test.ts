import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as THREE from 'three';
import { Level3DManager } from '../src/features/levels/Level3DManager';
import { eventBus } from '../src/shared/EventBus';

describe('Level3DManager', () => {
    let mockWorld: any;
    let mockContainer: HTMLElement;
    let manager: Level3DManager;

    beforeEach(() => {
        document.body.innerHTML = `
            <div id="viewer-container"></div>
            <button id="btn-toggle-3d-levels" class="hidden"></button>
            <button id="btn-toggle-3d-grids" class="hidden"></button>
        `;
        mockContainer = document.getElementById('viewer-container')!;

        const scene = new THREE.Scene();
        mockWorld = {
            scene: { three: scene }
        };

        manager = new Level3DManager(mockWorld, mockContainer);
    });

    afterEach(() => {
        manager.dispose();
        document.body.innerHTML = '';
    });

    it('collects explicit storeys from model metadata sorted by elevation', () => {
        const model = new THREE.Object3D();
        model.scale.set(1, 1, 1);
        model.position.set(0, 0, 0);
        model.userData.storeys = [
            { name: 'Level 02', elevation: 7.0 },
            { name: 'Ground Floor', elevation: 0.0 },
            { name: 'Level 01', elevation: 3.5 }
        ];

        (manager as any).models.set('test-model', model);
        const levels = manager.collectLevels();

        expect(levels.length).toBe(3);
        expect(levels[0].name).toBe('Ground Floor');
        expect(levels[0].elevation).toBe(0.0);
        expect(levels[1].name).toBe('Level 01');
        expect(levels[1].elevation).toBe(3.5);
        expect(levels[2].name).toBe('Level 02');
        expect(levels[2].elevation).toBe(7.0);
    });

    it('calculates fallback elevation from mesh bounding boxes when elevation is missing', () => {
        const model = new THREE.Object3D();
        model.scale.set(1, 1, 1);
        model.position.set(0, 0, 0);
        model.userData.storeys = [
            { name: 'Basement' }
        ];

        const geom = new THREE.BoxGeometry(2, 2, 1);
        geom.translate(0, 0, -2.5);
        const mesh = new THREE.Mesh(geom, new THREE.MeshBasicMaterial());
        mesh.userData.storey = 'Basement';
        mesh.userData.storeyName = 'Basement';
        model.add(mesh);

        (manager as any).models.set('test-model', model);
        const levels = manager.collectLevels();

        expect(levels.length).toBe(1);
        expect(levels[0].name).toBe('Basement');
        expect(levels[0].elevation).toBeCloseTo(-3.0, 1);
    });

    it('builds 3D planes, boundary lines, and badges on rebuild', () => {
        const model = new THREE.Object3D();
        model.scale.set(1, 1, 1);
        model.position.set(0, 0, 0);
        model.userData.storeys = [
            { name: 'Level 1', elevation: 3.0 }
        ];

        const geom = new THREE.BoxGeometry(10, 10, 5);
        const mesh = new THREE.Mesh(geom, new THREE.MeshBasicMaterial());
        model.add(mesh);

        (manager as any).models.set('test-model', model);
        manager.rebuild();

        const levelGroup = (manager as any).levelGroup as THREE.Group;
        expect(levelGroup.children.length).toBeGreaterThanOrEqual(2);

        const plane = levelGroup.children.find((c: any) => c.userData?.isLevelPlane) as THREE.Mesh;
        expect(plane).toBeDefined();
        expect(plane.position.z).toBe(3.0);

        const border = levelGroup.children.find((c: any) => c.userData?.isLevelBorder) as THREE.Line;
        expect(border).toBeDefined();

        const btnToolbar = document.getElementById('btn-toggle-3d-levels');
        expect(btnToolbar?.classList.contains('hidden')).toBe(false);
    });

    it('synthesizes structural grid lines with circular bubbles', () => {
        const model = new THREE.Object3D();
        model.scale.set(1, 1, 1);
        model.userData.storeys = [{ name: 'Ground', elevation: 0.0 }];
        const geom = new THREE.BoxGeometry(20, 20, 4);
        const mesh = new THREE.Mesh(geom, new THREE.MeshBasicMaterial());
        model.add(mesh);

        (manager as any).models.set('test-model', model);
        manager.rebuild();

        const gridGroup = (manager as any).gridGroup as THREE.Group;
        expect(gridGroup.children.length).toBeGreaterThan(0);

        const gridLines = gridGroup.children.filter((c: any) => c.userData?.isGridLine);
        expect(gridLines.length).toBeGreaterThanOrEqual(4);

        const gridBubbles = gridGroup.children.filter((c: any) => c.userData?.isGridBubble);
        expect(gridBubbles.length).toBeGreaterThanOrEqual(4);
        expect((manager as any).gridEntries.length).toBeGreaterThanOrEqual(4);
    });

    it('extracts explicit structural grids when provided by model metadata', () => {
        const model = new THREE.Object3D();
        model.scale.set(1, 1, 1);
        model.userData.storeys = [{ name: 'Ground', elevation: 0.0 }];
        model.userData.grids = [
            { name: '1', start: [0, 0, 0], end: [10, 0, 0] },
            { name: '2', start: [0, 5, 0], end: [10, 5, 0] },
            { name: 'A', start: [0, 0, 0], end: [0, 5, 0] }
        ];
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(10, 5, 3), new THREE.MeshBasicMaterial());
        model.add(mesh);

        (manager as any).models.set('test-model', model);
        manager.rebuild();

        const gridGroup = (manager as any).gridGroup as THREE.Group;
        const gridLines = gridGroup.children.filter((c: any) => c.userData?.isGridLine);
        expect(gridLines.length).toBe(3);
    });

    it('toggles levels and grids visibility independently', () => {
        const model = new THREE.Object3D();
        model.scale.set(1, 1, 1);
        model.userData.storeys = [{ name: 'Level 1', elevation: 0.0 }];
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(4, 4, 2), new THREE.MeshBasicMaterial());
        model.add(mesh);

        (manager as any).models.set('test-model', model);
        manager.rebuild();

        expect((manager as any).levelGroup.visible).toBe(true);
        expect((manager as any).gridGroup.visible).toBe(true);

        manager.setLevelsVisible(false);
        expect((manager as any).levelGroup.visible).toBe(false);
        expect((manager as any).gridGroup.visible).toBe(true);

        manager.setGridsVisible(false);
        expect((manager as any).gridGroup.visible).toBe(false);

        manager.toggleGrids();
        expect((manager as any).gridGroup.visible).toBe(true);
    });

    it('clears all 3D geometries and DOM elements on clear', () => {
        const model = new THREE.Object3D();
        model.scale.set(1, 1, 1);
        model.userData.storeys = [{ name: 'Level 1', elevation: 0.0 }];
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(4, 4, 2), new THREE.MeshBasicMaterial());
        model.add(mesh);

        (manager as any).models.set('test-model', model);
        manager.rebuild();

        manager.clear();
        const levelGroup = (manager as any).levelGroup as THREE.Group;
        const gridGroup = (manager as any).gridGroup as THREE.Group;
        expect(levelGroup.children.length).toBe(0);
        expect(gridGroup.children.length).toBe(0);
        expect((manager as any).levelEntries.length).toBe(0);
        expect((manager as any).gridEntries.length).toBe(0);
        expect(document.querySelectorAll('.prevue-level-badge').length).toBe(0);
        expect(document.querySelectorAll('.prevue-grid-bubble').length).toBe(0);
    });

    it('responds to PROJECT_UNLOADED and UI_NAVIGATE_HOME events', () => {
        const model = new THREE.Object3D();
        model.scale.set(1, 1, 1);
        model.userData.storeys = [{ name: 'Level 1', elevation: 0.0 }];
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(4, 4, 2), new THREE.MeshBasicMaterial());
        model.add(mesh);

        eventBus.emit('PROJECT_LOADED', { project: { id: 'p1', name: 'Test' }, model });
        expect((manager as any).levelEntries.length).toBe(1);

        eventBus.emit('UI_NAVIGATE_HOME');
        expect((manager as any).levelEntries.length).toBe(0);
        expect((manager as any).gridEntries.length).toBe(0);
        const btnToolbarLevels = document.getElementById('btn-toggle-3d-levels');
        const btnToolbarGrids = document.getElementById('btn-toggle-3d-grids');
        expect(btnToolbarLevels?.classList.contains('hidden')).toBe(true);
        expect(btnToolbarGrids?.classList.contains('hidden')).toBe(true);
    });
});
