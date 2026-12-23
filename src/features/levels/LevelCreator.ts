import * as THREE from 'three';
import * as OBC from '@thatopen/components';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { getNormalizedPointerCoords } from '../../shared/DOMUtils';
import { calculateDynamicSnapRadius, findClosestSnappedVertex } from '../../shared/SnapUtils';
import { formatMeasurement } from '../../shared/UnitUtils';
import type { UnitMode } from '../../shared/Types';
import { ViewportManager } from '../viewports/ViewportManager';

/**
 * LevelCreator
 * Interactive 3D point picker for creating horizontal building levels at a clicked Z elevation.
 */
export class LevelCreator {
    private world: OBC.World;
    private container: HTMLElement;
    private enabled = false;
    private raycaster = new THREE.Raycaster();
    private snapMarker: CSS2DObject;
    private previewLabel: CSS2DObject;
    private previewLabelEl: HTMLElement;
    private previewPlaneLine: THREE.Line;
    private rafPending = false;
    private currentUnitMode: UnitMode = 'auto';
    private modelUnitId = 4;

    private static readonly _scratchVec2 = new THREE.Vector2();
    private static readonly _scratchBox = new THREE.Box3();
    private static readonly _scratchTarget = new THREE.Vector3();

    constructor(world: OBC.World, container: HTMLElement) {
        this.world = world;
        this.container = container;

        const snapDiv = document.createElement('div');
        snapDiv.className = 'tp-snap-marker';
        this.snapMarker = new CSS2DObject(snapDiv);
        this.snapMarker.visible = false;
        this.snapMarker.userData = { isHelper: true, isGizmo: true };
        this.world.scene.three.add(this.snapMarker);

        this.previewLabelEl = document.createElement('div');
        this.previewLabelEl.className = 'level-badge-pill';
        this.previewLabel = new CSS2DObject(this.previewLabelEl);
        this.previewLabel.visible = false;
        this.previewLabel.userData = { isHelper: true, isGizmo: true };
        this.world.scene.three.add(this.previewLabel);

        const pts = [
            new THREE.Vector3(-5, -5, 0),
            new THREE.Vector3(5, -5, 0),
            new THREE.Vector3(5, 5, 0),
            new THREE.Vector3(-5, 5, 0),
            new THREE.Vector3(-5, -5, 0)
        ];
        const geo = new THREE.BufferGeometry().setFromPoints(pts);
        const mat = new THREE.LineBasicMaterial({
            color: 0xf59e0b,
            transparent: true,
            opacity: 0.85,
            depthTest: false
        });
        this.previewPlaneLine = new THREE.Line(geo, mat);
        this.previewPlaneLine.visible = false;
        this.previewPlaneLine.userData = { isHelper: true, isGizmo: true };
        this.world.scene.three.add(this.previewPlaneLine);
    }

    public setEnabled(active: boolean): void {
        this.enabled = active;
        if (!active) {
            this.hidePreview();
        }
    }

    public isEnabled(): boolean {
        return this.enabled;
    }

    public setUnitSettings(unitId: number, mode: UnitMode): void {
        this.modelUnitId = unitId;
        this.currentUnitMode = mode;
    }

    public hidePreview(): void {
        this.snapMarker.visible = false;
        this.previewLabel.visible = false;
        this.previewPlaneLine.visible = false;
    }

    public getPickedPoint(event: MouseEvent): THREE.Vector3 | null {
        const vm = ViewportManager.getInstance();
        let camera: THREE.Camera = this.world.camera.three;
        if (vm) {
            const target = vm.resolvePointerTarget(event);
            LevelCreator._scratchVec2.copy(target.ndc);
            camera = target.camera;
        } else {
            getNormalizedPointerCoords(event, this.container, LevelCreator._scratchVec2);
        }

        this.raycaster.setFromCamera(LevelCreator._scratchVec2, camera);
        (this.raycaster as any).firstHitOnly = true;

        const meshes = Array.from(this.world.meshes).filter(
            (m) => m.visible && (m as any).geometry && !m.userData?.isHelper && !m.userData?.isGizmo
        );
        if (meshes.length === 0) return null;

        const box = LevelCreator._scratchBox;
        const candidates = meshes.filter((m) => {
            const geo = (m as any).geometry;
            if (geo?.boundingBox) {
                box.copy(geo.boundingBox).applyMatrix4(m.matrixWorld);
                return this.raycaster.ray.intersectsBox(box);
            }
            return true;
        });

        const targetMeshes = candidates.length > 0 ? candidates : meshes;
        const intersects = this.raycaster.intersectObjects(targetMeshes, true);
        const hitPoint = intersects.length > 0 ? intersects[0].point.clone() : null;

        const controls = this.world.camera?.controls as any;
        const viewHeight = this.container.clientHeight || window.innerHeight;
        let dist = 15;
        if (controls?.getTarget) {
            controls.getTarget(LevelCreator._scratchTarget);
            dist = camera.position.distanceTo(LevelCreator._scratchTarget);
        } else if (hitPoint) {
            dist = camera.position.distanceTo(hitPoint);
        }

        const snapRadius = calculateDynamicSnapRadius(camera, viewHeight, dist, 18);
        const snapped = findClosestSnappedVertex(this.raycaster.ray, targetMeshes, snapRadius);
        if (snapped && (!hitPoint || snapped.distanceTo(hitPoint) <= snapRadius * 1.5)) {
            return snapped;
        }

        return hitPoint;
    }

    public updatePreview(event: MouseEvent): void {
        if (!this.enabled) return;
        if (this.rafPending) return;
        this.rafPending = true;
        requestAnimationFrame(() => { this.rafPending = false; });

        const point = this.getPickedPoint(event);
        if (!point) {
            this.hidePreview();
            return;
        }

        this.snapMarker.position.copy(point);
        this.snapMarker.visible = true;

        const formatted = formatMeasurement(point.z, this.modelUnitId, this.currentUnitMode);
        const prefix = point.z >= 0 ? '+' : '';
        this.previewLabelEl.textContent = `Level ${prefix}${formatted}`;
        this.previewLabel.position.set(point.x, point.y, point.z);
        this.previewLabel.visible = true;

        this.previewPlaneLine.position.set(point.x, point.y, point.z);
        this.previewPlaneLine.visible = true;
    }

    public dispose(): void {
        this.hidePreview();
        [this.snapMarker, this.previewLabel, this.previewPlaneLine].forEach((obj) => {
            if (obj.parent) obj.parent.remove(obj);
        });
        if (this.snapMarker.element?.parentNode) this.snapMarker.element.parentNode.removeChild(this.snapMarker.element);
        if (this.previewLabel.element?.parentNode) this.previewLabel.element.parentNode.removeChild(this.previewLabel.element);
        this.previewPlaneLine.geometry.dispose();
        (this.previewPlaneLine.material as THREE.Material).dispose();
    }
}
