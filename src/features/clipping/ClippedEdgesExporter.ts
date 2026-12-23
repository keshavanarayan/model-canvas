import * as THREE from 'three';
import { showToast } from '../../shared/DOMUtils';

export interface Projected2DSegment {
    u0: number;
    v0: number;
    u1: number;
    v1: number;
    layer?: string;
}

export interface Projected2DTriangle {
    u0: number;
    v0: number;
    u1: number;
    v1: number;
    u2: number;
    v2: number;
    layer?: string;
}

export interface PlaneCutData {
    plane: THREE.Plane;
    segments: number[]; // Flat array of [x0, y0, z0, x1, y1, z1, ...]
    layerSegments?: Record<string, number[]>;
    layerHatches?: Record<string, number[]>;
}

/**
 * Sanitizes a layer name to meet AutoCAD DXF layer naming standards.
 * Replaces disallowed characters (<>/\":;?*|,=) with underscores.
 */
export function sanitizeDxfLayerName(name?: string): string {
    if (!name) return 'Default';
    const cleaned = name.replace(/[<>\/\\":;?*|,=]/g, '_').trim();
    return cleaned || 'Default';
}

/**
 * Extracts the clean parent layer name from a 3D mesh.
 */
export function getMeshLayerName(mesh: THREE.Mesh): string {
    const userData = mesh.userData || {};
    const attrs = userData.attributes || {};
    let name = userData.layerName || userData.layer || attrs.layerName || attrs.layer;
    if (!name && userData.ifcType) {
        name = userData.ifcType;
    }
    if (!name && mesh.name) {
        const ifcMatch = mesh.name.match(/^(Ifc[a-zA-Z0-9]+)/i);
        if (ifcMatch) {
            name = ifcMatch[1];
        }
    }
    return sanitizeDxfLayerName(name);
}

/**
 * Projects a 3D point on a plane onto an orthonormal 2D coordinate system (u, v).
 */
export function projectPointToPlane2D(
    p: THREE.Vector3,
    origin: THREE.Vector3,
    uAxis: THREE.Vector3,
    vAxis: THREE.Vector3
): { u: number; v: number } {
    const d = p.clone().sub(origin);
    return {
        u: d.dot(uAxis),
        v: d.dot(vAxis)
    };
}

/**
 * Projects a 3D line segment on a plane onto an orthonormal 2D coordinate system (u, v).
 */
export function projectSegmentToPlane2D(
    p0: THREE.Vector3,
    p1: THREE.Vector3,
    plane: THREE.Plane
): Projected2DSegment {
    const normal = plane.normal.clone().normalize();
    const planeOrigin = normal.clone().multiplyScalar(-plane.constant);

    // Compute stable tangent vectors u and v on the cutting plane
    let uAxis = new THREE.Vector3();
    if (Math.abs(normal.z) < 0.95) {
        uAxis.crossVectors(new THREE.Vector3(0, 0, 1), normal).normalize();
    } else {
        uAxis.crossVectors(new THREE.Vector3(0, 1, 0), normal).normalize();
    }
    const vAxis = new THREE.Vector3().crossVectors(normal, uAxis).normalize();

    const d0 = p0.clone().sub(planeOrigin);
    const d1 = p1.clone().sub(planeOrigin);

    return {
        u0: d0.dot(uAxis),
        v0: d0.dot(vAxis),
        u1: d1.dot(uAxis),
        v1: d1.dot(vAxis)
    };
}

/**
 * Generates an AutoCAD R2000 ASCII DXF file from projected 2D section lines and elevation lines.
 */
export function generateDxfFromCuts(
    cuts: PlaneCutData[],
    elevationSegments?: Projected2DSegment[],
    unitId: number = 4
): string {
    // DXF INSUNITS: 1 = Inches, 2 = Feet, 4 = Millimeters, 5 = Centimeters, 6 = Meters
    let insUnits = 6; // Default meters
    if (unitId === 1) insUnits = 4; // Millimeters
    else if (unitId === 2) insUnits = 5; // Centimeters
    else if (unitId === 7) insUnits = 1; // Inches
    else if (unitId === 8 || unitId === 9) insUnits = 2; // Feet

    // 1. Gather all unique parent layer names
    const cutLayers = new Set<string>();
    const elevLayers = new Set<string>();
    const hatchLayers = new Set<string>();

    cuts.forEach((cut) => {
        if (cut.layerSegments && Object.keys(cut.layerSegments).length > 0) {
            Object.keys(cut.layerSegments).forEach((l) => cutLayers.add(sanitizeDxfLayerName(l)));
        } else if (cut.segments && cut.segments.length >= 6) {
            cutLayers.add('Default');
        }
        if (cut.layerHatches) {
            Object.keys(cut.layerHatches).forEach((l) => hatchLayers.add(sanitizeDxfLayerName(l)));
        }
    });

    if (elevationSegments && elevationSegments.length > 0) {
        elevationSegments.forEach((seg) => {
            elevLayers.add(sanitizeDxfLayerName(seg.layer));
        });
    }

    const lines: string[] = [
        '0', 'SECTION',
        '2', 'HEADER',
        '9', '$ACADVER',
        '1', 'AC1015',
        '9', '$INSUNITS',
        '70', String(insUnits),
        '0', 'ENDSEC',
        '0', 'SECTION',
        '2', 'TABLES',
        '0', 'TABLE',
        '2', 'LAYER',
        '70', String(3 + cutLayers.size + elevLayers.size + hatchLayers.size),
        // Base / Default fallback layers
        '0', 'LAYER',
        '2', 'SECTION_CUT',
        '70', '0',
        '62', '7', // White / Black standard cut color
        '370', '50', // 0.50 mm Heavy Lineweight for cut profiles
        '6', 'CONTINUOUS',
        '0', 'LAYER',
        '2', 'ELEVATION',
        '70', '0',
        '62', '8', // Grey standard elevation color
        '370', '18', // 0.18 mm Thin Lineweight for background lines
        '6', 'CONTINUOUS',
        '0', 'LAYER',
        '2', 'SECTION_HATCH',
        '70', '0',
        '62', '9', // Light grey standard hatch color
        '370', '13', // 0.13 mm Fine Lineweight for hatch fills
        '6', 'CONTINUOUS'
    ];

    // Add unique parent layer definitions with standard AEC weights
    cutLayers.forEach((layer) => {
        if (layer === 'Default') return;
        lines.push(
            '0', 'LAYER',
            '2', `CUT_${layer}`,
            '70', '0',
            '62', '7',
            '370', '50', // 0.50 mm
            '6', 'CONTINUOUS'
        );
    });

    elevLayers.forEach((layer) => {
        if (layer === 'Default') return;
        lines.push(
            '0', 'LAYER',
            '2', `ELEV_${layer}`,
            '70', '0',
            '62', '8',
            '370', '18', // 0.18 mm
            '6', 'CONTINUOUS'
        );
    });

    hatchLayers.forEach((layer) => {
        if (layer === 'Default') return;
        lines.push(
            '0', 'LAYER',
            '2', `HATCH_${layer}`,
            '70', '0',
            '62', '9',
            '370', '13', // 0.13 mm
            '6', 'CONTINUOUS'
        );
    });

    lines.push(
        '0', 'ENDTAB',
        '0', 'ENDSEC',
        '0', 'SECTION',
        '2', 'ENTITIES'
    );

    const p0 = new THREE.Vector3();
    const p1 = new THREE.Vector3();
    const p2 = new THREE.Vector3();

    // 2. Cut Edges Layer Entities (Lineweight 0.50 mm)
    cuts.forEach((cut) => {
        const normal = cut.plane.normal.clone().normalize();
        const planeOrigin = normal.clone().multiplyScalar(-cut.plane.constant);

        let uAxis = new THREE.Vector3();
        if (Math.abs(normal.z) < 0.95) {
            uAxis.crossVectors(new THREE.Vector3(0, 0, 1), normal).normalize();
        } else {
            uAxis.crossVectors(new THREE.Vector3(0, 1, 0), normal).normalize();
        }
        const vAxis = new THREE.Vector3().crossVectors(normal, uAxis).normalize();

        // 2A. Layer-grouped cut lines
        if (cut.layerSegments && Object.keys(cut.layerSegments).length > 0) {
            Object.entries(cut.layerSegments).forEach(([rawLayer, segs]) => {
                if (!segs || segs.length < 6) return;
                const cleanLayer = sanitizeDxfLayerName(rawLayer);
                const layerName = cleanLayer === 'Default' ? 'SECTION_CUT' : `CUT_${cleanLayer}`;

                for (let i = 0; i < segs.length; i += 6) {
                    p0.set(segs[i], segs[i + 1], segs[i + 2]);
                    p1.set(segs[i + 3], segs[i + 4], segs[i + 5]);

                    const proj0 = projectPointToPlane2D(p0, planeOrigin, uAxis, vAxis);
                    const proj1 = projectPointToPlane2D(p1, planeOrigin, uAxis, vAxis);

                    lines.push(
                        '0', 'LINE',
                        '8', layerName,
                        '370', '50',
                        '10', proj0.u.toFixed(4),
                        '20', proj0.v.toFixed(4),
                        '30', '0.0',
                        '11', proj1.u.toFixed(4),
                        '21', proj1.v.toFixed(4),
                        '31', '0.0'
                    );
                }
            });
        } else if (cut.segments && cut.segments.length >= 6) {
            // Legacy flat segments fallback
            const segs = cut.segments;
            for (let i = 0; i < segs.length; i += 6) {
                p0.set(segs[i], segs[i + 1], segs[i + 2]);
                p1.set(segs[i + 3], segs[i + 4], segs[i + 5]);

                const proj = projectSegmentToPlane2D(p0, p1, cut.plane);

                lines.push(
                    '0', 'LINE',
                    '8', 'SECTION_CUT',
                    '370', '50',
                    '10', proj.u0.toFixed(4),
                    '20', proj.v0.toFixed(4),
                    '30', '0.0',
                    '11', proj.u1.toFixed(4),
                    '21', proj.v1.toFixed(4),
                    '31', '0.0'
                );
            }
        }

        // 2B. Solid Cut Hatches (AutoCAD DXF SOLID Entities with Lineweight 0.13 mm)
        if (cut.layerHatches) {
            Object.entries(cut.layerHatches).forEach(([rawLayer, triangles]) => {
                if (!triangles || triangles.length < 9) return;
                const cleanLayer = sanitizeDxfLayerName(rawLayer);
                const hatchLayerName = cleanLayer === 'Default' ? 'SECTION_HATCH' : `HATCH_${cleanLayer}`;

                for (let i = 0; i < triangles.length; i += 9) {
                    p0.set(triangles[i], triangles[i + 1], triangles[i + 2]);
                    p1.set(triangles[i + 3], triangles[i + 4], triangles[i + 5]);
                    p2.set(triangles[i + 6], triangles[i + 7], triangles[i + 8]);

                    const pt0 = projectPointToPlane2D(p0, planeOrigin, uAxis, vAxis);
                    const pt1 = projectPointToPlane2D(p1, planeOrigin, uAxis, vAxis);
                    const pt2 = projectPointToPlane2D(p2, planeOrigin, uAxis, vAxis);

                    // DXF SOLID triangular entity: 4th vertex duplicates 3rd vertex
                    lines.push(
                        '0', 'SOLID',
                        '8', hatchLayerName,
                        '62', '9',
                        '370', '13',
                        '10', pt0.u.toFixed(4),
                        '20', pt0.v.toFixed(4),
                        '30', '0.0',
                        '11', pt1.u.toFixed(4),
                        '21', pt1.v.toFixed(4),
                        '31', '0.0',
                        '12', pt2.u.toFixed(4),
                        '22', pt2.v.toFixed(4),
                        '32', '0.0',
                        '13', pt2.u.toFixed(4),
                        '23', pt2.v.toFixed(4),
                        '33', '0.0'
                    );
                }
            });
        }
    });

    // 3. Elevation Projection Layer Entities (Lineweight 0.18 mm)
    if (elevationSegments && elevationSegments.length > 0) {
        elevationSegments.forEach((seg) => {
            const cleanLayer = sanitizeDxfLayerName(seg.layer);
            const layerName = cleanLayer === 'Default' ? 'ELEVATION' : `ELEV_${cleanLayer}`;

            lines.push(
                '0', 'LINE',
                '8', layerName,
                '370', '18',
                '10', seg.u0.toFixed(4),
                '20', seg.v0.toFixed(4),
                '30', '0.0',
                '11', seg.u1.toFixed(4),
                '21', seg.v1.toFixed(4),
                '31', '0.0'
            );
        });
    }

    lines.push(
        '0', 'ENDSEC',
        '0', 'EOF'
    );

    return lines.join('\n');
}

/**
 * Triggers a file download in the browser.
 */
export function triggerFileDownload(content: string, filename: string, mimeType: string): void {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }, 150);
}

/**
 * Exports active section cut and background elevation geometry to AutoCAD 2D DXF vector format.
 */
export function exportSectionCut(
    _format: 'dxf' = 'dxf',
    cuts: PlaneCutData[],
    projectName: string = 'Prevue',
    unitId: number = 4,
    elevationSegments?: Projected2DSegment[]
): boolean {
    const activeCuts = cuts.filter((c) => c.segments && c.segments.length >= 6);
    const hasElevation = Boolean(elevationSegments && elevationSegments.length > 0);

    if (activeCuts.length === 0 && !hasElevation) {
        showToast('No section cuts or elevation available to export DXF.', 'warning');
        return false;
    }

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const safeName = projectName.replace(/\.[a-zA-Z0-9]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '_') || 'Prevue';

    const dxf = generateDxfFromCuts(activeCuts, elevationSegments, unitId);
    triggerFileDownload(dxf, `${safeName}_section_${timestamp}.dxf`, 'application/dxf');
    showToast(`Exported 2D CAD (${safeName})`, 'success');
    return true;
}
