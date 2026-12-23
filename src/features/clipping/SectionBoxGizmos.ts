import * as THREE from 'three';

export type DragFace = '+x' | '-x' | '+y' | '-y' | '+z' | '-z';

/**
 * SectionBoxGizmos
 * Creates and manages the 6 interactive 3D center handles for section box faces.
 * Provides hit testing, outward normal vector evaluation, and delta dimension calculations.
 */
export class SectionBoxGizmos {
    private faceGizmos: Map<DragFace, THREE.Group> = new Map();
    private parentGroup: THREE.Group | null = null;

    /**
     * Initializes the 6 interactive center 3D gizmos on the section box group.
     */
    public init(parentGroup: THREE.Group): void {
        this.parentGroup = parentGroup;
        const faces: DragFace[] = ['+x', '-x', '+y', '-y', '+z', '-z'];

        for (const face of faces) {
            const gizmoGroup = new THREE.Group();
            gizmoGroup.name = `SectionBoxFaceGizmo_${face}`;
            gizmoGroup.userData = { isHelper: true, isGizmo: true, isSectionBox: true, face, isHandleGizmo: true };

            // Stem cylinder (points along local +Y)
            const stemGeo = new THREE.CylinderGeometry(0.08, 0.08, 0.7, 16);
            stemGeo.translate(0, 0.35, 0);
            const stemMat = new THREE.MeshBasicMaterial({
                color: 0x18181b,
                depthTest: false,
                transparent: true,
                opacity: 0.95
            });
            const stemMesh = new THREE.Mesh(stemGeo, stemMat);
            stemMesh.name = `SectionBoxStem_${face}`;
            stemMesh.renderOrder = 2000;
            stemMesh.userData = { isHelper: true, isGizmo: true, isSectionBox: true, face };
            gizmoGroup.add(stemMesh);

            // Cone head pointer
            const coneGeo = new THREE.ConeGeometry(0.24, 0.45, 16);
            coneGeo.translate(0, 0.7 + 0.225, 0);
            const coneMat = new THREE.MeshBasicMaterial({
                color: 0x18181b,
                depthTest: false,
                transparent: true,
                opacity: 0.95
            });
            const coneMesh = new THREE.Mesh(coneGeo, coneMat);
            coneMesh.name = `SectionBoxCone_${face}`;
            coneMesh.renderOrder = 2000;
            coneMesh.userData = { isHelper: true, isGizmo: true, isSectionBox: true, face };
            gizmoGroup.add(coneMesh);

            // Center base circular disc on the plane surface
            const discGeo = new THREE.RingGeometry(0.04, 0.32, 24);
            discGeo.rotateX(-Math.PI / 2);
            const discMat = new THREE.MeshBasicMaterial({
                color: 0x18181b,
                side: THREE.DoubleSide,
                depthTest: false,
                transparent: true,
                opacity: 0.9
            });
            const discMesh = new THREE.Mesh(discGeo, discMat);
            discMesh.name = `SectionBoxDisc_${face}`;
            discMesh.renderOrder = 2000;
            discMesh.userData = { isHelper: true, isGizmo: true, isSectionBox: true, face };
            gizmoGroup.add(discMesh);

            // Outer white contrast ring around the base disc
            const ringGeo = new THREE.RingGeometry(0.32, 0.38, 24);
            ringGeo.rotateX(-Math.PI / 2);
            const ringMat = new THREE.MeshBasicMaterial({
                color: 0xffffff,
                side: THREE.DoubleSide,
                depthTest: false,
                transparent: true,
                opacity: 0.95
            });
            const ringMesh = new THREE.Mesh(ringGeo, ringMat);
            ringMesh.renderOrder = 2001;
            ringMesh.userData = { isHelper: true, isGizmo: true, face };
            gizmoGroup.add(ringMesh);

            // Small sphere knob at base
            const knobGeo = new THREE.SphereGeometry(0.12, 16, 16);
            const knobMat = new THREE.MeshBasicMaterial({
                color: 0xffffff,
                depthTest: false,
                transparent: true,
                opacity: 0.95
            });
            const knobMesh = new THREE.Mesh(knobGeo, knobMat);
            knobMesh.renderOrder = 2002;
            knobMesh.userData = { isHelper: true, isGizmo: true, face };
            gizmoGroup.add(knobMesh);

            // Generous hit pickup sphere for effortless grab from any camera angle
            const pickGeo = new THREE.SphereGeometry(0.75, 12, 12);
            const pickMat = new THREE.MeshBasicMaterial({
                colorWrite: false,
                depthWrite: false,
                transparent: true,
                opacity: 0
            });
            const pickMesh = new THREE.Mesh(pickGeo, pickMat);
            pickMesh.name = `GizmoHitPick_${face}`;
            pickMesh.userData = { isHelper: true, isGizmo: true, face, isHandleGizmo: true };
            pickMesh.renderOrder = 2005;
            gizmoGroup.add(pickMesh);

            this.faceGizmos.set(face, gizmoGroup);
            parentGroup.add(gizmoGroup);
        }
    }

    /**
     * Updates face gizmo positions, orientations, and hover scales.
     */
    public update(
        halfExtents: THREE.Vector3,
        activeFace: DragFace | null,
        hoveredFace: DragFace | null
    ): void {
        const hx = halfExtents.x;
        const hy = halfExtents.y;
        const hz = halfExtents.z;

        const dx = Math.max(0.001, hx * 2);
        const dy = Math.max(0.001, hy * 2);
        const dz = Math.max(0.001, hz * 2);

        const minDim = Math.min(dx, dy, dz);
        const baseGizmoScale = Math.max(0.35, Math.min(2.5, minDim * 0.16));

        const updateFace = (face: DragFace, pos: THREE.Vector3, normal: THREE.Vector3) => {
            const gz = this.faceGizmos.get(face);
            if (!gz) return;
            gz.position.copy(pos);
            gz.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal);

            let s = baseGizmoScale;
            if (activeFace === face) {
                s *= 1.35;
            } else if (hoveredFace === face) {
                s *= 1.2;
            }
            gz.scale.set(s, s, s);
        };

        updateFace('+x', new THREE.Vector3(hx, 0, 0), new THREE.Vector3(1, 0, 0));
        updateFace('-x', new THREE.Vector3(-hx, 0, 0), new THREE.Vector3(-1, 0, 0));
        updateFace('+y', new THREE.Vector3(0, hy, 0), new THREE.Vector3(0, 1, 0));
        updateFace('-y', new THREE.Vector3(0, -hy, 0), new THREE.Vector3(0, -1, 0));
        updateFace('+z', new THREE.Vector3(0, 0, hz), new THREE.Vector3(0, 0, 1));
        updateFace('-z', new THREE.Vector3(0, 0, -hz), new THREE.Vector3(0, 0, -1));
    }

    /**
     * Returns all face gizmo groups for raycasting.
     */
    public getGizmoGroups(): THREE.Group[] {
        return Array.from(this.faceGizmos.values());
    }

    /**
     * Finds the face hit by a raycast intersection.
     */
    public findHitFace(hits: THREE.Intersection[], boxGroup: THREE.Group): DragFace | null {
        if (hits.length === 0) return null;

        for (const hit of hits) {
            let topObj: THREE.Object3D | null = hit.object;
            while (topObj && !topObj.userData?.face && topObj.parent && topObj !== boxGroup) {
                topObj = topObj.parent;
            }
            if (topObj?.userData?.face) {
                return topObj.userData.face as DragFace;
            }
        }
        return null;
    }

    /**
     * Calculates outward normal vector for a given face in world space.
     */
    public getWorldFaceNormal(face: DragFace, boxQuaternion: THREE.Quaternion): THREE.Vector3 {
        let localNormal: THREE.Vector3;
        switch (face) {
            case '+x': localNormal = new THREE.Vector3(1, 0, 0); break;
            case '-x': localNormal = new THREE.Vector3(-1, 0, 0); break;
            case '+y': localNormal = new THREE.Vector3(0, 1, 0); break;
            case '-y': localNormal = new THREE.Vector3(0, -1, 0); break;
            case '+z': localNormal = new THREE.Vector3(0, 0, 1); break;
            case '-z': localNormal = new THREE.Vector3(0, 0, -1); break;
        }
        return localNormal.applyQuaternion(boxQuaternion).normalize();
    }

    /**
     * Calculates new dimension and center delta along a face normal.
     */
    public calculateDelta(
        face: DragFace,
        startDimensions: THREE.Vector3,
        delta: number
    ): { newHalfExtent: number; actualDelta: number } {
        const dim = (face === '+x' || face === '-x')
            ? startDimensions.x
            : (face === '+y' || face === '-y')
                ? startDimensions.y
                : startDimensions.z;

        const newDim = Math.max(0.2, dim + delta);
        const actualDelta = newDim - dim;
        return {
            newHalfExtent: newDim / 2,
            actualDelta
        };
    }

    /**
     * Disposes all gizmo geometries and materials.
     */
    public dispose(): void {
        for (const gizmo of this.faceGizmos.values()) {
            if (this.parentGroup) {
                this.parentGroup.remove(gizmo);
            }
            gizmo.traverse((c) => {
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
        this.faceGizmos.clear();
        this.parentGroup = null;
    }
}
