import * as THREE from 'three';
import './section-box.css';
import { ClippedEdgesManager } from './ClippedEdgesManager';
import { SectionBoxExporter } from './SectionBoxExporter';
import { SectionBoxInteraction } from './SectionBoxInteraction';
import { SectionBoxWireframe } from './SectionBoxWireframe';
import { SectionBoxPlanes } from './SectionBoxPlanes';
import { SectionBoxGizmos } from './SectionBoxGizmos';
import { SectionBoxRotationRings, type RotateAxis } from './SectionBoxRotationRings';
import { eventBus } from '../../shared/EventBus';
import { historyManager } from '../../core/history/HistoryManager';
import { showToast } from '../../shared/DOMUtils';

export type { DragFace } from './SectionBoxGizmos';
export type { RotateAxis } from './SectionBoxRotationRings';

export interface SectionBoxState {
    enabled: boolean;
    center: { x: number; y: number; z: number };
    halfExtents: { x: number; y: number; z: number };
    quaternion: { x: number; y: number; z: number; w: number };
    bounds?: {
        min: { x: number; y: number; z: number };
        max: { x: number; y: number; z: number };
    };
    invertedAxes?: { x: boolean; y: boolean; z: boolean };
}

/**
 * SectionBoxController
 * Coordinates 6-sided 3D Section Box clipping with modular subsystems:
 * wireframe boundary lines, face center gizmos, 3-axis rotation rings,
 * clipping planes, and AutoCAD 2D DXF vector export.
 * Strictly enforces AEC Z-Up convention (+Z Up, +Y North, +X East).
 */
export class SectionBoxController {
    public world: any;
    public scene: THREE.Scene;
    public container: HTMLElement;
    public clippedEdgesManager: ClippedEdgesManager;

    // Mathematical bounding boxes and orientation
    public modelBounds = new THREE.Box3(new THREE.Vector3(-10, -10, -10), new THREE.Vector3(10, 10, 10));
    public boxBounds = new THREE.Box3(new THREE.Vector3(-10, -10, -10), new THREE.Vector3(10, 10, 10));

    // 3D Center, Extents, and Orientation
    public boxCenter = new THREE.Vector3(0, 0, 0);
    public boxHalfExtents = new THREE.Vector3(10, 10, 10);
    public boxRotation = new THREE.Euler(0, 0, 0, 'XYZ');
    public boxQuaternion = new THREE.Quaternion();

    public isActiveTool = false;
    public isExporting = false;
    public isGizmoVisible = true;

    // Modular Subsystems
    public boxGroup: THREE.Group;
    public wireframe: SectionBoxWireframe;
    public planesManager: SectionBoxPlanes;
    public gizmos: SectionBoxGizmos;
    public rotationRings: SectionBoxRotationRings;
    public interaction: SectionBoxInteraction;

    private storeyCutOffset = 1.4;

    public get planes(): THREE.Plane[] {
        return this.planesManager.planes;
    }

    public get isSlicingEnabled(): boolean {
        return this.planesManager.isSlicingEnabled;
    }

    public get invertedAxes(): { x: boolean; y: boolean; z: boolean } {
        return this.planesManager.invertedAxes;
    }

    constructor(world: any, container: HTMLElement, clippedEdgesManager: ClippedEdgesManager) {
        this.world = world;
        this.scene = world.scene?.three || world.scene || world;
        this.container = container;
        this.clippedEdgesManager = clippedEdgesManager;

        this.boxGroup = new THREE.Group();
        this.boxGroup.name = 'Prevue-SectionBoxGroup';
        this.boxGroup.userData = { isHelper: true, isGizmo: true };
        this.boxGroup.visible = false;

        // Initialize Modular Subsystems
        this.wireframe = new SectionBoxWireframe();
        this.boxGroup.add(this.wireframe.lineSegments);

        this.planesManager = new SectionBoxPlanes();

        this.gizmos = new SectionBoxGizmos();
        this.gizmos.init(this.boxGroup);

        this.rotationRings = new SectionBoxRotationRings();
        this.rotationRings.init(this.boxGroup);

        this.interaction = new SectionBoxInteraction(this);

        this.scene.add(this.boxGroup);

        // Dynamically scale rotation rings when camera orbits or zooms
        const cameraControls = this.world?.camera?.controls;
        if (cameraControls && cameraControls.addEventListener) {
            const onCameraMotion = () => {
                if (this.isActiveTool && this.boxGroup.visible) {
                    this.rotationRings.updateScale(
                        this.boxCenter,
                        this.boxHalfExtents,
                        this.world?.camera?.three,
                        this.interaction.activeRotateAxis,
                        this.interaction.hoveredRotateAxis
                    );
                }
            };
            cameraControls.addEventListener('control', onCameraMotion);
            cameraControls.addEventListener('update', onCameraMotion);
            cameraControls.addEventListener('wake', onCameraMotion);
        }
    }

    public rotateBy(axis: RotateAxis, degrees: number): void {
        const rad = (degrees * Math.PI) / 180;
        const worldAxis = this.rotationRings.getWorldRotationAxis(axis, this.boxQuaternion);
        const deltaQ = new THREE.Quaternion().setFromAxisAngle(worldAxis, rad);

        const oldBounds = this.boxBounds.clone();
        const oldQ = this.boxQuaternion.clone();

        this.boxQuaternion.premultiply(deltaQ);
        this.boxRotation.setFromQuaternion(this.boxQuaternion, 'XYZ');

        this.updatePlanes();
        this.updateVisualizer();

        this.pushHistoryState(
            `Rotate Section Box ${degrees > 0 ? '+' : ''}${degrees}° ${axis.toUpperCase()}`,
            oldBounds,
            oldQ
        );
        showToast(`Rotated box ${degrees > 0 ? '+' : ''}${degrees}° on ${axis.toUpperCase()}`, 'info');
    }

    public resetRotation(): void {
        const oldBounds = this.boxBounds.clone();
        const oldQ = this.boxQuaternion.clone();

        this.boxQuaternion.identity();
        this.boxRotation.set(0, 0, 0, 'XYZ');

        this.syncBoundsFromCenterAndExtents();
        this.updatePlanes();
        this.updateVisualizer();

        this.pushHistoryState('Reset Section Box Rotation', oldBounds, oldQ);
        showToast('Section box rotation reset to 0°', 'info');
    }

    public toggleInvertAxis(axis: 'x' | 'y' | 'z'): void {
        this.planesManager.toggleInvertAxis(
            axis,
            this.world,
            this.boxCenter,
            this.boxHalfExtents,
            this.boxQuaternion,
            this.getCandidateMeshes(),
            this.clippedEdgesManager
        );
    }

    public toggleCutOffset(): number {
        this.storeyCutOffset = this.storeyCutOffset === 1.4 ? 0.0 : 1.4;
        const btn = document.getElementById('btn-box-cut-offset');
        if (btn) {
            btn.classList.toggle('active', this.storeyCutOffset === 1.4);
            const span = btn.querySelector('span');
            if (span) {
                span.textContent = this.storeyCutOffset === 1.4 ? 'Cut: +1.4m' : 'Cut: Level (0m)';
            }
        }
        showToast(`Storey cut height set to ${this.storeyCutOffset === 1.4 ? '+1.4m (Standard Plan)' : 'Level only (0m)'}`, 'info');
        eventBus.emit('STOREY_CUT_OFFSET_CHANGED', { offset: this.storeyCutOffset });
        return this.storeyCutOffset;
    }

    public setActive(active: boolean): void {
        this.isActiveTool = active;
        this.boxGroup.visible = active && this.isGizmoVisible;

        if (active) {
            this.rotationRings.updateScale(
                this.boxCenter,
                this.boxHalfExtents,
                this.world?.camera?.three,
                this.interaction.activeRotateAxis,
                this.interaction.hoveredRotateAxis
            );
            if (typeof this.clippedEdgesManager.warmRemainingMeshes === 'function') {
                this.clippedEdgesManager.warmRemainingMeshes();
            }
            this.setSlicingEnabled(true);
        }
    }

    public toggleGizmoVisibility(): boolean {
        return this.setGizmoVisible(!this.isGizmoVisible);
    }

    public setGizmoVisible(visible: boolean): boolean {
        this.isGizmoVisible = visible;
        this.boxGroup.visible = this.isActiveTool && this.isGizmoVisible;

        const label = document.getElementById('label-box-toggle-gizmo');
        if (label) {
            label.textContent = this.isGizmoVisible ? 'Gizmo: ON' : 'Gizmo: OFF';
        }
        const btn = document.getElementById('btn-box-toggle-gizmo');
        if (btn) {
            btn.classList.toggle('active', !this.isGizmoVisible);
        }

        showToast(this.isGizmoVisible ? 'Section gizmo visible' : 'Section gizmo hidden (cuts retained)', 'info');
        return this.isGizmoVisible;
    }

    public syncCenterAndExtentsFromBounds(): void {
        this.boxCenter.copy(this.boxBounds.min).add(this.boxBounds.max).multiplyScalar(0.5);
        this.boxHalfExtents.copy(this.boxBounds.max).sub(this.boxBounds.min).multiplyScalar(0.5);
    }

    public syncBoundsFromCenterAndExtents(): void {
        this.boxBounds.min.copy(this.boxCenter).sub(this.boxHalfExtents);
        this.boxBounds.max.copy(this.boxCenter).add(this.boxHalfExtents);
    }

    public updateModelBoundsFromScene(): void {
        const box = new THREE.Box3();
        let hasGeometry = false;

        for (const mesh of this.getCandidateMeshes()) {
            if (mesh.geometry) {
                if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
                if (mesh.geometry.boundingBox) {
                    mesh.updateMatrixWorld(true);
                    box.union(mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld));
                    hasGeometry = true;
                }
            }
        }

        if (hasGeometry && !box.isEmpty()) {
            this.modelBounds.copy(box);
        } else {
            this.modelBounds.set(new THREE.Vector3(-10, -10, -10), new THREE.Vector3(10, 10, 10));
        }

        this.boxBounds.copy(this.modelBounds);
        this.boxQuaternion.identity();
        this.boxRotation.set(0, 0, 0, 'XYZ');
        this.syncCenterAndExtentsFromBounds();

        this.isActiveTool = false;
        this.boxGroup.visible = false;
        this.setSlicingEnabled(false);

        this.updateVisualizer();
        this.updatePlanes();
        this.planesManager.applyPlanesToMeshes(false, this.getCandidateMeshes(), this.clippedEdgesManager);
    }

    public fitModel(): void {
        const oldBounds = this.boxBounds.clone();
        const oldQ = this.boxQuaternion.clone();

        this.boxBounds.copy(this.modelBounds);
        this.boxQuaternion.identity();
        this.boxRotation.set(0, 0, 0, 'XYZ');
        this.syncCenterAndExtentsFromBounds();

        this.setSlicingEnabled(this.isActiveTool);
        this.updateVisualizer();
        this.updatePlanes();
        this.pushHistoryState('Fit Section Box to Model', oldBounds, oldQ);
        showToast('Section box fitted to model extents', 'info');
    }

    public fitSelection(targetMeshes?: THREE.Object3D[]): void {
        let selectedMeshes: THREE.Object3D[] = [];
        if (targetMeshes && targetMeshes.length > 0) {
            selectedMeshes = targetMeshes;
        } else {
            for (const m of this.getCandidateMeshes()) {
                if ((m as any).userData?.isSelected) {
                    selectedMeshes.push(m);
                }
            }
        }

        if (selectedMeshes.length === 0) {
            showToast('No objects selected. Select objects first to fit the section box.', 'info');
            return;
        }

        const selectionBox = new THREE.Box3();
        for (const mesh of selectedMeshes) {
            if ((mesh as any).geometry) {
                if (!(mesh as any).geometry.boundingBox) (mesh as any).geometry.computeBoundingBox();
                if ((mesh as any).geometry.boundingBox) {
                    mesh.updateMatrixWorld(true);
                    selectionBox.union((mesh as any).geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld));
                }
            } else {
                mesh.updateMatrixWorld(true);
                selectionBox.expandByObject(mesh);
            }
        }

        if (selectionBox.isEmpty()) return;

        const size = new THREE.Vector3();
        selectionBox.getSize(size);
        const margin = Math.max(size.x, size.y, size.z) * 0.05 + 0.1;
        selectionBox.expandByScalar(margin);

        const oldBounds = this.boxBounds.clone();
        const oldQ = this.boxQuaternion.clone();

        this.boxBounds.copy(selectionBox);
        this.boxQuaternion.identity();
        this.boxRotation.set(0, 0, 0, 'XYZ');
        this.syncCenterAndExtentsFromBounds();

        this.setSlicingEnabled(this.isActiveTool);
        this.updateVisualizer();
        this.updatePlanes();
        this.pushHistoryState('Fit Section Box to Selection', oldBounds, oldQ);
        showToast(`Section box fitted to ${selectedMeshes.length} selected element${selectedMeshes.length > 1 ? 's' : ''}`, 'info');
    }

    public reset(): void {
        const oldBounds = this.boxBounds.clone();
        const oldQ = this.boxQuaternion.clone();

        this.boxBounds.copy(this.modelBounds);
        this.boxQuaternion.identity();
        this.boxRotation.set(0, 0, 0, 'XYZ');
        this.syncCenterAndExtentsFromBounds();

        this.planesManager.invertedAxes = { x: false, y: false, z: false };
        document.getElementById('btn-box-invert-x')?.classList.remove('active');
        document.getElementById('btn-box-invert-y')?.classList.remove('active');
        document.getElementById('btn-box-invert-z')?.classList.remove('active');

        this.setSlicingEnabled(this.isActiveTool);
        this.updateVisualizer();
        this.updatePlanes();
        this.pushHistoryState('Reset Section Box', oldBounds, oldQ);
        showToast('Section box reset', 'info');
    }

    public remove(): void {
        const oldBounds = this.boxBounds.clone();
        const oldQ = this.boxQuaternion.clone();

        this.setSlicingEnabled(false);
        this.setActive(false);
        this.resetRotation();
        this.boxBounds.copy(this.modelBounds);
        this.syncCenterAndExtentsFromBounds();
        this.updatePlanes();
        this.clippedEdgesManager.clear();

        eventBus.emit('tool:activated', null);

        this.pushHistoryState('Remove Section Box', oldBounds, oldQ);
        showToast('Section box removed', 'info');
    }

    public setExporting(exporting: boolean): void {
        this.isExporting = exporting;
        // Keep section box and gizmos active and editable during background export
        const exportBtn = document.getElementById('btn-box-export-dxf');
        if (exportBtn) {
            if (exporting) {
                exportBtn.setAttribute('disabled', 'true');
                exportBtn.classList.add('loading');
            } else {
                exportBtn.removeAttribute('disabled');
                exportBtn.classList.remove('loading');
            }
        }
    }

    public async exportCutVectors(format: 'dxf' = 'dxf', projectName?: string): Promise<boolean> {
        const titleEl = document.getElementById('header-project-title');
        const resolvedName = projectName || titleEl?.textContent?.trim() || 'Prevue';
        return SectionBoxExporter.exportCutVectors({
            world: this.world,
            projectName: resolvedName,
            boxCenter: this.boxCenter,
            boxHalfExtents: this.boxHalfExtents,
            planes: this.planes,
            getLastPlaneSegments: () => this.clippedEdgesManager.getLastPlaneSegments(),
            setExporting: (exporting: boolean) => this.setExporting(exporting)
        }, format);
    }

    public sliceStorey(elevation: number, name: string, flip: boolean = false, cutOffset: number = 1.4): void {
        const oldBounds = this.boxBounds.clone();
        const oldQ = this.boxQuaternion.clone();

        this.boxBounds.min.x = this.modelBounds.min.x;
        this.boxBounds.max.x = this.modelBounds.max.x;
        this.boxBounds.min.y = this.modelBounds.min.y;
        this.boxBounds.max.y = this.modelBounds.max.y;

        const cutZ = elevation + cutOffset;
        if (flip) {
            this.boxBounds.min.z = cutZ;
            this.boxBounds.max.z = this.modelBounds.max.z;
        } else {
            this.boxBounds.min.z = this.modelBounds.min.z;
            this.boxBounds.max.z = cutZ;
        }

        this.boxQuaternion.identity();
        this.boxRotation.set(0, 0, 0, 'XYZ');
        this.syncCenterAndExtentsFromBounds();

        this.setSlicingEnabled(this.isActiveTool);
        this.updateVisualizer();
        this.updatePlanes();
        this.pushHistoryState(`Slice at ${name}`, oldBounds, oldQ);
        showToast(`Sliced section ${flip ? 'Up' : 'Down'} at ${name} (${cutZ.toFixed(2)}m)`, 'info');
    }

    public setBounds(bounds: THREE.Box3, quaternion?: THREE.Quaternion): void {
        this.boxBounds.copy(bounds);
        if (quaternion) {
            this.boxQuaternion.copy(quaternion);
            this.boxRotation.setFromQuaternion(this.boxQuaternion, 'XYZ');
        }
        this.syncCenterAndExtentsFromBounds();
        this.updateVisualizer();
        this.updatePlanes();
    }

    public getSectionBoxState(): SectionBoxState | null {
        if (!this.isSlicingEnabled) return null;
        return {
            enabled: this.isSlicingEnabled,
            center: { x: this.boxCenter.x, y: this.boxCenter.y, z: this.boxCenter.z },
            halfExtents: { x: this.boxHalfExtents.x, y: this.boxHalfExtents.y, z: this.boxHalfExtents.z },
            quaternion: {
                x: this.boxQuaternion.x,
                y: this.boxQuaternion.y,
                z: this.boxQuaternion.z,
                w: this.boxQuaternion.w
            },
            bounds: {
                min: { x: this.boxBounds.min.x, y: this.boxBounds.min.y, z: this.boxBounds.min.z },
                max: { x: this.boxBounds.max.x, y: this.boxBounds.max.y, z: this.boxBounds.max.z }
            },
            invertedAxes: { ...this.invertedAxes }
        };
    }

    public restoreSectionBoxState(state: SectionBoxState | null | undefined): void {
        if (!state) return;

        if (state.center && state.halfExtents) {
            this.boxCenter.set(state.center.x, state.center.y, state.center.z);
            this.boxHalfExtents.set(state.halfExtents.x, state.halfExtents.y, state.halfExtents.z);
        }

        if (state.quaternion) {
            this.boxQuaternion.set(state.quaternion.x, state.quaternion.y, state.quaternion.z, state.quaternion.w);
            this.boxRotation.setFromQuaternion(this.boxQuaternion, 'XYZ');
        } else {
            this.boxQuaternion.identity();
            this.boxRotation.set(0, 0, 0, 'XYZ');
        }

        if (state.bounds) {
            this.boxBounds.min.set(state.bounds.min.x, state.bounds.min.y, state.bounds.min.z);
            this.boxBounds.max.set(state.bounds.max.x, state.bounds.max.y, state.bounds.max.z);
        } else {
            this.syncBoundsFromCenterAndExtents();
        }

        if (state.invertedAxes) {
            this.planesManager.invertedAxes = { ...state.invertedAxes };
        }

        this.setActive(true);
        this.setSlicingEnabled(true);
        this.updateVisualizer();
        this.updatePlanes();
    }

    public setSlicingEnabled(enabled: boolean): void {
        this.planesManager.setSlicingEnabled(
            enabled,
            this.world,
            this.getCandidateMeshes(),
            this.clippedEdgesManager
        );
    }

    public toggleSlicing(): void {
        this.setSlicingEnabled(!this.isSlicingEnabled);
        this.updatePlanes();
        const status = this.isSlicingEnabled ? 'enabled' : 'disabled';
        showToast(`Section clipping ${status}`, 'info');
    }

    public updatePlanes(): void {
        if (this.boxQuaternion.equals(new THREE.Quaternion())) {
            this.syncCenterAndExtentsFromBounds();
        }
        this.planesManager.updatePlanes(
            this.boxCenter,
            this.boxHalfExtents,
            this.boxQuaternion,
            this.world,
            this.getCandidateMeshes(),
            this.clippedEdgesManager
        );
        eventBus.emit('SECTION_BOX_UPDATED');
    }

    public updateVisualizer(): void {
        if (this.boxQuaternion.equals(new THREE.Quaternion())) {
            this.syncCenterAndExtentsFromBounds();
        }

        this.boxGroup.position.copy(this.boxCenter);
        this.boxGroup.quaternion.copy(this.boxQuaternion);

        // 1. Delegate to modular wireframe lines
        this.wireframe.update(this.boxHalfExtents);

        // 2. Delegate to modular Face Gizmos
        this.gizmos.update(this.boxHalfExtents, this.interaction.activeDragFace, this.interaction.hoveredFace);

        // 3. Delegate to modular Rotation Rings
        this.rotationRings.updateScale(
            this.boxCenter,
            this.boxHalfExtents,
            this.world?.camera?.three,
            this.interaction.activeRotateAxis,
            this.interaction.hoveredRotateAxis
        );
    }

    public pushHistoryState(actionName: string, previousBounds?: THREE.Box3, previousQuaternion?: THREE.Quaternion): void {
        const oldB = (previousBounds || this.boxBounds).clone();
        const newB = this.boxBounds.clone();

        const oldQ = (previousQuaternion || this.boxQuaternion).clone();
        const newQ = this.boxQuaternion.clone();

        if (oldB.equals(newB) && oldQ.equals(newQ)) return;

        historyManager.execute({
            name: actionName,
            execute: () => this.setBounds(newB, newQ),
            undo: () => this.setBounds(oldB, oldQ)
        }, false);
    }

    public getCandidateMeshes(): THREE.Mesh[] {
        const meshes: THREE.Mesh[] = [];
        if (this.world?.meshes && this.world.meshes.size > 0) {
            this.world.meshes.forEach((m: THREE.Mesh) => {
                if (this.isCandidateMesh(m)) {
                    meshes.push(m);
                }
            });
            if (meshes.length > 0) return meshes;
        }

        this.scene.traverse((child) => {
            if (this.isCandidateMesh(child)) {
                meshes.push(child as THREE.Mesh);
            }
        });
        return meshes;
    }

    private isCandidateMesh(obj: THREE.Object3D): boolean {
        if (!(obj instanceof THREE.Mesh)) return false;
        if (!obj.visible) return false;
        if (obj.userData?.isHelper || obj.userData?.isGizmo || obj.userData?.isClipperPlane) return false;
        if (obj.name === 'BVH_ClippedEdges' || obj.name === 'BVH_ClippedFills') return false;

        const geo = obj.geometry;
        if (!geo || !(geo instanceof THREE.BufferGeometry)) return false;
        const posAttr = geo.getAttribute('position');
        if (!posAttr || posAttr.count < 3) return false;

        return true;
    }

    public dispose(): void {
        this.planesManager.applyPlanesToMeshes(false, this.getCandidateMeshes(), this.clippedEdgesManager);
        this.scene.remove(this.boxGroup);
        this.wireframe.dispose();
        this.gizmos.dispose();
        this.rotationRings.dispose();
        this.interaction.dispose();
    }
}
