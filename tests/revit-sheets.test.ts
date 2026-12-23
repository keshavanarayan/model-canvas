// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import {
    computeProjectPaperBoxMm,
    extractSnapPointsFromLinework,
    findViewportAtPoint,
    formatSheetScaleLabel,
    renderSheetIntoLayer,
    resolvePaperBoxMm,
    segmentsToSvgPath
} from '../src/features/sheets/SheetSvgRenderer';
import {
    computeScaledSheetAreaSqM,
    computeScaledSheetDistance
} from '../src/features/sheets/SheetsMeasurementController';
import { SheetsFeature } from '../src/features/sheets';
import { IfcExportManager } from '../src/core/export/IfcExportManager';
import { mapLayerToIfcClass } from '../src/core/export/IfcExportWorker';
import { RoomTagManager } from '../src/features/rooms/RoomTagManager';
import { LayerHierarchyRenderer } from '../src/features/layers/LayerHierarchyRenderer';
import { PropertiesPanel } from '../src/features/interaction/PropertiesPanel';
import { SelectionManager } from '../src/features/interaction/SelectionManager';
import emptyStateHtml from '../src/features/landing/empty-state.html?raw';
import { eventBus } from '../src/shared/EventBus';
import type { RoomTagMetadata, RvtSheet, RvtSheetLinework } from '../src/shared/Types';

const FT_TO_MM = 304.8;

const SAMPLE_SHEET: RvtSheet = {
    id: 101,
    number: 'A101',
    name: 'Floor Plans',
    title_block: {
        id: 200,
        origin: [0, 0],
        size: [841 / FT_TO_MM, 594 / FT_TO_MM]
    },
    viewports: [
        {
            id: 1,
            view: 11,
            view_name: 'Level 1 Floor Plan',
            view_kind: 'FloorPlan',
            position: [250 / FT_TO_MM, 300 / FT_TO_MM],
            scale: 0.01, // 1:100
            rect: [
                [50 / FT_TO_MM, 100 / FT_TO_MM],
                [450 / FT_TO_MM, 500 / FT_TO_MM]
            ],
            level_name: 'Level 1',
            level_elevation_m: 0
        },
        {
            id: 2,
            view: 12,
            view_name: 'Wall Section Detail',
            view_kind: 'Detail',
            position: [620 / FT_TO_MM, 300 / FT_TO_MM],
            scale: 0.05, // 1:20
            rect: [
                [480 / FT_TO_MM, 100 / FT_TO_MM],
                [760 / FT_TO_MM, 500 / FT_TO_MM]
            ]
        }
    ]
};

const SAMPLE_LINEWORK: RvtSheetLinework = {
    sheet_id: 101,
    viewports: [
        {
            viewport_id: 1,
            view_id: 11,
            bounds_mm: [50, 100, 450, 500],
            layers: [
                {
                    kind: 'cut',
                    category: 'Walls',
                    segments_mm: [100, 200, 200, 200]
                },
                {
                    kind: 'proj',
                    category: 'Walls',
                    segments_mm: [100, 220, 200, 220]
                }
            ]
        }
    ]
};

describe('Revit Sheets SVG & Scale-Aware Measurement', () => {
    it('formats sheet scale labels cleanly', () => {
        expect(formatSheetScaleLabel(0.01)).toBe('1:100');
        expect(formatSheetScaleLabel(0.05)).toBe('1:20');
        expect(formatSheetScaleLabel(1)).toBe('1:1');
    });

    it('converts Y-up sheet mm segments to Y-down SVG paths', () => {
        const path = segmentsToSvgPath([10, 20, 30, 40]);
        expect(path).toBe('M10.00 -20.00L30.00 -40.00');
    });

    it('detects containing viewports and snaps endpoints/midpoints', () => {
        const vpPlan = findViewportAtPoint(SAMPLE_SHEET, 150, 200);
        const vpDetail = findViewportAtPoint(SAMPLE_SHEET, 520, 200);
        const vpOutside = findViewportAtPoint(SAMPLE_SHEET, 15, 20);
        expect(vpPlan?.id).toBe(1);
        expect(vpDetail?.id).toBe(2);
        expect(vpOutside).toBeNull();

        const snapPts = extractSnapPointsFromLinework(SAMPLE_SHEET, SAMPLE_LINEWORK);
        expect(snapPts.some((p) => p.xMm === 150 && p.yMm === 200 && p.kind === 'midpoint')).toBe(true);
    });

    it('computes scaled distances across 1:100, 1:20, and 1:1 paper space', () => {
        // 50 mm on sheet inside 1:100 viewport = 5.0 m in real model
        const dist100 = computeScaledSheetDistance({ xMm: 100, yMm: 200 }, { xMm: 150, yMm: 200 }, SAMPLE_SHEET);
        expect(dist100.scaleLabel).toBe('1:100');
        expect(dist100.modelMeters).toBeCloseTo(5.0, 4);

        // 50 mm on sheet inside 1:20 viewport = 1.0 m in real model
        const dist20 = computeScaledSheetDistance({ xMm: 500, yMm: 200 }, { xMm: 550, yMm: 200 }, SAMPLE_SHEET);
        expect(dist20.scaleLabel).toBe('1:20');
        expect(dist20.modelMeters).toBeCloseTo(1.0, 4);

        // 50 mm on paper outside any viewport = 0.05 m (50 mm)
        const distPaper = computeScaledSheetDistance({ xMm: 10, yMm: 20 }, { xMm: 60, yMm: 20 }, SAMPLE_SHEET);
        expect(distPaper.scaleLabel).toBe('1:1');
        expect(distPaper.modelMeters).toBeCloseTo(0.05, 4);
    });

    it('computes scaled polygon area inside a viewport', () => {
        // 100 mm x 100 mm square on a 1:100 sheet = 10 m x 10 m = 100 m²
        const area = computeScaledSheetAreaSqM(
            [
                { xMm: 100, yMm: 150 },
                { xMm: 200, yMm: 150 },
                { xMm: 200, yMm: 250 },
                { xMm: 100, yMm: 250 }
            ],
            SAMPLE_SHEET
        );
        expect(area.scaleLabel).toBe('1:100');
        expect(area.areaSqM).toBeCloseTo(100, 4);
    });

    it('renders sheet SVG layer with clipped viewports, cut/proj linework, and selection state', () => {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        const layer = document.createElementNS('http://www.w3.org/2000/svg', 'g') as SVGGElement;
        svg.appendChild(layer);

        renderSheetIntoLayer(layer, SAMPLE_SHEET, SAMPLE_LINEWORK, 1);

        expect(layer.querySelector('.sheet-paper-rect')).not.toBeNull();
        expect(layer.querySelector('.sheet-cut-path')).not.toBeNull();
        expect(layer.querySelector('.sheet-proj-path')).not.toBeNull();
        expect(layer.querySelector('.sheet-vp-group.is-selected')?.getAttribute('data-viewport-id')).toBe('1');
    });

    it('unifies sheet paper size across all project sheets', () => {
        const halfSheet: RvtSheet = {
            id: 102,
            number: 'A102',
            name: 'Plans',
            title_block: { id: 201, origin: [0, 0], size: null },
            viewports: [
                {
                    id: 3,
                    view: 13,
                    view_name: 'Partial Plan',
                    view_kind: 'FloorPlan',
                    position: [200 / FT_TO_MM, 450 / FT_TO_MM],
                    scale: 0.01,
                    rect: [
                        [100 / FT_TO_MM, 350 / FT_TO_MM],
                        [400 / FT_TO_MM, 520 / FT_TO_MM]
                    ]
                }
            ]
        };
        const coverSheet: RvtSheet = {
            id: 100,
            number: 'A001',
            name: 'Cover',
            title_block: { id: 199, origin: [0, 0], size: null },
            viewports: [
                {
                    id: 4,
                    view: 14,
                    view_name: 'Perspective',
                    view_kind: 'Rendering',
                    position: [700 / FT_TO_MM, 100 / FT_TO_MM],
                    scale: 1
                }
            ]
        };
        const projectBox = computeProjectPaperBoxMm([coverSheet, halfSheet]);
        const b1 = resolvePaperBoxMm(coverSheet, null, projectBox);
        const b2 = resolvePaperBoxMm(halfSheet, null, projectBox);
        expect(b1.w).toBeCloseTo(b2.w, 4);
        expect(b1.h).toBeCloseTo(b2.h, 4);
        expect(b1.w).toBeGreaterThan(600);
        expect(b1.h).toBeGreaterThan(400);
    });
});

describe('SheetsFeature Lifecycle', () => {
    beforeEach(() => {
        document.body.innerHTML = `
            <div id="viewer-container"></div>
            <button id="btn-rvt-sheets" class="tool-btn hidden"><span id="rvt-sheets-count">0</span></button>
        `;
        document.body.className = '';
    });

    it('shows button on Revit load with sheets, toggles sheets mode, and resets on Home', () => {
        const container = document.getElementById('viewer-container')!;
        const fakeWorld = { camera: { controls: { setLookAt: () => {} } } } as any;
        const cleanup = SheetsFeature.init({
            world: fakeWorld,
            components: {} as any,
            container
        });

        expect(document.getElementById('sheets-workspace')).not.toBeNull();

        const model = new THREE.Group();
        model.userData.sheets = [SAMPLE_SHEET];
        eventBus.emit('PROJECT_LOADED', { model, project: { id: 'p1', name: 'Test' } });

        const btn = document.getElementById('btn-rvt-sheets')!;
        expect(btn.classList.contains('hidden')).toBe(false);
        expect(document.getElementById('rvt-sheets-count')?.textContent).toBe('1');

        eventBus.emit('TOGGLE_RVT_SHEETS');
        expect(document.body.classList.contains('is-sheets-mode')).toBe(true);

        eventBus.emit('UI_NAVIGATE_HOME');
        expect(document.body.classList.contains('is-sheets-mode')).toBe(false);
        expect(btn.classList.contains('hidden')).toBe(true);

        // Non-Revit formats must keep the Sheets button disabled in the bottom toolbar
        const rhinoModel = new THREE.Group();
        rhinoModel.userData.format = '3dm';
        eventBus.emit('PROJECT_LOADED', { model: rhinoModel, project: { id: 'p2', name: 'Office.3dm', format: '3dm' } });
        const sheetsBtn = document.getElementById('btn-rvt-sheets') as HTMLButtonElement;
        expect(sheetsBtn.classList.contains('hidden')).toBe(false);
        expect(sheetsBtn.classList.contains('disabled')).toBe(true);
        expect(sheetsBtn.disabled).toBe(true);

        cleanup?.();
    });
});

describe('IFC4 Export Revit Compatibility', () => {
    it('excludes 3D helper, gizmo, and grid/datum children recursively', () => {
        const gridGroup = new THREE.Group();
        gridGroup.userData.isGridGroup = true;
        const bubble = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
        gridGroup.add(bubble);

        const helperMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
        helperMesh.userData.isGridBubble = true;

        const wallMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
        wallMesh.name = 'Basic Wall: Generic - 200mm';

        expect(IfcExportManager.isExcludedHelper(bubble)).toBe(true);
        expect(IfcExportManager.isExcludedHelper(helperMesh)).toBe(true);
        expect(IfcExportManager.isExcludedHelper(wallMesh)).toBe(false);
    });

    it('maps Revit categories accurately to IFC4 entity classes', () => {
        expect(mapLayerToIfcClass('Structural Framing')).toBe('IFCBEAM');
        expect(mapLayerToIfcClass('Structural Foundations')).toBe('IFCFOOTING');
        expect(mapLayerToIfcClass('Curtain Wall Mullions')).toBe('IFCMEMBER');
        expect(mapLayerToIfcClass('Curtain Panels')).toBe('IFCPLATE');
        expect(mapLayerToIfcClass('Furniture')).toBe('IFCFURNISHINGELEMENT');
        expect(mapLayerToIfcClass('Ramps')).toBe('IFCRAMP');
        expect(mapLayerToIfcClass('Topography')).toBe('IFCSITE');
        expect(mapLayerToIfcClass('Lighting Fixtures')).toBe('IFCLIGHTFIXTURE');
        expect(mapLayerToIfcClass('Plumbing Fixtures')).toBe('IFCSANITARYTERMINAL');
    });
});

describe('2D CSS Room Badges, Default Hidden & Properties Metadata', () => {
    it('hides rooms by default, renders only name/number on sprite, and shows metadata in Properties on click', () => {
        document.body.innerHTML = `
            <div id="properties-panel" class="hidden collapsed">
                <div id="prop-core"></div>
                <div id="prop-user-divider" class="hidden"></div>
                <div id="prop-user-label" class="hidden"></div>
                <div id="prop-user-attrs"></div>
            </div>
        `;
        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
        camera.position.set(0, 0, 5);
        camera.lookAt(0, 0, 0);
        camera.updateMatrixWorld(true);
        camera.updateProjectionMatrix();
        const fakeWorld = { scene: { three: scene }, camera: { three: camera }, meshes: new Set() } as any;
        const selectionManager = new SelectionManager(fakeWorld);
        const propsPanel = new PropertiesPanel(selectionManager, null, {
            getLoadedModel: () => null,
            onZoomRequest: () => {}
        });
        const unsubRoom = eventBus.on('ROOM_TAG_SELECTED', (t: RoomTagMetadata) => {
            propsPanel.showRoomMetadata(t);
        });

        const manager = new RoomTagManager();
        manager.world = fakeWorld;

        const room: RoomTagMetadata = {
            id: 'rm-101',
            number: '101',
            name: 'Living Room',
            area: '42.5 m²',
            volume: '127.5 m³',
            perimeter: '26.0 m',
            level: 'Level 1',
            department: 'Residential',
            color: 'emerald',
            x: 0,
            y: 0,
            z: 0,
            data: { Finish: 'Oak' }
        };

        manager.setTags([room]);
        expect(manager.tagsVisible).toBe(false);

        const cssObj = scene.children.find((c: any) => c.element?.classList?.contains('room-tag-pill')) as any;
        expect(cssObj).toBeDefined();
        const el: HTMLElement = cssObj.element;
        expect(cssObj.visible).toBe(false);
        expect(el.classList.contains('hidden')).toBe(true);
        expect(el.querySelector('.room-tag-number')?.textContent).toBe('101');
        expect(el.querySelector('.room-tag-name')?.textContent).toBe('Living Room');
        expect(el.querySelector('.room-tag-data')).toBeNull();

        manager.setVisible(true);
        expect(manager.isTagVisible('rm-101')).toBe(true);
        expect(cssObj.visible).toBe(true);
        expect(el.classList.contains('hidden')).toBe(false);

        el.click();
        const panelEl = document.getElementById('properties-panel')!;
        expect(panelEl.classList.contains('hidden')).toBe(false);
        expect(panelEl.classList.contains('collapsed')).toBe(false);
        expect(document.getElementById('prop-core')?.textContent).toContain('Living Room');
        expect(document.getElementById('prop-core')?.textContent).toContain('42.5 m²');
        expect(document.getElementById('prop-core')?.textContent).toContain('Level 1');
        expect(document.getElementById('prop-user-attrs')?.textContent).toContain('Finish');
        expect(document.getElementById('prop-user-attrs')?.textContent).toContain('Oak');

        manager.setTagVisible('rm-101', false);
        expect(manager.isTagVisible('rm-101')).toBe(false);
        expect(cssObj.visible).toBe(false);
        unsubRoom();
    });

    it('keeps feature-gated landing cloud drive buttons disabled in the template', () => {
        const doc = new DOMParser().parseFromString(emptyStateHtml, 'text/html');
        const isBtnDisabled = (id: string) => {
            const el = doc.getElementById(id) as HTMLButtonElement | null;
            return Boolean(el && (el.disabled || el.hasAttribute('disabled') || el.classList.contains('disabled')));
        };

        expect(isBtnDisabled('btn-pick-gdrive')).toBe(false);
        expect(isBtnDisabled('btn-pick-egnyte')).toBe(true);
        expect(isBtnDisabled('btn-pick-zoho')).toBe(true);
        expect(isBtnDisabled('btn-pick-sharepoint')).toBe(true);
        expect(isBtnDisabled('btn-pick-dropbox')).toBe(true);
        expect(isBtnDisabled('btn-pick-box')).toBe(true);
        expect(isBtnDisabled('btn-load-url')).toBe(true);
        expect(isBtnDisabled('btn-guide-gdrive')).toBe(false);
        expect(isBtnDisabled('btn-guide-egnyte')).toBe(false);
        expect(isBtnDisabled('btn-guide-zoho')).toBe(false);
        expect(isBtnDisabled('btn-guide-sharepoint')).toBe(false);
        expect(isBtnDisabled('btn-guide-dropbox')).toBe(false);
    });

    it('separates Hierarchy layers into Model Categories and Annotation Categories with group eyes', () => {
        const model = new THREE.Group();
        model.name = 'SampleRvt';
        model.userData.layers = [
            { id: 0, index: 0, name: 'Walls', color: '#d8d6d0', visible: true },
            { id: 1, index: 1, name: 'Dimensions', color: '#a1a1aa', visible: true },
            { id: 2, index: 2, name: 'Text notes', color: '#a1a1aa', visible: true },
            { id: 3, index: 3, name: 'Grids', color: '#71717a', visible: true }
        ];
        model.userData.levels = [{ name: 'Level 1', elevation: 0 }];
        model.userData.grids = [{ name: 'A', start: [0, 0, 0], end: [0, 10, 0] }];

        const gridGroup = new THREE.Group();
        gridGroup.name = 'Structural_Grids';
        gridGroup.userData.isGridGroup = true;
        model.add(gridGroup);

        const wallMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
        wallMesh.userData.layerIndex = 0;
        wallMesh.userData.layer = 'Walls';
        model.add(wallMesh);

        const dimMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
        dimMesh.userData.layerIndex = 1;
        dimMesh.userData.layer = 'Dimensions';
        model.add(dimMesh);

        const models = new Map<string, THREE.Object3D>([['proj-1', model]]);
        const container = document.createElement('div');
        const renderer = new LayerHierarchyRenderer({
            getContext: () => undefined,
            getCurrentModels: () => models,
            getAlignmentModal: () => ({ open: () => {} } as any),
            selectRow: () => {},
            zoomToMeshes: () => {},
            onReRenderRequested: () => renderer.render(container)
        });

        renderer.render(container);

        const groupTitles = Array.from(container.querySelectorAll('.layer-category-group-title')).map((el) => el.textContent);
        expect(groupTitles).toEqual(['Model Categories', 'Annotation Categories']);

        const modelGroup = container.querySelector('.layer-category-group[data-group="model"]')!;
        const annGroup = container.querySelector('.layer-category-group[data-group="annotation"]')!;

        const modelNames = Array.from(modelGroup.querySelectorAll('.layer-name')).map((el) => el.textContent);
        const annNames = Array.from(annGroup.querySelectorAll('.layer-name')).map((el) => el.textContent);

        expect(modelNames).toContain('Walls');
        expect(modelNames).not.toContain('Dimensions');
        expect(modelNames).not.toContain('Grids');

        expect(annNames).toContain('Levels');
        expect(annNames).toContain('Grids');
        expect(annNames).toContain('Dimensions');
        expect(annNames).toContain('Text notes');

        // Test group eye toggles for both Model Categories and Annotation Categories
        const modelEye = modelGroup.querySelector('.layer-group-toggle') as HTMLElement;
        modelEye.click();
        expect(wallMesh.visible).toBe(false);
        modelEye.click();
        expect(wallMesh.visible).toBe(true);

        const annEye = annGroup.querySelector('.layer-group-toggle') as HTMLElement;
        annEye.click();
        expect(dimMesh.visible).toBe(false);
        annEye.click();
        expect(dimMesh.visible).toBe(true);
    });
});

