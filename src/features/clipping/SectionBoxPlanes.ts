import * as THREE from 'three';
import { ClippedEdgesManager } from './ClippedEdgesManager';
import { sanitizeMeshMaterials } from '../../shared/Materials';
import { showToast } from '../../shared/DOMUtils';

export class SectionBoxPlanes {
    public planes: THREE.Plane[] = [
        new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0), // +X
        new THREE.Plane(new THREE.Vector3(1, 0, 0), 0),  // -X
        new THREE.Plane(new THREE.Vector3(0, -1, 0), 0), // +Y
        new THREE.Plane(new THREE.Vector3(0, 1, 0), 0),  // -Y
        new THREE.Plane(new THREE.Vector3(0, 0, -1), 0), // +Z
        new THREE.Plane(new THREE.Vector3(0, 0, 1), 0)   // -Z
    ];

    public isSlicingEnabled = false;
    public invertedAxes = { x: false, y: false, z: false };

    public updatePlanes(
        boxCenter: THREE.Vector3,
        boxHalfExtents: THREE.Vector3,
        boxQuaternion: THREE.Quaternion,
        world: any,
        candidateMeshes: THREE.Mesh[],
        clippedEdgesManager: ClippedEdgesManager
    ): void {
        const c = boxCenter;
        const h = boxHalfExtents;

        const ux = new THREE.Vector3(1, 0, 0).applyQuaternion(boxQuaternion);
        const uy = new THREE.Vector3(0, 1, 0).applyQuaternion(boxQuaternion);
        const uz = new THREE.Vector3(0, 0, 1).applyQuaternion(boxQuaternion);

        const signX = this.invertedAxes.x ? -1 : 1;
        const signY = this.invertedAxes.y ? -1 : 1;
        const signZ = this.invertedAxes.z ? -1 : 1;

        const cleanZero = (n: number) => (Math.abs(n) < 1e-9 ? 0 : n);

        this.planes[0].set(ux.clone().multiplyScalar(-1 * signX), cleanZero((ux.dot(c) + h.x) * signX));
        this.planes[1].set(ux.clone().multiplyScalar(1 * signX), cleanZero((-ux.dot(c) + h.x) * signX));
        this.planes[2].set(uy.clone().multiplyScalar(-1 * signY), cleanZero((uy.dot(c) + h.y) * signY));
        this.planes[3].set(uy.clone().multiplyScalar(1 * signY), cleanZero((-uy.dot(c) + h.y) * signY));
        this.planes[4].set(uz.clone().multiplyScalar(-1 * signZ), cleanZero((uz.dot(c) + h.z) * signZ));
        this.planes[5].set(uz.clone().multiplyScalar(1 * signZ), cleanZero((-uz.dot(c) + h.z) * signZ));

        if (this.isSlicingEnabled) {
            this.applyPlanesToMeshes(true, candidateMeshes, clippedEdgesManager);
            const renderer = world?.renderer?.three as THREE.WebGLRenderer | undefined;
            if (renderer?.shadowMap) {
                renderer.shadowMap.needsUpdate = true;
            }
        }
    }

    public applyPlanesToMeshes(
        enabled: boolean,
        candidateMeshes: THREE.Mesh[],
        clippedEdgesManager: ClippedEdgesManager
    ): void {
        const activePlanes = enabled ? this.planes : [];

        for (const mesh of candidateMeshes) {
            sanitizeMeshMaterials(mesh);
            const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            for (const mat of mats) {
                if (mat) {
                    mat.clippingPlanes = activePlanes;
                    mat.clipIntersection = false;
                    mat.clipShadows = true;
                    mat.needsUpdate = true;
                }
            }
        }

        if (enabled) {
            clippedEdgesManager.updatePlanes(this.planes);
        } else {
            clippedEdgesManager.clear();
        }
    }

    public setSlicingEnabled(
        enabled: boolean,
        world: any,
        candidateMeshes: THREE.Mesh[],
        clippedEdgesManager: ClippedEdgesManager
    ): void {
        this.isSlicingEnabled = enabled;

        const labelToolbar = document.getElementById('label-clipper-toggle');
        const btnToolbar = document.getElementById('btn-clipper-toggle');
        if (labelToolbar) {
            labelToolbar.textContent = enabled ? 'Cut: ON' : 'Cut: OFF';
        }
        if (btnToolbar) {
            btnToolbar.classList.toggle('active', enabled);
        }

        const renderer = world?.renderer?.three as THREE.WebGLRenderer | undefined;
        if (renderer) {
            renderer.localClippingEnabled = enabled;
            if (renderer.shadowMap) {
                renderer.shadowMap.needsUpdate = true;
            }
        }

        this.applyPlanesToMeshes(enabled, candidateMeshes, clippedEdgesManager);
    }

    public toggleInvertAxis(
        axis: 'x' | 'y' | 'z',
        world: any,
        boxCenter: THREE.Vector3,
        boxHalfExtents: THREE.Vector3,
        boxQuaternion: THREE.Quaternion,
        candidateMeshes: THREE.Mesh[],
        clippedEdgesManager: ClippedEdgesManager
    ): void {
        this.invertedAxes[axis] = !this.invertedAxes[axis];
        this.updatePlanes(boxCenter, boxHalfExtents, boxQuaternion, world, candidateMeshes, clippedEdgesManager);

        const btn = document.getElementById(`btn-box-invert-${axis}`);
        if (btn) {
            btn.classList.toggle('active', this.invertedAxes[axis]);
        }
        showToast(`Toggled ${axis.toUpperCase()} clipping axis`, 'info');

        if (axis === 'z') {
            const controls = (world?.camera?.controls as any);
            if (controls) {
                const target = new THREE.Vector3();
                controls.getTarget(target);
                const currentPos = new THREE.Vector3();
                controls.getPosition(currentPos);
                const dist = Math.max(currentPos.distanceTo(target), 10);

                if (typeof controls.setFocalOffset === 'function') {
                    controls.setFocalOffset(0, 0, 0, false);
                }

                if (this.invertedAxes.z) {
                    controls.setLookAt(
                        target.x, target.y + 0.0001, target.z - dist,
                        target.x, target.y, target.z,
                        true
                    );
                } else {
                    controls.setLookAt(
                        target.x, target.y - 0.0001, target.z + dist,
                        target.x, target.y, target.z,
                        true
                    );
                }
            }
        }
    }
}
