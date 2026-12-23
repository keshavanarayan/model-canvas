import * as THREE from 'three';
import { SectionBoxGizmos, type DragFace } from './SectionBoxGizmos';
import { SectionBoxRotationRings, type RotateAxis } from './SectionBoxRotationRings';
import { ViewportManager } from '../viewports/ViewportManager';

export interface SectionBoxInteractionHost {
    world: any;
    container: HTMLElement;
    boxGroup: THREE.Group;
    boxCenter: THREE.Vector3;
    boxHalfExtents: THREE.Vector3;
    boxBounds: THREE.Box3;
    boxQuaternion: THREE.Quaternion;
    boxRotation: THREE.Euler;
    gizmos: SectionBoxGizmos;
    rotationRings: SectionBoxRotationRings;
    isActiveTool: boolean;
    isExporting: boolean;
    syncBoundsFromCenterAndExtents: () => void;
    updatePlanes: () => void;
    updateVisualizer: () => void;
    pushHistoryState: (actionName: string, previousBounds?: THREE.Box3, previousQuaternion?: THREE.Quaternion) => void;
}

/**
 * SectionBoxInteraction
 * Encapsulates pointer interaction, raycasting, face gizmo dragging,
 * 3-axis rotation ring interaction, and hover cursor state management.
 */
export class SectionBoxInteraction {
    private host: SectionBoxInteractionHost;

    // Active & Hover State
    public activeDragFace: DragFace | null = null;
    public hoveredFace: DragFace | null = null;
    public activeRotateAxis: RotateAxis | null = null;
    public hoveredRotateAxis: RotateAxis | null = null;

    // Raycasting & Pointer Tracking
    private raycaster = new THREE.Raycaster();
    private pointer = new THREE.Vector2();

    // Face Dragging State
    private dragStartDimensions = new THREE.Vector3();
    private dragStartCenter = new THREE.Vector3();
    private dragStartPointerPos = new THREE.Vector3();
    private dragPlane = new THREE.Plane();
    private dragStartBoundsSnapshot = new THREE.Box3();

    // Rotation Dragging State
    private rotateDragPlane = new THREE.Plane();
    private dragStartRotVector = new THREE.Vector3();
    private dragStartQuaternion = new THREE.Quaternion();

    // Bound Event Handlers for Cleanup
    private onPointerDownBound: (e: PointerEvent) => void;
    private onPointerMoveBound: (e: PointerEvent) => void;
    private onPointerUpBound: (e: PointerEvent) => void;

    constructor(host: SectionBoxInteractionHost) {
        this.host = host;

        this.onPointerDownBound = this.handlePointerDown.bind(this);
        this.onPointerMoveBound = this.handlePointerMove.bind(this);
        this.onPointerUpBound = this.handlePointerUp.bind(this);

        this.host.container.addEventListener('pointerdown', this.onPointerDownBound);
        window.addEventListener('pointermove', this.onPointerMoveBound);
        window.addEventListener('pointerup', this.onPointerUpBound);
    }

    /**
     * Resets active and hovered drag/rotation selections.
     */
    public clearActiveState(): void {
        this.activeDragFace = null;
        this.activeRotateAxis = null;
        this.hoveredFace = null;
        this.hoveredRotateAxis = null;
        if (this.host.container) {
            this.host.container.style.cursor = 'default';
        }
    }

    /**
     * Handles pointerdown event for dragging face gizmos or 3-axis rotation rings.
     */
    private handlePointerDown(e: PointerEvent): void {
        if (!this.host.isActiveTool || e.button !== 0) return;

        const vm = ViewportManager.getInstance();
        let camera: THREE.Camera = this.host.world?.camera?.three;
        if (vm) {
            const target = vm.resolvePointerTarget(e);
            this.pointer.copy(target.ndc);
            camera = target.camera;
        } else {
            this.updatePointerCoords(e);
        }

        if (!camera) return;

        this.raycaster.setFromCamera(this.pointer, camera);

        const candidates: THREE.Object3D[] = [
            ...this.host.rotationRings.getRingGroups(),
            ...this.host.gizmos.getGizmoGroups()
        ];

        const hits = this.raycaster.intersectObjects(candidates, true);
        if (hits.length === 0) return;

        // Case A: Rotation Ring Hit
        const rotateAxis = this.host.rotationRings.findHitAxis(hits, this.host.boxGroup);
        if (rotateAxis) {
            e.stopPropagation();

            const controls = this.host.world?.camera?.controls;
            if (controls) controls.enabled = false;

            this.activeRotateAxis = rotateAxis;
            this.dragStartQuaternion.copy(this.host.boxQuaternion);
            this.dragStartBoundsSnapshot.copy(this.host.boxBounds);

            const worldAxis = this.host.rotationRings.getWorldRotationAxis(rotateAxis, this.host.boxQuaternion);
            const camDir = camera.getWorldDirection(new THREE.Vector3());
            let planeNormal = worldAxis.clone();
            if (Math.abs(camDir.dot(worldAxis)) < 0.15) {
                planeNormal.copy(camDir).negate();
            } else if (planeNormal.dot(camDir) > 0) {
                planeNormal.negate();
            }

            this.rotateDragPlane.setFromNormalAndCoplanarPoint(planeNormal, this.host.boxCenter);
            const hitPoint = hits[0].point;
            this.dragStartRotVector.copy(hitPoint).sub(this.host.boxCenter).normalize();

            this.host.updateVisualizer();
            this.host.container.style.cursor = 'grabbing';
            return;
        }

        // Case B: Face Gizmo Hit
        const face = this.host.gizmos.findHitFace(hits, this.host.boxGroup);
        if (face) {
            e.stopPropagation();

            const controls = this.host.world?.camera?.controls;
            if (controls) controls.enabled = false;

            this.activeDragFace = face;
            this.dragStartBoundsSnapshot.copy(this.host.boxBounds);
            this.dragStartCenter.copy(this.host.boxCenter);
            this.dragStartDimensions.set(
                this.host.boxHalfExtents.x * 2,
                this.host.boxHalfExtents.y * 2,
                this.host.boxHalfExtents.z * 2
            );

            const hitPoint = hits[0].point;
            const worldNormal = this.host.gizmos.getWorldFaceNormal(face, this.host.boxQuaternion);

            const camDir = camera.getWorldDirection(new THREE.Vector3());
            let planeNormal = new THREE.Vector3().crossVectors(worldNormal, camDir).cross(worldNormal).normalize();
            if (planeNormal.lengthSq() < 0.1) {
                planeNormal.copy(camDir).negate();
            }
            if (planeNormal.dot(camDir) > 0) {
                planeNormal.negate();
            }

            this.dragPlane.setFromNormalAndCoplanarPoint(planeNormal, hitPoint);
            this.dragStartPointerPos.copy(hitPoint);

            this.host.updateVisualizer();
            this.host.container.style.cursor = 'grabbing';
        }
    }

    /**
     * Handles pointermove for real-time face dragging and rotation ring interaction.
     */
    private handlePointerMove(e: PointerEvent): void {
        if (!this.host.isActiveTool) return;

        const vm = ViewportManager.getInstance();
        let camera: THREE.Camera = this.host.world?.camera?.three;
        if (vm) {
            const target = vm.resolvePointerTarget(e);
            this.pointer.copy(target.ndc);
            camera = target.camera;
        } else {
            this.updatePointerCoords(e);
        }

        if (!camera) return;

        this.raycaster.setFromCamera(this.pointer, camera);

        // 1. Active Rotation Ring Dragging
        if (this.activeRotateAxis) {
            const currentPoint = new THREE.Vector3();
            if (this.raycaster.ray.intersectPlane(this.rotateDragPlane, currentPoint)) {
                const currentVec = currentPoint.clone().sub(this.host.boxCenter).normalize();
                const nextQ = this.host.rotationRings.calculateDeltaRotation(
                    this.activeRotateAxis,
                    this.dragStartQuaternion,
                    this.dragStartRotVector,
                    currentVec,
                    e.shiftKey
                );
                this.host.boxQuaternion.copy(nextQ);
                this.host.boxRotation.setFromQuaternion(this.host.boxQuaternion, 'XYZ');

                this.host.updatePlanes();
                this.host.updateVisualizer();
            }
            return;
        }

        // 2. Active Face Plane Dragging
        if (this.activeDragFace) {
            const currentPoint = new THREE.Vector3();
            if (this.raycaster.ray.intersectPlane(this.dragPlane, currentPoint)) {
                const worldNormal = this.host.gizmos.getWorldFaceNormal(this.activeDragFace, this.host.boxQuaternion);
                const delta = currentPoint.clone().sub(this.dragStartPointerPos).dot(worldNormal);

                this.applyFaceDelta(this.activeDragFace, delta);
                this.host.updateVisualizer();
                this.host.updatePlanes();
            }
            return;
        }

        // 3. Hover testing
        const candidates: THREE.Object3D[] = [
            ...this.host.rotationRings.getRingGroups(),
            ...this.host.gizmos.getGizmoGroups()
        ];

        const hits = this.raycaster.intersectObjects(candidates, true);
        if (hits.length > 0) {
            const rotateAxis = this.host.rotationRings.findHitAxis(hits, this.host.boxGroup);
            if (rotateAxis) {
                if (this.hoveredRotateAxis !== rotateAxis) {
                    this.hoveredFace = null;
                    this.hoveredRotateAxis = rotateAxis;
                    this.host.updateVisualizer();
                    this.host.container.style.cursor = 'grab';
                }
                return;
            }

            const face = this.host.gizmos.findHitFace(hits, this.host.boxGroup);
            if (face) {
                if (this.hoveredFace !== face) {
                    this.hoveredRotateAxis = null;
                    this.hoveredFace = face;
                    this.host.updateVisualizer();
                    this.host.container.style.cursor = 'grab';
                }
                return;
            }
        }

        if (this.hoveredFace || this.hoveredRotateAxis) {
            this.hoveredFace = null;
            this.hoveredRotateAxis = null;
            this.host.updateVisualizer();
            this.host.container.style.cursor = 'default';
        }
    }

    /**
     * Handles pointerup to commit face drag or rotation and re-enable camera orbit.
     */
    private handlePointerUp(): void {
        if (this.activeRotateAxis) {
            const axis = this.activeRotateAxis;
            this.activeRotateAxis = null;

            const controls = this.host.world?.camera?.controls;
            if (controls) controls.enabled = true;

            this.host.updateVisualizer();
            this.host.container.style.cursor = 'default';

            this.host.pushHistoryState(
                `Rotate Section Box ${axis.toUpperCase()}`,
                this.dragStartBoundsSnapshot,
                this.dragStartQuaternion
            );
            return;
        }

        if (this.activeDragFace) {
            this.activeDragFace = null;

            const controls = this.host.world?.camera?.controls;
            if (controls) controls.enabled = true;

            this.host.updateVisualizer();
            this.host.container.style.cursor = 'default';

            this.host.pushHistoryState('Drag Section Box Face', this.dragStartBoundsSnapshot, this.host.boxQuaternion);
        }
    }

    /**
     * Applies delta movement along the face normal: expands/contracts dimensions
     * while shifting center so the opposite face stays fixed.
     */
    private applyFaceDelta(face: DragFace, delta: number): void {
        const worldNormal = this.host.gizmos.getWorldFaceNormal(face, this.host.boxQuaternion);
        const { newHalfExtent, actualDelta } = this.host.gizmos.calculateDelta(face, this.dragStartDimensions, delta);

        if (face === '+x' || face === '-x') {
            this.host.boxHalfExtents.x = newHalfExtent;
        } else if (face === '+y' || face === '-y') {
            this.host.boxHalfExtents.y = newHalfExtent;
        } else if (face === '+z' || face === '-z') {
            this.host.boxHalfExtents.z = newHalfExtent;
        }
        this.host.boxCenter.copy(this.dragStartCenter).addScaledVector(worldNormal, actualDelta / 2);

        if (this.host.boxQuaternion.equals(new THREE.Quaternion())) {
            this.host.syncBoundsFromCenterAndExtents();
        }
    }

    private updatePointerCoords(e: PointerEvent): void {
        const rect = this.host.container.getBoundingClientRect();
        this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    }

    /**
     * Cleans up all DOM listeners and restores container cursor.
     */
    public dispose(): void {
        this.host.container.removeEventListener('pointerdown', this.onPointerDownBound);
        window.removeEventListener('pointermove', this.onPointerMoveBound);
        window.removeEventListener('pointerup', this.onPointerUpBound);
        if (this.host.container) {
            this.host.container.style.cursor = 'default';
        }
    }
}
