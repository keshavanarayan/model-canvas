import * as THREE from 'three';

/**
 * Standard Rhino/AEC coordinate convention: Z is UP, Y is NORTH (Back), X is EAST (Right)
 */
export interface ViewCubeFaceConfig {
    label: string;
    dir: THREE.Vector3;
    up: THREE.Vector3;
}

export const VIEWCUBE_FACE_CONFIGS: ViewCubeFaceConfig[] = [
    { label: 'RIGHT', dir: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 0, 1) },
    { label: 'LEFT', dir: new THREE.Vector3(-1, 0, 0), up: new THREE.Vector3(0, 0, 1) },
    { label: 'BACK', dir: new THREE.Vector3(0, 1, 0), up: new THREE.Vector3(0, 0, 1) },
    { label: 'FRONT', dir: new THREE.Vector3(0, -1, 0), up: new THREE.Vector3(0, 0, 1) },
    { label: 'TOP', dir: new THREE.Vector3(0, 0, 1), up: new THREE.Vector3(0, 1, 0) },
    { label: 'BOTTOM', dir: new THREE.Vector3(0, 0, -1), up: new THREE.Vector3(0, -1, 0) },
];

export const VIEWCUBE_CORNER_COORDS = [
    [1, 1, 1], [1, 1, -1], [1, -1, 1], [1, -1, -1],
    [-1, 1, 1], [-1, 1, -1], [-1, -1, 1], [-1, -1, -1]
];

export const VIEWCUBE_CANDIDATE_ANGLES = [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2];

export interface FaceAxisData {
    normal: THREE.Vector3;
    tangent: THREE.Vector3;
    bitangent: THREE.Vector3;
}

export interface FaceTexturePair {
    normal: THREE.CanvasTexture;
    hover: THREE.CanvasTexture;
}

/**
 * Calculates local tangent and bitangent axes for each cube face to support dynamic label orientation.
 */
export function calculateFaceAxes(geometry: THREE.BoxGeometry): FaceAxisData[] {
    const pos = geometry.attributes.position;
    const uv = geometry.attributes.uv;
    const index = geometry.index!;
    const axes: FaceAxisData[] = [];

    for (let i = 0; i < 6; i++) {
        const start = i * 6;
        const i0 = index.getX(start);
        const i1 = index.getX(start + 1);
        const i2 = index.getX(start + 2);

        const p0 = new THREE.Vector3(pos.getX(i0), pos.getY(i0), pos.getZ(i0));
        const p1 = new THREE.Vector3(pos.getX(i1), pos.getY(i1), pos.getZ(i1));
        const p2 = new THREE.Vector3(pos.getX(i2), pos.getY(i2), pos.getZ(i2));

        const uv0 = new THREE.Vector2(uv.getX(i0), uv.getY(i0));
        const uv1 = new THREE.Vector2(uv.getX(i1), uv.getY(i1));
        const uv2 = new THREE.Vector2(uv.getX(i2), uv.getY(i2));

        const dp1 = new THREE.Vector3().subVectors(p1, p0);
        const dp2 = new THREE.Vector3().subVectors(p2, p0);

        const du1 = uv1.x - uv0.x;
        const dv1 = uv1.y - uv0.y;
        const du2 = uv2.x - uv0.x;
        const dv2 = uv2.y - uv0.y;

        const det = du1 * dv2 - du2 * dv1;
        const tangent = new THREE.Vector3();
        const bitangent = new THREE.Vector3();

        if (Math.abs(det) > 1e-6) {
            tangent.set(
                (dp1.x * dv2 - dp2.x * dv1) / det,
                (dp1.y * dv2 - dp2.y * dv1) / det,
                (dp1.z * dv2 - dp2.z * dv1) / det
            ).normalize();

            bitangent.set(
                (dp2.x * du1 - dp1.x * du2) / det,
                (dp2.y * du1 - dp1.y * du2) / det,
                (dp2.z * du1 - dp1.z * du2) / det
            ).normalize();
        }

        axes.push({
            normal: VIEWCUBE_FACE_CONFIGS[i].dir.clone(),
            tangent,
            bitangent
        });
    }

    return axes;
}

/**
 * Creates 2D canvas textures for face rendering with high-contrast architectural colors.
 */
export function createFaceTexture(text: string, isHovered: boolean): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;

    // Background (Dark gray standard, elevated charcoal on hover)
    ctx.fillStyle = isHovered ? '#2d2a27' : '#1c1917';
    ctx.fillRect(0, 0, 256, 256);

    // Border highlight (Amber Yellow on hover)
    ctx.strokeStyle = isHovered ? '#f59e0b' : '#332f2b';
    ctx.lineWidth = isHovered ? 14 : 5;
    ctx.strokeRect(7, 7, 242, 242);

    // Label Text (Amber Yellow on hover, light neutral standard)
    ctx.fillStyle = isHovered ? '#f59e0b' : '#d6d3d1';
    ctx.font = 'bold 44px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 128, 128);

    const texture = new THREE.CanvasTexture(canvas);
    texture.center.set(0.5, 0.5);
    return texture;
}

// Temporary calculation vectors to prevent GC pressure
const tmpNorm = new THREE.Vector3();
const tmpU = new THREE.Vector3();
const tmpR = new THREE.Vector3();

/**
 * Evaluates candidate angles and updates face texture rotation matrices to keep labels upright.
 */
export function updateFaceOrientations(
    cubeQuaternion: THREE.Quaternion,
    faceAxes: FaceAxisData[],
    faceRotations: number[],
    faceTextures: FaceTexturePair[]
): void {
    for (let i = 0; i < 6; i++) {
        const axes = faceAxes[i];
        if (!axes) continue;

        // Check if face is visible to camera (normal points towards camera along +Z)
        tmpNorm.copy(axes.normal).applyQuaternion(cubeQuaternion);
        if (tmpNorm.z <= 0.05) continue;

        let bestAngle = 0;
        let maxScore = -Infinity;
        const currentAngle = faceRotations[i];
        let currentScore = -Infinity;

        for (const angle of VIEWCUBE_CANDIDATE_ANGLES) {
            const cos = Math.cos(angle);
            const sin = Math.sin(angle);

            // Rotated Texture Up in local coordinates: cos * B - sin * T
            tmpU.copy(axes.bitangent).multiplyScalar(cos)
                .addScaledVector(axes.tangent, -sin)
                .applyQuaternion(cubeQuaternion);

            // Rotated Texture Right in local coordinates: cos * T + sin * B
            tmpR.copy(axes.tangent).multiplyScalar(cos)
                .addScaledVector(axes.bitangent, sin)
                .applyQuaternion(cubeQuaternion);

            // Score: prefer upright on screen (+Y), break ties with left-to-right (+X)
            const score = tmpU.y + 0.05 * tmpR.x;

            if (angle === currentAngle) {
                currentScore = score;
            }
            if (score > maxScore) {
                maxScore = score;
                bestAngle = angle;
            }
        }

        // Apply hysteresis (0.15 threshold) to prevent jitter near 45-degree angle
        if (bestAngle !== currentAngle && maxScore > currentScore + 0.15) {
            faceRotations[i] = bestAngle;
            const tex = faceTextures[i];
            tex.normal.rotation = bestAngle;
            tex.normal.updateMatrix();
            tex.hover.rotation = bestAngle;
            tex.hover.updateMatrix();
        }
    }
}
