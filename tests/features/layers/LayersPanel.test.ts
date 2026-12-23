import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as THREE from 'three';
import { LayersPanel } from '../../../src/features/layers/LayersPanel';
import { eventBus } from '../../../src/shared/EventBus';

describe('LayersPanel Solo / Isolation', () => {
    let panel: LayersPanel;
    let model: THREE.Object3D;
    let meshA: THREE.Mesh;
    let meshB: THREE.Mesh;

    beforeEach(() => {
        document.body.innerHTML = `
            <div id="layers-card">
                <div id="layer-list"></div>
                <button id="btn-tree-mode-layer"></button>
                <button id="btn-tree-mode-storey"></button>
                <input id="layer-search-input" />
                <button id="btn-clear-layer-search"></button>
                <button id="btn-layers-toggle-all"></button>
            </div>
        `;

        panel = new LayersPanel();

        model = new THREE.Object3D();
        model.name = 'Test Model';

        const geom = new THREE.BufferGeometry();
        const mat = new THREE.MeshBasicMaterial();

        meshA = new THREE.Mesh(geom, mat);
        meshA.userData = { layer: 'Layer 1', layerIndex: 0 };

        meshB = new THREE.Mesh(geom, mat);
        meshB.userData = { layer: 'Layer 2', layerIndex: 1 };

        model.add(meshA);
        model.add(meshB);

        model.userData = {
            layers: [
                { id: 'l1', name: 'Layer 1', index: 0, visible: true },
                { id: 'l2', name: 'Layer 2', index: 1, visible: true },
            ]
        };
    });

    it('isolates target layer meshes on solo and restores on unsolo', () => {
        const models = new Map<string, THREE.Object3D>();
        models.set('m1', model);

        panel.render(models);

        const layer1 = model.userData.layers[0];
        const layer2 = model.userData.layers[1];

        // Both visible initially
        expect(meshA.visible).toBe(true);
        expect(meshB.visible).toBe(true);

        // Solo Layer 1
        (panel as any).soloLayer(layer1, model);

        expect(meshA.visible).toBe(true);
        expect(meshB.visible).toBe(false);
        expect(layer1.visible).toBe(true);
        expect(layer2.visible).toBe(false);

        // Toggle solo off
        (panel as any).soloLayer(layer1, model);

        expect(meshA.visible).toBe(true);
        expect(meshB.visible).toBe(true);
        expect(layer1.visible).toBe(true);
        expect(layer2.visible).toBe(true);
    });

    it('handles keyboard navigation on layer rows with Space and S keys', () => {
        const models = new Map<string, THREE.Object3D>();
        models.set('m1', model);

        panel.render(models);

        const rows = document.querySelectorAll<HTMLElement>('.layer-row');
        expect(rows.length).toBe(2);

        // Press 's' on first row to solo
        rows[0].dispatchEvent(new KeyboardEvent('keydown', { key: 's' }));
        expect(meshA.visible).toBe(true);
        expect(meshB.visible).toBe(false);

        // Press ' ' (Space) on second row to toggle visibility
        rows[1].dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }));
        expect(meshB.visible).toBe(true);
    });

    it('toggles all layers off at project level, updates UI, and allows turning on only one layer', () => {
        const models = new Map<string, THREE.Object3D>();
        models.set('m1', model);

        panel.render(models);

        const layer1 = model.userData.layers[0];
        const layer2 = model.userData.layers[1];

        // Both visible initially
        expect(meshA.visible).toBe(true);
        expect(meshB.visible).toBe(true);

        // Toggle model off at project level
        (panel as any).toggleModelAndAllLayers(model, false);

        // All layers and meshes should be hidden
        expect(meshA.visible).toBe(false);
        expect(meshB.visible).toBe(false);
        expect(layer1.visible).toBe(false);
        expect(layer2.visible).toBe(false);

        // Root container must stay visible in Three.js so individual layers can render
        expect(model.visible).toBe(true);

        // Layer UI toggle icons must reflect hidden state (EyeOff has line slash)
        expect(layer1.uiToggleElement.innerHTML).toContain('<line');
        expect(layer2.uiToggleElement.innerHTML).toContain('<line');

        // Turn on only Layer 1
        (panel as any).toggleLayerAndChildren(layer1, true, model);

        // Only Layer 1 and meshA should be visible; Layer 2 and meshB remain hidden
        expect(meshA.visible).toBe(true);
        expect(meshB.visible).toBe(false);
        expect(layer1.visible).toBe(true);
        expect(layer2.visible).toBe(false);

        // UI toggle element for Layer 1 should now be visible (Eye has circle pupil, no line slash)
        expect(layer1.uiToggleElement.innerHTML).toContain('<circle');
        expect(layer1.uiToggleElement.innerHTML).not.toContain('<line');
    });

    it('resolves level elevations from meshes when storeys lack elevation, skips [object Map], and slices on click', async () => {
        const rvtModel = new THREE.Object3D();
        rvtModel.name = 'VPAC';

        const wallMesh = new THREE.Mesh(new THREE.BoxGeometry(4, 4, 3));
        wallMesh.userData = {
            category: 'Walls',
            layer: 'Walls',
            storeyName: 'FIRST FLOOR',
            storeyElevation: 0
        };
        const upperMesh = new THREE.Mesh(new THREE.BoxGeometry(4, 4, 3));
        upperMesh.userData = {
            category: 'Walls',
            layer: 'Walls',
            storeyName: 'SECOND FLOOR',
            storeyElevation: 4.572
        };
        rvtModel.add(wallMesh);
        rvtModel.add(upperMesh);

        // Simulate stale/malformed storeys array missing elevations + containing [object Map]
        rvtModel.userData = {
            layers: [{ id: 0, index: 0, name: 'Walls', visible: true }],
            storeys: [{ name: '[object Map]', elevation: undefined }]
        };

        const models = new Map<string, THREE.Object3D>();
        models.set('vpac', rvtModel);
        panel.render(models);

        const storeyBtn = document.getElementById('btn-tree-mode-storey') as HTMLButtonElement;
        storeyBtn.click();

        const levelNames = Array.from(document.querySelectorAll('#layer-list .layer-name')).map((el) => el.textContent);
        expect(levelNames).not.toContain('[object Map]');
        expect(levelNames).toEqual(['FIRST FLOOR', 'SECOND FLOOR']);

        const sliceBtns = document.querySelectorAll<HTMLButtonElement>('#layer-list .storey-slice-btn');
        expect(sliceBtns.length).toBe(2);

        const sliceEvents: any[] = [];
        const unsub = eventBus.on('SLICE_STOREY_ELEVATION', (payload) => sliceEvents.push(payload));
        try {
            sliceBtns[1].click();
            expect(sliceEvents).toHaveLength(1);
            expect(sliceEvents[0]).toEqual({
                elevation: 4.572,
                name: 'SECOND FLOOR',
                flip: false,
                offset: 1.4
            });

            const planBtn = document.querySelector<HTMLButtonElement>('#layer-list .storey-plan-header-btn');
            expect(planBtn).toBeTruthy();
            planBtn!.click();
            await new Promise((r) => setTimeout(r, 0));
            expect(sliceEvents).toHaveLength(2);
            expect(sliceEvents[1].name).toBe('SECOND FLOOR');
            expect(sliceEvents[1].elevation).toBe(4.572);
        } finally {
            unsub();
        }
    });
});

