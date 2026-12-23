import type { UnitMode } from '../../shared/Types';
import { getDefaultUnitMode } from '../../shared/UnitUtils';

/** Sentinel value indicating a layer should be excluded from IFC4 export. */
export const IFC_SKIP_CATEGORY = '__SKIP__';

export interface ExportLevelInput {
    name: string;
    elevation: number; // Always stored in meters
}

export interface IfcCategoryOption {
    value: string;
    label: string;
}

export const IFC_EXPORT_CATEGORIES: ReadonlyArray<IfcCategoryOption> = [
    { value: 'IfcWall', label: 'Walls (IfcWall)' },
    { value: 'IfcSlab', label: 'Slabs / Floors (IfcSlab)' },
    { value: 'IfcColumn', label: 'Columns (IfcColumn)' },
    { value: 'IfcBeam', label: 'Beams (IfcBeam)' },
    { value: 'IfcRoof', label: 'Roofs (IfcRoof)' },
    { value: 'IfcDoor', label: 'Doors (IfcDoor)' },
    { value: 'IfcWindow', label: 'Windows (IfcWindow)' },
    { value: 'IfcStair', label: 'Stairs (IfcStair)' },
    { value: 'IfcRamp', label: 'Ramps (IfcRamp)' },
    { value: 'IfcRailing', label: 'Railings (IfcRailing)' },
    { value: 'IfcCurtainWall', label: 'Curtain Walls (IfcCurtainWall)' },
    { value: 'IfcCovering', label: 'Ceilings / Coverings (IfcCovering)' },
    { value: 'IfcFooting', label: 'Foundations / Footings (IfcFooting)' },
    { value: 'IfcMember', label: 'Structural Members (IfcMember)' },
    { value: 'IfcPlate', label: 'Plates / Panels (IfcPlate)' },
    { value: 'IfcFurnishingElement', label: 'Furniture (IfcFurnishingElement)' },
    { value: 'IfcSpace', label: 'Spaces / Rooms (IfcSpace)' },
    { value: 'IfcSite', label: 'Site / Topography (IfcSite)' },
    { value: 'IfcPipeSegment', label: 'Pipes (IfcPipeSegment)' },
    { value: 'IfcDuctSegment', label: 'Ducts (IfcDuctSegment)' },
    { value: 'IfcSanitaryTerminal', label: 'Sanitary / Plumbing (IfcSanitaryTerminal)' },
    { value: 'IfcLightFixture', label: 'Lighting (IfcLightFixture)' },
    { value: 'IfcFlowTerminal', label: 'Fixtures / Terminals (IfcFlowTerminal)' },
    { value: 'IfcBuildingElementProxy', label: 'Generic / Proxy (IfcBuildingElementProxy)' },
    { value: IFC_SKIP_CATEGORY, label: 'Skip (Do not export)' }
];

const KEYWORD_CATEGORY_RULES: ReadonlyArray<{ keywords: readonly string[]; ifcClass: string }> = [
    { keywords: ['mullion', 'truss', 'brace', 'member'], ifcClass: 'IfcMember' },
    { keywords: ['curtain panel'], ifcClass: 'IfcPlate' },
    { keywords: ['curtain', 'facade', 'fachada', 'glazing'], ifcClass: 'IfcCurtainWall' },
    { keywords: ['structural framing', 'beam', 'viga', 'girder', 'joist', 'lintel'], ifcClass: 'IfcBeam' },
    { keywords: ['footing', 'foundation', 'plinth', 'pile'], ifcClass: 'IfcFooting' },
    { keywords: ['wall', 'muro', 'partition'], ifcClass: 'IfcWall' },
    { keywords: ['slab', 'floor', 'losa', 'suelo', 'deck', 'plate'], ifcClass: 'IfcSlab' },
    { keywords: ['column', 'pillar', 'columna', 'post'], ifcClass: 'IfcColumn' },
    { keywords: ['roof', 'cubierta', 'techo', 'canopy'], ifcClass: 'IfcRoof' },
    { keywords: ['ceiling', 'covering', 'finish', 'cladding', 'plaster'], ifcClass: 'IfcCovering' },
    { keywords: ['window', 'ventana'], ifcClass: 'IfcWindow' },
    { keywords: ['door', 'puerta', 'gate'], ifcClass: 'IfcDoor' },
    { keywords: ['stair', 'escalera', 'step'], ifcClass: 'IfcStair' },
    { keywords: ['ramp'], ifcClass: 'IfcRamp' },
    { keywords: ['railing', 'barandilla', 'handrail', 'balustrade', 'guard'], ifcClass: 'IfcRailing' },
    { keywords: ['furniture', 'furn', 'chair', 'table', 'desk', 'sofa', 'bed', 'cabinet', 'casework'], ifcClass: 'IfcFurnishingElement' },
    { keywords: ['room', 'space', 'zone'], ifcClass: 'IfcSpace' },
    { keywords: ['topograph', 'site', 'parking', 'planting', 'topo', 'terrain', 'landscape', 'ground', 'earth', 'road', 'paving'], ifcClass: 'IfcSite' },
    { keywords: ['lighting', 'light', 'lamp'], ifcClass: 'IfcLightFixture' },
    { keywords: ['plumbing', 'sanitary'], ifcClass: 'IfcSanitaryTerminal' },
    { keywords: ['pipe', 'tubo'], ifcClass: 'IfcPipeSegment' },
    { keywords: ['duct', 'conducto', 'hvac'], ifcClass: 'IfcDuctSegment' },
    { keywords: ['fixture', 'terminal', 'equip'], ifcClass: 'IfcFlowTerminal' }
];

const VALID_IFC_CLASS_MAP = new Map<string, string>(
    IFC_EXPORT_CATEGORIES
        .filter((c) => c.value !== IFC_SKIP_CATEGORY)
        .map((c) => [c.value.toUpperCase(), c.value])
);

/**
 * Suggests a default IFC4 category class for a CAD layer or existing IFC type.
 */
export function suggestIfcCategory(layerName: string, existingIfcType?: string): string {
    if (existingIfcType && existingIfcType.toLowerCase().startsWith('ifc') && existingIfcType.toLowerCase() !== 'ifcelement') {
        const matched = VALID_IFC_CLASS_MAP.get(existingIfcType.toUpperCase());
        if (matched) return matched;
    }

    const clean = (layerName || '').toLowerCase();
    for (const rule of KEYWORD_CATEGORY_RULES) {
        if (rule.keywords.some((kw) => clean.includes(kw))) {
            return rule.ifcClass;
        }
    }
    return 'IfcBuildingElementProxy';
}

/**
 * Normalizes a camel-case IFC class name into uppercase STEP entity format.
 */
export function normalizeIfcStepClass(ifcClass?: string): string {
    if (!ifcClass) return 'IFCBUILDINGELEMENTPROXY';
    const trimmed = ifcClass.trim();
    if (!trimmed || trimmed === IFC_SKIP_CATEGORY) return 'IFCBUILDINGELEMENTPROXY';
    return trimmed.toUpperCase();
}

/**
 * Sorts building levels ascending by elevation in meters.
 */
export function sortLevelsAscending<T extends ExportLevelInput>(levels: readonly T[]): T[] {
    return [...levels].sort((a, b) => a.elevation - b.elevation);
}

/**
 * Assigns an element to the highest building level whose elevation is <= minZ + tolerance.
 * Elements below the lowest level are assigned to the lowest level.
 */
export function assignLevelByElevation<T extends ExportLevelInput>(
    minZ: number,
    levels: readonly T[],
    toleranceMeters: number = 0.05
): T | null {
    if (!levels || levels.length === 0) return null;
    const sorted = sortLevelsAscending(levels);
    const threshold = minZ + toleranceMeters;
    let chosen = sorted[0];
    for (let i = 0; i < sorted.length; i++) {
        if (sorted[i].elevation <= threshold) {
            chosen = sorted[i];
        } else {
            break;
        }
    }
    return chosen;
}

/**
 * Returns true if the given format string, filename, or URL represents Revit (.rvt) or IFC (.ifc).
 */
export function isNativeBimFormatIdentifier(formatOrName?: string | null): boolean {
    if (!formatOrName || typeof formatOrName !== 'string') return false;
    const clean = formatOrName.split('?')[0].split('#')[0].trim().toLowerCase();
    return (
        clean === 'rvt' ||
        clean === 'revit' ||
        clean === 'ifc' ||
        clean === 'frag' ||
        clean.endsWith('.rvt') ||
        clean.endsWith('.ifc') ||
        clean.endsWith('.frag') ||
        clean.includes('.rvt') ||
        clean.includes('.ifc')
    );
}

export interface ElevationUnitMeta {
    unitLabel: 'm' | 'mm' | 'ft';
    toMeters: (displayVal: number) => number;
    fromMeters: (meters: number) => number;
    step: string;
    decimals: number;
}

/**
 * Computes elevation display/input conversion metadata for the active viewer unit mode.
 */
export function getElevationUnitMeta(modelUnitId: number = 4, unitMode: UnitMode = 'auto'): ElevationUnitMeta {
    const resolved = unitMode === 'auto' ? getDefaultUnitMode(modelUnitId) : unitMode;
    if (resolved === 'mm') {
        return {
            unitLabel: 'mm',
            toMeters: (v: number) => v * 0.001,
            fromMeters: (m: number) => Number((m * 1000).toFixed(1)),
            step: '10',
            decimals: 1
        };
    }
    if (resolved === 'ft-in') {
        return {
            unitLabel: 'ft',
            toMeters: (v: number) => v * 0.3048,
            fromMeters: (m: number) => Number((m / 0.3048).toFixed(2)),
            step: '0.5',
            decimals: 2
        };
    }
    return {
        unitLabel: 'm',
        toMeters: (v: number) => v,
        fromMeters: (m: number) => Number(m.toFixed(3)),
        step: '0.1',
        decimals: 2
    };
}
