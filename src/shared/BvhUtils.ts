import * as THREE from 'three';
import { MeshBVH, CENTER } from 'three-mesh-bvh';

/**
 * Validates if an object is a candidate renderable mesh for BVH acceleration.
 */
export function isBvhCandidateMesh(obj: any): obj is THREE.Mesh {
    if (!obj || !(obj instanceof THREE.Mesh) && !(obj.isMesh)) return false;
    if (obj.name && (
        obj.name.startsWith('BVH_') ||
        obj.name.includes('Helper') ||
        obj.name.includes('Gizmo') ||
        obj.name.includes('Grid') ||
        obj.name.includes('ViewCube') ||
        obj.name === 'snap-marker-css2d'
    )) {
        return false;
    }
    const geo = obj.geometry;
    if (!geo || !(geo instanceof THREE.BufferGeometry)) return false;
    const pos = geo.attributes?.position;
    return !!(pos && pos.count > 0);
}

/**
 * Ensures a single mesh has a pre-computed MeshBVH attached to geometry.boundsTree.
 * Uses CENTER split strategy and leaf size 15 for high build speed and low memory.
 */
export function ensureBVHForMesh(mesh: THREE.Mesh): MeshBVH | null {
    if (!mesh.geometry || !(mesh.geometry instanceof THREE.BufferGeometry)) {
        return null;
    }

    const geo = mesh.geometry as THREE.BufferGeometry & { boundsTree?: MeshBVH };
    if (!geo.boundsTree) {
        try {
            geo.boundsTree = new MeshBVH(geo, {
                strategy: CENTER,
                targetLeafSize: 15,
                indirect: true,
                verbose: false
            });
        } catch (err) {
            console.warn('[BvhUtils] Failed to create BVH for mesh:', mesh.name || mesh.id, err);
            return null;
        }
    }

    return geo.boundsTree;
}

/**
 * Collects candidate meshes from an OBC.World or Three.js scene.
 */
export function getSceneBvhCandidateMeshes(world: any): THREE.Mesh[] {
    const meshes: THREE.Mesh[] = [];
    if (world?.meshes && world.meshes.size > 0) {
        world.meshes.forEach((m: THREE.Mesh) => {
            if (isBvhCandidateMesh(m)) meshes.push(m);
        });
    } else if (world?.scene?.three) {
        world.scene.three.traverse((child: any) => {
            if (isBvhCandidateMesh(child)) meshes.push(child);
        });
    }
    return meshes;
}

/**
 * Checks if any qualifying candidate mesh in the scene is missing its pre-computed BVH.
 */
export function hasPendingSceneBVH(world: any): boolean {
    const meshes = getSceneBvhCandidateMeshes(world);
    for (const m of meshes) {
        const geo = m.geometry as THREE.BufferGeometry & { boundsTree?: MeshBVH };
        if (!geo?.boundsTree) return true;
    }
    return false;
}

/**
 * Computes BVH trees for all remaining qualifying meshes in chunked time slices.
 */
export async function warmSceneBVH(
    world: any,
    onProgress?: (done: number, total: number) => void
): Promise<void> {
    const candidates = getSceneBvhCandidateMeshes(world).filter(
        (m) => !(m.geometry as any)?.boundsTree
    );

    const total = candidates.length;
    if (total === 0) return;

    let done = 0;
    const chunkSize = 20;

    for (let i = 0; i < total; i += chunkSize) {
        const chunk = candidates.slice(i, i + chunkSize);
        for (const mesh of chunk) {
            ensureBVHForMesh(mesh);
            done++;
        }
        if (onProgress) onProgress(done, total);
        // Yield to browser event loop so UI and render frames stay responsive
        await new Promise((resolve) => setTimeout(resolve, 10));
    }
}
