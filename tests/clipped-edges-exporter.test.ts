import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
    projectSegmentToPlane2D,
    generateDxfFromCuts,
    exportSectionCut,
    type PlaneCutData
} from '../src/features/clipping/ClippedEdgesExporter';

describe('ClippedEdgesExporter (DXF Only)', () => {
    it('projects 3D line segment on a horizontal Z-plane to 2D coordinates', () => {
        const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -5); // Cut at Z = 5
        const p0 = new THREE.Vector3(10, 20, 5);
        const p1 = new THREE.Vector3(15, 25, 5);

        const proj = projectSegmentToPlane2D(p0, p1, plane);

        expect(Number.isFinite(proj.u0)).toBe(true);
        expect(Number.isFinite(proj.v0)).toBe(true);
        expect(Number.isFinite(proj.u1)).toBe(true);
        expect(Number.isFinite(proj.v1)).toBe(true);

        const dist2D = Math.hypot(proj.u1 - proj.u0, proj.v1 - proj.v0);
        const dist3D = p0.distanceTo(p1);
        expect(dist2D).toBeCloseTo(dist3D, 4);
    });

    it('generates standard AutoCAD R2000 ASCII DXF with LINE entities', () => {
        const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
        const cuts: PlaneCutData[] = [
            {
                plane,
                segments: [0, 0, 0, 10, 0, 0, 10, 0, 0, 10, 10, 0]
            }
        ];

        const dxf = generateDxfFromCuts(cuts, 4); // unitId 4 = meters

        expect(dxf).toContain('SECTION');
        expect(dxf).toContain('HEADER');
        expect(dxf).toContain('AC1015');
        expect(dxf).toContain('SECTION_CUT');
        expect(dxf).toContain('LINE');
        expect(dxf).toContain('EOF');
    });

    it('handles exportSectionCut with empty cuts gracefully', () => {
        const emptyCuts: PlaneCutData[] = [{ plane: new THREE.Plane(), segments: [] }];
        const res = exportSectionCut('dxf', emptyCuts);
        expect(res).toBe(false);
    });
});
