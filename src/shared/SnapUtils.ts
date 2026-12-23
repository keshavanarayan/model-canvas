import * as THREE from 'three';

const _scratchVec = new THREE.Vector3();
const _scratchVecMid = new THREE.Vector3();
const _scratchBox = new THREE.Box3();

/**
 * Calculates a world-space snap radius based on camera frustum and viewport height.
 */
export function calculateDynamicSnapRadius(
    camera: THREE.Camera,
    viewHeight: number,
    distanceToTarget: number,
    pixelRadius = 15
): number {
    let frustumHeight: number;
    if ('fov' in camera && typeof (camera as any).fov === 'number') {
        const vFOV = THREE.MathUtils.degToRad((camera as any).fov);
        frustumHeight = 2 * Math.tan(vFOV / 2) * distanceToTarget;
    } else if ('top' in camera && 'bottom' in camera) {
        const ortho = camera as THREE.OrthographicCamera;
        frustumHeight = (ortho.top - ortho.bottom) / (ortho.zoom || 1);
    } else {
        frustumHeight = 100;
    }

    const safeHeight = Math.max(viewHeight, 1);
    return (pixelRadius / safeHeight) * frustumHeight;
}

/**
 * Scans meshes and finds the closest vertex to a ray within the given snapRadius.
 * Uses bounding box rejection and scratch vectors to eliminate memory allocations.
 */
export function findClosestSnappedVertex(
    ray: THREE.Ray,
    meshes: Iterable<THREE.Object3D>,
    snapRadius: number
): THREE.Vector3 | null {
    let closestVertex: THREE.Vector3 | null = null;
    let currentMinDSq = snapRadius * snapRadius;

    for (const obj of meshes) {
        if (!(obj instanceof THREE.Mesh || obj instanceof THREE.Line)) continue;
        const mesh = obj;
        if (!mesh.geometry) continue;

        if (!mesh.geometry.boundingBox) {
            mesh.geometry.computeBoundingBox();
        }

        if (mesh.geometry.boundingBox) {
            _scratchBox.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
        } else {
            _scratchBox.setFromObject(mesh);
        }
        _scratchBox.expandByScalar(snapRadius);

        if (!ray.intersectsBox(_scratchBox)) continue;

        const position = mesh.geometry.attributes.position;
        if (!position) continue;
        const matrix = mesh.matrixWorld;

        const maxCount = mesh.geometry.drawRange && mesh.geometry.drawRange.count < Infinity
            ? Math.min(position.count, mesh.geometry.drawRange.count)
            : position.count;

        const isLineSegs = obj instanceof THREE.LineSegments;
        if (isLineSegs && maxCount >= 2) {
            for (let i = 0; i < maxCount - 1; i += 2) {
                _scratchVec.fromBufferAttribute(position, i).applyMatrix4(matrix);
                _scratchVecMid.fromBufferAttribute(position, i + 1).applyMatrix4(matrix);

                // Check vertex 0
                const dSq0 = ray.distanceSqToPoint(_scratchVec);
                if (dSq0 < currentMinDSq) {
                    currentMinDSq = dSq0;
                    if (!closestVertex) closestVertex = new THREE.Vector3();
                    closestVertex.copy(_scratchVec);
                }

                // Check vertex 1
                const dSq1 = ray.distanceSqToPoint(_scratchVecMid);
                if (dSq1 < currentMinDSq) {
                    currentMinDSq = dSq1;
                    if (!closestVertex) closestVertex = new THREE.Vector3();
                    closestVertex.copy(_scratchVecMid);
                }

                // Check line midpoint
                const mid = _scratchVec.clone().add(_scratchVecMid).multiplyScalar(0.5);
                const dSqMid = ray.distanceSqToPoint(mid);
                if (dSqMid < currentMinDSq) {
                    currentMinDSq = dSqMid;
                    if (!closestVertex) closestVertex = new THREE.Vector3();
                    closestVertex.copy(mid);
                }
            }
        } else {
            for (let i = 0; i < maxCount; i++) {
                _scratchVec.fromBufferAttribute(position, i).applyMatrix4(matrix);
                const dSq = ray.distanceSqToPoint(_scratchVec);

                if (dSq < currentMinDSq) {
                    currentMinDSq = dSq;
                    if (!closestVertex) closestVertex = new THREE.Vector3();
                    closestVertex.copy(_scratchVec);
                }
            }
        }
    }

    return closestVertex;
}
