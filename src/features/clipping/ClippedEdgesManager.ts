import * as THREE from 'three';
import { MeshBVH, CENTER } from 'three-mesh-bvh';
import { processArrayInChunks } from '../../shared/Utilities';
import { getMeshLayerName, type PlaneCutData } from './ClippedEdgesExporter';
import { isGizmoOrHelperObject } from './ElevationEdgesManager';

/**
 * ClippedEdgesManager
 * Generates real-time cut edges and solid black hatch fills for clipping planes using three-mesh-bvh.
 * Works across Rhino (.3dm), SketchUp (.skp), and IFC (.ifc) models.
 */
export class ClippedEdgesManager {
    private world: any;
    private scene: THREE.Scene;

    // Edge lines
    private lineSegments: THREE.LineSegments;
    private positions: Float32Array;
    private posAttribute: THREE.BufferAttribute;
    private lineGeometry: THREE.BufferGeometry;
    private lineMaterial: THREE.LineBasicMaterial;

    // Solid hatch fills
    private fillMesh: THREE.Mesh;
    private fillPositions: Float32Array;
    private fillPosAttribute: THREE.BufferAttribute;
    private fillGeometry: THREE.BufferGeometry;
    private fillMaterial: THREE.MeshBasicMaterial;

    private isScheduled = false;
    private activePlanes: THREE.Plane[] = [];
    private lastPlaneSegments: PlaneCutData[] = [];

    // Reusable math temporaries to avoid GC allocations during 60fps updates
    private tempLine = new THREE.Line3();
    private tempPoint = new THREE.Vector3();
    private invMatrix = new THREE.Matrix4();
    private localPlane = new THREE.Plane();
    private worldBox = new THREE.Box3();

    constructor(world: any) {
        this.world = world;
        this.scene = world.scene?.three || world.scene || world;

        // ── 1. Cut Outline Lines Setup ──
        // Pre-allocate buffer for 10,000 line segments (60,000 float values)
        const initialLineCapacity = 60000;
        this.positions = new Float32Array(initialLineCapacity);
        this.posAttribute = new THREE.BufferAttribute(this.positions, 3);
        this.posAttribute.setUsage(THREE.DynamicDrawUsage);

        this.lineGeometry = new THREE.BufferGeometry();
        this.lineGeometry.setAttribute('position', this.posAttribute);
        this.lineGeometry.setDrawRange(0, 0);

        // Prevue theme styling: solid black cut edge with anti-z-fighting offset. Strictly no blue.
        this.lineMaterial = new THREE.LineBasicMaterial({
            color: 0x000000,
            linewidth: 2,
            depthTest: true,
            depthWrite: false,
            polygonOffset: true,
            polygonOffsetFactor: -1,
            polygonOffsetUnits: -1
        });

        this.lineSegments = new THREE.LineSegments(this.lineGeometry, this.lineMaterial);
        this.lineSegments.frustumCulled = false;
        this.lineSegments.renderOrder = 999;
        this.lineSegments.name = 'BVH_ClippedEdges';
        this.lineSegments.visible = false;
        this.scene.add(this.lineSegments);

        // ── 2. Solid Hatch Fill Setup ──
        // Pre-allocate buffer for 10,000 fill triangles (90,000 float values)
        const initialFillCapacity = 90000;
        this.fillPositions = new Float32Array(initialFillCapacity);
        this.fillPosAttribute = new THREE.BufferAttribute(this.fillPositions, 3);
        this.fillPosAttribute.setUsage(THREE.DynamicDrawUsage);

        this.fillGeometry = new THREE.BufferGeometry();
        this.fillGeometry.setAttribute('position', this.fillPosAttribute);
        this.fillGeometry.setDrawRange(0, 0);

        // Solid black hatch fill: double-sided, offset slightly behind outline lines to prevent z-fighting
        this.fillMaterial = new THREE.MeshBasicMaterial({
            color: 0x111113, // Solid dark black hatch fill
            side: THREE.DoubleSide,
            depthTest: true,
            depthWrite: true,
            polygonOffset: true,
            polygonOffsetFactor: 1,
            polygonOffsetUnits: 1
        });

        this.fillMesh = new THREE.Mesh(this.fillGeometry, this.fillMaterial);
        this.fillMesh.frustumCulled = false;
        this.fillMesh.renderOrder = 998;
        this.fillMesh.name = 'BVH_ClippedFills';
        this.fillMesh.visible = false;
        this.scene.add(this.fillMesh);
    }

    /**
     * Checks if any candidate mesh that intersects active planes is missing a pre-computed BVH.
     */
    public hasPendingBVH(planes?: THREE.Plane[]): boolean {
        const testPlanes = planes || this.activePlanes;
        if (!testPlanes || testPlanes.length === 0) return false;

        const meshes = this.getCandidateMeshes();
        for (const mesh of meshes) {
            const geo = mesh.geometry as THREE.BufferGeometry & { boundsTree?: MeshBVH };
            if (geo.boundsTree) continue;

            if (!geo.boundingBox) geo.computeBoundingBox();
            if (!geo.boundingBox) continue;

            mesh.updateMatrixWorld(true);
            this.worldBox.copy(geo.boundingBox).applyMatrix4(mesh.matrixWorld);

            for (const plane of testPlanes) {
                if (plane.intersectsBox(this.worldBox)) {
                    return true;
                }
            }
        }
        return false;
    }

    /**
     * Ensures all qualifying meshes in the scene have a pre-computed MeshBVH.
     * Uses CENTER strategy and leaf size 15 for optimal construction speed.
     */
    public ensureBVHForMesh(mesh: THREE.Mesh): MeshBVH | null {
        if (!mesh.geometry || !(mesh.geometry instanceof THREE.BufferGeometry)) {
            return null;
        }

        const geo = mesh.geometry as THREE.BufferGeometry & { boundsTree?: MeshBVH };
        if (!geo.boundsTree) {
            try {
                // Compute BVH tree with CENTER split strategy for 10x faster build times
                geo.boundsTree = new MeshBVH(geo, {
                    strategy: CENTER,
                    targetLeafSize: 15,
                    indirect: true,
                    verbose: false
                });
            } catch (err) {
                console.warn('[ClippedEdgesManager] Failed to create BVH for mesh:', mesh.name || mesh.id, err);
                return null;
            }
        }

        return geo.boundsTree;
    }

    /**
     * Pre-warms BVH trees for all remaining scene meshes in the background during idle time.
     * Uses an 8ms per-frame budget to prevent any UI frame drops or lag.
     */
    public warmRemainingMeshes(): void {
        const meshes = this.getCandidateMeshes().filter(
            (m) => !(m.geometry as any)?.boundsTree
        );
        if (meshes.length === 0) return;

        processArrayInChunks(meshes, (mesh) => {
            this.ensureBVHForMesh(mesh);
        });
    }

    /**
     * Retrieves all candidate meshes in the scene.
     */
    private getCandidateMeshes(): THREE.Mesh[] {
        if (this.world?.meshes && this.world.meshes.size > 0) {
            const meshes: THREE.Mesh[] = [];
            this.world.meshes.forEach((m: THREE.Mesh) => {
                if (this.isCandidateMesh(m)) {
                    meshes.push(m);
                }
            });
            if (meshes.length > 0) return meshes;
        }

        const meshes: THREE.Mesh[] = [];
        this.scene.traverse((child) => {
            if (this.isCandidateMesh(child)) {
                meshes.push(child as THREE.Mesh);
            }
        });
        return meshes;
    }

    /**
     * Updates active clipping planes and schedules an edge and fill generation pass.
     */
    public updatePlanes(planes: THREE.Plane[]): void {
        this.activePlanes = planes.map((p) => p.clone());

        if (this.activePlanes.length === 0) {
            this.clear();
            return;
        }

        this.scheduleUpdate();
    }

    /**
     * Clears all clipped edge lines and solid hatch fills from the view.
     */
    public clear(): void {
        this.activePlanes = [];
        this.lastPlaneSegments = [];

        this.lineGeometry.setDrawRange(0, 0);
        this.posAttribute.needsUpdate = true;
        this.lineSegments.visible = false;

        this.fillGeometry.setDrawRange(0, 0);
        this.fillPosAttribute.needsUpdate = true;
        this.fillMesh.visible = false;
    }

    /**
     * Schedules a compute pass aligned with requestAnimationFrame.
     */
    public scheduleUpdate(): void {
        if (this.isScheduled) return;
        this.isScheduled = true;

        requestAnimationFrame(() => {
            this.isScheduled = false;
            this.computeEdges();
        });
    }

    /**
     * Computes exact edge lines and solid black hatch fills where planes intersect mesh triangles.
     */
    public computeEdges(): void {
        if (this.activePlanes.length === 0) {
            this.clear();
            return;
        }

        const meshes = this.getCandidateMeshes();
        if (meshes.length === 0) {
            this.clear();
            return;
        }

        let pointIndex = 0;
        let fillPointIndex = 0;

        // Group line segments by plane index for solid hatch triangulation
        const planeSegments: number[][] = this.activePlanes.map(() => []);
        const planeLayerSegments: Map<string, number[]>[] = this.activePlanes.map(() => new Map());
        const planeLayerHatches: Map<string, number[]>[] = this.activePlanes.map(() => new Map());

        const tempV0 = new THREE.Vector3();
        const tempV1 = new THREE.Vector3();

        const addSegment = (
            planeIdx: number,
            x1: number, y1: number, z1: number,
            x2: number, y2: number, z2: number,
            layerName: string = 'Default'
        ) => {
            tempV0.set(x1, y1, z1);
            tempV1.set(x2, y2, z2);

            // Clip segment against all OTHER active section planes
            for (let oIdx = 0; oIdx < this.activePlanes.length; oIdx++) {
                if (oIdx === planeIdx) continue;
                const otherPlane = this.activePlanes[oIdx];
                const d0 = otherPlane.distanceToPoint(tempV0);
                const d1 = otherPlane.distanceToPoint(tempV1);

                const eps = 1e-4;
                if (d0 < -eps && d1 < -eps) {
                    // Both ends are outside otherPlane's visible half-space
                    return;
                }
                if (d0 < -eps && d1 >= -eps) {
                    // v0 is outside, clip towards v1
                    const t = d0 / (d0 - d1);
                    tempV0.lerp(tempV1, t);
                } else if (d1 < -eps && d0 >= -eps) {
                    // v1 is outside, clip towards v0
                    const t = d1 / (d1 - d0);
                    tempV1.lerp(tempV0, t);
                }
            }

            if (tempV0.distanceToSquared(tempV1) < 1e-8) {
                return;
            }

            if (pointIndex + 6 >= this.positions.length) {
                this.expandBuffer();
            }
            this.positions[pointIndex++] = tempV0.x;
            this.positions[pointIndex++] = tempV0.y;
            this.positions[pointIndex++] = tempV0.z;
            this.positions[pointIndex++] = tempV1.x;
            this.positions[pointIndex++] = tempV1.y;
            this.positions[pointIndex++] = tempV1.z;

            // Collect segment coordinates for solid hatch triangulation
            const list = planeSegments[planeIdx];
            if (list) {
                list.push(tempV0.x, tempV0.y, tempV0.z, tempV1.x, tempV1.y, tempV1.z);
            }

            const layerMap = planeLayerSegments[planeIdx];
            if (layerMap) {
                let lList = layerMap.get(layerName);
                if (!lList) {
                    lList = [];
                    layerMap.set(layerName, lList);
                }
                lList.push(tempV0.x, tempV0.y, tempV0.z, tempV1.x, tempV1.y, tempV1.z);
            }
        };

        const writeFillTriangle = (
            x1: number, y1: number, z1: number,
            x2: number, y2: number, z2: number,
            x3: number, y3: number, z3: number
        ) => {
            if (fillPointIndex + 9 >= this.fillPositions.length) {
                this.expandFillBuffer();
            }
            this.fillPositions[fillPointIndex++] = x1;
            this.fillPositions[fillPointIndex++] = y1;
            this.fillPositions[fillPointIndex++] = z1;
            this.fillPositions[fillPointIndex++] = x2;
            this.fillPositions[fillPointIndex++] = y2;
            this.fillPositions[fillPointIndex++] = z2;
            this.fillPositions[fillPointIndex++] = x3;
            this.fillPositions[fillPointIndex++] = y3;
            this.fillPositions[fillPointIndex++] = z3;
        };

        const addFillTriangle = (
            planeIdx: number,
            x1: number, y1: number, z1: number,
            x2: number, y2: number, z2: number,
            x3: number, y3: number, z3: number
        ) => {
            if (this.activePlanes.length > 1) {
                const t0 = new THREE.Vector3(x1, y1, z1);
                const t1 = new THREE.Vector3(x2, y2, z2);
                const t2 = new THREE.Vector3(x3, y3, z3);
                const clippedTriangles = this.clipTriangleAgainstOtherPlanes(planeIdx, t0, t1, t2);

                for (const [v0, v1, v2] of clippedTriangles) {
                    writeFillTriangle(v0.x, v0.y, v0.z, v1.x, v1.y, v1.z, v2.x, v2.y, v2.z);
                }
            } else {
                writeFillTriangle(x1, y1, z1, x2, y2, z2, x3, y3, z3);
            }
        };

        for (const mesh of meshes) {
            const layerName = getMeshLayerName(mesh);
            const geo = mesh.geometry as THREE.BufferGeometry & { boundsTree?: MeshBVH };
            if (!geo.boundingBox) geo.computeBoundingBox();
            if (!geo.boundingBox) continue;

            // Pre-calculate world bounds for fast broad-phase rejection
            mesh.updateMatrixWorld(true);
            this.worldBox.copy(geo.boundingBox).applyMatrix4(mesh.matrixWorld);

            // Fast filter: only process if at least one active plane touches this mesh
            let touchesAnyPlane = false;
            for (const plane of this.activePlanes) {
                if (plane.intersectsBox(this.worldBox)) {
                    touchesAnyPlane = true;
                    break;
                }
            }
            if (!touchesAnyPlane) continue;

            // Lazy on-demand BVH computation only for intersecting meshes
            const bvh = geo.boundsTree || this.ensureBVHForMesh(mesh);
            if (!bvh) continue;

            this.invMatrix.copy(mesh.matrixWorld).invert();

            for (let pIdx = 0; pIdx < this.activePlanes.length; pIdx++) {
                const plane = this.activePlanes[pIdx];

                // Broad-phase: Skip meshes that do not intersect this specific plane
                if (!plane.intersectsBox(this.worldBox)) {
                    continue;
                }

                // Transform plane to local mesh coordinates
                this.localPlane.copy(plane).applyMatrix4(this.invMatrix);

                // Narrow-phase: shapecast through BVH tree
                bvh.shapecast({
                    intersectsBounds: (box) => {
                        return this.localPlane.intersectsBox(box);
                    },
                    intersectsTriangle: (tri) => {
                        let count = 0;
                        let p0x = 0;
                        let p0y = 0;
                        let p0z = 0;

                        // Edge AB
                        this.tempLine.start.copy(tri.a);
                        this.tempLine.end.copy(tri.b);
                        if (this.localPlane.intersectLine(this.tempLine, this.tempPoint)) {
                            this.tempPoint.applyMatrix4(mesh.matrixWorld);
                            p0x = this.tempPoint.x;
                            p0y = this.tempPoint.y;
                            p0z = this.tempPoint.z;
                            count = 1;
                        }

                        // Edge BC
                        this.tempLine.start.copy(tri.b);
                        this.tempLine.end.copy(tri.c);
                        if (this.localPlane.intersectLine(this.tempLine, this.tempPoint)) {
                            this.tempPoint.applyMatrix4(mesh.matrixWorld);
                            if (count === 1) {
                                addSegment(pIdx, p0x, p0y, p0z, this.tempPoint.x, this.tempPoint.y, this.tempPoint.z, layerName);
                                return;
                            }
                            p0x = this.tempPoint.x;
                            p0y = this.tempPoint.y;
                            p0z = this.tempPoint.z;
                            count = 1;
                        }

                        // Edge CA (only needed if count == 1)
                        if (count === 1) {
                            this.tempLine.start.copy(tri.c);
                            this.tempLine.end.copy(tri.a);
                            if (this.localPlane.intersectLine(this.tempLine, this.tempPoint)) {
                                this.tempPoint.applyMatrix4(mesh.matrixWorld);
                                addSegment(pIdx, p0x, p0y, p0z, this.tempPoint.x, this.tempPoint.y, this.tempPoint.z, layerName);
                            }
                        }
                    }
                });
            }
        }

        // ── 1. Update Cut Outline Lines ──
        const totalLineVertices = pointIndex / 3;
        this.lineGeometry.setDrawRange(0, totalLineVertices);
        this.posAttribute.needsUpdate = true;
        this.lineSegments.visible = totalLineVertices > 0;

        // ── 2. Triangulate Closed Loops for Solid Black Hatch Fills ──
        for (let pIdx = 0; pIdx < this.activePlanes.length; pIdx++) {
            const plane = this.activePlanes[pIdx];
            const layerMap = planeLayerSegments[pIdx];

            if (layerMap && layerMap.size > 0) {
                layerMap.forEach((layerSegs, lName) => {
                    if (layerSegs.length >= 18) {
                        this.triangulateSegmentsForPlane(pIdx, plane, layerSegs, (pI, x1, y1, z1, x2, y2, z2, x3, y3, z3) => {
                            addFillTriangle(pI, x1, y1, z1, x2, y2, z2, x3, y3, z3);
                            const hatchMap = planeLayerHatches[pI];
                            if (hatchMap) {
                                let hList = hatchMap.get(lName);
                                if (!hList) {
                                    hList = [];
                                    hatchMap.set(lName, hList);
                                }
                                hList.push(x1, y1, z1, x2, y2, z2, x3, y3, z3);
                            }
                        });
                    }
                });
            } else {
                const segments = planeSegments[pIdx];
                if (segments && segments.length >= 18) {
                    this.triangulateSegmentsForPlane(pIdx, plane, segments, addFillTriangle);
                }
            }
        }

        const totalFillVertices = fillPointIndex / 3;
        this.fillGeometry.setDrawRange(0, totalFillVertices);
        this.fillPosAttribute.needsUpdate = true;
        this.fillMesh.visible = totalFillVertices > 0;

        // Retain latest clipped segments by plane for 2D vector export (DXF / SVG)
        this.lastPlaneSegments = this.activePlanes.map((plane, idx) => {
            const layerSegsRecord: Record<string, number[]> = {};
            planeLayerSegments[idx].forEach((v, k) => {
                layerSegsRecord[k] = v.slice();
            });
            const layerHatchesRecord: Record<string, number[]> = {};
            planeLayerHatches[idx].forEach((v, k) => {
                layerHatchesRecord[k] = v.slice();
            });
            return {
                plane: plane.clone(),
                segments: (planeSegments[idx] || []).slice(),
                layerSegments: layerSegsRecord,
                layerHatches: layerHatchesRecord
            };
        });
    }

    /**
     * Gets the latest computed line segments per cutting plane for 2D vector export.
     */
    public getLastPlaneSegments(): PlaneCutData[] {
        return this.lastPlaneSegments;
    }

    /**
     * Triangulates planar line segment loops into solid fill triangles using Earcut.
     */
    private triangulateSegmentsForPlane(
        planeIdx: number,
        plane: THREE.Plane,
        segments: number[],
        addFillTriangle: (
            planeIdx: number,
            x1: number, y1: number, z1: number,
            x2: number, y2: number, z2: number,
            x3: number, y3: number, z3: number
        ) => void
    ): void {
        if (segments.length < 18) return;

        // 1. Orthonormal 2D coordinate system for cutting plane
        const normal = plane.normal.clone().normalize();
        const u = new THREE.Vector3();
        if (Math.abs(normal.z) < 0.9) {
            u.set(-normal.y, normal.x, 0).normalize();
        } else {
            u.set(0, -normal.z, normal.y).normalize();
        }
        const v = new THREE.Vector3().crossVectors(normal, u).normalize();

        // 2. Robust spatial-hash vertex welding (tolerance = 3mm)
        const tol = 0.003;
        const tolSq = tol * tol;
        const bucketSize = tol * 2;
        const grid = new Map<string, number[]>();
        const vertices: { pt3D: THREE.Vector3; pt2D: THREE.Vector2 }[] = [];

        const getOrCreateVertex = (x: number, y: number, z: number): number => {
            const bx = Math.floor(x / bucketSize);
            const by = Math.floor(y / bucketSize);
            const bz = Math.floor(z / bucketSize);

            // Check 27 neighboring buckets for existing vertex
            for (let dx = -1; dx <= 1; dx++) {
                for (let dy = -1; dy <= 1; dy++) {
                    for (let dz = -1; dz <= 1; dz++) {
                        const key = `${bx + dx},${by + dy},${bz + dz}`;
                        const bucket = grid.get(key);
                        if (!bucket) continue;
                        for (const idx of bucket) {
                            const v3 = vertices[idx].pt3D;
                            const distSq = (v3.x - x) ** 2 + (v3.y - y) ** 2 + (v3.z - z) ** 2;
                            if (distSq <= tolSq) {
                                return idx;
                            }
                        }
                    }
                }
            }

            const newIdx = vertices.length;
            const pt3D = new THREE.Vector3(x, y, z);
            const pt2D = new THREE.Vector2(pt3D.dot(u), pt3D.dot(v));
            vertices.push({ pt3D, pt2D });

            const key = `${bx},${by},${bz}`;
            let b = grid.get(key);
            if (!b) {
                b = [];
                grid.set(key, b);
            }
            b.push(newIdx);
            return newIdx;
        };

        // 3. Build adjacency graph with directed edges
        const adj = new Map<number, number[]>();
        const addAdj = (a: number, b: number) => {
            if (a === b) return;
            let list = adj.get(a);
            if (!list) {
                list = [];
                adj.set(a, list);
            }
            if (!list.includes(b)) list.push(b);
        };

        for (let i = 0; i < segments.length; i += 6) {
            const v1 = getOrCreateVertex(segments[i], segments[i + 1], segments[i + 2]);
            const v2 = getOrCreateVertex(segments[i + 3], segments[i + 4], segments[i + 5]);
            if (v1 !== v2) {
                addAdj(v1, v2);
                addAdj(v2, v1);
            }
        }

        // 4. Planar graph boundary cycle traversal
        const visitedDirectedEdges = new Set<string>();
        const dirEdgeKey = (a: number, b: number) => `${a}->${b}`;

        for (const [startIdx, neighbors] of adj) {
            for (const firstNext of neighbors) {
                const initKey = dirEdgeKey(startIdx, firstNext);
                if (visitedDirectedEdges.has(initKey)) continue;

                const loop: number[] = [startIdx];
                let prev = startIdx;
                let curr = firstNext;
                visitedDirectedEdges.add(initKey);

                while (curr !== startIdx && loop.length < 2000) {
                    loop.push(curr);
                    const currNeighbors = adj.get(curr);
                    if (!currNeighbors || currNeighbors.length === 0) break;

                    const currPt = vertices[curr].pt2D;
                    const prevPt = vertices[prev].pt2D;
                    const inAngle = Math.atan2(currPt.y - prevPt.y, currPt.x - prevPt.x);

                    // Pick neighbor with minimal positive counter-clockwise turn
                    let bestNeighbor: number | null = null;
                    let minTurn = Infinity;

                    for (const n of currNeighbors) {
                        if (n === prev && currNeighbors.length > 1) continue;
                        const nPt = vertices[n].pt2D;
                        const outAngle = Math.atan2(nPt.y - currPt.y, nPt.x - currPt.x);
                        let turn = outAngle - inAngle;
                        while (turn <= 0) turn += 2 * Math.PI;
                        while (turn > 2 * Math.PI) turn -= 2 * Math.PI;

                        if (turn < minTurn) {
                            minTurn = turn;
                            bestNeighbor = n;
                        }
                    }

                    if (bestNeighbor === null) break;
                    const nextKey = dirEdgeKey(curr, bestNeighbor);
                    if (visitedDirectedEdges.has(nextKey)) {
                        break;
                    }
                    visitedDirectedEdges.add(nextKey);
                    prev = curr;
                    curr = bestNeighbor;
                }

                if (curr === startIdx && loop.length >= 3) {
                    // Extract 2D points & simplify collinear points
                    const pts2D: THREE.Vector2[] = [];
                    const loop3D: THREE.Vector3[] = [];

                    for (let li = 0; li < loop.length; li++) {
                        const pt2 = vertices[loop[li]].pt2D;
                        const pt3 = vertices[loop[li]].pt3D;
                        if (pts2D.length > 0 && pts2D[pts2D.length - 1].distanceToSquared(pt2) < 1e-8) {
                            continue;
                        }
                        pts2D.push(pt2);
                        loop3D.push(pt3);
                    }

                    if (pts2D.length >= 3) {
                        const signedArea = THREE.ShapeUtils.area(pts2D);
                        // Triangulate counter-clockwise interior faces (positive area)
                        if (signedArea > 1e-4) {
                            try {
                                const faces = THREE.ShapeUtils.triangulateShape(pts2D, []);
                                for (const face of faces) {
                                    const p0 = loop3D[face[0]];
                                    const p1 = loop3D[face[1]];
                                    const p2 = loop3D[face[2]];
                                    if (p0 && p1 && p2) {
                                        addFillTriangle(planeIdx, p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
                                    }
                                }
                            } catch {
                                // Ignore non-triangulable degenerate loops
                            }
                        }
                    }
                }
            }
        }
    }

    /**
     * Clips a triangle against a single half-space clipping plane.
     */
    private clipTriangleAgainstPlane(
        tri: [THREE.Vector3, THREE.Vector3, THREE.Vector3],
        plane: THREE.Plane
    ): [THREE.Vector3, THREE.Vector3, THREE.Vector3][] {
        const [a, b, c] = tri;
        const da = plane.distanceToPoint(a);
        const db = plane.distanceToPoint(b);
        const dc = plane.distanceToPoint(c);
        const eps = 1e-4;

        const inA = da >= -eps;
        const inB = db >= -eps;
        const inC = dc >= -eps;

        const count = (inA ? 1 : 0) + (inB ? 1 : 0) + (inC ? 1 : 0);

        if (count === 3) {
            return [tri];
        }
        if (count === 0) {
            return [];
        }

        const intersect = (p1: THREE.Vector3, p2: THREE.Vector3, d1: number, d2: number) => {
            const t = d1 / (d1 - d2);
            return new THREE.Vector3().lerpVectors(p1, p2, t);
        };

        if (count === 1) {
            if (inA) {
                const ab = intersect(a, b, da, db);
                const ac = intersect(a, c, da, dc);
                return [[a.clone(), ab, ac]];
            } else if (inB) {
                const ba = intersect(b, a, db, da);
                const bc = intersect(b, c, db, dc);
                return [[b.clone(), bc, ba]];
            } else {
                const ca = intersect(c, a, dc, da);
                const cb = intersect(c, b, dc, db);
                return [[c.clone(), ca, cb]];
            }
        }

        // Two inside, one outside
        if (!inA) {
            const ab = intersect(a, b, da, db);
            const ac = intersect(a, c, da, dc);
            return [
                [b.clone(), c.clone(), ac],
                [b.clone(), ac.clone(), ab]
            ];
        } else if (!inB) {
            const ba = intersect(b, a, db, da);
            const bc = intersect(b, c, db, dc);
            return [
                [a.clone(), bc, c.clone()],
                [a.clone(), ba, bc.clone()]
            ];
        } else {
            const ca = intersect(c, a, dc, da);
            const cb = intersect(c, b, dc, db);
            return [
                [a.clone(), b.clone(), cb],
                [a.clone(), cb.clone(), ca]
            ];
        }
    }

    /**
     * Clips a triangle against all OTHER active planes to keep sections clean when planes intersect.
     */
    private clipTriangleAgainstOtherPlanes(
        planeIdx: number,
        t0: THREE.Vector3,
        t1: THREE.Vector3,
        t2: THREE.Vector3
    ): [THREE.Vector3, THREE.Vector3, THREE.Vector3][] {
        let currentTriangles: [THREE.Vector3, THREE.Vector3, THREE.Vector3][] = [
            [t0, t1, t2]
        ];

        for (let oIdx = 0; oIdx < this.activePlanes.length; oIdx++) {
            if (oIdx === planeIdx) continue;
            const otherPlane = this.activePlanes[oIdx];
            const nextTriangles: [THREE.Vector3, THREE.Vector3, THREE.Vector3][] = [];

            for (const tri of currentTriangles) {
                const clipped = this.clipTriangleAgainstPlane(tri, otherPlane);
                for (const c of clipped) {
                    nextTriangles.push(c);
                }
            }

            currentTriangles = nextTriangles;
            if (currentTriangles.length === 0) break;
        }

        return currentTriangles;
    }

    /**
     * Doubles line buffer size when capacity is exceeded.
     */
    private expandBuffer(): void {
        const nextCapacity = this.positions.length * 2;
        const nextBuffer = new Float32Array(nextCapacity);
        nextBuffer.set(this.positions);
        this.positions = nextBuffer;

        this.posAttribute = new THREE.BufferAttribute(this.positions, 3);
        this.posAttribute.setUsage(THREE.DynamicDrawUsage);
        this.lineGeometry.setAttribute('position', this.posAttribute);
    }

    /**
     * Doubles solid fill buffer size when capacity is exceeded.
     */
    private expandFillBuffer(): void {
        const nextCapacity = this.fillPositions.length * 2;
        const nextBuffer = new Float32Array(nextCapacity);
        nextBuffer.set(this.fillPositions);
        this.fillPositions = nextBuffer;

        this.fillPosAttribute = new THREE.BufferAttribute(this.fillPositions, 3);
        this.fillPosAttribute.setUsage(THREE.DynamicDrawUsage);
        this.fillGeometry.setAttribute('position', this.fillPosAttribute);
    }

    /**
     * Determines whether an Object3D is a candidate mesh for edge clipping.
     */
    private isCandidateMesh(obj: THREE.Object3D): boolean {
        if (obj === (this.lineSegments as any)) return false;
        if (obj === (this.fillMesh as any)) return false;
        if (obj.name === 'BVH_ClippedEdges' || obj.name === 'BVH_ClippedFills') return false;

        if (!(obj instanceof THREE.Mesh)) return false;
        if (!obj.visible) return false;

        // Skip helpers, gizmos, and clipper section plane indicators
        if (isGizmoOrHelperObject(obj)) {
            return false;
        }

        // Must have valid BufferGeometry with faces
        const geo = obj.geometry;
        if (!geo || !(geo instanceof THREE.BufferGeometry)) return false;
        const posAttr = geo.getAttribute('position');
        if (!posAttr || posAttr.count < 3) return false;

        return true;
    }

    /**
     * Disposes geometry, material, and removes line segments and fill mesh from scene.
     */
    public dispose(): void {
        this.clear();
        this.scene.remove(this.lineSegments);
        this.scene.remove(this.fillMesh);
        this.lineGeometry.dispose();
        this.lineMaterial.dispose();
        this.fillGeometry.dispose();
        this.fillMaterial.dispose();
    }
}
