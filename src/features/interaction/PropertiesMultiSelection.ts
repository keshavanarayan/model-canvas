import * as THREE from 'three';
import type { UnitMode } from '../../shared/Types';
import { formatMeasurement, formatAreaAndVolume } from '../../shared/RhinoUtils';
import { createPropRow } from '../../shared/DOMUtils';
import { calculateMeshMetrics } from '../../shared/GeometryMetrics';

export interface MultiSelectionContext {
    meshes: any[];
    core: HTMLElement;
    unitId: number;
    mode: UnitMode;
    getLayerName: (layerIndex: number) => string;
    actionRow: HTMLElement;
}

/**
 * Renders metadata, cumulative dimensions, and geometric quantities for multiple selected meshes.
 * Uses Fast Proxy Bounding Boxes for large selections (> 15 elements) to guarantee instant UI response.
 */
export function renderMultiSelection(ctx: MultiSelectionContext): void {
    const { meshes, core, unitId, mode, getLayerName, actionRow } = ctx;

    core.appendChild(actionRow);
    core.appendChild(createPropRow('Selection', `${meshes.length} Elements Selected`));

    // Aggregate unique layers and types
    const layers = new Set<string>();
    const types = new Set<string>();
    meshes.forEach((m) => {
        const attrs = m.userData?.attributes ?? {};
        const lIdx = attrs.layerIndex ?? attrs.LayerIndex ?? (m as any).userData?.layerIndex;
        if (lIdx !== undefined) layers.add(getLayerName(lIdx));
        else if ((m as any).userData?.layer) layers.add((m as any).userData.layer);

        const t = attrs.objectType ?? (m as any).userData?.ifcType;
        if (t) types.add(String(t));
    });

    if (layers.size > 0) {
        core.appendChild(createPropRow('Layers', Array.from(layers).join(', ')));
    }
    if (types.size > 0) {
        core.appendChild(createPropRow('Types', Array.from(types).join(', ')));
    }

    // Cumulative Bounding Box (Fast Proxy BBoxes)
    const combinedBbox = new THREE.Box3();
    const scratchBox = new THREE.Box3();
    let totalArea = 0;
    let totalVolume = 0;
    let closedCount = 0;

    const computeExactMetrics = meshes.length <= 15;

    for (const m of meshes) {
        const geo = (m as any).geometry;
        if (geo) {
            if (!geo.boundingBox) geo.computeBoundingBox();
            if (geo.boundingBox) {
                scratchBox.copy(geo.boundingBox).applyMatrix4(m.matrixWorld);
                combinedBbox.union(scratchBox);
            }
        } else if (typeof m.updateWorldMatrix === 'function') {
            m.updateWorldMatrix(true, false);
            combinedBbox.expandByObject(m);
        }

        if (computeExactMetrics && m instanceof THREE.Mesh) {
            const { area, volume, isClosed } = calculateMeshMetrics(m);
            totalArea += area;
            if (isClosed) {
                totalVolume += volume;
                closedCount++;
            }
        }
    }

    const size = new THREE.Vector3();
    combinedBbox.getSize(size);

    const dimDivider = document.createElement('div');
    dimDivider.className = 'prop-divider';
    core.appendChild(dimDivider);

    const bboxHeader = document.createElement('div');
    bboxHeader.className = 'panel-label panel-label-spaced';
    bboxHeader.textContent = 'Cumulative Bounding Box';
    core.appendChild(bboxHeader);

    core.appendChild(createPropRow('Total Length (X)', formatMeasurement(size.x, unitId, mode)));
    core.appendChild(createPropRow('Total Width (Y)', formatMeasurement(size.y, unitId, mode)));
    core.appendChild(createPropRow('Total Height (Z)', formatMeasurement(size.z, unitId, mode)));

    // Cumulative Quantities (Exact for <= 15 elements, Fast Proxy for > 15 elements)
    if (!computeExactMetrics) {
        const qtyDivider = document.createElement('div');
        qtyDivider.className = 'prop-divider';
        core.appendChild(qtyDivider);

        const qtyHeader = document.createElement('div');
        qtyHeader.className = 'panel-label panel-label-spaced';
        qtyHeader.textContent = 'Cumulative Quantities (Proxy Mode)';
        core.appendChild(qtyHeader);

        const proxyBoxVolume = Math.max(0, size.x * size.y * size.z);
        const proxyBoxArea = Math.max(0, 2 * (size.x * size.y + size.y * size.z + size.z * size.x));
        const q = formatAreaAndVolume(proxyBoxArea, proxyBoxVolume, unitId, mode);
        core.appendChild(createPropRow('Bounding Box Area', q.areaStr));
        core.appendChild(createPropRow('Bounding Box Volume', q.volStr));
    } else if (totalArea > 0) {
        const qtyDivider = document.createElement('div');
        qtyDivider.className = 'prop-divider';
        core.appendChild(qtyDivider);

        const qtyHeader = document.createElement('div');
        qtyHeader.className = 'panel-label panel-label-spaced';
        qtyHeader.textContent = 'Cumulative Quantities';
        core.appendChild(qtyHeader);

        const q = formatAreaAndVolume(totalArea, totalVolume, unitId, mode);
        core.appendChild(createPropRow('Total Surface Area', q.areaStr));
        if (closedCount > 0 && totalVolume > 0) {
            core.appendChild(createPropRow('Total Solid Volume', `${q.volStr} (${closedCount} solid${closedCount > 1 ? 's' : ''})`));
        } else {
            core.appendChild(createPropRow('Solid Volume', 'None (Open surfaces only)'));
        }
    }
}
