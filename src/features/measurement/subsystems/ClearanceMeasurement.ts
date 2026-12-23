import * as THREE from 'three';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { MeshBVH } from 'three-mesh-bvh';
import { type RhinoClearanceMeasurement } from './MeasurementTypes';
import { formatMeasurement } from '../../../shared/RhinoUtils';
import { type UnitMode } from '../../../shared/Types';
import { MEASUREMENT_LINE_COLOR } from '../../../shared/Constants';
import { showToast } from '../../../shared/DOMUtils';
import { historyManager } from '../../../core/history/HistoryManager';

export interface ClearanceMeasurementHost {
    world: any;
    modelUnitId: number;
    currentUnitMode: UnitMode;
    createMarkerObject(position: THREE.Vector3): CSS2DObject;
}

export class ClearanceMeasurement {
    private host: ClearanceMeasurementHost;
    private _clearances: RhinoClearanceMeasurement[] = [];

    // State for interactive two-object selection
    public firstMesh: THREE.Mesh | null = null;
    public firstPoint: THREE.Vector3 | null = null;
    public tempMarker: CSS2DObject | null = null;

    constructor(host: ClearanceMeasurementHost) {
        this.host = host;
    }

    public get clearances(): RhinoClearanceMeasurement[] {
        return this._clearances;
    }

    public set clearances(val: RhinoClearanceMeasurement[]) {
        this._clearances = val;
    }

    /**
     * Handles clicking an object in Clearance measurement mode.
     */
    public handleClick(point: THREE.Vector3, hitMesh: THREE.Mesh | null): void {
        if (!this.host.world) return;

        if (!hitMesh) {
            showToast('Click a 3D building element or surface.', 'info');
            return;
        }

        // Step 1: Select First Object
        if (!this.firstMesh) {
            this.firstMesh = hitMesh;
            this.firstPoint = point.clone();

            this.tempMarker = this.host.createMarkerObject(point);
            this.host.world.scene.three.add(this.tempMarker);

            const name1 = hitMesh.name || hitMesh.userData?.ifcType || hitMesh.userData?.layer || 'Object 1';
            showToast(`Selected ${name1}. Click second object to measure clearance.`, 'info');
            return;
        }

        // Step 2: Select Second Object
        if (hitMesh === this.firstMesh) {
            showToast('Click a different object to calculate clearance.', 'warning');
            return;
        }

        const mesh1 = this.firstMesh;
        const mesh2 = hitMesh;

        // Clean up temporary marker
        if (this.tempMarker && this.host.world.scene?.three) {
            this.host.world.scene.three.remove(this.tempMarker);
            this.tempMarker = null;
        }
        this.firstMesh = null;
        this.firstPoint = null;

        // Calculate minimum distance between mesh1 and mesh2
        const result = this.calculateClearance(mesh1, mesh2, point);
        if (!result) {
            showToast('Could not calculate clearance between the selected objects.', 'warning');
            return;
        }

        this.commitClearance(result.p1, result.p2, mesh1, mesh2, result.distance);
    }

    /**
     * Calculates closest points and Euclidean distance between two meshes using BVH.
     */
    private calculateClearance(
        mesh1: THREE.Mesh,
        mesh2: THREE.Mesh,
        fallbackPoint: THREE.Vector3
    ): { p1: THREE.Vector3; p2: THREE.Vector3; distance: number } | null {
        if (!mesh1.geometry || !mesh2.geometry) return null;

        const ensureBVH = (m: THREE.Mesh): MeshBVH | null => {
            const geo = m.geometry;
            if (!geo) return null;
            if ((geo as any).boundsTree) return (geo as any).boundsTree;
            try {
                const bvh = new MeshBVH(geo);
                (geo as any).boundsTree = bvh;
                return bvh;
            } catch {
                return null;
            }
        };

        const bvh1 = ensureBVH(mesh1);
        const bvh2 = ensureBVH(mesh2);

        mesh1.updateMatrixWorld(true);
        mesh2.updateMatrixWorld(true);

        if (bvh1 && bvh2) {
            try {
                // Transform mesh2 coordinates into mesh1 local space
                const matrix2To1 = new THREE.Matrix4().copy(mesh1.matrixWorld).invert().multiply(mesh2.matrixWorld);
                const hit = (bvh1 as any).closestPointToGeometry(mesh2.geometry, matrix2To1);

                if (hit && typeof hit.distance === 'number') {
                    const localP1 = hit.point.clone();
                    const worldP1 = localP1.clone().applyMatrix4(mesh1.matrixWorld);

                    // Transform worldP1 into mesh2 local space to find closest point on mesh2
                    const matrixWorldTo2 = new THREE.Matrix4().copy(mesh2.matrixWorld).invert();
                    const localTarget = worldP1.clone().applyMatrix4(matrixWorldTo2);
                    const hit2 = (bvh2 as any).closestPointToPoint(localTarget);

                    const worldP2 = hit2 ? hit2.point.clone().applyMatrix4(mesh2.matrixWorld) : fallbackPoint.clone();
                    const dist = worldP1.distanceTo(worldP2);

                    return { p1: worldP1, p2: worldP2, distance: dist };
                }
            } catch (err) {
                console.warn('[ClearanceMeasurement] BVH closest point calculation error:', err);
            }
        }

        // Bounding box fallback
        if (!mesh1.geometry.boundingBox) mesh1.geometry.computeBoundingBox();
        if (!mesh2.geometry.boundingBox) mesh2.geometry.computeBoundingBox();

        const box1 = mesh1.geometry.boundingBox!.clone().applyMatrix4(mesh1.matrixWorld);
        const box2 = mesh2.geometry.boundingBox!.clone().applyMatrix4(mesh2.matrixWorld);

        const p1 = new THREE.Vector3();
        const p2 = new THREE.Vector3();
        box2.getCenter(p1);
        box1.clampPoint(p1, p1);
        box2.clampPoint(p1, p2);

        return { p1, p2, distance: p1.distanceTo(p2) };
    }

    /**
     * Commits a calculated clearance measurement into the scene with full undo/redo support.
     */
    public commitClearance(
        p1: THREE.Vector3,
        p2: THREE.Vector3,
        mesh1: THREE.Mesh,
        mesh2: THREE.Mesh,
        distance: number
    ): RhinoClearanceMeasurement {
        const id = 'clearance_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);

        const geometry = new THREE.BufferGeometry().setFromPoints([p1, p2]);
        const solidMat = new THREE.LineBasicMaterial({
            color: MEASUREMENT_LINE_COLOR,
            linewidth: 2,
            depthTest: false,
            transparent: true,
            opacity: 1
        });
        const line = new THREE.Line(geometry, solidMat);
        line.computeLineDistances();
        this.host.world.scene.three.add(line);

        const center = new THREE.Vector3().lerpVectors(p1, p2, 0.5);
        const div = document.createElement('div');
        div.className = 'tp-measurement-label tp-measurement-interactive tp-clearance-label';
        div.dataset.measureId = id;

        const formatted = formatMeasurement(distance, this.host.modelUnitId, this.host.currentUnitMode);
        const name1 = mesh1.name || mesh1.userData?.ifcType || 'Element 1';
        const name2 = mesh2.name || mesh2.userData?.ifcType || 'Element 2';

        div.innerHTML = `
            <div class="tp-meas-body">
                <span class="tp-meas-tag" title="${name1} ↔ ${name2}">Clearance:</span>
                <span class="tp-meas-val">${formatted}</span>
                <button class="tp-meas-del" title="Delete clearance" data-meas-id="${id}">×</button>
            </div>
        `;

        div.querySelector('.tp-meas-del')?.addEventListener('click', (e) => {
            e.stopPropagation();
            this.deleteClearance(id);
        });

        const label = new CSS2DObject(div);
        label.position.copy(center);
        this.host.world.scene.three.add(label);

        const startMarker = this.host.createMarkerObject(p1);
        const endMarker = this.host.createMarkerObject(p2);
        this.host.world.scene.three.add(startMarker);
        this.host.world.scene.three.add(endMarker);

        const info: RhinoClearanceMeasurement = {
            id,
            point1: p1,
            point2: p2,
            mesh1,
            mesh2,
            distance,
            line,
            label,
            startMarker,
            endMarker
        };

        this._clearances.push(info);

        historyManager.execute({
            name: 'Add Clearance Measurement',
            execute: () => {
                if (!this._clearances.includes(info)) this._clearances.push(info);
                if (this.host.world?.scene?.three) {
                    const scene = this.host.world.scene.three;
                    if (!scene.children.includes(info.line)) scene.add(info.line);
                    if (!scene.children.includes(info.label)) scene.add(info.label);
                    if (info.startMarker && !scene.children.includes(info.startMarker)) scene.add(info.startMarker);
                    if (info.endMarker && !scene.children.includes(info.endMarker)) scene.add(info.endMarker);
                }
            },
            undo: () => {
                const idx = this._clearances.indexOf(info);
                if (idx !== -1) this._clearances.splice(idx, 1);
                if (this.host.world?.scene?.three) {
                    const scene = this.host.world.scene.three;
                    scene.remove(info.line);
                    scene.remove(info.label);
                    if (info.startMarker) scene.remove(info.startMarker);
                    if (info.endMarker) scene.remove(info.endMarker);
                }
            }
        }, false);

        showToast(`Clearance: ${formatted}`, 'success');
        return info;
    }

    public deleteClearance(id: string): void {
        const info = this._clearances.find(c => c.id === id);
        if (!info || !this.host.world?.scene?.three) return;

        const scene = this.host.world.scene.three;
        historyManager.execute({
            name: 'Delete Clearance Measurement',
            execute: () => {
                const idx = this._clearances.indexOf(info);
                if (idx !== -1) this._clearances.splice(idx, 1);
                scene.remove(info.line);
                scene.remove(info.label);
                if (info.startMarker) scene.remove(info.startMarker);
                if (info.endMarker) scene.remove(info.endMarker);
            },
            undo: () => {
                if (!this._clearances.includes(info)) this._clearances.push(info);
                if (!scene.children.includes(info.line)) scene.add(info.line);
                if (!scene.children.includes(info.label)) scene.add(info.label);
                if (info.startMarker && !scene.children.includes(info.startMarker)) scene.add(info.startMarker);
                if (info.endMarker && !scene.children.includes(info.endMarker)) scene.add(info.endMarker);
            }
        });
    }

    public updateLabels(): void {
        this._clearances.forEach((c) => {
            const formatted = formatMeasurement(c.distance, this.host.modelUnitId, this.host.currentUnitMode);
            const valEl = c.label.element.querySelector('.tp-meas-val');
            if (valEl) valEl.textContent = formatted;
        });
    }

    public cancel(): void {
        if (this.tempMarker && this.host.world?.scene?.three) {
            this.host.world.scene.three.remove(this.tempMarker);
            this.tempMarker = null;
        }
        this.firstMesh = null;
        this.firstPoint = null;
    }

    public clear(): void {
        this.cancel();
        if (this.host.world?.scene?.three) {
            const scene = this.host.world.scene.three;
            this._clearances.forEach(c => {
                scene.remove(c.line);
                scene.remove(c.label);
                if (c.startMarker) scene.remove(c.startMarker);
                if (c.endMarker) scene.remove(c.endMarker);
            });
        }
        this._clearances = [];
    }
}
