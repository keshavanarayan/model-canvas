import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { ClashDetectionService } from '../../../src/features/clash/ClashDetectionService';

describe('ClashDetectionService - Geometric Collision Engine', () => {
    describe('getBoxDistance', () => {
        it('returns 0 for intersecting or touching bounding boxes', () => {
            const boxA = new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(2, 2, 2));
            const boxB = new THREE.Box3(new THREE.Vector3(1, 1, 1), new THREE.Vector3(3, 3, 3));
            expect(ClashDetectionService.getBoxDistance(boxA, boxB)).toBe(0);
        });

        it('returns exact Euclidean separation distance along one axis', () => {
            const boxA = new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 1, 1));
            const boxB = new THREE.Box3(new THREE.Vector3(4, 0, 0), new THREE.Vector3(5, 1, 1));
            // Separation: 4 - 1 = 3m
            expect(ClashDetectionService.getBoxDistance(boxA, boxB)).toBeCloseTo(3.0);
        });

        it('returns exact Euclidean diagonal separation distance', () => {
            const boxA = new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 1, 1));
            const boxB = new THREE.Box3(new THREE.Vector3(4, 5, 1), new THREE.Vector3(6, 6, 2));
            // dx = 4 - 1 = 3, dy = 5 - 1 = 4, dz = 0 -> distance = 5m
            expect(ClashDetectionService.getBoxDistance(boxA, boxB)).toBeCloseTo(5.0);
        });
    });

    describe('getMeshNativeInfo', () => {
        it('extracts IFC metadata when present on mesh', () => {
            const mesh = new THREE.Mesh();
            mesh.name = 'IfcBeam_Floor3';
            mesh.userData = {
                ifcType: 'IfcBeam',
                globalId: '0Abc123Def456',
                expressId: 4210
            };

            const info = ClashDetectionService.getMeshNativeInfo(mesh, 'S-BEAM');
            expect(info.layer).toBe('S-BEAM');
            expect(info.type).toBe('IfcBeam');
            expect(info.nativeId).toBe('4210');
            expect(info.name).toBe('IfcBeam_Floor3');
        });

        it('extracts Rhino attributes when present on mesh', () => {
            const mesh = new THREE.Mesh();
            mesh.userData = {
                attributes: {
                    id: 'rhino-uuid-789',
                    name: 'Parapet Cap 02',
                    objectType: 'Extrusion'
                }
            };

            const info = ClashDetectionService.getMeshNativeInfo(mesh, 'A-ROOF');
            expect(info.layer).toBe('A-ROOF');
            expect(info.type).toBe('Extrusion');
            expect(info.nativeId).toBe('rhino-uuid-789');
            expect(info.name).toBe('Parapet Cap 02');
        });
    });

    describe('getMeshModelRoot', () => {
        it('resolves top-level model group in federated scene', () => {
            const sceneRoot = new THREE.Scene();
            const federatedModel = new THREE.Group();
            federatedModel.name = 'Structural.ifc';
            sceneRoot.add(federatedModel);

            const storeyGroup = new THREE.Group();
            storeyGroup.name = 'Storey 1';
            federatedModel.add(storeyGroup);

            const mesh = new THREE.Mesh();
            storeyGroup.add(mesh);

            const foundRoot = ClashDetectionService.getMeshModelRoot(mesh, sceneRoot);
            expect(foundRoot).toBe(federatedModel);
        });
    });

    describe('detectClashes (3D geometry, transforms, tolerances, and filtering)', () => {
        function makeWorld(root: THREE.Object3D, items: THREE.Object3D[]) {
            return {
                scene: { three: root },
                meshes: new Set(items),
            };
        }

        it('detects collision on rotated/translated meshes and places clashPoint in world space', () => {
            const scene = new THREE.Scene();
            const modelRoot = new THREE.Group();
            // Simulate Revit/IFC Y-up -> Z-up +90 deg X rotation and offset
            modelRoot.rotation.x = Math.PI / 2;
            modelRoot.position.set(10, 20, 0);
            scene.add(modelRoot);

            const geomA = new THREE.BoxGeometry(2, 2, 2);
            const meshA = new THREE.Mesh(geomA, new THREE.MeshBasicMaterial());
            meshA.position.set(0, 0, 0);
            meshA.userData = { layer: 'Ceilings', expressId: 101 };
            modelRoot.add(meshA);

            const geomB = new THREE.BoxGeometry(1, 4, 1);
            const meshB = new THREE.Mesh(geomB, new THREE.MeshBasicMaterial());
            meshB.position.set(0.2, 0, 0);
            meshB.userData = { layer: 'Columns', expressId: 202 };
            modelRoot.add(meshB);

            scene.updateMatrixWorld(true);
            const world = makeWorld(scene, [meshA, meshB]);

            const clashes = ClashDetectionService.detectClashes(world, {});
            expect(clashes.length).toBe(1);

            const c = clashes[0];
            // World box of A: x=[9,11], y=[19,21], z=[-1,1]; B: x=[10,11], y=[18,22], z=[-0.5,0.5]
            expect(c.clashPoint[0]).toBeGreaterThanOrEqual(9.99);
            expect(c.clashPoint[0]).toBeLessThanOrEqual(11.01);
            expect(c.clashPoint[1]).toBeGreaterThanOrEqual(18.99);
            expect(c.clashPoint[1]).toBeLessThanOrEqual(21.01);
            expect(c.clashPoint[2]).toBeGreaterThanOrEqual(-1.01);
            expect(c.clashPoint[2]).toBeLessThanOrEqual(1.01);
        });

        it('ignores 2D lines, model lines, grid lines, and hidden meshes', () => {
            const scene = new THREE.Scene();
            const meshA = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial());
            meshA.userData = { layerName: 'Walls' };

            const hiddenMesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial());
            hiddenMesh.visible = false;
            hiddenMesh.userData = { layerName: 'Doors' };

            const lineGeom = new THREE.BufferGeometry().setFromPoints([
                new THREE.Vector3(-5, 0, 0),
                new THREE.Vector3(5, 0, 0),
                new THREE.Vector3(0, 5, 0),
            ]);
            const modelLine = new THREE.LineSegments(lineGeom, new THREE.LineBasicMaterial());
            modelLine.userData = { isModelLine: true, layerName: 'Model lines' };

            const gridLine = new THREE.Line(lineGeom, new THREE.LineBasicMaterial());
            gridLine.userData = { isGridLine: true, layerName: 'Grids' };

            scene.add(meshA, hiddenMesh, modelLine, gridLine);
            scene.updateMatrixWorld(true);

            const world = makeWorld(scene, [meshA, hiddenMesh, modelLine, gridLine]);
            const clashes = ClashDetectionService.detectClashes(world, {});
            expect(clashes.length).toBe(0);
        });

        it('respects positive clearance tolerance and betweenModelsOnly filter', () => {
            const scene = new THREE.Scene();
            const model1 = new THREE.Group();
            model1.name = 'Arch.rvt';
            const model2 = new THREE.Group();
            model2.name = 'Struct.ifc';
            scene.add(model1, model2);

            const m1 = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
            m1.position.set(0, 0, 0);
            m1.userData = { category: 'Walls' };
            model1.add(m1);

            const m1Sibling = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
            m1Sibling.position.set(0.2, 0, 0);
            m1Sibling.userData = { category: 'Floors' };
            model1.add(m1Sibling);

            // Separated by 0.2m from m1Sibling (x=0.7 to x=0.9) and 0.4m from m1
            const m2 = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
            m2.position.set(1.4, 0, 0);
            m2.userData = { category: 'Columns' };
            model2.add(m2);

            scene.updateMatrixWorld(true);
            const world = makeWorld(scene, [m1, m1Sibling, m2]);

            // Zero tolerance + betweenModelsOnly => 0 clashes (m1 & m1Sibling are in same model)
            expect(ClashDetectionService.detectClashes(world, { betweenModelsOnly: true, tolerance: 0 }).length).toBe(0);

            // Positive tolerance 0.3m + betweenModelsOnly => m1Sibling vs m2 (0.2m gap <= 0.3m)
            const clearanceClashes = ClashDetectionService.detectClashes(world, { betweenModelsOnly: true, tolerance: 0.3 });
            expect(clearanceClashes.length).toBe(1);
            expect(clearanceClashes[0].distance).toBeCloseTo(0.2, 2);
            // Midpoint of m1Sibling (max x = 0.7) and m2 (min x = 0.9) is x = 0.8
            expect(clearanceClashes[0].clashPoint[0]).toBeCloseTo(0.8, 2);
        });

        it('places clashPoint at actual overlap rather than large triangle centroid for coplanar/edge touches', () => {
            const scene = new THREE.Scene();
            // Large horizontal slab spanning x=[0, 20], y=[0, 20], z=0 (centroid at (10, 10, 0))
            const slabGeom = new THREE.BufferGeometry();
            slabGeom.setAttribute('position', new THREE.Float32BufferAttribute([
                0, 0, 0,
                20, 0, 0,
                0, 20, 0,
            ], 3));
            const slab = new THREE.Mesh(slabGeom, new THREE.MeshBasicMaterial());
            slab.userData = { layer: 'Floors' };

            // Small column touching slab near (1, 1, 0) — far from slab centroid (10, 10, 0)
            const col = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.4, 2), new THREE.MeshBasicMaterial());
            col.position.set(1, 1, 0);
            col.userData = { layer: 'Columns' };

            scene.add(slab, col);
            scene.updateMatrixWorld(true);
            const world = makeWorld(scene, [slab, col]);

            const clashes = ClashDetectionService.detectClashes(world, {});
            expect(clashes.length).toBe(1);
            expect(clashes[0].clashPoint[0]).toBeLessThan(2);
            expect(clashes[0].clashPoint[1]).toBeLessThan(2);
        });

        it('respects scaled parent transforms when computing positive clearance tolerance', () => {
            const scene = new THREE.Scene();
            const scaledGroup = new THREE.Group();
            // Simulate mm->m or ft->m scale on parent
            scaledGroup.scale.set(0.5, 0.5, 0.5);
            scene.add(scaledGroup);

            // Local 2x2x2 box => world 1x1x1 centered at (0,0,0), x in [-0.5, 0.5]
            const m1 = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial());
            m1.userData = { layer: 'Walls' };
            scaledGroup.add(m1);

            // World 1x1x1 box centered at (1.2, 0, 0), x in [0.7, 1.7] => 0.2m world gap
            const m2 = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
            m2.position.set(1.2, 0, 0);
            m2.userData = { layer: 'Pipes' };
            scene.add(m2);

            scene.updateMatrixWorld(true);
            const world = makeWorld(scene, [m1, m2]);

            const clashes = ClashDetectionService.detectClashes(world, { tolerance: 0.3 });
            expect(clashes.length).toBe(1);
            expect(clashes[0].distance).toBeCloseTo(0.2, 2);
            expect(clashes[0].clashPoint[0]).toBeCloseTo(0.6, 2);
        });

        it('emits one clash per distinct spatial cluster when merged meshes collide at separated locations', () => {
            const scene = new THREE.Scene();
            // Long slab spanning x=[-2, 12]
            const slab = new THREE.Mesh(new THREE.BoxGeometry(14, 2, 0.2), new THREE.MeshBasicMaterial());
            slab.position.set(5, 0, 0);
            slab.userData = { layer: 'Ceilings' };

            // Single merged mesh containing two separated columns at x=0 and x=10 (10m apart)
            const col1 = new THREE.BoxGeometry(0.5, 0.5, 3);
            col1.translate(0, 0, 0);
            const col2 = new THREE.BoxGeometry(0.5, 0.5, 3);
            col2.translate(10, 0, 0);

            const pos1 = col1.attributes.position.array as Float32Array;
            const pos2 = col2.attributes.position.array as Float32Array;
            const mergedPos = new Float32Array(pos1.length + pos2.length);
            mergedPos.set(pos1, 0);
            mergedPos.set(pos2, pos1.length);

            const idx1 = col1.index!.array;
            const idx2 = col2.index!.array;
            const vOffset = col1.attributes.position.count;
            const mergedIdx = new Uint32Array(idx1.length + idx2.length);
            mergedIdx.set(idx1, 0);
            for (let k = 0; k < idx2.length; k++) mergedIdx[idx1.length + k] = idx2[k] + vOffset;

            const mergedColGeom = new THREE.BufferGeometry();
            mergedColGeom.setAttribute('position', new THREE.BufferAttribute(mergedPos, 3));
            mergedColGeom.setIndex(new THREE.BufferAttribute(mergedIdx, 1));

            const columns = new THREE.Mesh(mergedColGeom, new THREE.MeshBasicMaterial());
            columns.userData = { layer: 'Columns' };

            scene.add(slab, columns);
            scene.updateMatrixWorld(true);
            const world = makeWorld(scene, [slab, columns]);

            const clashes = ClashDetectionService.detectClashes(world, {});
            expect(clashes.length).toBe(2);
            const xs = clashes.map((c) => c.clashPoint[0]).sort((a, b) => a - b);
            expect(xs[0]).toBeCloseTo(0, 0);
            expect(xs[1]).toBeCloseTo(10, 0);
        });
    });
});
