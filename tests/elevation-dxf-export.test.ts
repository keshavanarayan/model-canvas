import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
    clipSegmentAgainstPlanes,
    project3DSegmentTo2D,
    isBoxClippedByPlanes,
    isGizmoOrHelperObject,
    type ElevationExportSnapshot
} from '../src/features/clipping/ElevationEdgesManager';
import {
    generateDxfFromCuts,
    type PlaneCutData,
    type Projected2DSegment
} from '../src/features/clipping/ClippedEdgesExporter';
import { SectionBoxController } from '../src/features/clipping/SectionBoxController';

describe('DXF Elevation and Section Cut Export', () => {
    it('correctly clips 3D line segments against a collection of cutting planes', () => {
        // Plane cutting off Z > 10 (normal = (0, 0, -1), constant = 10)
        // distanceToPoint(P) = -P.z + 10. For Z <= 10 -> distance >= 0 (visible)
        const planeZ = new THREE.Plane(new THREE.Vector3(0, 0, -1), 10);
        const planes = [planeZ];

        // 1. Completely visible segment (Z = 5 to Z = 8)
        const seg1A = new THREE.Vector3(0, 0, 5);
        const seg1B = new THREE.Vector3(0, 0, 8);
        const res1 = clipSegmentAgainstPlanes(seg1A, seg1B, planes);
        expect(res1).not.toBeNull();
        expect(res1!.start.z).toBeCloseTo(5, 3);
        expect(res1!.end.z).toBeCloseTo(8, 3);

        // 2. Completely clipped segment (Z = 12 to Z = 15)
        const seg2A = new THREE.Vector3(0, 0, 12);
        const seg2B = new THREE.Vector3(0, 0, 15);
        const res2 = clipSegmentAgainstPlanes(seg2A, seg2B, planes);
        expect(res2).toBeNull();

        // 3. Segment crossing the cut plane (Z = 8 to Z = 14)
        const seg3A = new THREE.Vector3(0, 0, 8);
        const seg3B = new THREE.Vector3(0, 0, 14);
        const res3 = clipSegmentAgainstPlanes(seg3A, seg3B, planes);
        expect(res3).not.toBeNull();
        expect(res3!.start.z).toBeCloseTo(8, 3);
        expect(res3!.end.z).toBeCloseTo(10, 3); // Clamped exactly to cut plane Z = 10

        // 4. Micro-edge shorter than 20mm (e.g. 10mm segment from Z = 5.00 to Z = 5.01)
        const microA = new THREE.Vector3(0, 0, 5.00);
        const microB = new THREE.Vector3(0, 0, 5.01);
        const resMicro = clipSegmentAgainstPlanes(microA, microB, planes);
        expect(resMicro).toBeNull(); // Discarded as sub-20mm noise
    });

    it('performs fast broadphase AABB culling against cutting planes', () => {
        // Plane cuts off Z > 10 (keeps Z <= 10)
        const planeZ = new THREE.Plane(new THREE.Vector3(0, 0, -1), 10);
        const planes = [planeZ];

        // Box entirely on clipped side (Z = 12 to 15)
        const clippedBox = new THREE.Box3(new THREE.Vector3(-5, -5, 12), new THREE.Vector3(5, 5, 15));
        expect(isBoxClippedByPlanes(clippedBox, planes)).toBe(true);

        // Box intersecting plane (Z = 8 to 12)
        const intersectingBox = new THREE.Box3(new THREE.Vector3(-5, -5, 8), new THREE.Vector3(5, 5, 12));
        expect(isBoxClippedByPlanes(intersectingBox, planes)).toBe(false);

        // Box entirely on visible side (Z = 2 to 6)
        const visibleBox = new THREE.Box3(new THREE.Vector3(-5, -5, 2), new THREE.Vector3(5, 5, 6));
        expect(isBoxClippedByPlanes(visibleBox, planes)).toBe(false);
    });

    it('projects 3D segments accurately into 2D coordinates', () => {
        const snapshot: ElevationExportSnapshot = {
            cutPlane: new THREE.Plane(new THREE.Vector3(0, 0, -1), 10),
            uAxis: new THREE.Vector3(1, 0, 0),
            vAxis: new THREE.Vector3(0, 1, 0),
            origin: new THREE.Vector3(0, 0, 10),
            viewDir: new THREE.Vector3(0, 0, -1),
            activePlanes: []
        };

        const p0 = new THREE.Vector3(5, 12, 10);
        const p1 = new THREE.Vector3(15, 22, 10);

        const proj = project3DSegmentTo2D(p0, p1, snapshot);
        expect(proj.u0).toBeCloseTo(5, 3);
        expect(proj.v0).toBeCloseTo(12, 3);
        expect(proj.u1).toBeCloseTo(15, 3);
        expect(proj.v1).toBeCloseTo(22, 3);
    });

    it('generates DXF with both SECTION_CUT and ELEVATION layers', () => {
        const cutPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
        const cuts: PlaneCutData[] = [
            {
                plane: cutPlane,
                segments: [0, 0, 0, 10, 0, 0] // 1 cut line segment
            }
        ];

        const elevationSegments: Projected2DSegment[] = [
            { u0: 0, v0: 5, u1: 10, v1: 5 }, // 1 elevation line segment
            { u0: 2, v0: 2, u1: 8, v1: 2 }
        ];

        const dxf = generateDxfFromCuts(cuts, elevationSegments, 4);

        // Verify DXF version and units
        expect(dxf).toContain('AC1015');
        expect(dxf).toContain('$INSUNITS');

        // Verify both layers defined in TABLES section
        expect(dxf).toContain('SECTION_CUT');
        expect(dxf).toContain('ELEVATION');

        // Verify entities contain both layers
        expect(dxf).toContain('8\nSECTION_CUT');
        expect(dxf).toContain('8\nELEVATION');

        // Verify cut lineweight (0.50mm) and elevation lineweight (0.18mm)
        expect(dxf).toContain('370\n50');
        expect(dxf).toContain('370\n18');

        // Verify EOF ending
        expect(dxf).toContain('ENDSEC');
        expect(dxf).toContain('EOF');
    });

    it('generates DXF with parent layer names, heavy line weights, and solid hatches', () => {
        const cutPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
        const cuts: PlaneCutData[] = [
            {
                plane: cutPlane,
                segments: [],
                layerSegments: {
                    'Walls': [0, 0, 0, 10, 0, 0],
                    'Columns': [10, 0, 0, 10, 10, 0]
                },
                layerHatches: {
                    'Walls': [0, 0, 0, 10, 0, 0, 0, 10, 0] // 1 triangle
                }
            }
        ];

        const elevationSegments: Projected2DSegment[] = [
            { u0: 0, v0: 5, u1: 10, v1: 5, layer: 'Walls' },
            { u0: 2, v0: 2, u1: 8, v1: 2, layer: 'Windows' }
        ];

        const dxf = generateDxfFromCuts(cuts, elevationSegments, 4);

        // Verify parent layer names defined in TABLES section
        expect(dxf).toContain('2\nCUT_Walls');
        expect(dxf).toContain('2\nCUT_Columns');
        expect(dxf).toContain('2\nELEV_Walls');
        expect(dxf).toContain('2\nELEV_Windows');
        expect(dxf).toContain('2\nHATCH_Walls');

        // Verify lineweights: cut = 0.50mm (370\n50), elevation = 0.18mm (370\n18), hatch = 0.13mm (370\n13)
        expect(dxf).toContain('370\n50');
        expect(dxf).toContain('370\n18');
        expect(dxf).toContain('370\n13');

        // Verify entity layers
        expect(dxf).toContain('8\nCUT_Walls');
        expect(dxf).toContain('8\nCUT_Columns');
        expect(dxf).toContain('8\nELEV_Walls');
        expect(dxf).toContain('8\nELEV_Windows');

        // Verify SOLID hatch entity
        expect(dxf).toContain('0\nSOLID');
        expect(dxf).toContain('8\nHATCH_Walls');
    });

    it('keeps section box editable and responsive during export', () => {
        const dummyWorld = {
            scene: { three: new THREE.Scene() },
            camera: {
                three: new THREE.PerspectiveCamera(),
                mode: { id: 'Perspective' },
                projection: {
                    current: 'Perspective',
                    set: async () => {}
                },
                controls: {
                    setLookAt: () => {},
                    updateCameraUp: () => {},
                    getPosition: (v: THREE.Vector3) => v.set(10, 20, 30),
                    getTarget: (v: THREE.Vector3) => v.set(0, 0, 0)
                },
                setProjection: () => {}
            }
        };

        const container = document.createElement('div');
        const dummyClippedManager: any = {
            getLastPlaneSegments: () => [],
            updatePlanes: () => {},
            clear: () => {},
            warmRemainingMeshes: () => {}
        };

        const controller = new SectionBoxController(dummyWorld, container, dummyClippedManager);
        controller.setActive(true);

        // Call setExporting(true) to simulate background export run
        controller.setExporting(true);
        expect(controller.isExporting).toBe(true);
        expect(controller.boxGroup.visible).toBe(true);

        // Section box remains editable and allows resets and changes
        controller.boxBounds.min.set(-5, -5, -5);
        controller.reset();
        expect(controller.boxBounds.min.x).toBe(controller.modelBounds.min.x);

        controller.setExporting(false);
        expect(controller.isExporting).toBe(false);
    });

    it('rejects all section box rotation rings and face arrow gizmos from DXF export', () => {
        const dummyWorld = {
            scene: { three: new THREE.Scene() },
            camera: {
                three: new THREE.PerspectiveCamera(),
                mode: { id: 'Perspective' },
                projection: { current: 'Perspective', set: async () => {} },
                controls: { setLookAt: () => {}, updateCameraUp: () => {} }
            }
        };
        const container = document.createElement('div');
        const dummyClippedManager: any = {
            getLastPlaneSegments: () => [],
            updatePlanes: () => {},
            clear: () => {}
        };
        const controller = new SectionBoxController(dummyWorld, container, dummyClippedManager);

        // Verify section box group and every child mesh (rings, arrows, wireframe) is identified as non-model
        expect(isGizmoOrHelperObject(controller.boxGroup)).toBe(true);

        let checkedMeshCount = 0;
        controller.boxGroup.traverse((child) => {
            if (child instanceof THREE.Mesh) {
                expect(isGizmoOrHelperObject(child)).toBe(true);
                checkedMeshCount++;
            }
        });

        // Ensure rotation rings (3 visible + 3 hit) and 6 face gizmos (stem, cone, disc) were tested and rejected
        expect(checkedMeshCount).toBeGreaterThan(10);

        // Verify normal architectural mesh is NOT rejected
        const wallMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
        wallMesh.name = 'IfcWall_123';
        expect(isGizmoOrHelperObject(wallMesh)).toBe(false);
    });
});
