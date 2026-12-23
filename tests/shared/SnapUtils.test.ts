import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { findClosestSnappedVertex, calculateDynamicSnapRadius } from '../../src/shared/SnapUtils';

describe('SnapUtils', () => {
    describe('calculateDynamicSnapRadius', () => {
        it('calculates snap radius for perspective camera', () => {
            const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
            const radius = calculateDynamicSnapRadius(camera, 1000, 10, 15);
            expect(radius).toBeGreaterThan(0);
        });

        it('calculates snap radius for orthographic camera', () => {
            const camera = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 1000);
            const radius = calculateDynamicSnapRadius(camera, 1000, 10, 15);
            expect(radius).toBeGreaterThan(0);
        });
    });

    describe('findClosestSnappedVertex', () => {
        it('snaps to vertices of a mesh within snap radius', () => {
            const geom = new THREE.BufferGeometry();
            const positions = new Float32Array([
                0, 0, 0,
                10, 0, 0,
                0, 10, 0
            ]);
            geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
            geom.computeBoundingBox();

            const mesh = new THREE.Mesh(geom);
            mesh.updateMatrixWorld(true);

            // Ray passing near (10, 0, 0)
            const ray = new THREE.Ray(new THREE.Vector3(10.1, 0.1, 5), new THREE.Vector3(0, 0, -1));
            const snapped = findClosestSnappedVertex(ray, [mesh], 1.0);

            expect(snapped).not.toBeNull();
            expect(snapped?.x).toBeCloseTo(10);
            expect(snapped?.y).toBeCloseTo(0);
            expect(snapped?.z).toBeCloseTo(0);
        });

        it('snaps to endpoints and midpoints of LineSegments (e.g. section cut edges)', () => {
            const geom = new THREE.BufferGeometry();
            // A line segment from (0, 0, 0) to (10, 0, 0)
            const positions = new Float32Array([
                0, 0, 0,
                10, 0, 0,
                // Extra unused segment that drawRange should ignore
                50, 50, 50,
                60, 60, 60
            ]);
            geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
            geom.setDrawRange(0, 2); // only first 2 vertices active
            geom.computeBoundingBox();

            const lineSegs = new THREE.LineSegments(geom);
            lineSegs.updateMatrixWorld(true);

            // 1. Ray near endpoint (10, 0, 0)
            const rayEnd = new THREE.Ray(new THREE.Vector3(10.05, 0.05, 2), new THREE.Vector3(0, 0, -1));
            const snapEnd = findClosestSnappedVertex(rayEnd, [lineSegs], 0.5);
            expect(snapEnd).not.toBeNull();
            expect(snapEnd?.x).toBeCloseTo(10);
            expect(snapEnd?.y).toBeCloseTo(0);

            // 2. Ray near midpoint (5, 0, 0)
            const rayMid = new THREE.Ray(new THREE.Vector3(5.05, 0.05, 2), new THREE.Vector3(0, 0, -1));
            const snapMid = findClosestSnappedVertex(rayMid, [lineSegs], 0.5);
            expect(snapMid).not.toBeNull();
            expect(snapMid?.x).toBeCloseTo(5);
            expect(snapMid?.y).toBeCloseTo(0);

            // 3. Ray near ignored segment (50, 50, 50)
            const rayIgnored = new THREE.Ray(new THREE.Vector3(50.05, 50.05, 2), new THREE.Vector3(0, 0, -1));
            const snapIgnored = findClosestSnappedVertex(rayIgnored, [lineSegs], 0.5);
            expect(snapIgnored).toBeNull();
        });
    });
});
