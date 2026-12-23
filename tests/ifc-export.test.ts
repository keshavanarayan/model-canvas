import { describe, it, expect, beforeEach } from 'vitest';
import {
    IFC_SKIP_CATEGORY,
    assignLevelByElevation,
    isNativeBimFormatIdentifier,
    suggestIfcCategory,
    type ExportLevelInput
} from '../src/core/export/IfcExportConstants';
import { buildStandaloneIfc4, mapLayerToIfcClass, type MeshPayload } from '../src/core/export/IfcExportWorker';
import { showIfcExportModal } from '../src/core/export/IfcExportModal';

function makeBoxMeshPayload(opts: {
    name: string;
    layerName: string;
    minZ: number;
    maxZ: number;
    storeyName?: string;
}): MeshPayload {
    const positions = new Float32Array([
        0, 0, opts.minZ,
        1, 0, opts.minZ,
        1, 1, opts.maxZ
    ]);
    const indices = new Uint32Array([0, 1, 2]);
    return {
        name: opts.name,
        layerName: opts.layerName,
        minZ: opts.minZ,
        maxZ: opts.maxZ,
        storeyName: opts.storeyName,
        positions,
        indices,
        color: [0.8, 0.8, 0.8, 1.0]
    };
}

describe('IfcExportConstants', () => {
    it('identifies RVT and IFC as native BIM formats and rejects other formats', () => {
        expect(isNativeBimFormatIdentifier('rvt')).toBe(true);
        expect(isNativeBimFormatIdentifier('ifc')).toBe(true);
        expect(isNativeBimFormatIdentifier('building.RVT')).toBe(true);
        expect(isNativeBimFormatIdentifier('https://example.com/model.ifc?v=1')).toBe(true);

        expect(isNativeBimFormatIdentifier('3dm')).toBe(false);
        expect(isNativeBimFormatIdentifier('skp')).toBe(false);
        expect(isNativeBimFormatIdentifier('igz')).toBe(false);
        expect(isNativeBimFormatIdentifier('blend')).toBe(false);
        expect(isNativeBimFormatIdentifier('model.3dm')).toBe(false);
        expect(isNativeBimFormatIdentifier('site.skp')).toBe(false);
        expect(isNativeBimFormatIdentifier('plan.dxf')).toBe(false);
    });

    it('assigns elements to levels using minZ + 0.05m tolerance', () => {
        const levels: ExportLevelInput[] = [
            { name: 'Level 1', elevation: 3.5 },
            { name: 'Ground Floor', elevation: 0.0 },
            { name: 'Roof', elevation: 7.0 }
        ];

        // Below lowest level -> Ground Floor
        expect(assignLevelByElevation(-1.2, levels)?.name).toBe('Ground Floor');
        // At Ground Floor
        expect(assignLevelByElevation(0.0, levels)?.name).toBe('Ground Floor');
        // Slightly below Level 1 within 5cm tolerance -> Level 1
        expect(assignLevelByElevation(3.47, levels)?.name).toBe('Level 1');
        // Between Ground Floor and Level 1 -> Ground Floor
        expect(assignLevelByElevation(1.2, levels)?.name).toBe('Ground Floor');
        // Above Roof -> Roof
        expect(assignLevelByElevation(7.1, levels)?.name).toBe('Roof');
    });

    it('suggests default IFC categories from layer names', () => {
        expect(suggestIfcCategory('A-WALL-EXT')).toBe('IfcWall');
        expect(suggestIfcCategory('Concrete Slab')).toBe('IfcSlab');
        expect(suggestIfcCategory('Steel Columns')).toBe('IfcColumn');
        expect(suggestIfcCategory('Custom_Layer_01')).toBe('IfcBuildingElementProxy');
    });
});

describe('IfcExportWorker buildStandaloneIfc4', () => {
    it('creates multiple IFCBUILDINGSTOREY entities, applies layerCategoryMap, and stores elements in their assigned storey', () => {
        const levels: ExportLevelInput[] = [
            { name: 'Ground Floor', elevation: 0 },
            { name: 'Level 1', elevation: 3.5 }
        ];

        const meshes: MeshPayload[] = [
            makeBoxMeshPayload({
                name: 'Partition_A',
                layerName: 'Layer_01',
                minZ: 0,
                maxZ: 3.0,
                storeyName: 'Ground Floor'
            }),
            makeBoxMeshPayload({
                name: 'Upper_Post',
                layerName: 'Layer_02',
                minZ: 3.5,
                maxZ: 6.5,
                storeyName: 'Level 1'
            }),
            makeBoxMeshPayload({
                name: 'Auto_Slab',
                layerName: 'Deck_Layer',
                minZ: 3.48,
                maxZ: 3.7
            })
        ];

        const layerCategoryMap: Record<string, string> = {
            Layer_01: 'IfcWall',
            Layer_02: 'IfcColumn',
            Deck_Layer: 'IfcSlab'
        };

        const bytes = buildStandaloneIfc4(meshes, 'Test_Rhino', 4, levels, layerCategoryMap);
        const text = new TextDecoder().decode(bytes);

        // Storeys created with proper elevations
        const groundMatch = text.match(/#(\d+)=IFCBUILDINGSTOREY\([^)]*'Ground Floor'[^)]*,0\.\);/);
        const level1Match = text.match(/#(\d+)=IFCBUILDINGSTOREY\([^)]*'Level 1'[^)]*,3\.50000\);/);
        expect(groundMatch).not.toBeNull();
        expect(level1Match).not.toBeNull();
        const groundStoreyId = groundMatch![1];
        const level1StoreyId = level1Match![1];

        // BuildingContainer aggregates both storeys
        expect(text).toMatch(new RegExp(`IFCRELAGGREGATES\\([^)]*'BuildingContainer',\\$,#\\d+,\\(#${groundStoreyId},#${level1StoreyId}\\)\\);`));

        // Mapped IFC classes used
        const wallMatch = text.match(/#(\d+)=IFCWALL\([^)]*'Partition_A'/);
        const colMatch = text.match(/#(\d+)=IFCCOLUMN\([^)]*'Upper_Post'/);
        const slabMatch = text.match(/#(\d+)=IFCSLAB\([^)]*'Auto_Slab'/);
        expect(wallMatch).not.toBeNull();
        expect(colMatch).not.toBeNull();
        expect(slabMatch).not.toBeNull();

        // Spatial containment separates elements per storey
        expect(text).toContain(`(#${wallMatch![1]}),#${groundStoreyId});`);
        expect(text).toContain(`(#${colMatch![1]},#${slabMatch![1]}),#${level1StoreyId});`);
    });

    it('gives user layerCategoryMap priority in mapLayerToIfcClass', () => {
        expect(mapLayerToIfcClass('MyWallLayer', undefined, { MyWallLayer: 'IfcBeam' })).toBe('IFCBEAM');
    });
});

describe('IfcExportModal', () => {
    beforeEach(() => {
        document.body.innerHTML = '<div id="app"></div>';
    });

    it('hides level inputs when levels are already set and supports skipping layers', async () => {
        const promise = showIfcExportModal({
            projectName: 'Model.3dm',
            layers: [
                { name: 'Walls', meshCount: 4 },
                { name: 'Helpers', meshCount: 2 }
            ],
            hasExistingLevels: true,
            modelMinZ: 0,
            modelMaxZ: 6
        });

        const levelsSection = document.getElementById('ifc-export-levels-section')!;
        expect(levelsSection.classList.contains('hidden')).toBe(true);

        const selects = document.querySelectorAll<HTMLSelectElement>('.ifc-export-category-select');
        expect(selects.length).toBe(2);
        selects[0].value = 'IfcWall';
        selects[0].dispatchEvent(new Event('change'));
        selects[1].value = IFC_SKIP_CATEGORY;
        selects[1].dispatchEvent(new Event('change'));

        document.getElementById('btn-ifc-export-confirm')!.click();
        const result = await promise;

        expect(result).not.toBeNull();
        expect(result!.createdLevels).toBeNull();
        expect(result!.layerCategoryMap).toEqual({
            Walls: 'IfcWall',
            Helpers: IFC_SKIP_CATEGORY
        });
    });

    it('prompts for levels when not set and converts elevations to meters', async () => {
        const promise = showIfcExportModal({
            projectName: 'Site.skp',
            layers: [{ name: 'Layer0', meshCount: 3 }],
            hasExistingLevels: false,
            modelMinZ: 0,
            modelMaxZ: 3.5,
            modelUnitId: 2, // mm
            unitMode: 'mm'
        });

        const levelsSection = document.getElementById('ifc-export-levels-section')!;
        expect(levelsSection.classList.contains('hidden')).toBe(false);

        document.getElementById('btn-ifc-export-add-level')!.click();
        const nameInputs = document.querySelectorAll<HTMLInputElement>('.ifc-export-level-name-input');
        const elevInputs = document.querySelectorAll<HTMLInputElement>('.ifc-export-level-elev-input');
        expect(nameInputs.length).toBe(2);

        nameInputs[0].value = 'Ground';
        nameInputs[0].dispatchEvent(new Event('input'));
        elevInputs[0].value = '0';
        elevInputs[0].dispatchEvent(new Event('input'));

        nameInputs[1].value = 'First Floor';
        nameInputs[1].dispatchEvent(new Event('input'));
        elevInputs[1].value = '3500';
        elevInputs[1].dispatchEvent(new Event('input'));

        document.getElementById('btn-ifc-export-confirm')!.click();
        const result = await promise;

        expect(result).not.toBeNull();
        expect(result!.createdLevels).toEqual([
            { name: 'Ground', elevation: 0 },
            { name: 'First Floor', elevation: 3.5 }
        ]);
    });
});
