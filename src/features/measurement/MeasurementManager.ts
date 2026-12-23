import * as THREE from 'three';
import * as OBC from '@thatopen/components';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { getDefaultUnitMode } from '../../shared/RhinoUtils';
import { type UnitMode } from '../../shared/Types';
import { eventBus } from '../../shared/EventBus';
import { getNormalizedPointerCoords, showToast } from '../../shared/DOMUtils';
import { calculateDynamicSnapRadius, findClosestSnappedVertex } from '../../shared/SnapUtils';
import { ViewportManager } from '../viewports/ViewportManager';

import {
    type MeasureMode,
    type RhinoMeasurement,
    type RhinoAreaMeasurement,
    type RhinoAngleMeasurement,
    type RhinoElevationMeasurement,
    type RhinoVolumeMeasurement,
    type RhinoClearanceMeasurement
} from './subsystems/MeasurementTypes';
import { DistanceMeasurement } from './subsystems/DistanceMeasurement';
import { AreaMeasurement } from './subsystems/AreaMeasurement';
import { AngleMeasurement } from './subsystems/AngleMeasurement';
import { ElevationMeasurement } from './subsystems/ElevationMeasurement';
import { VolumeMeasurement } from './subsystems/VolumeMeasurement';
import { ClearanceMeasurement } from './subsystems/ClearanceMeasurement';
import { clearAllMeasurements } from './subsystems/MeasurementClear';

export type {
    MeasureMode,
    RhinoMeasurement,
    RhinoAreaMeasurement,
    RhinoAngleMeasurement,
    RhinoElevationMeasurement,
    RhinoVolumeMeasurement,
    RhinoClearanceMeasurement
};

/**
 * MeasurementManager
 * Central orchestrator for 3D AEC measurement tools: continuous polyline distance,
 * closed polygon area, 3-point angle arc, spot elevation, and extruded volume.
 * Powered by high-speed magnet snapping and full history undo/redo support.
 */
export class MeasurementManager {
    public measureMode: MeasureMode = 'distance';
    public showDeltas = false;
    private _enabled = false;
    private _clickedMeshes: THREE.Mesh[] = [];

    // Modular Subsystems
    public distance: DistanceMeasurement;
    public area: AreaMeasurement;
    public angle: AngleMeasurement;
    public elevation: ElevationMeasurement;
    public volume: VolumeMeasurement;
    public clearance: ClearanceMeasurement;

    private _world: OBC.World | null = null;
    private _raycaster = new THREE.Raycaster();
    private static readonly _scratchVec2 = new THREE.Vector2();
    private _rafPending = false;

    // Magnet Snapper State
    private _snapMarker: CSS2DObject | null = null;
    public snapDistance = 0.5;

    private _modelUnitId = 4;
    public currentUnitMode: UnitMode = 'auto';

    get enabled(): boolean {
        return this._enabled;
    }

    set enabled(value: boolean) {
        this._enabled = value;
        if (!value) {
            this.cancel();
        }
    }

    get world(): any {
        return this._world;
    }

    set world(world: OBC.World) {
        this._world = world;
        this.initSnapMarker();
    }

    get modelUnitId(): number {
        return this._modelUnitId;
    }

    set modelUnitId(id: number) {
        this._modelUnitId = id;
    }

    get markerStyle(): 'tick' | 'dot' | 'cross' {
        return this.distance.markerStyle;
    }

    set markerStyle(style: 'tick' | 'dot' | 'cross') {
        this.distance.setMarkerStyle(style);
    }

    constructor() {
        console.log('[MeasurementManager] Initialized Magnet Snapping Engine.');

        this.distance = new DistanceMeasurement(this);
        this.area = new AreaMeasurement(this);
        this.angle = new AngleMeasurement(this);
        this.elevation = new ElevationMeasurement(this);
        this.volume = new VolumeMeasurement(this);
        this.clearance = new ClearanceMeasurement(this);

        eventBus.on('PROJECT_UNITS_UPDATED', (data: { units: number }) => {
            this._modelUnitId = data.units;
            this.currentUnitMode = getDefaultUnitMode(data.units);
            this.updateLabels();
        });
    }

    private initSnapMarker(): void {
        if (!this._world) return;

        if (!this._snapMarker) {
            const div = document.createElement('div');
            div.id = 'snap-marker-css2d';
            this._snapMarker = new CSS2DObject(div);
            this._snapMarker.visible = false;
        }

        if (this._world.scene?.three && this._snapMarker.parent !== this._world.scene.three) {
            this._world.scene.three.add(this._snapMarker);
        }
    }

    public setMarkerStyle(style: 'tick' | 'dot' | 'cross'): void {
        this.distance.setMarkerStyle(style);
    }

    public createMarkerObject(position: THREE.Vector3): CSS2DObject {
        return this.distance.createMarkerObject(position);
    }

    public getSnappedPoint(event: MouseEvent, container: HTMLElement): THREE.Vector3 | null {
        if (!this._world) return null;

        const vm = ViewportManager.getInstance();
        let camera: THREE.Camera = this._world.camera.three;

        if (vm) {
            const target = vm.resolvePointerTarget(event);
            MeasurementManager._scratchVec2.copy(target.ndc);
            camera = target.camera;
        } else {
            getNormalizedPointerCoords(event, container, MeasurementManager._scratchVec2);
        }

        this._raycaster.setFromCamera(MeasurementManager._scratchVec2, camera);

        const meshes = Array.from(this._world.meshes).filter(m => m.visible && m instanceof THREE.Mesh);
        if (meshes.length === 0) return null;

        const intersects = this._raycaster.intersectObjects(meshes, true);
        if (intersects.length === 0) return null;

        const rawHit = intersects[0].point;

        if (this.distance.lastPlacedPoint && (event.shiftKey || event.ctrlKey)) {
            const dx = Math.abs(rawHit.x - this.distance.lastPlacedPoint.x);
            const dy = Math.abs(rawHit.y - this.distance.lastPlacedPoint.y);
            const dz = Math.abs(rawHit.z - this.distance.lastPlacedPoint.z);

            const orthoPt = this.distance.lastPlacedPoint.clone();
            if (dz > dx && dz > dy) {
                orthoPt.z = rawHit.z;
            } else if (dx > dy) {
                orthoPt.x = rawHit.x;
            } else {
                orthoPt.y = rawHit.y;
            }
            return orthoPt;
        }

        const distanceToTarget = camera.position.distanceTo(rawHit);
        const worldSnapRadius = calculateDynamicSnapRadius(camera, container.clientHeight, distanceToTarget, 20);
        const snapTargets: THREE.Object3D[] = [...meshes];
        for (const m of meshes) {
            if (m.children && m.children.length > 0) {
                for (const child of m.children) {
                    if (child.visible && child instanceof THREE.Line) {
                        snapTargets.push(child);
                    }
                }
            }
        }
        const snappedVertex = findClosestSnappedVertex(this._raycaster.ray, snapTargets, worldSnapRadius);

        return snappedVertex ? snappedVertex.clone() : rawHit.clone();
    }

    public getHitMesh(event: MouseEvent, container: HTMLElement): THREE.Mesh | null {
        if (!this._world) return null;

        const vm = ViewportManager.getInstance();
        let camera: THREE.Camera = this._world.camera.three;

        if (vm) {
            const target = vm.resolvePointerTarget(event);
            MeasurementManager._scratchVec2.copy(target.ndc);
            camera = target.camera;
        } else {
            getNormalizedPointerCoords(event, container, MeasurementManager._scratchVec2);
        }

        this._raycaster.setFromCamera(MeasurementManager._scratchVec2, camera);

        const meshes = Array.from(this._world.meshes).filter(m => m.visible && m instanceof THREE.Mesh);
        const intersects = this._raycaster.intersectObjects(meshes, true);
        if (intersects.length > 0 && intersects[0].object instanceof THREE.Mesh) {
            return intersects[0].object;
        }
        return null;
    }

    public async handleClick(event: MouseEvent, container: HTMLElement): Promise<void> {
        if (!this.enabled || !this._world) return;

        const point = this.getSnappedPoint(event, container);
        if (!point) return;

        const hitMesh = this.getHitMesh(event, container);
        if (hitMesh) this._clickedMeshes.push(hitMesh);

        if (this.measureMode === 'angle') {
            this.angle.handleClick(point);
            return;
        }

        if (this.measureMode === 'elevation') {
            this.elevation.handleClick(point);
            return;
        }

        if (this.measureMode === 'volume') {
            this.handleVolumeClick(point);
            return;
        }

        if (this.measureMode === 'area') {
            this.handleAreaClick(point);
            return;
        }

        if (this.measureMode === 'clearance') {
            this.clearance.handleClick(point, hitMesh);
            return;
        }

        // Distance Polyline Mode
        if (!this.distance.lastPlacedPoint) {
            this.distance.lastPlacedPoint = point.clone();
            this.distance.activeChainVertices = [point.clone()];
            this.distance.activeChainId = 'chain_' + Date.now();
            this.distance.activeChainCumulative = 0;
            this.distance.chainSegmentCount = 0;
            this.distance.createPreview(this.distance.lastPlacedPoint);
            showToast('Polyline started. Click next point (Esc/Enter: finish, C: close loop)', 'info');
        } else {
            if (this.distance.activeChainVertices.length >= 3) {
                const startVertex = this.distance.activeChainVertices[0];
                const distToStart = point.distanceTo(startVertex);
                if (distToStart < 0.35 || point.equals(startVertex)) {
                    this.closeLoop();
                    return;
                }
            }

            const startPt = this.distance.lastPlacedPoint.clone();
            const endPt = point.clone();
            const segDist = startPt.distanceTo(endPt);
            if (segDist < 0.001) return;

            this.distance.activeChainCumulative += segDist;
            this.distance.chainSegmentCount++;
            let _cornerAngle: number | undefined;
            if (this.distance.activeChainVertices.length >= 2) {
                const prev = this.distance.activeChainVertices[this.distance.activeChainVertices.length - 2];
                const v1 = prev.clone().sub(startPt).normalize();
                const v2 = endPt.clone().sub(startPt).normalize();
                const dot = Math.max(-1, Math.min(1, v1.dot(v2)));
                _cornerAngle = (Math.acos(dot) * 180) / Math.PI;
            }

            this.distance.activeChainVertices.push(endPt.clone());

            this.distance.commitSegment(
                startPt,
                endPt,
                segDist,
                this.distance.activeChainId || undefined,
                this.distance.activeChainCumulative,
                this.distance.chainSegmentCount,
                _cornerAngle
            );

            this.distance.cleanupTempPreview();
            this.distance.lastPlacedPoint = endPt.clone();
            this.distance.createPreview(this.distance.lastPlacedPoint);
            this._clickedMeshes = [];
        }
    }

    private handleAreaClick(point: THREE.Vector3): void {
        if (!this.enabled || !this._world) return;

        if (this.distance.activeChainVertices.length === 0) {
            this.distance.lastPlacedPoint = point.clone();
            this.distance.activeChainVertices = [point.clone()];
            this.distance.activeChainId = 'area_' + Date.now();
            this.distance.createPreview(this.distance.lastPlacedPoint);
            showToast('Area: First vertex placed. Click boundary points (Enter or C to close loop)', 'info');
        } else {
            if (this.distance.activeChainVertices.length >= 3) {
                const startVertex = this.distance.activeChainVertices[0];
                if (point.distanceTo(startVertex) < 0.35 || point.equals(startVertex)) {
                    this.closeLoop();
                    return;
                }
            }

            const lastPt = this.distance.lastPlacedPoint;
            if (lastPt && point.distanceTo(lastPt) < 0.001) return;

            this.distance.activeChainVertices.push(point.clone());
            this.distance.lastPlacedPoint = point.clone();
            this.distance.cleanupTempPreview();
            this.distance.createPreview(this.distance.lastPlacedPoint);
            this._clickedMeshes = [];
        }
    }

    private handleVolumeClick(point: THREE.Vector3): void {
        if (!this.enabled || !this._world) return;

        if (this.volume.volumeStep === 'footprint') {
            if (this.volume.volumeBaseVertices.length === 0) {
                this.volume.volumeBaseVertices = [point.clone()];
                this.distance.lastPlacedPoint = point.clone();
                this.distance.createPreview(this.distance.lastPlacedPoint);
                showToast('Volume: Base polygon started. Click vertices (Enter/C or click start to close base)', 'info');
            } else {
                if (this.volume.volumeBaseVertices.length >= 3) {
                    const startVertex = this.volume.volumeBaseVertices[0];
                    if (point.distanceTo(startVertex) < 0.35 || point.equals(startVertex)) {
                        this.closeVolumeFootprint();
                        return;
                    }
                }
                const lastPt = this.distance.lastPlacedPoint;
                if (lastPt && point.distanceTo(lastPt) < 0.001) return;

                this.volume.volumeBaseVertices.push(point.clone());
                this.distance.lastPlacedPoint = point.clone();
                this.distance.cleanupTempPreview();
                this.distance.createPreview(this.distance.lastPlacedPoint);
            }
        } else if (this.volume.volumeStep === 'extrude') {
            const height = point.z - this.volume.volumeBaseCentroid.z;
            this.volume.commitVolume(height);
        }
    }

    public canCloseVolumeFootprint(): boolean {
        return this.enabled && this.measureMode === 'volume' && this.volume.canCloseVolumeFootprint();
    }

    public isVolumeExtruding(): boolean {
        return this.enabled && this.measureMode === 'volume' && this.volume.isVolumeExtruding();
    }

    public closeVolumeFootprint(): void {
        this.distance.cleanupTempPreview();
        this.volume.closeVolumeFootprint();
    }

    public commitVolume(customHeight?: number): void {
        this.volume.commitVolume(customHeight);
        this.distance.lastPlacedPoint = null;
    }

    public canCloseLoop(): boolean {
        return this.enabled && this.distance.activeChainVertices.length >= 3;
    }

    public closeLoop(): void {
        if (!this._world || !this.canCloseLoop() || !this.distance.lastPlacedPoint) return;

        const startVertex = this.distance.activeChainVertices[0];
        const lastVertex = this.distance.lastPlacedPoint;

        if (lastVertex.distanceTo(startVertex) > 0.001) {
            const closingDist = lastVertex.distanceTo(startVertex);
            let _cornerAngle: number | undefined;
            if (this.distance.activeChainVertices.length >= 2) {
                const prev = this.distance.activeChainVertices[this.distance.activeChainVertices.length - 2];
                const v1 = prev.clone().sub(lastVertex).normalize();
                const v2 = startVertex.clone().sub(lastVertex).normalize();
                const dot = Math.max(-1, Math.min(1, v1.dot(v2)));
                _cornerAngle = (Math.acos(dot) * 180) / Math.PI;
            }
            this.distance.activeChainCumulative += closingDist;
            this.distance.chainSegmentCount++;
            this.distance.commitSegment(
                lastVertex.clone(),
                startVertex.clone(),
                closingDist,
                this.distance.activeChainId || undefined,
                this.distance.activeChainCumulative,
                this.distance.chainSegmentCount,
                _cornerAngle
            );
        }

        const vertices = this.distance.activeChainVertices.map(v => v.clone());
        this.area.createAreaMeasurement(vertices, this.distance.activeChainId || undefined);
        this.finishPolyline(true);
    }

    public finishPolyline(silent: boolean = false): void {
        this.distance.finishPolyline(silent);
        this._clickedMeshes = [];
    }

    public async updatePreview(event: MouseEvent, container: HTMLElement): Promise<void> {
        if (!this.enabled || !this._world) return;

        if (this._rafPending) return;
        this._rafPending = true;
        requestAnimationFrame(() => { this._rafPending = false; });

        const point = this.getSnappedPoint(event, container);

        if (this._snapMarker) {
            if (point) {
                this._snapMarker.position.copy(point);
                this._snapMarker.visible = true;
                this._snapMarker.element.style.opacity = '';
                this._snapMarker.element.classList.add('snapped');
            } else {
                this._snapMarker.element.classList.remove('snapped');
                this._snapMarker.visible = false;
            }
        }

        if (!point) return;

        if (this.measureMode === 'angle') {
            this.angle.updatePreview(point);
            return;
        }

        if (this.measureMode === 'volume') {
            if (this.volume.volumeStep === 'footprint') {
                this.distance.updatePreview(point);
            } else {
                this.volume.updatePreview(point);
            }
            return;
        }

        this.distance.updatePreview(point);
    }

    public cancelCurrent(): void {
        this.distance.cleanupTempPreview();
        this.angle.cleanupTempPreview();
        this.volume.cleanupTempPreview();
        this.clearance.cancel();
        this.distance.lastPlacedPoint = null;
        this.distance.activeChainId = null;
        this.distance.activeChainCumulative = 0;
        this.distance.chainSegmentCount = 0;
        this.distance.activeChainVertices = [];
        this._clickedMeshes = [];
    }

    public cancel(): void {
        this.cancelCurrent();
        if (this._snapMarker) {
            this._snapMarker.visible = false;
            this._snapMarker.element.classList.remove('snapped');
            this._snapMarker.element.style.opacity = '';
        }
    }

    public deleteAll(): void {
        clearAllMeasurements(this);
    }

    public updateLabels(): void {
        this.distance.updateLabels();
        this.area.updateLabels();
        this.angle.updateLabels();
        this.elevation.updateLabels();
        this.volume.updateLabels();
        this.clearance.updateLabels();
    }

    public formatMeasurementHtml(start: THREE.Vector3, end: THREE.Vector3, cumulative?: number, segmentIndex?: number, isPreview?: boolean, cornerAngle?: number): string {
        return this.distance.formatMeasurementHtml(start, end, cumulative, segmentIndex, isPreview, cornerAngle);
    }

    public formatAngleHtml(angleDegrees: number, isPreview: boolean = false): string {
        return this.angle.formatAngleHtml(angleDegrees, isPreview);
    }

    public formatElevationHtml(elevation: number, point: THREE.Vector3, isPreview: boolean = false): string {
        return this.elevation.formatElevationHtml(elevation, point, isPreview);
    }

    public formatAreaHtml(area3D: number, areaPlan: number, perimeter: number, isPreview: boolean = false): string {
        return this.area.formatAreaHtml(area3D, areaPlan, perimeter, isPreview);
    }

    public formatVolumeHtml(volume: number, baseArea: number, height: number, isPreview: boolean = false): string {
        return this.volume.formatVolumeHtml(volume, baseArea, height, isPreview);
    }

    // Static Helpers for backwards compatibility
    public static computePolygonAreaAndPerimeter = AreaMeasurement.computePolygonAreaAndPerimeter;
    public static generateArcPoints = AngleMeasurement.generateArcPoints;
    public static createExtrudedPrismGeometry = VolumeMeasurement.createExtrudedPrismGeometry;
    public static createExtrudedWireframeGeometry = VolumeMeasurement.createExtrudedWireframeGeometry;
}
