import * as THREE from 'three';
import * as OBC from '@thatopen/components';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { getNormalizedPointerCoords } from '../../shared/DOMUtils';
import { historyManager } from '../../core/history/HistoryManager';
import { calculateDynamicSnapRadius, findClosestSnappedVertex } from '../../shared/SnapUtils';

export interface AlignmentPointData {
    id: string;
    label: string;
    type: 'source' | 'target';
    index: number;
    worldPos: THREE.Vector3;
}

export interface AlignmentResult {
    matrix: THREE.Matrix4;
    rotationMatrix: THREE.Matrix3;
    translation: THREE.Vector3;
    rotationEuler: THREE.Euler;
    rmse: number;
}

export class ThreePointAligner {
    private world: OBC.World;
    private container: HTMLElement;
    private isPickingActive = false;
    private sourceModel: THREE.Object3D | null = null;
    private parentModels: THREE.Object3D[] = [];

    // Stored points in world space
    public sourcePoints: AlignmentPointData[] = [];
    public targetPoints: AlignmentPointData[] = [];

    // Scene visuals
    private markersGroup: THREE.Group;
    private snapMarker: CSS2DObject | null = null;

    // Raycaster scratch
    private raycaster = new THREE.Raycaster();
    private static readonly _scratchVec2 = new THREE.Vector2();

    // Callbacks
    public onPointsUpdated: () => void = () => {};
    public onAlignmentCalculated: (result: AlignmentResult | null) => void = () => {};
    public onHoverPointChanged: (point: THREE.Vector3 | null) => void = () => {};

    constructor(world: OBC.World, container: HTMLElement) {
        this.world = world;
        this.container = container;
        this.markersGroup = new THREE.Group();
        this.markersGroup.name = 'three-point-align-markers';
        this.world.scene.three.add(this.markersGroup);

        this.initSnapMarker();
        this.bindEvents();
    }

    private initSnapMarker() {
        const div = document.createElement('div');
        div.id = 'align-snap-marker-css2d';
        div.className = 'align-snap-marker';
        this.snapMarker = new CSS2DObject(div);
        this.snapMarker.visible = false;
        this.world.scene.three.add(this.snapMarker);
    }

    public setModels(sourceModel: THREE.Object3D | null, allModels: Map<string, THREE.Object3D>) {
        this.sourceModel = sourceModel;
        this.parentModels = [];
        allModels.forEach((mod) => {
            if (mod !== sourceModel) {
                this.parentModels.push(mod);
            }
        });
    }

    public startPicking() {
        this.isPickingActive = true;
        this.container.classList.add('is-picking-alignment-point');
        this.updateVisuals();
    }

    public stopPicking() {
        this.isPickingActive = false;
        this.container.classList.remove('is-picking-alignment-point');
        if (this.snapMarker) {
            this.snapMarker.visible = false;
        }
    }

    public get isPicking(): boolean {
        return this.isPickingActive;
    }

    public get activeStep(): 'source' | 'target' | 'ready' {
        if (this.sourcePoints.length < 3) return 'source';
        if (this.targetPoints.length < 3) return 'target';
        return 'ready';
    }

    private bindEvents() {
        const handlePointerMove = (e: MouseEvent) => {
            if (!this.isPickingActive || !this.sourceModel) return;
            const snapped = this.getSnappedPoint(e);
            if (snapped && this.snapMarker) {
                this.snapMarker.position.copy(snapped);
                this.snapMarker.visible = true;
                const div = this.snapMarker.element as HTMLElement;
                if (div) {
                    div.className = this.activeStep === 'target' ? 'align-snap-marker target-step' : 'align-snap-marker source-step';
                }
                this.onHoverPointChanged(snapped);
            } else if (this.snapMarker) {
                this.snapMarker.visible = false;
                this.onHoverPointChanged(null);
            }
        };

        const handleClick = (e: MouseEvent) => {
            if (!this.isPickingActive || !this.sourceModel) return;
            // Prevent picking if click is on UI buttons/cards
            if ((e.target as HTMLElement)?.closest('.modal, .toolbar, .layers-panel, .icon-btn, button, input')) {
                return;
            }

            const snapped = this.getSnappedPoint(e);
            if (snapped) {
                this.addPoint(snapped);
            }
        };

        this.container.addEventListener('pointermove', handlePointerMove);
        this.container.addEventListener('click', handleClick);
    }

    private getSnappedPoint(event: MouseEvent): THREE.Vector3 | null {
        getNormalizedPointerCoords(event, this.container, ThreePointAligner._scratchVec2);
        this.raycaster.setFromCamera(ThreePointAligner._scratchVec2, this.world.camera.three);
        (this.raycaster as any).firstHitOnly = true;
        if (!this.raycaster.params.Line) {
            this.raycaster.params.Line = { threshold: 0.2 };
        } else {
            this.raycaster.params.Line.threshold = 0.2;
        }
        const ray = this.raycaster.ray;

        // Target meshes based on active step
        const step = this.activeStep;
        let targetMeshes: (THREE.Mesh | THREE.Line)[] = [];

        if (step === 'source' && this.sourceModel) {
            this.sourceModel.traverse((child) => {
                if ((child instanceof THREE.Mesh || child instanceof THREE.Line) && child.visible) {
                    targetMeshes.push(child);
                }
            });
        } else if (step === 'target') {
            this.parentModels.forEach((mod) => {
                mod.traverse((child) => {
                    if ((child instanceof THREE.Mesh || child instanceof THREE.Line) && child.visible) {
                        targetMeshes.push(child);
                    }
                });
            });
        }

        if (targetMeshes.length === 0) return null;

        // Calculate dynamic snap radius based on screen space
        const camera = this.world.camera.three;
        const intersects = this.raycaster.intersectObjects(targetMeshes, true);
        const fallbackPoint = intersects.length > 0 ? intersects[0].point.clone() : null;

        const distance = fallbackPoint ? ray.origin.distanceTo(fallbackPoint) : 100;
        const viewHeight = this.container.clientHeight || this.container.getBoundingClientRect().height || 1;
        const snapRadius = calculateDynamicSnapRadius(camera, viewHeight, distance, 15);

        const snappedVertex = findClosestSnappedVertex(ray, targetMeshes, snapRadius);
        if (snappedVertex) {
            return snappedVertex;
        }
        return fallbackPoint;
    }

    public addPoint(pos: THREE.Vector3) {
        const step = this.activeStep;
        if (step === 'source') {
            const idx = this.sourcePoints.length + 1;
            this.sourcePoints.push({
                id: `s-${idx}`,
                label: `S${idx}`,
                type: 'source',
                index: idx,
                worldPos: pos.clone()
            });
        } else if (step === 'target') {
            const idx = this.targetPoints.length + 1;
            this.targetPoints.push({
                id: `t-${idx}`,
                label: `T${idx}`,
                type: 'target',
                index: idx,
                worldPos: pos.clone()
            });
        }

        this.updateVisuals();
        this.onPointsUpdated();

        if (this.sourcePoints.length === 3 && this.targetPoints.length === 3) {
            const result = this.calculateAlignment();
            this.onAlignmentCalculated(result);
        } else {
            this.onAlignmentCalculated(null);
        }
    }

    public undoLastPoint() {
        if (this.targetPoints.length > 0) {
            this.targetPoints.pop();
        } else if (this.sourcePoints.length > 0) {
            this.sourcePoints.pop();
        }
        this.updateVisuals();
        this.onPointsUpdated();
        this.onAlignmentCalculated(null);
    }

    public clearAllPoints() {
        this.sourcePoints = [];
        this.targetPoints = [];
        document.querySelectorAll('.align-point-badge').forEach(el => el.remove());
        this.updateVisuals();
        this.onPointsUpdated();
        this.onAlignmentCalculated(null);
    }

    private updateVisuals() {
        // Clear previous marker elements and detached DOM elements
        while (this.markersGroup.children.length > 0) {
            const child = this.markersGroup.children[0];
            child.traverse((c: any) => {
                if (c instanceof CSS2DObject && c.element?.parentNode) {
                    c.element.parentNode.removeChild(c.element);
                }
            });
            this.markersGroup.remove(child);
            if (child instanceof THREE.Mesh) {
                child.geometry?.dispose();
                if (Array.isArray(child.material)) child.material.forEach(m => m.dispose());
                else child.material?.dispose();
            } else if (child instanceof THREE.Line) {
                child.geometry?.dispose();
                if (Array.isArray(child.material)) child.material.forEach(m => m.dispose());
                else child.material?.dispose();
            }
        }

        // Clean any residual floating badges
        document.querySelectorAll('.align-point-badge').forEach(el => el.remove());

        // Render Source Markers (Amber)
        const sourceColor = new THREE.Color(0x18181b);
        const sourceSphereGeo = new THREE.SphereGeometry(0.12, 16, 16);
        const sourceMat = new THREE.MeshBasicMaterial({ color: sourceColor, depthTest: false, transparent: true, opacity: 0.95 });

        this.sourcePoints.forEach((pt) => {
            const mesh = new THREE.Mesh(sourceSphereGeo, sourceMat);
            mesh.position.copy(pt.worldPos);
            mesh.renderOrder = 999;

            const div = document.createElement('div');
            div.className = 'align-point-badge source';
            div.textContent = pt.label;
            const labelObj = new CSS2DObject(div);
            labelObj.position.set(0, 0.25, 0);
            mesh.add(labelObj);

            this.markersGroup.add(mesh);
        });

        // Connecting lines for source points
        if (this.sourcePoints.length >= 2) {
            const points = this.sourcePoints.map(p => p.worldPos);
            if (this.sourcePoints.length === 3) {
                points.push(this.sourcePoints[0].worldPos); // Close triangle
            }
            const lineGeo = new THREE.BufferGeometry().setFromPoints(points);
            const lineMat = new THREE.LineDashedMaterial({ color: 0x18181b, dashSize: 0.1, gapSize: 0.05, depthTest: false, transparent: true, opacity: 0.8 });
            const line = new THREE.Line(lineGeo, lineMat);
            line.computeLineDistances();
            line.renderOrder = 998;
            this.markersGroup.add(line);
        }

        // Render Target Markers (Emerald)
        const emeraldColor = new THREE.Color(0x10b981);
        const emeraldSphereGeo = new THREE.SphereGeometry(0.12, 16, 16);
        const emeraldMat = new THREE.MeshBasicMaterial({ color: emeraldColor, depthTest: false, transparent: true, opacity: 0.95 });

        this.targetPoints.forEach((pt) => {
            const mesh = new THREE.Mesh(emeraldSphereGeo, emeraldMat);
            mesh.position.copy(pt.worldPos);
            mesh.renderOrder = 999;

            const div = document.createElement('div');
            div.className = 'align-point-badge target';
            div.textContent = pt.label;
            const labelObj = new CSS2DObject(div);
            labelObj.position.set(0, 0.25, 0);
            mesh.add(labelObj);

            this.markersGroup.add(mesh);
        });

        // Connecting lines for target points
        if (this.targetPoints.length >= 2) {
            const points = this.targetPoints.map(p => p.worldPos);
            if (this.targetPoints.length === 3) {
                points.push(this.targetPoints[0].worldPos); // Close triangle
            }
            const lineGeo = new THREE.BufferGeometry().setFromPoints(points);
            const lineMat = new THREE.LineDashedMaterial({ color: 0x10b981, dashSize: 0.1, gapSize: 0.05, depthTest: false, transparent: true, opacity: 0.8 });
            const line = new THREE.Line(lineGeo, lineMat);
            line.computeLineDistances();
            line.renderOrder = 998;
            this.markersGroup.add(line);
        }
    }

    /**
     * Solves the rigid 3D transformation between source points and target points.
     * Uses orthonormal triad construction with exact point 1 anchor.
     */
    public calculateAlignment(): AlignmentResult | null {
        if (this.sourcePoints.length !== 3 || this.targetPoints.length !== 3) return null;

        const s1 = this.sourcePoints[0].worldPos;
        const s2 = this.sourcePoints[1].worldPos;
        const s3 = this.sourcePoints[2].worldPos;

        const t1 = this.targetPoints[0].worldPos;
        const t2 = this.targetPoints[1].worldPos;
        const t3 = this.targetPoints[2].worldPos;

        // Source vectors
        const vs12 = new THREE.Vector3().subVectors(s2, s1);
        const vs13 = new THREE.Vector3().subVectors(s3, s1);
        const lenVs12 = vs12.length();
        if (lenVs12 < 1e-6) return null;

        const us = vs12.clone().normalize();
        const ws = new THREE.Vector3().crossVectors(us, vs13);
        if (ws.length() < 1e-6) return null; // Collinear points
        ws.normalize();
        const vs = new THREE.Vector3().crossVectors(ws, us).normalize();

        // Target vectors
        const vt12 = new THREE.Vector3().subVectors(t2, t1);
        const vt13 = new THREE.Vector3().subVectors(t3, t1);
        const lenVt12 = vt12.length();
        if (lenVt12 < 1e-6) return null;

        const ut = vt12.clone().normalize();
        const wt = new THREE.Vector3().crossVectors(ut, vt13);
        if (wt.length() < 1e-6) return null; // Collinear points
        wt.normalize();
        const vt = new THREE.Vector3().crossVectors(wt, ut).normalize();

        // Orthonormal basis matrices (columns are basis vectors)
        const Bs = new THREE.Matrix4().set(
            us.x, vs.x, ws.x, 0,
            us.y, vs.y, ws.y, 0,
            us.z, vs.z, ws.z, 0,
            0,    0,    0,    1
        );

        const Bt = new THREE.Matrix4().set(
            ut.x, vt.x, wt.x, 0,
            ut.y, vt.y, wt.y, 0,
            ut.z, vt.z, wt.z, 0,
            0,    0,    0,    1
        );

        // Rotation R = Bt * Bs^T
        const BsInv = Bs.clone().transpose();
        const R4 = Bt.clone().multiply(BsInv);

        // Rotation Matrix3
        const rotMat = new THREE.Matrix3().setFromMatrix4(R4);

        // Anchor translation: t = t1 - R * s1
        const Rs1 = s1.clone().applyMatrix4(R4);
        const translation = new THREE.Vector3().subVectors(t1, Rs1);

        // Full 4x4 alignment transform
        const alignMatrix = new THREE.Matrix4();
        alignMatrix.makeTranslation(translation.x, translation.y, translation.z);
        alignMatrix.multiply(R4);

        // Compute Root-Mean-Square Error (RMSE) across the 3 point pairs
        const sTransformed1 = s1.clone().applyMatrix4(alignMatrix);
        const sTransformed2 = s2.clone().applyMatrix4(alignMatrix);
        const sTransformed3 = s3.clone().applyMatrix4(alignMatrix);

        const e1 = sTransformed1.distanceToSquared(t1);
        const e2 = sTransformed2.distanceToSquared(t2);
        const e3 = sTransformed3.distanceToSquared(t3);
        const rmse = Math.sqrt((e1 + e2 + e3) / 3);

        const euler = new THREE.Euler().setFromRotationMatrix(R4, 'XYZ');

        return {
            matrix: alignMatrix,
            rotationMatrix: rotMat,
            translation,
            rotationEuler: euler,
            rmse
        };
    }

    /**
     * Applies the calculated 3-point delta transformation to the target model in-place.
     */
    public applyComputedTransformToModel(model: THREE.Object3D, result: AlignmentResult): { position: THREE.Vector3; rotation: THREE.Euler } {
        // M_new = M_align * M_current
        model.updateMatrixWorld(true);
        const oldPos = model.position.clone();
        const oldQuat = model.quaternion.clone();
        const oldScale = model.scale.clone();

        const currentWorldMatrix = model.matrixWorld.clone();
        const newWorldMatrix = new THREE.Matrix4().multiplyMatrices(result.matrix, currentWorldMatrix);

        const newPos = new THREE.Vector3();
        const newQuat = new THREE.Quaternion();
        const newScale = new THREE.Vector3();
        newWorldMatrix.decompose(newPos, newQuat, newScale);

        model.position.copy(newPos);
        model.quaternion.copy(newQuat);
        model.scale.copy(newScale);
        model.updateMatrixWorld(true);

        const newEuler = new THREE.Euler().setFromQuaternion(newQuat, 'XYZ');

        historyManager.execute({
            name: `Align Model: ${model.name || 'Model'}`,
            execute: () => {
                model.position.copy(newPos);
                model.quaternion.copy(newQuat);
                model.scale.copy(newScale);
                model.updateMatrixWorld(true);
            },
            undo: () => {
                model.position.copy(oldPos);
                model.quaternion.copy(oldQuat);
                model.scale.copy(oldScale);
                model.updateMatrixWorld(true);
            }
        }, false);

        // Update markers to reflect new position
        this.clearAllPoints();
        this.stopPicking();

        return {
            position: newPos,
            rotation: newEuler
        };
    }

    public dispose() {
        this.stopPicking();
        this.clearAllPoints();
        if (this.markersGroup.parent) {
            this.markersGroup.parent.remove(this.markersGroup);
        }
        if (this.snapMarker && this.snapMarker.parent) {
            this.snapMarker.parent.remove(this.snapMarker);
        }
    }
}
