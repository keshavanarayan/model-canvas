import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { isMeshClosed, calculateMeshMetrics } from '../../src/shared/GeometryMetrics';

describe('GeometryMetrics', () => {
    it('accurately identifies a closed watertight box mesh', () => {
        const boxGeo = new THREE.BoxGeometry(2, 3, 4);
        const mesh = new THREE.Mesh(boxGeo, new THREE.MeshBasicMaterial());

        const isClosed = isMeshClosed(mesh);
        expect(isClosed).toBe(true);

        const metrics = calculateMeshMetrics(mesh);
        expect(metrics.isClosed).toBe(true);
        // Box surface area: 2*(2*3 + 3*4 + 4*2) = 2*(6 + 12 + 8) = 52
        expect(metrics.area).toBeCloseTo(52, 1);
        // Box volume: 2 * 3 * 4 = 24
        expect(metrics.volume).toBeCloseTo(24, 1);
    });

    it('identifies an open plane mesh as non-watertight and returns volume 0', () => {
        const planeGeo = new THREE.PlaneGeometry(5, 5);
        const mesh = new THREE.Mesh(planeGeo, new THREE.MeshBasicMaterial());

        const isClosed = isMeshClosed(mesh);
        expect(isClosed).toBe(false);

        const metrics = calculateMeshMetrics(mesh);
        expect(metrics.isClosed).toBe(false);
        expect(metrics.volume).toBe(0);
        expect(metrics.area).toBeCloseTo(25, 1);
    });

    it('accounts for world scaling of mesh', () => {
        const boxGeo = new THREE.BoxGeometry(1, 1, 1);
        const mesh = new THREE.Mesh(boxGeo, new THREE.MeshBasicMaterial());
        mesh.scale.set(2, 2, 2);
        mesh.updateMatrixWorld(true);

        const metrics = calculateMeshMetrics(mesh);
        expect(metrics.isClosed).toBe(true);
        // Scaled area: 6 * (2*2) = 24
        expect(metrics.area).toBeCloseTo(24, 1);
        // Scaled volume: 1 * (2*2*2) = 8
        expect(metrics.volume).toBeCloseTo(8, 1);
    });
});
