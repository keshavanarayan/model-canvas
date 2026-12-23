import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { MeasurementManager } from '../../../src/features/measurement/MeasurementManager';

describe('MeasurementManager Suite & Multi-Mode Engine', () => {
    let mgr: MeasurementManager;

    beforeEach(() => {
        mgr = new MeasurementManager();
    });

    it('formats measurement HTML with direct 3D distance and delta XY / delta Z', () => {
        const start = new THREE.Vector3(0, 0, 0);
        const end = new THREE.Vector3(3, 4, 12); // dx=3, dy=4, dPlan=5, dz=12, dist=13

        const html = (mgr as any).formatMeasurementHtml(start, end);

        expect(html).toContain('tp-measurement-main');
        expect(html).toContain('tp-measurement-deltas');
        expect(html).toContain('ΔXY');
        expect(html).toContain('ΔZ');
    });

    it('formats angle HTML with degrees and radian deltas', () => {
        const html = (mgr as any).formatAngleHtml(90.0, false);
        expect(html).toContain('90.0°');
        expect(html).toContain('∠');
        expect(html).toContain('rad');
    });

    it('formats elevation HTML with EL prefix and world coordinates', () => {
        const pt = new THREE.Vector3(10, 20, 5.5);
        const html = (mgr as any).formatElevationHtml(5.5, pt, false);
        expect(html).toContain('EL');
        expect(html).toContain('5.5');
        expect(html).toContain('X:');
        expect(html).toContain('Y:');
    });

    it('formats area HTML with plan area and perimeter', () => {
        const html = (mgr as any).formatAreaHtml(100.0, 100.0, 40.0, false);
        expect(html).toContain('tp-area-icon');
        expect(html).toContain('P:');
    });

    it('formats volume HTML with base footprint and height', () => {
        const html = (mgr as any).formatVolumeHtml(300.0, 100.0, 3.0, false);
        expect(html).toContain('tp-volume-icon');
        expect(html).toContain('A:');
        expect(html).toContain('H:');
    });

    it('creates accurate 3D extruded prism geometry for volume computation', () => {
        const base = [
            new THREE.Vector3(0, 0, 0),
            new THREE.Vector3(10, 0, 0),
            new THREE.Vector3(10, 10, 0),
            new THREE.Vector3(0, 10, 0)
        ];
        const height = 5.0;

        const geo = MeasurementManager.createExtrudedPrismGeometry(base, height);
        expect(geo).not.toBeNull();
        expect(geo?.getAttribute('position').count).toBe(8); // 4 bottom + 4 top

        const wireGeo = MeasurementManager.createExtrudedWireframeGeometry(base, height);
        expect(wireGeo.getAttribute('position').count).toBeGreaterThan(0);
    });

    it('generates accurate 3D arc points for angle measurement', () => {
        const apex = new THREE.Vector3(0, 0, 0);
        const p1 = new THREE.Vector3(5, 0, 0);
        const p2 = new THREE.Vector3(0, 5, 0);

        const { arcPoints, labelPos } = MeasurementManager.generateArcPoints(apex, p1, p2);
        expect(arcPoints.length).toBe(25); // 24 segments + 1
        expect(labelPos).toBeDefined();
    });
});
