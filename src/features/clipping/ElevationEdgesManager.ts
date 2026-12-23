import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { type Projected2DSegment, getMeshLayerName } from './ClippedEdgesExporter';
import { showExportProgress, hideExportProgress } from '../../shared/DOMUtils';

export interface ElevationExportSnapshot {
    cutPlane: THREE.Plane;
    uAxis: THREE.Vector3;
    vAxis: THREE.Vector3;
    origin: THREE.Vector3;
    viewDir: THREE.Vector3;
    activePlanes: THREE.Plane[];
}

// Discard sub-20mm micro-edges (screws, bevels, tessellation noise)
export const MIN_ELEVATION_EDGE_LENGTH = 0.02; // 20 mm
const MIN_EDGE_LENGTH_SQ = MIN_ELEVATION_EDGE_LENGTH * MIN_ELEVATION_EDGE_LENGTH;

/**
 * Returns true if the object or any of its parent ancestors is a gizmo, helper, or section box tool.
 */
export function isGizmoOrHelperObject(obj: THREE.Object3D): boolean {
    if (obj.userData?.isHelper || obj.userData?.isGizmo || obj.userData?.isSectionBox || obj.userData?.isClipperPlane || obj.userData?.isHandleGizmo) {
        return true;
    }
    const name = obj.name || '';
    if (
        name.includes('Helper') ||
        name.includes('Gizmo') ||
        name.includes('SectionBox') ||
        name.includes('RotationRing') ||
        name.includes('GroundShadow') ||
        name.includes('ClippedEdges') ||
        name.includes('FillMesh') ||
        name.includes('Prevue-') ||
        name.includes('SnapMarker')
    ) {
        return true;
    }
    let parent = obj.parent;
    while (parent && parent.type !== 'Scene') {
        if (parent.userData?.isHelper || parent.userData?.isGizmo || parent.userData?.isSectionBox || parent.userData?.isClipperPlane) {
            return true;
        }
        const pName = parent.name || '';
        if (pName.includes('SectionBox') || pName.includes('RotationRing') || pName.includes('Gizmo') || pName.includes('Helper') || pName.includes('Prevue-')) {
            return true;
        }
        parent = parent.parent;
    }
    return false;
}

/**
 * Fast AABB vs planes half-space rejection.
 * Returns true if the bounding box lies entirely in the clipped half-space of ANY plane.
 */
export function isBoxClippedByPlanes(box: THREE.Box3, planes: THREE.Plane[]): boolean {
    if (box.isEmpty()) return true;

    for (let p = 0; p < planes.length; p++) {
        const plane = planes[p];
        const normal = plane.normal;

        // Find corner of the AABB with maximum distance along plane normal
        const maxX = normal.x > 0 ? box.max.x : box.min.x;
        const maxY = normal.y > 0 ? box.max.y : box.min.y;
        const maxZ = normal.z > 0 ? box.max.z : box.min.z;

        const maxDist = normal.x * maxX + normal.y * maxY + normal.z * maxZ + plane.constant;
        if (maxDist < -1e-4) {
            // Entire box is clipped away by this plane
            return true;
        }
    }
    return false;
}

/**
 * Clips a 3D line segment (A, B) against a collection of cutting planes.
 * Retains only the portion of the segment in the visible half-space (plane.distanceToPoint >= 0).
 */
export function clipSegmentAgainstPlanes(
    p0: THREE.Vector3,
    p1: THREE.Vector3,
    planes: THREE.Plane[]
): { start: THREE.Vector3; end: THREE.Vector3 } | null {
    let a = p0.clone();
    let b = p1.clone();

    for (let i = 0; i < planes.length; i++) {
        const plane = planes[i];
        const dA = plane.distanceToPoint(a);
        const dB = plane.distanceToPoint(b);

        // Both points clipped away
        if (dA < -1e-4 && dB < -1e-4) {
            return null;
        }

        // Both points inside visible half-space
        if (dA >= -1e-4 && dB >= -1e-4) {
            continue;
        }

        // Segment crosses the plane: compute parametric intersection
        const t = dA / (dA - dB);
        const intersection = a.clone().lerp(b, t);

        if (dA < -1e-4) {
            a = intersection;
        } else {
            b = intersection;
        }
    }

    // Discard micro-edges below 20mm length
    if (a.distanceToSquared(b) < MIN_EDGE_LENGTH_SQ) {
        return null;
    }

    return { start: a, end: b };
}

/**
 * Projects a 3D line segment onto the 2D orthonormal coordinate system of the snapshot.
 */
export function project3DSegmentTo2D(
    p0: THREE.Vector3,
    p1: THREE.Vector3,
    snapshot: ElevationExportSnapshot
): Projected2DSegment {
    const d0 = p0.clone().sub(snapshot.origin);
    const d1 = p1.clone().sub(snapshot.origin);

    return {
        u0: d0.dot(snapshot.uAxis),
        v0: d0.dot(snapshot.vAxis),
        u1: d1.dot(snapshot.uAxis),
        v1: d1.dot(snapshot.vAxis)
    };
}

function yieldToBrowser(): Promise<void> {
    return new Promise((resolve) => {
        if (typeof requestAnimationFrame !== 'undefined') {
            requestAnimationFrame(() => resolve());
        } else {
            setTimeout(resolve, 0);
        }
    });
}

/**
 * ElevationEdgesManager
 * Extracts visible background architectural edges beyond section cuts.
 * Uses three-mesh-bvh for occlusion testing (hidden line removal) and volume culling.
 * Processes computations asynchronously in time-sliced chunks to maintain 60 FPS viewport orbit.
 */
export class ElevationEdgesManager {
    /**
     * Collects and filters background elevation edges using BVH occlusion testing.
     * Guaranteed non-blocking and safe against camera movement during export.
     */
    public static async collectVisibleElevationSegments(
        world: any,
        snapshot: ElevationExportSnapshot
    ): Promise<Projected2DSegment[]> {
        showExportProgress('Extracting 2D Elevation', 10);

        // 1. Gather all candidate meshes in scene inside or touching the section box
        const candidateMeshes: THREE.Mesh[] = [];
        const scene: THREE.Scene = world.scene?.three || world.scene || world;
        const tempBox = new THREE.Box3();

        scene.traverse((obj) => {
            if (!(obj instanceof THREE.Mesh)) return;
            if (!obj.visible) return;
            if (isGizmoOrHelperObject(obj)) return;
            if (!obj.geometry || !(obj.geometry instanceof THREE.BufferGeometry)) return;
            if (!obj.geometry.getAttribute('position') || obj.geometry.getAttribute('position').count === 0) return;

            // Fast broadphase AABB culling: reject meshes completely outside active section planes
            obj.updateMatrixWorld(true);
            if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
            if (obj.geometry.boundingBox) {
                tempBox.copy(obj.geometry.boundingBox).applyMatrix4(obj.matrixWorld);
                if (isBoxClippedByPlanes(tempBox, snapshot.activePlanes)) {
                    return;
                }
            }

            candidateMeshes.push(obj);
        });

        if (candidateMeshes.length === 0) {
            hideExportProgress();
            return [];
        }

        // 2. Collect BVH trees and compute world bounding boxes for fast broadphase occlusion
        const bvhMeshes: {
            mesh: THREE.Mesh;
            bvh: MeshBVH;
            invMatrix: THREE.Matrix4;
            worldBox: THREE.Box3;
        }[] = [];

        for (const m of candidateMeshes) {
            const geo = m.geometry as any;
            if (geo.boundsTree) {
                m.updateMatrixWorld(true);
                if (!geo.boundingBox) geo.computeBoundingBox();
                const wb = geo.boundingBox
                    ? geo.boundingBox.clone().applyMatrix4(m.matrixWorld)
                    : new THREE.Box3().setFromObject(m);

                // Skip occluders completely outside section box
                if (isBoxClippedByPlanes(wb, snapshot.activePlanes)) {
                    continue;
                }

                bvhMeshes.push({
                    mesh: m,
                    bvh: geo.boundsTree,
                    invMatrix: m.matrixWorld.clone().invert(),
                    worldBox: wb
                });
            }
        }

        // 3. Time-sliced feature edge extraction and clipping (12ms budget per animation frame)
        const unoccludedEdges: { p0: THREE.Vector3; p1: THREE.Vector3; layer: string }[] = [];
        const total = candidateMeshes.length;

        // Direction from edge towards the orthographic camera (opposite of viewDir)
        const rayDir = snapshot.viewDir.clone().negate().normalize();
        const testRay = new THREE.Ray();
        const localRay = new THREE.Ray();

        const pA = new THREE.Vector3();
        const pB = new THREE.Vector3();
        const pMid = new THREE.Vector3();

        let lastYieldTime = performance.now();

        for (let mIdx = 0; mIdx < candidateMeshes.length; mIdx++) {
            // Check budget before starting mesh
            if (performance.now() - lastYieldTime > 12) {
                const pct = Math.min(95, Math.round(10 + (mIdx / total) * 85));
                showExportProgress('Extracting 2D Elevation', pct);
                await yieldToBrowser();
                lastYieldTime = performance.now();
            }

            const mesh = candidateMeshes[mIdx];
            const layerName = getMeshLayerName(mesh);
            mesh.updateMatrixWorld(true);
            const worldMatrix = mesh.matrixWorld;

            // Dihedral threshold angle >= 20 deg removes planar triangle diagonals
            const edgesGeo = new THREE.EdgesGeometry(mesh.geometry, 20);
            const posAttr = edgesGeo.getAttribute('position');

            if (posAttr && posAttr.count >= 2) {
                const edgeCount = posAttr.count;
                for (let i = 0; i < edgeCount; i += 2) {
                    // Check budget every 50 edges with smooth sub-mesh progress interpolation
                    if (i % 50 === 0 && performance.now() - lastYieldTime > 12) {
                        const subMeshProgress = (mIdx + i / edgeCount) / total;
                        const pct = Math.min(95, Math.round(10 + subMeshProgress * 85));
                        showExportProgress('Extracting 2D Elevation', pct);
                        await yieldToBrowser();
                        lastYieldTime = performance.now();
                    }

                    pA.fromBufferAttribute(posAttr, i).applyMatrix4(worldMatrix);
                    pB.fromBufferAttribute(posAttr, i + 1).applyMatrix4(worldMatrix);

                    // Micro-edge culling: discard line segments shorter than 20mm (removes screws, bevels, noise)
                    if (pA.distanceToSquared(pB) < MIN_EDGE_LENGTH_SQ) continue;

                    // Clip against active section box planes
                    const clipped = clipSegmentAgainstPlanes(pA, pB, snapshot.activePlanes);
                    if (!clipped) continue;

                    // Occlusion Raycast Test (Hidden Line Removal via BVH)
                    // Sample edge midpoint with 5mm outward normal offset
                    pMid.copy(clipped.start).add(clipped.end).multiplyScalar(0.5);
                    testRay.origin.copy(pMid).addScaledVector(rayDir, 0.005);
                    testRay.direction.copy(rayDir);

                    let isOccluded = false;
                    for (let bIdx = 0; bIdx < bvhMeshes.length; bIdx++) {
                        const bvhEntry = bvhMeshes[bIdx];
                        if (bvhEntry.mesh === mesh) continue; // Skip self-occlusion for sharp edges

                        // Broadphase AABB ray test: skips non-intersecting subtrees in 2 nanoseconds
                        if (!testRay.intersectsBox(bvhEntry.worldBox)) continue;

                        localRay.copy(testRay).applyMatrix4(bvhEntry.invMatrix);
                        const hit = bvhEntry.bvh.raycastFirst(localRay);
                        if (hit && hit.distance > 0.01) {
                            // Check if hit point is between edge and cut plane
                            const hitWorld = hit.point.clone().applyMatrix4(bvhEntry.mesh.matrixWorld);
                            const distToCut = snapshot.cutPlane.distanceToPoint(hitWorld);
                            if (distToCut >= 0) {
                                isOccluded = true;
                                break;
                            }
                        }
                    }

                    if (!isOccluded) {
                        unoccludedEdges.push({ p0: clipped.start.clone(), p1: clipped.end.clone(), layer: layerName });
                    }
                }
            }

            edgesGeo.dispose();
        }

        // 4. Project all visible unoccluded 3D edges onto the 2D snapshot plane
        const projected2DSegments: Projected2DSegment[] = [];
        for (const edge of unoccludedEdges) {
            const proj = project3DSegmentTo2D(edge.p0, edge.p1, snapshot);
            proj.layer = edge.layer;
            projected2DSegments.push(proj);
        }

        hideExportProgress();
        return projected2DSegments;
    }
}
