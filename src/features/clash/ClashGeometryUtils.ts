import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';

export interface ClashElementInfo {
  uuid: string;
  nativeId: string;
  name: string;
  layer: string;
  type: string;
}

export interface ClashResult {
  sourceLayer: string;
  targetLayer: string;
  clashPoint: [number, number, number];
  distance: number;
  elementA: ClashElementInfo;
  elementB: ClashElementInfo;
}

export interface ClashDetectionOptions {
  sourceLayerPattern?: string;
  targetLayerPattern?: string;
  maxClashes?: number;
  betweenModelsOnly?: boolean;
  tolerance?: number;
  rawLayers?: any[];
}

/**
 * Returns visible, triangulated meshes eligible for clash detection.
 */
export function getVisibleClashableMeshes(world: any): THREE.Mesh[] {
  const meshes = Array.from(world?.meshes || []) as THREE.Mesh[];
  return meshes.filter((m) =>
    (m as any).isMesh &&
    m.visible &&
    m.geometry &&
    m.geometry.attributes?.position &&
    !m.userData?.isModelLine &&
    !m.userData?.isGridLine &&
    !m.userData?.isGridBubble &&
    !m.userData?.isFilledRegion
  );
}

/**
 * Computes a mesh's world-space axis-aligned bounding box.
 */
export function getMeshWorldBox(mesh: THREE.Mesh): THREE.Box3 {
  mesh.updateWorldMatrix(true, false);
  if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
  return mesh.geometry.boundingBox!.clone().applyMatrix4(mesh.matrixWorld);
}

/**
 * Extracts native CAD/BIM metadata from a mesh (Rhino GUID, SketchUp Name/Definition, Revit/IFC ID).
 */
export function getMeshNativeInfo(mesh: THREE.Mesh, layerName: string): ClashElementInfo {
  const attrs = mesh.userData?.attributes || {};
  const nativeId =
    attrs.id ||
    mesh.userData.id ||
    mesh.userData.expressId ||
    mesh.userData.globalId ||
    attrs.globalId ||
    mesh.name ||
    mesh.uuid;
  const name = attrs.name || mesh.name || mesh.userData.definitionName || 'Object';
  const type = mesh.userData.ifcType || mesh.userData.definitionName || attrs.objectType || 'Mesh';

  return {
    uuid: mesh.uuid,
    nativeId: String(nativeId),
    name: String(name),
    layer: layerName,
    type: String(type)
  };
}

/**
 * Resolves unified CAD/BIM layer name from mesh attributes, userData, and project rawLayers.
 */
export function getMeshLayerName(mesh: THREE.Mesh, rawLayers: any[] = []): string {
  const attrs = mesh.userData?.attributes;
  const lIdx = attrs?.layerIndex ?? attrs?.LayerIndex ?? mesh.userData?.layerIndex;

  if (lIdx !== undefined) {
    if (rawLayers[lIdx]?.name && typeof rawLayers[lIdx].name === 'string') {
      return rawLayers[lIdx].name.trim();
    }
    const found = rawLayers.find((l: any) => l.index === lIdx || l.id === lIdx);
    if (found?.name && typeof found.name === 'string') {
      return found.name.trim();
    }
  }

  const directName = attrs?.layerName ?? attrs?.LayerName ?? mesh.userData?.layer ?? mesh.userData?.ifcType;
  if (directName && typeof directName === 'string' && directName.trim()) {
    return directName.trim();
  }

  if (lIdx !== undefined) {
    return `Layer ${lIdx}`;
  }

  return 'Default';
}

/**
 * Finds the top-level federated model group for a given mesh in the scene.
 */
export function getMeshModelRoot(mesh: THREE.Object3D, sceneRoot: THREE.Object3D): THREE.Object3D | null {
  let curr: THREE.Object3D | null = mesh;
  while (curr && curr.parent && curr.parent !== sceneRoot) {
    curr = curr.parent;
  }
  return curr;
}

/**
 * Calculates the shortest Euclidean distance between two axis-aligned bounding boxes.
 */
export function getBoxDistance(a: THREE.Box3, b: THREE.Box3): number {
  const dx = Math.max(0, Math.max(a.min.x - b.max.x, b.min.x - a.max.x));
  const dy = Math.max(0, Math.max(a.min.y - b.max.y, b.min.y - a.max.y));
  const dz = Math.max(0, Math.max(a.min.z - b.max.z, b.min.z - a.max.z));
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/**
 * Computes approximate closest points and distance between two bounding boxes.
 */
export function getClampedBoxPoints(
  b1: THREE.Box3,
  b2: THREE.Box3
): { p1: THREE.Vector3; p2: THREE.Vector3; midpoint: THREE.Vector3; distance: number } {
  const p1 = new THREE.Vector3();
  const p2 = new THREE.Vector3();
  b2.getCenter(p1);
  b1.clampPoint(p1, p1);
  b2.clampPoint(p1, p2);
  return {
    p1,
    p2,
    midpoint: new THREE.Vector3().addVectors(p1, p2).multiplyScalar(0.5),
    distance: p1.distanceTo(p2),
  };
}

/**
 * Ensures a mesh has an accelerated MeshBVH structure using the fast CENTER split strategy.
 */
export function ensureMeshBVH(m: THREE.Mesh): MeshBVH | null {
  const geo = m.geometry as THREE.BufferGeometry & { boundsTree?: MeshBVH };
  if (!geo || !geo.attributes.position || geo.attributes.position.count < 3) return null;

  if (!geo.boundsTree) {
    try {
      if (typeof (geo as any).computeBoundsTree === 'function') {
        (geo as any).computeBoundsTree({
          strategy: 0, // CENTER
          targetLeafSize: 15,
          indirect: true,
          verbose: false
        });
      } else {
        geo.boundsTree = new MeshBVH(geo, {
          strategy: 0, // CENTER
          targetLeafSize: 15,
          indirect: true,
          verbose: false
        } as any);
      }
    } catch {
      return null;
    }
  }
  return geo.boundsTree || null;
}
