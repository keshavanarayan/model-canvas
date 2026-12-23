import * as THREE from 'three';

export interface MeshMetrics {
    area: number;
    volume: number;
    isClosed: boolean;
}

/**
 * Verifies if a mesh forms a closed (watertight) 2-manifold surface.
 * In a closed 2-manifold triangle mesh, every undirected edge connects exactly two triangles.
 */
export function isMeshClosed(mesh: THREE.Mesh): boolean {
    if (!mesh.geometry) return false;
    const pos = mesh.geometry.attributes?.position;
    if (!pos) return false;
    const index = mesh.geometry.index;
    const count = index ? index.count : pos.count;
    if (count < 12 || count % 3 !== 0) return false;

    const edgeCounts = new Map<string, number>();

    // Weld vertex coordinates with tolerance (0.1mm) to handle split normal vertices
    const getVKey = (i: number): string => {
        const x = Math.round(pos.getX(i) * 10000);
        const y = Math.round(pos.getY(i) * 10000);
        const z = Math.round(pos.getZ(i) * 10000);
        return `${x},${y},${z}`;
    };

    for (let i = 0; i < count; i += 3) {
        const i0 = index ? index.getX(i) : i;
        const i1 = index ? index.getX(i + 1) : i + 1;
        const i2 = index ? index.getX(i + 2) : i + 2;

        const k0 = getVKey(i0);
        const k1 = getVKey(i1);
        const k2 = getVKey(i2);

        // Degenerate triangle
        if (k0 === k1 || k1 === k2 || k2 === k0) continue;

        const edges = [
            k0 < k1 ? `${k0}#${k1}` : `${k1}#${k0}`,
            k1 < k2 ? `${k1}#${k2}` : `${k2}#${k1}`,
            k2 < k0 ? `${k2}#${k0}` : `${k0}#${k2}`
        ];

        for (const e of edges) {
            edgeCounts.set(e, (edgeCounts.get(e) || 0) + 1);
        }
    }

    if (edgeCounts.size === 0) return false;

    for (const c of edgeCounts.values()) {
        if (c !== 2) return false; // Open boundary or non-manifold edge
    }
    return true;
}

/**
 * Computes surface area and solid volume in world units.
 * Evaluates divergence theorem over triangle vertices for solid volume calculation.
 */
export function calculateMeshMetrics(mesh: THREE.Mesh): MeshMetrics {
    if (!mesh.geometry) return { area: 0, volume: 0, isClosed: false };
    const pos = mesh.geometry.attributes?.position;
    if (!pos) return { area: 0, volume: 0, isClosed: false };

    const index = mesh.geometry.index;
    const count = index ? index.count : pos.count;
    const pA = new THREE.Vector3();
    const pB = new THREE.Vector3();
    const pC = new THREE.Vector3();
    const ab = new THREE.Vector3();
    const ac = new THREE.Vector3();
    const cross = new THREE.Vector3();

    let rawArea = 0;
    let rawVol = 0;

    for (let i = 0; i < count; i += 3) {
        const i0 = index ? index.getX(i) : i;
        const i1 = index ? index.getX(i + 1) : i + 1;
        const i2 = index ? index.getX(i + 2) : i + 2;

        pA.fromBufferAttribute(pos, i0);
        pB.fromBufferAttribute(pos, i1);
        pC.fromBufferAttribute(pos, i2);

        ab.subVectors(pB, pA);
        ac.subVectors(pC, pA);
        cross.crossVectors(ab, ac);
        rawArea += 0.5 * cross.length();

        cross.crossVectors(pB, pC);
        rawVol += pA.dot(cross) / 6.0;
    }

    const worldScale = new THREE.Vector3();
    mesh.getWorldScale(worldScale);
    const scaleX = Math.abs(worldScale.x);
    const scaleY = Math.abs(worldScale.y);
    const scaleZ = Math.abs(worldScale.z);

    // Average scale factor for area transformation
    const scaleArea = (scaleX * scaleY + scaleY * scaleZ + scaleZ * scaleX) / 3.0;
    const scaleVol = scaleX * scaleY * scaleZ;

    const isClosed = isMeshClosed(mesh);

    return {
        area: rawArea * scaleArea,
        volume: isClosed ? Math.abs(rawVol) * scaleVol : 0,
        isClosed
    };
}
