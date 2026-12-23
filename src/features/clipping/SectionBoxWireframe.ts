import * as THREE from 'three';

/**
 * SectionBoxWireframe
 * Encapsulates the 12-segment 3D wireframe box boundary that visualizes the section volume.
 */
export class SectionBoxWireframe {
    public lineGeometry: THREE.BufferGeometry;
    public linePositions: Float32Array;
    public lineSegments: THREE.LineSegments;

    constructor() {
        this.linePositions = new Float32Array(72);
        this.lineGeometry = new THREE.BufferGeometry();
        this.lineGeometry.setAttribute('position', new THREE.BufferAttribute(this.linePositions, 3));

        const lineMaterial = new THREE.LineBasicMaterial({
            color: 0x000000,
            linewidth: 2,
            depthTest: false,
            transparent: true,
            opacity: 0.95
        });

        this.lineSegments = new THREE.LineSegments(this.lineGeometry, lineMaterial);
        this.lineSegments.renderOrder = 1000;
        this.lineSegments.userData = { isHelper: true, isGizmo: true };
    }

    public update(halfExtents: THREE.Vector3): void {
        const hx = halfExtents.x;
        const hy = halfExtents.y;
        const hz = halfExtents.z;

        const p = this.linePositions;
        let idx = 0;

        // 4 X-parallel lines
        p[idx++] = -hx; p[idx++] = -hy; p[idx++] = -hz;   p[idx++] = hx; p[idx++] = -hy; p[idx++] = -hz;
        p[idx++] = -hx; p[idx++] = hy;  p[idx++] = -hz;   p[idx++] = hx; p[idx++] = hy;  p[idx++] = -hz;
        p[idx++] = -hx; p[idx++] = -hy; p[idx++] = hz;    p[idx++] = hx; p[idx++] = -hy; p[idx++] = hz;
        p[idx++] = -hx; p[idx++] = hy;  p[idx++] = hz;    p[idx++] = hx; p[idx++] = hy;  p[idx++] = hz;

        // 4 Y-parallel lines
        p[idx++] = -hx; p[idx++] = -hy; p[idx++] = -hz;   p[idx++] = -hx; p[idx++] = hy; p[idx++] = -hz;
        p[idx++] = hx;  p[idx++] = -hy; p[idx++] = -hz;   p[idx++] = hx;  p[idx++] = hy; p[idx++] = -hz;
        p[idx++] = -hx; p[idx++] = -hy; p[idx++] = hz;    p[idx++] = -hx; p[idx++] = hy; p[idx++] = hz;
        p[idx++] = hx;  p[idx++] = -hy; p[idx++] = hz;    p[idx++] = hx;  p[idx++] = hy; p[idx++] = hz;

        // 4 Z-parallel lines
        p[idx++] = -hx; p[idx++] = -hy; p[idx++] = -hz;   p[idx++] = -hx; p[idx++] = -hy; p[idx++] = hz;
        p[idx++] = hx;  p[idx++] = -hy; p[idx++] = -hz;   p[idx++] = hx;  p[idx++] = -hy; p[idx++] = hz;
        p[idx++] = -hx; p[idx++] = hy;  p[idx++] = -hz;   p[idx++] = -hx; p[idx++] = hy;  p[idx++] = hz;
        p[idx++] = hx;  p[idx++] = hy;  p[idx++] = -hz;   p[idx++] = hx;  p[idx++] = hy;  p[idx++] = hz;

        const attr = this.lineGeometry.getAttribute('position') as THREE.BufferAttribute;
        attr.needsUpdate = true;
    }

    public dispose(): void {
        this.lineGeometry.dispose();
        (this.lineSegments.material as THREE.Material).dispose();
    }
}
