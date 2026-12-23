import type * as THREE from 'three';

/**
 * Walks up a mesh's parent hierarchy to locate the owning model root's `userData.layers`.
 * Falls back to `fallback` when no ancestor defines a layers array.
 */
export function resolveMeshLayers(mesh: THREE.Object3D, fallback: any[] = []): any[] {
  let node: THREE.Object3D | null = mesh.parent;
  while (node) {
    if (Array.isArray(node.userData?.layers)) return node.userData.layers;
    node = node.parent;
  }
  return fallback;
}

/**
 * Resolves a mesh's layer name against its owning federated model's layer table.
 */
export function resolveMeshLayerName(mesh: THREE.Object3D, fallbackLayers: any[] = [], defaultName: string = ''): string {
  const lIdx = mesh.userData?.attributes?.layerIndex ?? mesh.userData?.layerIndex;
  const ownerLayers = resolveMeshLayers(mesh, fallbackLayers);
  if (lIdx !== undefined && ownerLayers[lIdx]?.name) {
    return ownerLayers[lIdx].name;
  }
  return mesh.userData?.layer || mesh.userData?.ifcType || defaultName;
}
