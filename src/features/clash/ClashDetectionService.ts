import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import {
  type ClashElementInfo,
  type ClashResult,
  type ClashDetectionOptions,
  getVisibleClashableMeshes,
  getMeshWorldBox,
  getMeshNativeInfo,
  getMeshLayerName,
  getMeshModelRoot,
  getBoxDistance,
  getClampedBoxPoints,
  ensureMeshBVH,
} from './ClashGeometryUtils';

export type { ClashElementInfo, ClashResult, ClashDetectionOptions };

/**
 * ClashDetectionService
 * Unified geometric clash engine using MeshBVH triangle-level collision tests (bvhcast).
 * Single source of truth for both browser UI and MCP AI agent requests.
 */
export class ClashDetectionService {
  /**
   * Extracts native CAD/BIM metadata from a mesh (Rhino GUID, SketchUp Name/Definition, Revit/IFC ID).
   */
  public static getMeshNativeInfo(mesh: THREE.Mesh, layerName: string): ClashElementInfo {
    return getMeshNativeInfo(mesh, layerName);
  }

  /**
   * Resolves unified CAD/BIM layer name from mesh attributes, userData, and project rawLayers.
   */
  public static getMeshLayerName(mesh: THREE.Mesh, rawLayers: any[] = []): string {
    return getMeshLayerName(mesh, rawLayers);
  }

  /**
   * Finds the top-level federated model group for a given mesh in the scene.
   */
  public static getMeshModelRoot(mesh: THREE.Object3D, sceneRoot: THREE.Object3D): THREE.Object3D | null {
    return getMeshModelRoot(mesh, sceneRoot);
  }

  /**
   * Calculates the shortest Euclidean distance between two axis-aligned bounding boxes.
   */
  public static getBoxDistance(a: THREE.Box3, b: THREE.Box3): number {
    return getBoxDistance(a, b);
  }

  /**
   * Ensures a mesh has an accelerated MeshBVH structure using the fast CENTER split strategy.
   */
  public static ensureMeshBVH(m: THREE.Mesh): MeshBVH | null {
    return ensureMeshBVH(m);
  }

  /**
   * Asynchronously computes exact geometric clashes in a background Web Worker.
   * Prevents UI stutter and maintains 60 FPS viewport navigation during clash testing.
   */
  public static async detectClashesAsync(
    world: any,
    options: ClashDetectionOptions = {},
    onProgress?: (pct: number, count: number) => void
  ): Promise<ClashResult[]> {
    if (typeof Worker === 'undefined') {
      return this.detectClashes(world, options);
    }

    const {
      sourceLayerPattern,
      targetLayerPattern,
      maxClashes = Infinity,
      betweenModelsOnly = false,
      tolerance = 0,
      rawLayers = []
    } = options;

    const visibleMeshes = getVisibleClashableMeshes(world);
    if (visibleMeshes.length < 2) return [];

    const sceneThree = world.scene?.three || world.scene || world;
    const workerMeshes: any[] = [];

    visibleMeshes.forEach((m) => {
      const geo = m.geometry;
      const posAttr = geo.attributes.position;
      if (!posAttr || posAttr.count < 3) return;

      const box = getMeshWorldBox(m);

      const count = posAttr.count;
      let positions: Float32Array;
      if (
        !(posAttr as any).isInterleavedBufferAttribute &&
        posAttr.array instanceof Float32Array &&
        posAttr.itemSize === 3 &&
        posAttr.array.length === count * 3
      ) {
        positions = new Float32Array(posAttr.array);
      } else {
        positions = new Float32Array(count * 3);
        for (let k = 0; k < count; k++) {
          positions[k * 3] = posAttr.getX(k);
          positions[k * 3 + 1] = posAttr.getY(k);
          positions[k * 3 + 2] = posAttr.getZ(k);
        }
      }
      let indices: Uint32Array | null = null;
      if (geo.index) {
        indices = new Uint32Array(geo.index.array);
      }

      const layer = this.getMeshLayerName(m, rawLayers);
      const root = betweenModelsOnly ? this.getMeshModelRoot(m, sceneThree) : null;
      const nativeInfo = this.getMeshNativeInfo(m, layer);

      workerMeshes.push({
        uuid: m.uuid,
        nativeId: nativeInfo.nativeId,
        name: nativeInfo.name,
        layer,
        type: nativeInfo.type,
        modelRootId: root ? root.uuid : '',
        positions,
        indices,
        matrixWorld: Array.from(m.matrixWorld.elements),
        min: [box.min.x, box.min.y, box.min.z],
        max: [box.max.x, box.max.y, box.max.z]
      });
    });

    try {
      const worker = new Worker(new URL('./ClashWorker.ts', import.meta.url), { type: 'module' });

      return await new Promise<ClashResult[]>((resolve) => {
        worker.onmessage = (e: MessageEvent) => {
          const { type, pct, count, clashes } = e.data;
          if (type === 'PROGRESS') {
            if (onProgress) onProgress(pct, count);
          } else if (type === 'COMPLETE') {
            worker.terminate();
            resolve(clashes || []);
          } else if (type === 'ERROR') {
            worker.terminate();
            // Fallback to main thread
            resolve(this.detectClashes(world, options));
          }
        };

        worker.onerror = (err) => {
          worker.terminate();
          console.warn('[ClashDetectionService] Worker error, falling back to main thread:', err);
          resolve(this.detectClashes(world, options));
        };

        worker.postMessage({
          type: 'DETECT_CLASHES',
          meshes: workerMeshes,
          options: {
            sourceLayerPattern,
            targetLayerPattern,
            maxClashes,
            betweenModelsOnly,
            tolerance
          }
        });
      });
    } catch (workerErr) {
      console.warn('[ClashDetectionService] Web Worker initialization failed, executing synchronously:', workerErr);
      return this.detectClashes(world, options);
    }
  }

  /**
   * Computes exact triangle-level geometric clashes between visible meshes in the viewer.
   */
  public static detectClashes(world: any, options: ClashDetectionOptions = {}): ClashResult[] {
    const {
      sourceLayerPattern,
      targetLayerPattern,
      maxClashes = Infinity,
      betweenModelsOnly = false,
      tolerance = 0,
      rawLayers = []
    } = options;

    const visibleMeshes = getVisibleClashableMeshes(world);
    const clashes: ClashResult[] = [];

    const srcRegex = sourceLayerPattern ? new RegExp(sourceLayerPattern, 'i') : null;
    const tgtRegex = targetLayerPattern ? new RegExp(targetLayerPattern, 'i') : null;

    const sceneThree = world.scene?.three || world.scene || world;
    const meshRootMap = new Map<THREE.Mesh, THREE.Object3D | null>();
    if (betweenModelsOnly) {
      visibleMeshes.forEach((m) => meshRootMap.set(m, this.getMeshModelRoot(m, sceneThree)));
    }

    for (let i = 0; i < visibleMeshes.length; i++) {
      const m1 = visibleMeshes[i];
      const l1 = this.getMeshLayerName(m1, rawLayers);

      const matchSrc1 = srcRegex ? srcRegex.test(l1) : true;
      const matchTgt1 = tgtRegex ? tgtRegex.test(l1) : true;

      if (srcRegex && tgtRegex) {
        if (!matchSrc1 && !matchTgt1) continue;
      } else if (srcRegex && !matchSrc1) {
        continue;
      }

      const b1 = getMeshWorldBox(m1);

      for (let j = i + 1; j < visibleMeshes.length; j++) {
        const m2 = visibleMeshes[j];

        // Skip meshes belonging to the same model when checking between models only
        if (betweenModelsOnly) {
          const r1 = meshRootMap.get(m1);
          const r2 = meshRootMap.get(m2);
          if (r1 && r2 && r1 === r2) continue;
        }

        const l2 = this.getMeshLayerName(m2, rawLayers);

        // Skip objects on the same layer when not comparing between federated models
        if (!betweenModelsOnly && l1 === l2) continue;

        if (srcRegex && tgtRegex) {
          const pairMatch = (matchSrc1 && tgtRegex.test(l2)) || (matchTgt1 && srcRegex.test(l2));
          if (!pairMatch) continue;
        } else if (tgtRegex && !tgtRegex.test(l2)) {
          continue;
        }

        const b2 = getMeshWorldBox(m2);

        // Broad phase: fast axis-aligned bounding box rejection
        const isBoxIntersecting = b1.intersectsBox(b2);
        const boxDist = isBoxIntersecting ? 0 : this.getBoxDistance(b1, b2);

        // If tolerance is positive, meshes further than tolerance are skipped.
        // If tolerance is <= 0, meshes that don't intersect their bounding boxes are skipped.
        if (!isBoxIntersecting && (tolerance <= 0 || boxDist > tolerance)) {
          continue;
        }

        // Narrow phase: exact triangle-level collision test via MeshBVH bvhcast
        const bvh1 = this.ensureMeshBVH(m1);
        const bvh2 = this.ensureMeshBVH(m2);

        let isIntersecting = false;
        let clashPoint: THREE.Vector3 | null = null;
        let actualDist = boxDist;
        let maxPenetration = 0;
        const clusters: { box: THREE.Box3; count: number; center: THREE.Vector3 }[] = [];

        if (bvh1 && bvh2 && Math.abs(m1.matrixWorld.determinant()) > 1e-12) {
          const matrix2To1 = new THREE.Matrix4().copy(m1.matrixWorld).invert().multiply(m2.matrixWorld);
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
                  if (segLen > maxPenetration) {
                    maxPenetration = segLen;
                  }
                  worldPt = new THREE.Vector3()
                    .addVectors(tempLine.start, tempLine.end)
                    .multiplyScalar(0.5)
                    .applyMatrix4(m1.matrixWorld);
                } else {
                  triBox1.makeEmpty().expandByPoint(tri1.a).expandByPoint(tri1.b).expandByPoint(tri1.c);
                  triBox2.makeEmpty().expandByPoint(tri2.a).expandByPoint(tri2.b).expandByPoint(tri2.c);
                  const overlap = triBox1.intersect(triBox2);
                  if (!overlap.isEmpty()) {
                    worldPt = new THREE.Vector3();
                    overlap.getCenter(worldPt).applyMatrix4(m1.matrixWorld);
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

          // Proximity tolerance check if physical surfaces do not touch
          if (!isIntersecting && tolerance > 0) {
            try {
              const scale1 = new THREE.Vector3().setFromMatrixScale(m1.matrixWorld);
              const minScale1 = Math.min(Math.abs(scale1.x), Math.abs(scale1.y), Math.abs(scale1.z)) || 1;
              const target1: any = {};
              const target2: any = {};
              const hit = bvh1.closestPointToGeometry(m2.geometry, matrix2To1, target1, target2, 0, tolerance / minScale1);
              if (hit && target1.point && target2.point) {
                const worldP1 = target1.point.clone().applyMatrix4(m1.matrixWorld);
                const worldP2 = target2.point.clone().applyMatrix4(m2.matrixWorld);
                const worldDist = worldP1.distanceTo(worldP2);
                if (worldDist <= tolerance) {
                  actualDist = worldDist;
                  clashPoint = new THREE.Vector3().addVectors(worldP1, worldP2).multiplyScalar(0.5);
                }
              }
            } catch {
              if (boxDist <= tolerance) {
                clashPoint = getClampedBoxPoints(b1, b2).midpoint;
              }
            }
          }
        } else {
          // Fallback for non-BVH geometry
          isIntersecting = isBoxIntersecting;
          if (isIntersecting) {
            const intersection = b1.clone().intersect(b2);
            if (!intersection.isEmpty()) {
              clashPoint = new THREE.Vector3();
              intersection.getCenter(clashPoint);
              const size = new THREE.Vector3();
              intersection.getSize(size);
              maxPenetration = Math.min(size.x, size.y, size.z);
            }
          } else if (tolerance > 0 && boxDist <= tolerance) {
            clashPoint = getClampedBoxPoints(b1, b2).midpoint;
          }
        }

        // If tolerance is negative, touching/superficial intersections whose penetration depth
        // is less than or equal to the absolute tolerance threshold are ignored.
        if (tolerance < 0 && isIntersecting && maxPenetration <= Math.abs(tolerance)) {
          continue;
        }

        if (isIntersecting || (tolerance > 0 && clashPoint && actualDist <= tolerance)) {
          const pointsToEmit = isIntersecting && clusters.length > 0
            ? clusters.map((c) => c.center)
            : [clashPoint || new THREE.Vector3()];
          const infoA = this.getMeshNativeInfo(m1, l1);
          const infoB = this.getMeshNativeInfo(m2, l2);

          for (const pt of pointsToEmit) {
            clashes.push({
              sourceLayer: l1,
              targetLayer: l2,
              clashPoint: [Number(pt.x.toFixed(3)), Number(pt.y.toFixed(3)), Number(pt.z.toFixed(3))],
              distance: isIntersecting ? (tolerance < 0 ? -Number(maxPenetration.toFixed(3)) : 0) : Number(actualDist.toFixed(3)),
              elementA: infoA,
              elementB: infoB
            });

            if (clashes.length >= maxClashes) break;
          }

          if (clashes.length >= maxClashes) break;
        }
      }
      if (clashes.length >= maxClashes) break;
    }

    return clashes;
  }

  /**
   * Computes the shortest 3D distance and closest surface points between two layer groups.
   */
  public static computeMinimumClearance(
    world: any,
    options: {
      sourceLayerPattern: string;
      targetLayerPattern: string;
      maxThreshold?: number;
      rawLayers?: any[];
    }
  ): {
    distance: number;
    point1: [number, number, number];
    point2: [number, number, number];
    elementA?: any;
    elementB?: any;
  } | null {
    const { sourceLayerPattern, targetLayerPattern, maxThreshold = 100, rawLayers = [] } = options;
    const visibleMeshes = getVisibleClashableMeshes(world);

    const srcRegex = new RegExp(sourceLayerPattern, 'i');
    const tgtRegex = new RegExp(targetLayerPattern, 'i');

    const srcMeshes: THREE.Mesh[] = [];
    const tgtMeshes: THREE.Mesh[] = [];

    visibleMeshes.forEach((m) => {
      const layer = this.getMeshLayerName(m, rawLayers);
      if (srcRegex.test(layer)) srcMeshes.push(m);
      if (tgtRegex.test(layer)) tgtMeshes.push(m);
    });

    if (srcMeshes.length === 0 || tgtMeshes.length === 0) return null;

    let minDistance = maxThreshold;
    let closestP1: THREE.Vector3 | null = null;
    let closestP2: THREE.Vector3 | null = null;
    let bestMeshA: THREE.Mesh | null = null;
    let bestMeshB: THREE.Mesh | null = null;

    for (const m1 of srcMeshes) {
      const b1 = getMeshWorldBox(m1);

      for (const m2 of tgtMeshes) {
        if (m1 === m2) continue;
        const b2 = getMeshWorldBox(m2);

        const tempP = new THREE.Vector3();
        b2.getCenter(tempP);
        b1.clampPoint(tempP, tempP);
        const boxDist = Math.max(0, b2.distanceToPoint(tempP));
        if (boxDist >= minDistance) continue;

        const bvh1 = this.ensureMeshBVH(m1);

        let dist = boxDist;
        let p1 = new THREE.Vector3();
        let p2 = new THREE.Vector3();

        if (bvh1) {
          try {
            const matrix2To1 = new THREE.Matrix4().copy(m1.matrixWorld).invert().multiply(m2.matrixWorld);
            const hit = (bvh1 as any).closestPointToGeometry(m2.geometry, matrix2To1, undefined, undefined, 0, minDistance);
            if (hit && typeof hit.distance === 'number') {
              dist = hit.distance;
              p1 = hit.point.clone().applyMatrix4(m1.matrixWorld);
              p2 = p1.clone();
            }
          } catch {
            const fallback = getClampedBoxPoints(b1, b2);
            p1 = fallback.p1;
            p2 = fallback.p2;
            dist = fallback.distance;
          }
        } else {
          const fallback = getClampedBoxPoints(b1, b2);
          p1 = fallback.p1;
          p2 = fallback.p2;
          dist = fallback.distance;
        }

        if (dist < minDistance) {
          minDistance = dist;
          closestP1 = p1;
          closestP2 = p2;
          bestMeshA = m1;
          bestMeshB = m2;
        }
      }
    }

    if (!closestP1 || !closestP2 || minDistance >= maxThreshold) return null;

    const l1 = bestMeshA ? this.getMeshLayerName(bestMeshA, rawLayers) : 'Object A';
    const l2 = bestMeshB ? this.getMeshLayerName(bestMeshB, rawLayers) : 'Object B';

    return {
      distance: Number(minDistance.toFixed(3)),
      point1: [Number(closestP1.x.toFixed(3)), Number(closestP1.y.toFixed(3)), Number(closestP1.z.toFixed(3))],
      point2: [Number(closestP2.x.toFixed(3)), Number(closestP2.y.toFixed(3)), Number(closestP2.z.toFixed(3))],
      elementA: bestMeshA ? this.getMeshNativeInfo(bestMeshA, l1) : undefined,
      elementB: bestMeshB ? this.getMeshNativeInfo(bestMeshB, l2) : undefined,
    };
  }
}
