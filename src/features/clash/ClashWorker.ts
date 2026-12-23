import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import type { ClashResult, ClashElementInfo } from './ClashDetectionService';

export interface WorkerMeshPayload {
  uuid: string;
  nativeId: string;
  name: string;
  layer: string;
  type: string;
  modelRootId: string;
  positions: Float32Array;
  indices: Uint32Array | null;
  matrixWorld: number[];
  min: [number, number, number];
  max: [number, number, number];
}

export interface WorkerClashRequest {
  type: 'DETECT_CLASHES';
  meshes: WorkerMeshPayload[];
  options: {
    sourceLayerPattern?: string;
    targetLayerPattern?: string;
    maxClashes?: number;
    betweenModelsOnly?: boolean;
    tolerance?: number;
  };
}

const getBoxDistance = (aMin: THREE.Vector3, aMax: THREE.Vector3, bMin: THREE.Vector3, bMax: THREE.Vector3): number => {
  const dx = Math.max(0, Math.max(aMin.x - bMax.x, bMin.x - aMax.x));
  const dy = Math.max(0, Math.max(aMin.y - bMax.y, bMin.y - aMax.y));
  const dz = Math.max(0, Math.max(aMin.z - bMax.z, bMin.z - aMax.z));
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
};

self.onmessage = async (e: MessageEvent<WorkerClashRequest>) => {
  const { type, meshes, options } = e.data;
  if (type !== 'DETECT_CLASHES' || !meshes) return;

  const {
    sourceLayerPattern,
    targetLayerPattern,
    maxClashes = Infinity,
    betweenModelsOnly = false,
    tolerance = 0
  } = options || {};

  try {
    const srcRegex = sourceLayerPattern ? new RegExp(sourceLayerPattern, 'i') : null;
    const tgtRegex = targetLayerPattern ? new RegExp(targetLayerPattern, 'i') : null;

    // Filter candidate meshes
    const candidates = meshes.filter((m) => {
      const matchSrc = srcRegex ? srcRegex.test(m.layer) : true;
      const matchTgt = tgtRegex ? tgtRegex.test(m.layer) : true;
      if (srcRegex && tgtRegex) return matchSrc || matchTgt;
      if (srcRegex) return matchSrc;
      if (tgtRegex) return matchTgt;
      return true;
    });

    const totalCandidates = candidates.length;
    const clashes: ClashResult[] = [];

    // Reconstruct BufferGeometry and MeshBVH on demand
    const geometries = new Map<string, THREE.BufferGeometry>();
    const bvhs = new Map<string, MeshBVH>();
    const matrices = new Map<string, THREE.Matrix4>();
    const boxes = new Map<string, { min: THREE.Vector3; max: THREE.Vector3 }>();

    for (const m of candidates) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
      if (m.indices) {
        geo.setIndex(new THREE.BufferAttribute(m.indices, 1));
      }
      geometries.set(m.uuid, geo);

      const mat4 = new THREE.Matrix4().fromArray(m.matrixWorld);
      matrices.set(m.uuid, mat4);

      boxes.set(m.uuid, {
        min: new THREE.Vector3(...m.min),
        max: new THREE.Vector3(...m.max)
      });
    }

    const ensureBVH = (uuid: string): MeshBVH | null => {
      if (bvhs.has(uuid)) return bvhs.get(uuid)!;
      const geo = geometries.get(uuid);
      if (!geo) return null;
      try {
        const bvh = new MeshBVH(geo, {
          strategy: 0, // CENTER
          targetLeafSize: 15,
          indirect: true,
          verbose: false
        } as any);
        bvhs.set(uuid, bvh);
        return bvh;
      } catch {
        return null;
      }
    };

    let processedPairs = 0;
    const totalPairsEstimate = (totalCandidates * (totalCandidates - 1)) / 2;
    let lastProgressPct = 0;

    for (let i = 0; i < totalCandidates; i++) {
      const m1 = candidates[i];
      const l1 = m1.layer;
      const matchSrc1 = srcRegex ? srcRegex.test(l1) : true;
      const matchTgt1 = tgtRegex ? tgtRegex.test(l1) : true;
      const b1 = boxes.get(m1.uuid)!;
      const mat1 = matrices.get(m1.uuid)!;

      for (let j = i + 1; j < totalCandidates; j++) {
        processedPairs++;
        const m2 = candidates[j];

        if (betweenModelsOnly && m1.modelRootId === m2.modelRootId) continue;
        const l2 = m2.layer;
        if (!betweenModelsOnly && l1 === l2) continue;

        if (srcRegex && tgtRegex) {
          const pairMatch = (matchSrc1 && tgtRegex.test(l2)) || (matchTgt1 && srcRegex.test(l2));
          if (!pairMatch) continue;
        } else if (tgtRegex && !tgtRegex.test(l2)) {
          continue;
        }

        const b2 = boxes.get(m2.uuid)!;

        // Broad phase box test
        const isBoxIntersecting = !(
          b1.max.x < b2.min.x || b1.min.x > b2.max.x ||
          b1.max.y < b2.min.y || b1.min.y > b2.max.y ||
          b1.max.z < b2.min.z || b1.min.z > b2.max.z
        );

        const boxDist = isBoxIntersecting ? 0 : getBoxDistance(b1.min, b1.max, b2.min, b2.max);
        if (!isBoxIntersecting && (tolerance <= 0 || boxDist > tolerance)) {
          continue;
        }

        const mat2 = matrices.get(m2.uuid)!;
        const bvh1 = ensureBVH(m1.uuid);
        const bvh2 = ensureBVH(m2.uuid);

        let isIntersecting = false;
        let clashPoint: THREE.Vector3 | null = null;
        let actualDist = boxDist;
        let maxPenetration = 0;
        const clusters: { box: THREE.Box3; count: number; center: THREE.Vector3 }[] = [];

        if (bvh1 && bvh2 && Math.abs(mat1.determinant()) > 1e-12) {
          const matrix2To1 = new THREE.Matrix4().copy(mat1).invert().multiply(mat2);
          const tempLine = new THREE.Line3();
          const CLUSTER_RADIUS = 2.5;
          const MAX_SAMPLES_PER_CLUSTER = 16;
          const triBox1 = new THREE.Box3();
          const triBox2 = new THREE.Box3();

          bvh1.bvhcast(bvh2, matrix2To1, {
            intersectsTriangles(tri1: any, tri2: any) {
              tempLine.start.set(NaN, NaN, NaN);
              tempLine.end.set(NaN, NaN, NaN);
              if (tri1.intersectsTriangle(tri2, tempLine)) {
                isIntersecting = true;
                actualDist = 0;
                const hasValidLine =
                  Number.isFinite(tempLine.start.x) &&
                  Number.isFinite(tempLine.start.y) &&
                  Number.isFinite(tempLine.start.z) &&
                  Number.isFinite(tempLine.end.x) &&
                  Number.isFinite(tempLine.end.y) &&
                  Number.isFinite(tempLine.end.z);

                let worldPt: THREE.Vector3 | null = null;
                if (hasValidLine) {
                  const segLen = tempLine.distance();
                  if (segLen > maxPenetration) maxPenetration = segLen;
                  worldPt = new THREE.Vector3()
                    .addVectors(tempLine.start, tempLine.end)
                    .multiplyScalar(0.5)
                    .applyMatrix4(mat1);
                } else {
                  triBox1.makeEmpty().expandByPoint(tri1.a).expandByPoint(tri1.b).expandByPoint(tri1.c);
                  triBox2.makeEmpty().expandByPoint(tri2.a).expandByPoint(tri2.b).expandByPoint(tri2.c);
                  const overlap = triBox1.intersect(triBox2);
                  if (!overlap.isEmpty()) {
                    worldPt = new THREE.Vector3();
                    overlap.getCenter(worldPt).applyMatrix4(mat1);
                  }
                }

                if (worldPt) {
                  let matched: { box: THREE.Box3; count: number; center: THREE.Vector3 } | null = null;
                  for (const c of clusters) {
                    if (c.box.distanceToPoint(worldPt) <= CLUSTER_RADIUS) {
                      matched = c;
                      break;
                    }
                  }
                  if (matched) {
                    if (matched.count < MAX_SAMPLES_PER_CLUSTER) {
                      matched.box.expandByPoint(worldPt);
                      matched.box.getCenter(matched.center);
                      matched.count++;
                    }
                  } else {
                    const box = new THREE.Box3().expandByPoint(worldPt);
                    clusters.push({ box, count: 1, center: worldPt.clone() });
                  }
                }
              }
              return false;
            }
          });

          if (clusters.length > 0) {
            clashPoint = clusters[0].center;
          }

          if (!isIntersecting && tolerance > 0) {
            try {
              const geo2 = geometries.get(m2.uuid)!;
              const scale1 = new THREE.Vector3().setFromMatrixScale(mat1);
              const minScale1 = Math.min(Math.abs(scale1.x), Math.abs(scale1.y), Math.abs(scale1.z)) || 1;
              const target1: any = {};
              const target2: any = {};
              const hit = (bvh1 as any).closestPointToGeometry(geo2, matrix2To1, target1, target2, 0, tolerance / minScale1);
              if (hit && target1.point && target2.point) {
                const worldP1 = target1.point.clone().applyMatrix4(mat1);
                const worldP2 = target2.point.clone().applyMatrix4(mat2);
                const worldDist = worldP1.distanceTo(worldP2);
                if (worldDist <= tolerance) {
                  actualDist = worldDist;
                  clashPoint = new THREE.Vector3().addVectors(worldP1, worldP2).multiplyScalar(0.5);
                }
              }
            } catch {
              if (boxDist <= tolerance) {
                const p1 = new THREE.Vector3().addVectors(b2.min, b2.max).multiplyScalar(0.5);
                const p2 = p1.clone().clamp(b1.min, b1.max);
                clashPoint = new THREE.Vector3().addVectors(p1, p2).multiplyScalar(0.5);
              }
            }
          }
        } else {
          isIntersecting = isBoxIntersecting;
          if (isIntersecting) {
            const intersection = new THREE.Box3(b1.min, b1.max).intersect(new THREE.Box3(b2.min, b2.max));
            if (!intersection.isEmpty()) {
              clashPoint = new THREE.Vector3();
              intersection.getCenter(clashPoint);
              const size = new THREE.Vector3();
              intersection.getSize(size);
              maxPenetration = Math.min(size.x, size.y, size.z);
            }
          }
        }

        if (tolerance < 0 && isIntersecting && maxPenetration <= Math.abs(tolerance)) {
          continue;
        }

        if (isIntersecting || (tolerance > 0 && clashPoint && actualDist <= tolerance)) {
          const pointsToEmit: THREE.Vector3[] = [];
          if (isIntersecting && typeof clusters !== 'undefined' && clusters.length > 0) {
            for (const c of clusters) {
              if (Number.isFinite(c.center.x) && Number.isFinite(c.center.y) && Number.isFinite(c.center.z)) {
                pointsToEmit.push(c.center);
              }
            }
          }
          if (pointsToEmit.length === 0) {
            let finalPoint = clashPoint;
            if (!finalPoint || !Number.isFinite(finalPoint.x) || !Number.isFinite(finalPoint.y) || !Number.isFinite(finalPoint.z)) {
              const intersection = new THREE.Box3(b1.min, b1.max).intersect(new THREE.Box3(b2.min, b2.max));
              finalPoint = new THREE.Vector3();
              if (!intersection.isEmpty()) {
                intersection.getCenter(finalPoint);
              }
            }
            pointsToEmit.push(finalPoint);
          }

          const elemA: ClashElementInfo = {
            uuid: m1.uuid,
            nativeId: m1.nativeId,
            name: m1.name,
            layer: l1,
            type: m1.type
          };
          const elemB: ClashElementInfo = {
            uuid: m2.uuid,
            nativeId: m2.nativeId,
            name: m2.name,
            layer: l2,
            type: m2.type
          };

          for (const pt of pointsToEmit) {
            clashes.push({
              sourceLayer: l1,
              targetLayer: l2,
              clashPoint: [Number(pt.x.toFixed(3)), Number(pt.y.toFixed(3)), Number(pt.z.toFixed(3))],
              distance: isIntersecting ? (tolerance < 0 ? -Number(maxPenetration.toFixed(3)) : 0) : Number(actualDist.toFixed(3)),
              elementA: elemA,
              elementB: elemB
            });
            if (clashes.length >= maxClashes) break;
          }

          if (clashes.length >= maxClashes) break;
        }
      }

      // Send progress updates
      if (totalPairsEstimate > 0) {
        const pct = Math.min(99, Math.round((processedPairs / totalPairsEstimate) * 100));
        if (pct >= lastProgressPct + 5) {
          lastProgressPct = pct;
          self.postMessage({ type: 'PROGRESS', pct, count: clashes.length });
        }
      }

      if (clashes.length >= maxClashes) break;
    }

    self.postMessage({ type: 'COMPLETE', clashes });
  } catch (err: any) {
    self.postMessage({ type: 'ERROR', message: err?.message || 'Worker clash calculation error' });
  }
};
