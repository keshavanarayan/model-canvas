import * as THREE from 'three';

export type RotateAxis = 'x' | 'y' | 'z';

/**
 * SectionBoxRotationRings
 * Creates and manages the 3-axis rotation rings (Pitch X: Red, Roll Y: Green, Yaw Z: White).
 * Handles dynamic scale calculations, raycast hit detection, and delta angle math.
 */
export class SectionBoxRotationRings {
    private rotationRings: Map<RotateAxis, THREE.Group> = new Map();
    private ringMaterials: Map<RotateAxis, THREE.MeshBasicMaterial> = new Map();
    private parentGroup: THREE.Group | null = null;

    /**
     * Initializes the 3-axis rotation rings on the section box group.
     */
    public init(parentGroup: THREE.Group): void {
        this.parentGroup = parentGroup;
        const axes: RotateAxis[] = ['x', 'y', 'z'];

        for (const axis of axes) {
            const ringGroup = new THREE.Group();
            ringGroup.name = `SectionBoxRotationRing_${axis}`;
            ringGroup.userData = { isHelper: true, isGizmo: true, isSectionBox: true, rotateAxis: axis };

            // Distinct theme colors: strictly no blue and no yellow
            let color = 0xf4f4f5; // Z axis (Yaw): Neutral White/Silver
            if (axis === 'x') color = 0xef4444; // X axis (Pitch): Red
            if (axis === 'y') color = 0x22c55e; // Y axis (Roll): Emerald Green

            // Visible smooth torus ring (unit radius 1.0, scaled dynamically in updateScale)
            const ringGeo = new THREE.TorusGeometry(1.0, 0.02, 12, 64);
            const ringMat = new THREE.MeshBasicMaterial({
                color,
                transparent: true,
                opacity: 0.85,
                depthTest: false
            });
            this.ringMaterials.set(axis, ringMat);

            const ringMesh = new THREE.Mesh(ringGeo, ringMat);
            ringMesh.name = `SectionBoxRotationRingMesh_${axis}`;
            ringMesh.renderOrder = 2200;
            ringMesh.userData = { isHelper: true, isGizmo: true, isSectionBox: true, rotateAxis: axis };
            ringGroup.add(ringMesh);

            // Invisible thicker pick torus for effortless raycast hit testing
            const hitGeo = new THREE.TorusGeometry(1.0, 0.12, 8, 32);
            const hitMat = new THREE.MeshBasicMaterial({
                transparent: true,
                opacity: 0.001,
                depthTest: false
            });
            const hitMesh = new THREE.Mesh(hitGeo, hitMat);
            hitMesh.name = `SectionBoxRotationRingHitMesh_${axis}`;
            hitMesh.renderOrder = 2199;
            hitMesh.userData = { isHelper: true, isGizmo: true, isSectionBox: true, rotateAxis: axis };
            ringGroup.add(hitMesh);

            // Orient rings along their respective local normals
            if (axis === 'x') {
                ringGroup.rotation.set(0, Math.PI / 2, 0); // YZ plane
            } else if (axis === 'y') {
                ringGroup.rotation.set(Math.PI / 2, 0, 0); // XZ plane
            } else {
                ringGroup.rotation.set(0, 0, 0); // XY plane
            }

            this.rotationRings.set(axis, ringGroup);
            parentGroup.add(ringGroup);
        }
    }

    /**
     * Dynamically scales rotation rings so they maintain an optimal size in the viewport.
     */
    public updateScale(
        boxCenter: THREE.Vector3,
        halfExtents: THREE.Vector3,
        camera: THREE.Camera | null,
        activeAxis: RotateAxis | null,
        hoveredAxis: RotateAxis | null
    ): void {
        const hx = halfExtents.x;
        const hy = halfExtents.y;
        const hz = halfExtents.z;

        let ringRadius = 1.0;
        if (camera) {
            const dist = camera.position.distanceTo(boxCenter);
            if (camera instanceof THREE.PerspectiveCamera) {
                const fovFactor = Math.tan((camera.fov * Math.PI) / 360);
                ringRadius = dist * fovFactor * 0.08;
            } else if ((camera as any).isOrthographicCamera) {
                const orthoHeight = ((camera as any).top - (camera as any).bottom) / ((camera as any).zoom || 1);
                ringRadius = orthoHeight * 0.08;
            }
        }

        const minExtent = Math.min(hx, hy, hz);
        const maxExtent = Math.max(hx, hy, hz);
        const maxAllowed = Math.max(0.6, Math.min(minExtent * 0.75, maxExtent * 0.25, 3.0));
        ringRadius = Math.max(0.3, Math.min(ringRadius, maxAllowed));

        const axes: RotateAxis[] = ['x', 'y', 'z'];
        for (const axis of axes) {
            const ringGroup = this.rotationRings.get(axis);
            const mat = this.ringMaterials.get(axis);
            if (!ringGroup || !mat) continue;

            let s = ringRadius;
            if (activeAxis === axis) {
                s *= 1.08;
                mat.opacity = 1.0;
            } else if (hoveredAxis === axis) {
                s *= 1.04;
                mat.opacity = 1.0;
            } else {
                mat.opacity = 0.85;
            }

            ringGroup.scale.set(s, s, s);
        }
    }

    /**
     * Returns all rotation ring groups for raycasting.
     */
    public getRingGroups(): THREE.Group[] {
        return Array.from(this.rotationRings.values());
    }

    /**
     * Finds the rotation axis hit by a raycast intersection.
     */
    public findHitAxis(hits: THREE.Intersection[], boxGroup: THREE.Group): RotateAxis | null {
        if (hits.length === 0) return null;

        for (const hit of hits) {
            let topObj: THREE.Object3D | null = hit.object;
            while (topObj && !topObj.userData?.rotateAxis && topObj.parent && topObj !== boxGroup) {
                topObj = topObj.parent;
            }
            if (topObj?.userData?.rotateAxis) {
                return topObj.userData.rotateAxis as RotateAxis;
            }
        }
        return null;
    }

    /**
     * Calculates the rotation axis in world coordinates.
     */
    public getWorldRotationAxis(axis: RotateAxis, boxQuaternion: THREE.Quaternion): THREE.Vector3 {
        const localAxis = axis === 'x'
            ? new THREE.Vector3(1, 0, 0)
            : axis === 'y'
                ? new THREE.Vector3(0, 1, 0)
                : new THREE.Vector3(0, 0, 1);
        return localAxis.applyQuaternion(boxQuaternion).normalize();
    }

    /**
     * Calculates rotation quaternion change from dragging a rotation ring.
     */
    public calculateDeltaRotation(
        axis: RotateAxis,
        dragStartQuaternion: THREE.Quaternion,
        dragStartRotVector: THREE.Vector3,
        currentVec: THREE.Vector3,
        shiftKey: boolean
    ): THREE.Quaternion {
        const worldAxis = this.getWorldRotationAxis(axis, dragStartQuaternion);

        let deltaAngle = Math.atan2(
            new THREE.Vector3().crossVectors(dragStartRotVector, currentVec).dot(worldAxis),
            dragStartRotVector.dot(currentVec)
        );

        if (shiftKey) {
            const snapRad = (15 * Math.PI) / 180;
            deltaAngle = Math.round(deltaAngle / snapRad) * snapRad;
        }

        const deltaQ = new THREE.Quaternion().setFromAxisAngle(worldAxis, deltaAngle);
        return deltaQ.multiply(dragStartQuaternion);
    }

    /**
     * Disposes all rotation ring geometries and materials.
     */
    public dispose(): void {
        for (const ring of this.rotationRings.values()) {
            if (this.parentGroup) {
                this.parentGroup.remove(ring);
            }
            ring.traverse((c) => {
                if (c instanceof THREE.Mesh) {
                    c.geometry.dispose();
                    if (Array.isArray(c.material)) {
                        c.material.forEach((m) => m.dispose());
                    } else if (c.material) {
                        c.material.dispose();
                    }
                }
            });
        }
        this.rotationRings.clear();
        this.ringMaterials.clear();
        this.parentGroup = null;
    }
}
