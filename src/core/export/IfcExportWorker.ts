/**
 * IfcExportWorker.ts
 * Dedicated background Web Worker for serializing Three.js mesh data into standard IFC4 format.
 * Runs off the main thread to ensure the 3D viewport and camera controls (orbit / pan / zoom)
 * remain 100% responsive at 60 FPS without UI jank.
 */

import {
    assignLevelByElevation,
    normalizeIfcStepClass,
    sortLevelsAscending,
    suggestIfcCategory,
    type ExportLevelInput
} from './IfcExportConstants';

export interface MeshPayload {
    name: string;
    layerName: string;
    ifcType?: string;
    storeyName?: string;
    minZ?: number;
    maxZ?: number;
    positions: Float32Array;
    indices: Uint32Array;
    color?: [number, number, number, number];
    expressId?: number;
    userAttributes?: Record<string, string | number | boolean>;
}

export interface ExportPayload {
    projectName: string;
    unitId: number;
    meshes: MeshPayload[];
    levels?: ExportLevelInput[];
    layerCategoryMap?: Record<string, string>;
    baseIfcText?: string;
    timestamp?: string;
}

// IFC 22-character Base64 character set for GlobalId
const IFC_BASE64_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';

function generateIfcGuid(): string {
    let guid = '';
    const randomBytes = new Uint8Array(16);
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
        crypto.getRandomValues(randomBytes);
    } else {
        for (let i = 0; i < 16; i++) randomBytes[i] = Math.floor(Math.random() * 256);
    }

    // Convert 16 bytes (128 bits) to 22 base64 characters (6 bits per character)
    let buffer = 0;
    let bits = 0;
    for (let i = 0; i < 16; i++) {
        buffer = (buffer << 8) | randomBytes[i];
        bits += 8;
        while (bits >= 6) {
            bits -= 6;
            guid += IFC_BASE64_CHARS[(buffer >> bits) & 0x3f];
        }
    }
    if (bits > 0) {
        guid += IFC_BASE64_CHARS[(buffer << (6 - bits)) & 0x3f];
    }
    return guid.slice(0, 22);
}

function formatCoord(n: number): string {
    if (Math.abs(n) < 1e-7) return '0.';
    const s = n.toFixed(5);
    return s.includes('.') ? s : s + '.';
}

function postWorkerProgress(pct: number, message: string): void {
    if (typeof window === 'undefined' && typeof self !== 'undefined' && typeof (self as any).postMessage === 'function') {
        (self as any).postMessage({ type: 'PROGRESS', pct, message });
    }
}

export function mapLayerToIfcClass(
    layerName: string,
    existingIfcType?: string,
    layerCategoryMap?: Record<string, string>
): string {
    const mapped = layerCategoryMap?.[layerName];
    if (mapped) {
        return normalizeIfcStepClass(mapped);
    }
    if (existingIfcType && existingIfcType.startsWith('Ifc') && existingIfcType !== 'IfcElement') {
        return existingIfcType.toUpperCase();
    }
    return normalizeIfcStepClass(suggestIfcCategory(layerName, existingIfcType));
}

function escapeIfcString(str: string): string {
    if (!str) return '';
    return str.replace(/\\/g, '\\\\').replace(/'/g, "''");
}

function augmentBaseIfc(baseText: string, nonIfcMeshes: MeshPayload[], _projectName: string): Uint8Array {
    // 1. Find highest express ID in base IFC file
    let maxId = 0;
    const idRegex = /#(\d+)\s*=/g;
    let match: RegExpExecArray | null;
    while ((match = idRegex.exec(baseText)) !== null) {
        const id = parseInt(match[1], 10);
        if (id > maxId) maxId = id;
    }

    // 2. Find existing building storey or building ID
    let storeyId: number | null = null;
    let buildingId: number | null = null;
    const storeyMatch = /#(\d+)\s*=\s*IFCBUILDINGSTOREY/i.exec(baseText);
    if (storeyMatch) {
        storeyId = parseInt(storeyMatch[1], 10);
    } else {
        const buildingMatch = /#(\d+)\s*=\s*IFCBUILDING/i.exec(baseText);
        if (buildingMatch) buildingId = parseInt(buildingMatch[1], 10);
    }

    const containerId = storeyId || buildingId || 1;
    let currentId = maxId + 1;
    const lines: string[] = [];

    // Shared default geometric context if none found
    const contextId = currentId++;
    lines.push(`#${contextId}=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#${contextId + 1},#${contextId + 2});`);
    lines.push(`#${currentId++}=IFCAXIS2PLACEMENT3D(#${currentId},$,$);`);
    lines.push(`#${currentId++}=IFCCARTESIANPOINT((0.,0.,0.));`);

    const newElementIds: number[] = [];
    const totalMeshes = nonIfcMeshes.length;

    for (let mIdx = 0; mIdx < totalMeshes; mIdx++) {
        const m = nonIfcMeshes[mIdx];
        const numVertices = m.positions.length / 3;
        const numTriangles = m.indices.length / 3;
        if (numVertices === 0 || numTriangles === 0) continue;

        // 1. Cartesian point list
        const pointListId = currentId++;
        const pointsParts: string[] = [];
        for (let i = 0; i < numVertices; i++) {
            const x = m.positions[i * 3];
            const y = m.positions[i * 3 + 1];
            const z = m.positions[i * 3 + 2];
            pointsParts.push(`(${formatCoord(x)},${formatCoord(y)},${formatCoord(z)})`);
        }
        lines.push(`#${pointListId}=IFCCARTESIANPOINTLIST3D((${pointsParts.join(',')}));`);

        // 2. Triangle index list (IFC uses 1-based indices)
        const faceListParts: string[] = [];
        for (let i = 0; i < numTriangles; i++) {
            const i1 = m.indices[i * 3] + 1;
            const i2 = m.indices[i * 3 + 1] + 1;
            const i3 = m.indices[i * 3 + 2] + 1;
            faceListParts.push(`(${i1},${i2},${i3})`);
        }
        const faceSetId = currentId++;
        lines.push(`#${faceSetId}=IFCTRIANGULATEDFACESET(#${pointListId},$,.T.,(${faceListParts.join(',')}),$);`);

        // 3. Shape Representation
        const shapeRepId = currentId++;
        lines.push(`#${shapeRepId}=IFCSHAPEREPRESENTATION(#${contextId},'Body','Tessellation',(#${faceSetId}));`);

        // 4. Product Definition Shape
        const prodShapeId = currentId++;
        lines.push(`#${prodShapeId}=IFCPRODUCTDEFINITIONSHAPE($,$,(#${shapeRepId}));`);

        // 5. Local Placement
        const placementPointId = currentId++;
        lines.push(`#${placementPointId}=IFCCARTESIANPOINT((0.,0.,0.));`);
        const axisPlacementId = currentId++;
        lines.push(`#${axisPlacementId}=IFCAXIS2PLACEMENT3D(#${placementPointId},$,$);`);
        const localPlacementId = currentId++;
        lines.push(`#${localPlacementId}=IFCLOCALPLACEMENT($,#${axisPlacementId});`);

        // 6. Element Entity
        const ifcClass = mapLayerToIfcClass(m.layerName, m.ifcType);
        const elemId = currentId++;
        newElementIds.push(elemId);
        const guid = generateIfcGuid();
        const elemName = escapeIfcString(m.name || m.layerName || 'Element');
        const layerName = escapeIfcString(m.layerName || 'Default');

        lines.push(`#${elemId}=${ifcClass}('${guid}',$,'${elemName}','Layer: ${layerName}',$,#${localPlacementId},#${prodShapeId},$,$);`);

        // 7. Surface Style / Color
        if (m.color) {
            const r = Math.min(1, Math.max(0, m.color[0]));
            const g = Math.min(1, Math.max(0, m.color[1]));
            const b = Math.min(1, Math.max(0, m.color[2]));
            const a = m.color.length > 3 ? m.color[3] : 1.0;

            const colId = currentId++;
            lines.push(`#${colId}=IFCCOLOURRGB($,${formatCoord(r)},${formatCoord(g)},${formatCoord(b)});`);
            const styleShadingId = currentId++;
            lines.push(`#${styleShadingId}=IFCSURFACESTYLESHADING(#${colId},${formatCoord(1.0 - a)});`);
            const surfStyleId = currentId++;
            lines.push(`#${surfStyleId}=IFCSURFACESTYLE('${layerName}_Style',.BOTH.,(#${styleShadingId}));`);
            const styleItemId = currentId++;
            lines.push(`#${styleItemId}=IFCSTYLEDITEM(#${faceSetId},(#${surfStyleId}),$);`);
        }

        // Post progress notification every 50 elements
        if (mIdx % 50 === 0 || mIdx === totalMeshes - 1) {
            const pct = Math.round(30 + ((mIdx + 1) / totalMeshes) * 60);
            (self as any).postMessage({
                type: 'PROGRESS',
                pct,
                message: `Augmenting base IFC model (${mIdx + 1}/${totalMeshes} elements)...`
            });
        }
    }

    // Relate new elements to building storey
    if (newElementIds.length > 0) {
        const relContainedId = currentId++;
        const relGuid = generateIfcGuid();
        lines.push(`#${relContainedId}=IFCRELCONTAINEDINSPATIALSTRUCTURE('${relGuid}',$,'Prevue Augmented Elements',$,(${newElementIds.map(id => `#${id}`).join(',')}),#${containerId});`);
    }

    // Splice new entities into base IFC file right before ENDSEC; of DATA section
    const endsecIndex = baseText.lastIndexOf('ENDSEC;');
    let augmentedText: string;
    if (endsecIndex !== -1) {
        const prefix = baseText.slice(0, endsecIndex);
        const suffix = baseText.slice(endsecIndex);
        augmentedText = prefix + '\n/* PREVUE AUGMENTED NON-IFC ELEMENTS */\n' + lines.join('\n') + '\n' + suffix;
    } else {
        augmentedText = baseText + '\n' + lines.join('\n');
    }

    const encoder = new TextEncoder();
    return encoder.encode(augmentedText);
}

export function buildStandaloneIfc4(
    meshes: MeshPayload[],
    projectName: string,
    unitId: number,
    levels?: ExportLevelInput[],
    layerCategoryMap?: Record<string, string>
): Uint8Array {
    const timestamp = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    const safeProjectName = escapeIfcString(projectName || 'Prevue_Model');
    let currentId = 1;
    const lines: string[] = [];

    // Header
    lines.push('ISO-10303-21;');
    lines.push('HEADER;');
    lines.push("FILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');");
    lines.push(`FILE_NAME('${safeProjectName}.ifc','${timestamp}',('Prevue User'),('Spacio TechTonics'),'Prevue IFC4 Exporter','Prevue','');`);
    lines.push("FILE_SCHEMA(('IFC4'));");
    lines.push('ENDSEC;');
    lines.push('DATA;');

    // Units
    const lengthUnitId = currentId++;
    const planeAngleUnitId = currentId++;
    const unitAssignId = currentId++;

    if (unitId === 1) {
        // Millimeters
        lines.push(`#${lengthUnitId}=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);`);
    } else if (unitId === 2) {
        // Centimeters
        lines.push(`#${lengthUnitId}=IFCSIUNIT(*,.LENGTHUNIT.,.CENTI.,.METRE.);`);
    } else {
        // Meters (Default)
        lines.push(`#${lengthUnitId}=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);`);
    }
    lines.push(`#${planeAngleUnitId}=IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.);`);
    lines.push(`#${unitAssignId}=IFCUNITASSIGNMENT((#${lengthUnitId},#${planeAngleUnitId}));`);

    // World Placement
    const worldPointId = currentId++;
    lines.push(`#${worldPointId}=IFCCARTESIANPOINT((0.,0.,0.));`);
    const zDirId = currentId++;
    lines.push(`#${zDirId}=IFCDIRECTION((0.,0.,1.));`);
    const xDirId = currentId++;
    lines.push(`#${xDirId}=IFCDIRECTION((1.,0.,0.));`);
    const worldAxisPlacementId = currentId++;
    lines.push(`#${worldAxisPlacementId}=IFCAXIS2PLACEMENT3D(#${worldPointId},#${zDirId},#${xDirId});`);

    // Geometric Representation Context
    const contextId = currentId++;
    lines.push(`#${contextId}=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#${worldAxisPlacementId},#${worldPointId});`);

    // Spatial Hierarchy: Project -> Site -> Building -> Storeys
    const projGuid = generateIfcGuid();
    const projId = currentId++;
    lines.push(`#${projId}=IFCPROJECT('${projGuid}',$,'${safeProjectName}',$,$,$,$,(#${contextId}),#${unitAssignId});`);

    const sitePlacementId = currentId++;
    lines.push(`#${sitePlacementId}=IFCLOCALPLACEMENT($,#${worldAxisPlacementId});`);
    const siteGuid = generateIfcGuid();
    const siteId = currentId++;
    lines.push(`#${siteId}=IFCSITE('${siteGuid}',$,'Default Site',$,$,#${sitePlacementId},$,$,.ELEMENT.,$,$,$,$,$);`);

    const buildingPlacementId = currentId++;
    lines.push(`#${buildingPlacementId}=IFCLOCALPLACEMENT(#${sitePlacementId},#${worldAxisPlacementId});`);
    const bldgGuid = generateIfcGuid();
    const bldgId = currentId++;
    lines.push(`#${bldgId}=IFCBUILDING('${bldgGuid}',$,'Default Building',$,$,#${buildingPlacementId},$,$,.ELEMENT.,$,$,$);`);

    const resolvedLevels: ExportLevelInput[] = (Array.isArray(levels) && levels.length > 0)
        ? sortLevelsAscending(levels)
        : [{ name: 'Level 0', elevation: 0 }];

    interface StoreyRecord {
        name: string;
        elevation: number;
        storeyId: number;
        placementId: number;
        elementIds: number[];
    }

    const storeyRecords: StoreyRecord[] = [];
    const storeyByName = new Map<string, StoreyRecord>();

    for (const lvl of resolvedLevels) {
        const storeyPlacementId = currentId++;
        lines.push(`#${storeyPlacementId}=IFCLOCALPLACEMENT(#${buildingPlacementId},#${worldAxisPlacementId});`);
        const storeyGuid = generateIfcGuid();
        const storeyId = currentId++;
        const safeStoreyName = escapeIfcString(lvl.name || 'Level 0');
        lines.push(`#${storeyId}=IFCBUILDINGSTOREY('${storeyGuid}',$,'${safeStoreyName}',$,$,#${storeyPlacementId},$,$,.ELEMENT.,${formatCoord(lvl.elevation)});`);

        const rec: StoreyRecord = {
            name: lvl.name,
            elevation: lvl.elevation,
            storeyId,
            placementId: storeyPlacementId,
            elementIds: []
        };
        storeyRecords.push(rec);
        storeyByName.set(lvl.name, rec);
        storeyByName.set(lvl.name.trim().toLowerCase(), rec);
    }

    // RelAggregates (Project -> Site, Site -> Building, Building -> Storeys)
    lines.push(`#${currentId++}=IFCRELAGGREGATES('${generateIfcGuid()}',$,'ProjectContainer',$,#${projId},(#${siteId}));`);
    lines.push(`#${currentId++}=IFCRELAGGREGATES('${generateIfcGuid()}',$,'SiteContainer',$,#${siteId},(#${bldgId}));`);
    const storeyRefList = storeyRecords.map((s) => `#${s.storeyId}`).join(',');
    lines.push(`#${currentId++}=IFCRELAGGREGATES('${generateIfcGuid()}',$,'BuildingContainer',$,#${bldgId},(${storeyRefList}));`);

    const totalMeshes = meshes.length;

    for (let mIdx = 0; mIdx < totalMeshes; mIdx++) {
        const m = meshes[mIdx];
        const numVertices = m.positions.length / 3;
        const numTriangles = m.indices.length / 3;
        if (numVertices === 0 || numTriangles === 0) continue;

        // Resolve target storey for this mesh
        let targetStorey: StoreyRecord | undefined;
        if (m.storeyName) {
            targetStorey = storeyByName.get(m.storeyName) || storeyByName.get(m.storeyName.trim().toLowerCase());
        }
        if (!targetStorey && typeof m.minZ === 'number') {
            const matchedLevel = assignLevelByElevation(m.minZ, resolvedLevels);
            if (matchedLevel) {
                targetStorey = storeyByName.get(matchedLevel.name) || storeyByName.get(matchedLevel.name.trim().toLowerCase());
            }
        }
        if (!targetStorey) {
            targetStorey = storeyRecords[0];
        }

        // 1. Cartesian point list
        const pointListId = currentId++;
        const pointsParts: string[] = [];
        for (let i = 0; i < numVertices; i++) {
            const x = m.positions[i * 3];
            const y = m.positions[i * 3 + 1];
            const z = m.positions[i * 3 + 2];
            pointsParts.push(`(${formatCoord(x)},${formatCoord(y)},${formatCoord(z)})`);
        }
        lines.push(`#${pointListId}=IFCCARTESIANPOINTLIST3D((${pointsParts.join(',')}));`);

        // 2. Triangle index list (1-based)
        const faceListParts: string[] = [];
        for (let i = 0; i < numTriangles; i++) {
            const i1 = m.indices[i * 3] + 1;
            const i2 = m.indices[i * 3 + 1] + 1;
            const i3 = m.indices[i * 3 + 2] + 1;
            faceListParts.push(`(${i1},${i2},${i3})`);
        }
        const faceSetId = currentId++;
        lines.push(`#${faceSetId}=IFCTRIANGULATEDFACESET(#${pointListId},$,.T.,(${faceListParts.join(',')}),$);`);

        // 3. Shape Representation & Product Shape
        const shapeRepId = currentId++;
        lines.push(`#${shapeRepId}=IFCSHAPEREPRESENTATION(#${contextId},'Body','Tessellation',(#${faceSetId}));`);
        const prodShapeId = currentId++;
        lines.push(`#${prodShapeId}=IFCPRODUCTDEFINITIONSHAPE($,$,(#${shapeRepId}));`);

        // 4. Local Placement
        const placementPointId = currentId++;
        lines.push(`#${placementPointId}=IFCCARTESIANPOINT((0.,0.,0.));`);
        const axisPlacementId = currentId++;
        lines.push(`#${axisPlacementId}=IFCAXIS2PLACEMENT3D(#${placementPointId},$,$);`);
        const localPlacementId = currentId++;
        lines.push(`#${localPlacementId}=IFCLOCALPLACEMENT(#${targetStorey.placementId},#${axisPlacementId});`);

        // 5. Element Entity
        const ifcClass = mapLayerToIfcClass(m.layerName, m.ifcType, layerCategoryMap);
        const elemId = currentId++;
        targetStorey.elementIds.push(elemId);
        const guid = generateIfcGuid();
        const elemName = escapeIfcString(m.name || m.layerName || 'Element');
        const layerName = escapeIfcString(m.layerName || 'Default');

        lines.push(`#${elemId}=${ifcClass}('${guid}',$,'${elemName}','Layer: ${layerName}',$,#${localPlacementId},#${prodShapeId},$,$);`);

        // 6. Surface Style / Color
        if (m.color) {
            const r = Math.min(1, Math.max(0, m.color[0]));
            const g = Math.min(1, Math.max(0, m.color[1]));
            const b = Math.min(1, Math.max(0, m.color[2]));
            const a = m.color.length > 3 ? m.color[3] : 1.0;

            const colId = currentId++;
            lines.push(`#${colId}=IFCCOLOURRGB($,${formatCoord(r)},${formatCoord(g)},${formatCoord(b)});`);
            const styleShadingId = currentId++;
            lines.push(`#${styleShadingId}=IFCSURFACESTYLESHADING(#${colId},${formatCoord(1.0 - a)});`);
            const surfStyleId = currentId++;
            lines.push(`#${surfStyleId}=IFCSURFACESTYLE('${layerName}_Style',.BOTH.,(#${styleShadingId}));`);
            const styleItemId = currentId++;
            lines.push(`#${styleItemId}=IFCSTYLEDITEM(#${faceSetId},(#${surfStyleId}),$);`);
        }

        // Post progress notification
        if (mIdx % 50 === 0 || mIdx === totalMeshes - 1) {
            const pct = Math.round(20 + ((mIdx + 1) / totalMeshes) * 75);
            postWorkerProgress(pct, `Exporting building elements (${mIdx + 1}/${totalMeshes})...`);
        }
    }

    // Spatial containment — one IFCRELCONTAINEDINSPATIALSTRUCTURE per storey with elements
    for (const storey of storeyRecords) {
        if (storey.elementIds.length === 0) continue;
        const relContainedId = currentId++;
        const relGuid = generateIfcGuid();
        const relDesc = escapeIfcString(`${storey.name} Elements`);
        lines.push(`#${relContainedId}=IFCRELCONTAINEDINSPATIALSTRUCTURE('${relGuid}',$,'${relDesc}',$,(${storey.elementIds.map(id => `#${id}`).join(',')}),#${storey.storeyId});`);
    }

    lines.push('ENDSEC;');
    lines.push('END-ISO-10303-21;');

    const text = lines.join('\n');
    const encoder = new TextEncoder();
    return encoder.encode(text);
}

// Worker message listener (only active inside Web Worker context)
if (typeof window === 'undefined' && typeof self !== 'undefined') {
    self.onmessage = async (event: MessageEvent) => {
        const { type, payload } = event.data;
        if (type !== 'START_EXPORT') return;

        try {
            postWorkerProgress(10, 'Preparing IFC geometry...');

            const exportData = payload as ExportPayload;
            let resultBuffer: Uint8Array;

            if (exportData.baseIfcText && exportData.baseIfcText.length > 50) {
                postWorkerProgress(25, 'Merging non-IFC elements into base IFC model...');
                resultBuffer = augmentBaseIfc(exportData.baseIfcText, exportData.meshes, exportData.projectName);
            } else {
                postWorkerProgress(25, 'Generating IFC4 building elements...');
                resultBuffer = buildStandaloneIfc4(
                    exportData.meshes,
                    exportData.projectName,
                    exportData.unitId,
                    exportData.levels,
                    exportData.layerCategoryMap
                );
            }

            postWorkerProgress(100, 'IFC export ready');

            const safeName = (exportData.projectName || 'Prevue_Model').replace(/[^a-zA-Z0-9_-]/g, '_');
            const timestamp = new Date().toISOString().slice(0, 10);
            const fileName = `${safeName}_export_${timestamp}.ifc`;

            // Transfer array buffer back without memory copying
            (self as any).postMessage(
                {
                    type: 'COMPLETE',
                    buffer: resultBuffer.buffer,
                    fileName
                },
                [resultBuffer.buffer]
            );
        } catch (err: any) {
            console.error('[IfcExportWorker] Export error:', err);
            (self as any).postMessage({
                type: 'ERROR',
                error: err?.message || 'Failed to serialize IFC model.'
            });
        }
    };
}
