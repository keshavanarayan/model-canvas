// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { RvtModelLoader } from '../src/core/loaders/RvtModelLoader';
import { applyDefaultLayerVisibility, isDefaultHiddenCategoryOrLayer } from '../src/features/layers/LayerMeshFinder';
import { extractMeshProperties } from '../src/features/layers/ElementSearchService';
import { PropertiesPanel } from '../src/features/interaction/PropertiesPanel';
import { SelectionManager } from '../src/features/interaction/SelectionManager';
import { applyRvtViewToCamera, getNavigableRvtViews, getRvtViewKindLabel } from '../src/shared/RvtViewNavigation';
import { Level3DManager } from '../src/features/levels/Level3DManager';
import { eventBus } from '../src/shared/EventBus';
import type { RvtView } from '../src/shared/Types';

describe('Revit Extended Categories & Metadata', () => {
    it('applies phases, symbols, annotations, and spatial zones onto model meshes and embeddedRooms', () => {
        const loader = new RvtModelLoader();
        const root = new THREE.Group();

        const mepMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
        mepMesh.name = 'Air Terminal #10';
        mepMesh.userData = {
            id: 10,
            elementId: 10,
            category: 'MEP equipment and terminals',
            familyName: 'Supply Diffuser',
            symbolId: 200,
            phaseCreatedId: 1,
            attributes: { name: 'Air Terminal #10' }
        };
        root.add(mepMesh);

        const noteMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
        noteMesh.name = 'Text notes #20';
        noteMesh.userData = {
            id: 20,
            elementId: 20,
            category: 'Text notes',
            attributes: { name: 'Text notes #20' }
        };
        root.add(noteMesh);

        const existingRoomMesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2));
        existingRoomMesh.userData = { id: 300, elementId: 300, category: 'Rooms', spatialKind: 'Room' };
        root.add(existingRoomMesh);

        loader.applyRvtMetadata(root, {
            phases: [{ id: 1, name: 'New Construction', sequence: 1 }],
            symbols: [{ id: 200, kind: 'FamilySymbol', name: '600x600 Face', category: 'MEP equipment and terminals', is_annotation: false }],
            annotations: [{ id: 20, kind: 'TextNote', category: 'Text notes', text: 'CONCRETE SLAB', owner_view_id: 500 }],
            rooms: [
                { id: 300, kind: 'Room', category: 'Rooms', number: '101', name: 'Lobby', is_placed: true, point_ft: [0, 0], area_sqm: 25 },
                { id: 301, kind: 'Room', category: 'Rooms', number: '102', name: 'Unplaced', is_placed: false, point_ft: [1, 1] }
            ],
            spaces: [
                { id: 400, kind: 'Space', category: 'Spaces', number: 'S-1', name: 'HVAC Zone 1', level_name: 'Level 1', phase_id: 1, area_sqm: 42.5, volume_cum: 127.5, point_ft: [10, 20], height_ft: 10, base_elevation_ft: 0, is_placed: true }
            ],
            areas: [
                { id: 500, kind: 'Area', category: 'Areas', number: 'A-1', name: 'Gross Floor Area', level_name: 'Level 1', area_sqm: 500, point_ft: [0, 0], is_placed: true }
            ]
        });

        expect(mepMesh.userData.phaseCreated).toBe('New Construction');
        expect(mepMesh.userData.symbolName).toBe('600x600 Face');
        expect(noteMesh.userData.annotationKind).toBe('TextNote');
        expect(noteMesh.userData.text).toBe('CONCRETE SLAB');
        expect(noteMesh.userData.isAnnotation).toBe(true);

        const embedded = root.userData.embeddedRooms as any[];
        expect(Array.isArray(embedded)).toBe(true);
        // Room 300 already had a GLB mesh, Room 301 is unplaced -> only Space 400 and Area 500 added
        expect(embedded.map((r) => r.id)).toEqual(['model_room_400', 'model_room_500']);
        expect(embedded[0].spatialKind).toBe('Space');
        expect(embedded[0].phase).toBe('New Construction');
        expect(embedded[1].spatialKind).toBe('Area');
    });

    it('rebuilds layer and storey data when metadata is applied after geometry', () => {
        const loader = new RvtModelLoader();
        const root = new THREE.Group();
        root.userData.categories = [{ category: 'Walls' }];
        root.userData.levels = [{ name: 'Level 1', elevation: 3 }];

        const wall = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
        wall.userData = { category: 'Walls', name: 'Wall', storeyName: 'Level 1' };
        root.add(wall);

        loader.applyRvtMetadata(root, {
            rooms: [{
                id: 401,
                kind: 'Room',
                category: 'Rooms',
                name: 'Late room',
                point_ft: [0, 0],
                is_placed: true
            }]
        });

        expect(root.userData.layers.map((layer: any) => layer.name)).toContain('Walls');
        expect(root.userData.storeys).toEqual([{ name: 'Level 1', elevation: 3 }]);
        expect(root.userData.embeddedRooms.map((room: any) => room.name)).toContain('Late room');
    });

    it('hides annotation categories by default while keeping levels and grids visible', () => {
        expect(isDefaultHiddenCategoryOrLayer('Dimensions')).toBe(true);
        expect(isDefaultHiddenCategoryOrLayer('Text notes')).toBe(true);
        expect(isDefaultHiddenCategoryOrLayer('Levels')).toBe(false);
        expect(isDefaultHiddenCategoryOrLayer('Grids')).toBe(false);
        expect(isDefaultHiddenCategoryOrLayer('Structural Grids')).toBe(false);
        expect(isDefaultHiddenCategoryOrLayer('Walls')).toBe(false);

        expect(isDefaultHiddenCategoryOrLayer('Rooms')).toBe(true);
        expect(isDefaultHiddenCategoryOrLayer('Spaces')).toBe(true);
        expect(isDefaultHiddenCategoryOrLayer('Areas')).toBe(true);
        expect(isDefaultHiddenCategoryOrLayer('Detail Items')).toBe(false);
        expect(isDefaultHiddenCategoryOrLayer(' detail item ')).toBe(false);

        const model = new THREE.Group();
        const names = ['Dimensions', 'Custom Annotation', 'Levels', 'Grids', 'Walls'];
        model.userData.layers = names.map((name, id) => ({
            id,
            name,
            isAnnotation: name !== 'Walls',
            visible: true
        }));
        const meshes = names.map((category, layerIndex) => {
            const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
            mesh.userData = {
                category,
                layerIndex,
                isAnnotation: category === 'Custom Annotation' || category === 'Levels' || category === 'Grids'
            };
            model.add(mesh);
            return mesh;
        });

        applyDefaultLayerVisibility(model);

        expect(model.userData.layers.map((layer: any) => layer.visible)).toEqual([false, false, true, true, true]);
        expect(meshes.map((mesh) => mesh.visible)).toEqual([false, false, true, true, true]);
    });

    it('keeps model category meshes visible when mesh names contain level or grid substrings', () => {
        const model = new THREE.Group();
        model.userData.layers = [
            { id: 0, name: 'Walls', visible: true },
            { id: 1, name: 'Ceilings', visible: true },
            { id: 2, name: 'Dimensions', visible: true }
        ];

        const wallMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
        wallMesh.name = 'Walls_-_Level_1_Living_Rm';
        wallMesh.userData = { category: 'Walls', layer: 'Walls', ifcType: 'IfcWall', layerIndex: 0 };
        model.add(wallMesh);

        const ceilingMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
        ceilingMesh.name = 'Ceilings_-_Level_1_Grid';
        ceilingMesh.userData = { category: 'Ceilings', layer: 'Ceilings', ifcType: 'IfcCovering', layerIndex: 1 };
        model.add(ceilingMesh);

        const dimMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
        dimMesh.name = 'Dimensions_-_Level_1';
        dimMesh.userData = { category: 'Dimensions', layer: 'Dimensions', ifcType: 'IfcAnnotation', layerIndex: 2 };
        model.add(dimMesh);

        applyDefaultLayerVisibility(model);

        expect(wallMesh.visible).toBe(true);
        expect(ceilingMesh.visible).toBe(true);
        expect(dimMesh.visible).toBe(false);
    });

    it('displays Revit family, type, phase, and annotation text in PropertiesPanel and indexes them in search', () => {
        document.body.innerHTML = `
            <div id="properties-panel" class="hidden">
                <div id="prop-core"></div>
                <div id="prop-user-divider" class="hidden"></div>
                <div id="prop-user-label" class="hidden"></div>
                <div id="prop-user-attrs"></div>
            </div>
        `;
        const world = { meshes: new Set(), scene: { three: new THREE.Scene() }, camera: { three: new THREE.PerspectiveCamera(), controls: null } } as any;
        const sm = new SelectionManager(world);
        const panel = new PropertiesPanel(sm, null, { getLoadedModel: () => null, onZoomRequest: () => {} });

        const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
        mesh.name = 'Note #1';
        mesh.userData = {
            category: 'Text notes',
            familyName: 'Text',
            symbolName: '2.5mm Arial',
            phaseCreated: 'Working Drawings',
            annotationKind: 'TextNote',
            text: 'CONCRETE',
            attributes: { name: 'Note #1' }
        };

        panel.show(mesh);
        const coreText = document.getElementById('prop-core')!.textContent || '';
        expect(coreText).toContain('Text notes');
        expect(coreText).toContain('2.5mm Arial');
        expect(coreText).toContain('Working Drawings');
        expect(coreText).toContain('TextNote');
        expect(coreText).toContain('CONCRETE');

        const indexed = extractMeshProperties(mesh);
        expect(indexed.phase).toBe('Working Drawings');
        expect(indexed.symbol).toBe('2.5mm Arial');
        expect(indexed.annotation).toBe('TextNote');
        expect(indexed.text).toBe('CONCRETE');
    });

    it('filters navigable Revit views and orients the 3D camera + plan slice', () => {
        const views: RvtView[] = [
            { id: 1, name: '???', kind: { Other: 'ProjectBrowser' }, scale: 100, is_template: false },
            { id: 2, name: 'Template Plan', kind: 'FloorPlan', scale: 100, is_template: true },
            {
                id: 3,
                name: 'Level 1',
                kind: 'FloorPlan',
                scale: 100,
                is_template: false,
                level: [311, 0],
                level_name: 'Level 1',
                cut_offset: 4,
                crop_box: {
                    min: [-10, -10, -10],
                    max: [10, 10, 10],
                    origin: [0, 0, 0],
                    basis: [[1, 0, 0], [0, 1, 0], [0, 0, -1]],
                    active: true
                }
            },
            { id: 4, name: 'South', kind: 'Elevation', scale: 100, is_template: false }
        ];

        const navigable = getNavigableRvtViews(views);
        expect(navigable.map((v) => v.name)).toEqual(['Level 1', 'South']);
        expect(getRvtViewKindLabel(navigable[0].kind)).toBe('Floor Plan');

        const setLookAt = vi.fn();
        const sliceSpy = vi.fn();
        const unsub = eventBus.on('SLICE_STOREY_ELEVATION', sliceSpy);
        const world = { camera: { controls: { setLookAt } } } as any;

        const applied = applyRvtViewToCamera(navigable[0], world, null);
        expect(applied).toBe(true);
        expect(setLookAt).toHaveBeenCalledTimes(1);
        expect(sliceSpy).toHaveBeenCalledWith(expect.objectContaining({ name: 'Level 1', flip: false }));
        unsub();
    });

    it('strips raw blue Revit level-extent meshes, deduplicates storeys, and skips coordinate-less grids', () => {
        const loader = new RvtModelLoader();
        const root = new THREE.Group();

        const storeyGroup = new THREE.Group();
        storeyGroup.name = 'Level 1';
        storeyGroup.userData = { ifcType: 'IfcBuildingStorey' };
        const wallMesh = new THREE.Mesh(
            new THREE.BoxGeometry(10, 8, 6),
            new THREE.MeshStandardMaterial({ name: 'Walls' })
        );
        wallMesh.userData = { category: 'Walls' };
        storeyGroup.add(wallMesh);
        root.add(storeyGroup);

        const rawLevelMesh = new THREE.Mesh(
            new THREE.BoxGeometry(80, 80, 0.1),
            new THREE.MeshStandardMaterial({ name: 'Levels', color: 0x3b82f6 })
        );
        rawLevelMesh.name = 'Levels #311';
        rawLevelMesh.userData = { category: 'Levels', ifcType: 'IfcBuildingStorey' };
        root.add(rawLevelMesh);

        (loader as any).stripRawLevelExtentMeshes(root);
        expect(root.children).toEqual([storeyGroup]);
        expect(storeyGroup.children).toEqual([wallMesh]);

        (loader as any).enrichMetadata(root, [], null, [
            { name: 'Level 1', elevation: 0 },
            { name: 'Level 1', elevation: 0 },
            { name: 'Level 2', elevation: 3 }
        ]);
        expect(root.userData.storeys).toEqual([
            { name: 'Level 1', elevation: 0 },
            { name: 'Level 2', elevation: 3 }
        ]);

        const degenerateGrids = (loader as any).buildStructuralGrids([
            { id: 1, category: 'Grids', text: 'A' },
            { id: 2, category: 'Grids', text: '1' }
        ]);
        expect(degenerateGrids).toBeNull();
    });

    it('Level3DManager ignores annotation/level outliers and unifies level bounds across model and grids', () => {
        const scene = new THREE.Scene();
        const world = { scene: { three: scene } } as any;
        const manager = new Level3DManager(world);

        const model = new THREE.Group();
        const wall = new THREE.Mesh(new THREE.BoxGeometry(10, 8, 6));
        wall.position.set(5, 4, 3); // Occupies [0..10] x [0..8] x [0..6]
        wall.userData = { category: 'Walls' };
        model.add(wall);

        const outlierAnno = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2));
        outlierAnno.position.set(150, 150, 100);
        outlierAnno.userData = { category: 'Annotations', isAnnotation: true };
        model.add(outlierAnno);

        const outlierLevel = new THREE.Mesh(new THREE.BoxGeometry(100, 100, 0.1));
        outlierLevel.position.set(-40, -40, 0);
        outlierLevel.userData = { category: 'Levels' };
        model.add(outlierLevel);

        model.userData = {
            storeys: [
                { name: 'Level 1', elevation: 0 },
                { name: 'Level 2', elevation: 3 }
            ]
        };

        eventBus.emit('PROJECT_LOADED', { project: { id: 'p-unified' }, model, units: 4 });

        const levelEntries = (manager as any).levelEntries as Array<{ labelObj: { position: THREE.Vector3 } }>;
        expect(levelEntries).toHaveLength(2);
        // [0..10] x [0..8] => maxSpan = 10, pad = max(1.5, 10 * 0.08) = 1.5 => minX = -1.5, minY = -1.5
        expect(levelEntries[0].labelObj.position.x).toBeCloseTo(-1.5, 4);
        expect(levelEntries[0].labelObj.position.y).toBeCloseTo(-1.5, 4);
        expect(levelEntries[0].labelObj.position.z).toBeCloseTo(0, 4);
        expect(levelEntries[1].labelObj.position.z).toBeCloseTo(3, 4);

        // Now include explicit grids extending beyond the solid model
        model.userData.grids = [
            { name: 'A', start: [-5, -4, 0], end: [15, -4, 0] },
            { name: '1', start: [-5, -4, 0], end: [-5, 12, 0] }
        ];
        manager.rebuild();

        // Unified span: X [-5..15] (20m), Y [-4..12] (16m) => pad = max(1.5, 20 * 0.08) = 1.6 => minX = -6.6, minY = -5.6
        const updatedEntries = (manager as any).levelEntries as Array<{ labelObj: { position: THREE.Vector3 } }>;
        expect(updatedEntries[0].labelObj.position.x).toBeCloseTo(-6.6, 4);
        expect(updatedEntries[0].labelObj.position.y).toBeCloseTo(-5.6, 4);

        manager.dispose();
    });

    it('normalizes WASM Map level metadata instead of emitting [object Map]', () => {
        const loader = new RvtModelLoader();
        const root = new THREE.Group();

        const wall = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
        wall.userData = { category: 'Walls', storey: 'SECOND FLOOR' };
        root.add(wall);

        const mapLevels = [
            new Map<string, unknown>([['name', 'FIRST FLOOR'], ['elevation', 0]]),
            new Map<string, unknown>([['name', 'SECOND FLOOR'], ['elevation_meters', 4.572]])
        ];

        (loader as any).enrichMetadata(root, [], null, mapLevels);

        expect(root.userData.storeys).toEqual([
            { name: 'FIRST FLOOR', elevation: 0 },
            { name: 'SECOND FLOOR', elevation: 4.572 }
        ]);
        expect(wall.userData.storeyElevation).toBeCloseTo(4.572, 4);
    });

    it('applies symbol family_name, annotation curve/fill metadata, elevation_feet, and 3D view camera/section_box while ignoring design options', () => {
        const loader = new RvtModelLoader();
        const root = new THREE.Group();
        root.userData.levels = [{ name: 'Upper', elevation_feet: 10 }];

        const symMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
        symMesh.name = 'Tag #1';
        symMesh.userData = { id: 10, elementId: 10, category: 'Walls', symbolId: 200, attributes: { name: 'Tag #1' } };
        root.add(symMesh);

        const annMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
        annMesh.name = 'Filled Region #20';
        annMesh.userData = { id: 20, elementId: 20, category: 'Detail Items', attributes: { name: 'Filled Region #20' } };
        root.add(annMesh);

        loader.applyRvtMetadata(root, {
            symbols: [{ id: 200, kind: 'FamilySymbol', name: '150mm Partition', family_id: 99, family_name: 'Partitions/12', category: 'Walls' }],
            annotations: [{
                id: 20,
                kind: 'FilledRegion',
                category: 'Detail Items',
                curve_kind: 'Line',
                fill_pattern: 'Solid fill',
                color_rgb: [120, 120, 120],
                polylines_ft: [[[0, 0, 0], [10, 0, 0]]],
                loops_ft: [[[0, 0, 0], [10, 0, 0], [10, 10, 0]]]
            }],
            rooms: [
                { id: 300, kind: 'Room', category: 'Rooms', name: 'Main Room', point_ft: [0, 0], is_placed: true },
                { id: 301, kind: 'Room', category: 'Rooms', name: 'Option Room', design_option_id: 50, point_ft: [5, 5], is_placed: true }
            ]
        });

        expect(symMesh.userData.familyName).toBe('Partitions/12');
        expect(symMesh.userData.familyId).toBe(99);
        expect(annMesh.userData.curveKind).toBe('Line');
        expect(annMesh.userData.fillPattern).toBe('Solid fill');
        expect(annMesh.userData.colorRgb).toEqual([120, 120, 120]);
        expect(root.userData.storeys[0].elevation).toBeCloseTo(3.048, 4);
        expect((root.userData.embeddedRooms as any[]).map((r) => r.name)).toEqual(['Main Room']);
        expect(root.userData.demolishedIds).toBeUndefined();
        expect(root.userData.designOptions).toBeUndefined();

        const setLookAt = vi.fn();
        const sectionBoxSpy = vi.fn();
        const unsub = eventBus.on('RESTORE_SECTION_BOX_STATE', sectionBoxSpy);
        const world = {
            camera: {
                controls: { setLookAt, updateCameraUp: vi.fn() },
                three: { fov: 60, up: new THREE.Vector3(0, 0, 1), updateProjectionMatrix: vi.fn() }
            }
        } as any;

        const applied = applyRvtViewToCamera({
            id: 699851,
            name: 'Kitchen',
            kind: 'ThreeD',
            scale: 100,
            is_template: false,
            camera: {
                eye: [-10, 0, 5],
                forward: [1, 0, 0],
                up: [0, 0, 1],
                perspective: true,
                fov: [1.5, 1.0]
            },
            section_box: {
                min: [-10, -10, 0],
                max: [10, 10, 10],
                origin: [0, 0, 0],
                basis: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
                active: true
            }
        }, world, null);

        expect(applied).toBe(true);
        expect(setLookAt).toHaveBeenCalledTimes(1);
        expect(setLookAt.mock.calls[0][0]).toBeCloseTo(-3.048, 4);
        expect(setLookAt.mock.calls[0][2]).toBeCloseTo(1.524, 4);
        expect(sectionBoxSpy).toHaveBeenCalledTimes(1);
        unsub();
    });
});
