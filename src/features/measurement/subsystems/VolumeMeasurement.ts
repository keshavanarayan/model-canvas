import * as THREE from 'three';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { type RhinoVolumeMeasurement } from './MeasurementTypes';
import { AreaMeasurement } from './AreaMeasurement';
import { formatAreaAndVolume, formatMeasurement } from '../../../shared/RhinoUtils';
import { type UnitMode } from '../../../shared/Types';
import { showToast } from '../../../shared/DOMUtils';
import { historyManager } from '../../../core/history/HistoryManager';

export interface VolumeMeasurementHost {
    world: any;
    modelUnitId: number;
    currentUnitMode: UnitMode;
    showDeltas: boolean;
}

export class VolumeMeasurement {
    private host: VolumeMeasurementHost;
    private _volumes: RhinoVolumeMeasurement[] = [];

    // Volume Mode State (Draw Polygon & Extrude Height)
    public volumeStep: 'footprint' | 'extrude' = 'footprint';
    public volumeBaseVertices: THREE.Vector3[] = [];
    public volumeBaseArea = 0;
    public volumeBaseCentroid = new THREE.Vector3();
    public tempVolumeMesh: THREE.Mesh | null = null;
    public tempVolumeLines: THREE.LineSegments | null = null;
    public tempVolumeLabel: CSS2DObject | null = null;
    public tempVolumeHeight = 0;

    constructor(host: VolumeMeasurementHost) {
        this.host = host;
    }

    public get volumes(): RhinoVolumeMeasurement[] {
        return this._volumes;
    }

    public set volumes(val: RhinoVolumeMeasurement[]) {
        this._volumes = val;
    }

    public canCloseVolumeFootprint(): boolean {
        return this.volumeStep === 'footprint' && this.volumeBaseVertices.length >= 3;
    }

    public isVolumeExtruding(): boolean {
        return this.volumeStep === 'extrude';
    }

    public closeVolumeFootprint(): void {
        if (!this.canCloseVolumeFootprint() || !this.host.world) return;

        const { areaPlan, centroid } = AreaMeasurement.computePolygonAreaAndPerimeter(this.volumeBaseVertices);
        if (areaPlan < 0.0001) {
            showToast('Base polygon area too small.', 'warning');
            return;
        }

        this.volumeBaseArea = areaPlan;
        this.volumeBaseCentroid.copy(centroid);
        this.volumeStep = 'extrude';

        const formattedArea = formatAreaAndVolume(areaPlan, 0, this.host.modelUnitId, this.host.currentUnitMode).areaStr;
        showToast(`Base Footprint Closed (${formattedArea}). Move cursor to extrude height, then click to finish.`, 'info');
    }

    public updatePreview(point: THREE.Vector3): void {
        if (!this.host.world || this.volumeStep !== 'extrude') return;
        const scene = this.host.world.scene.three;

        let height = point.z - this.volumeBaseCentroid.z;
        if (Math.abs(height) < 0.001) height = 0.001;
        this.tempVolumeHeight = height;

        const prismGeo = VolumeMeasurement.createExtrudedPrismGeometry(this.volumeBaseVertices, height);
        if (prismGeo) {
            if (!this.tempVolumeMesh) {
                const mat = new THREE.MeshBasicMaterial({
                    color: 0x18181b,
                    transparent: true,
                    opacity: 0.22,
                    side: THREE.DoubleSide,
                    depthWrite: false
                });
                this.tempVolumeMesh = new THREE.Mesh(prismGeo, mat);
                scene.add(this.tempVolumeMesh);
            } else {
                this.tempVolumeMesh.geometry.dispose();
                this.tempVolumeMesh.geometry = prismGeo;
            }
        }

        const wireGeo = VolumeMeasurement.createExtrudedWireframeGeometry(this.volumeBaseVertices, height);
        if (!this.tempVolumeLines) {
            const lineMat = new THREE.LineBasicMaterial({
                color: 0x18181b,
                linewidth: 1.5,
                depthTest: false,
                transparent: true,
                opacity: 0.85
            });
            this.tempVolumeLines = new THREE.LineSegments(wireGeo, lineMat);
            scene.add(this.tempVolumeLines);
        } else {
            this.tempVolumeLines.geometry.dispose();
            this.tempVolumeLines.geometry = wireGeo;
        }

        const volume = this.volumeBaseArea * Math.abs(height);
        const centroid3D = this.volumeBaseCentroid.clone().setZ(this.volumeBaseCentroid.z + height * 0.5);

        if (!this.tempVolumeLabel) {
            const div = document.createElement('div');
            div.className = 'tp-measurement-label tp-measurement-preview';
            this.tempVolumeLabel = new CSS2DObject(div);
            scene.add(this.tempVolumeLabel);
        }
        this.tempVolumeLabel.position.copy(centroid3D);
        this.tempVolumeLabel.element.innerHTML = this.formatVolumeHtml(volume, this.volumeBaseArea, height, true);
    }

    public commitVolume(customHeight?: number): RhinoVolumeMeasurement | null {
        if (!this.host.world || this.volumeBaseVertices.length < 3) return null;
        const height = customHeight !== undefined ? customHeight : this.tempVolumeHeight;
        if (Math.abs(height) < 0.001) {
            showToast('Extrusion height too small.', 'warning');
            return null;
        }

        const scene = this.host.world.scene.three;
        const volumeId = 'vol_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);
        const baseArea = this.volumeBaseArea;
        const volume = baseArea * Math.abs(height);
        const centroid = this.volumeBaseCentroid.clone().setZ(this.volumeBaseCentroid.z + height * 0.5);
        const baseVertices = this.volumeBaseVertices.map(v => v.clone());

        const prismGeo = VolumeMeasurement.createExtrudedPrismGeometry(baseVertices, height);
        if (!prismGeo) {
            this.cleanupTempPreview();
            return null;
        }
        const meshMat = new THREE.MeshBasicMaterial({
            color: 0x18181b,
            transparent: true,
            opacity: 0.22,
            side: THREE.DoubleSide,
            depthWrite: false
        });
        const mesh = new THREE.Mesh(prismGeo, meshMat);
        scene.add(mesh);

        const wireGeo = VolumeMeasurement.createExtrudedWireframeGeometry(baseVertices, height);
        const wireMat = new THREE.LineBasicMaterial({
            color: 0x18181b,
            linewidth: 1.5,
            depthTest: false,
            transparent: true,
            opacity: 0.95
        });
        const wireframe = new THREE.LineSegments(wireGeo, wireMat);
        scene.add(wireframe);

        const div = document.createElement('div');
        div.className = `tp-measurement-label tp-measurement-interactive tp-volume-label ${this.host.showDeltas ? 'show-deltas' : ''}`;
        div.dataset.volumeId = volumeId;
        div.innerHTML = this.formatVolumeHtml(volume, baseArea, height, false);
        this.bindVolumeLabelActions(div, volumeId, volume, baseArea, height);

        const label = new CSS2DObject(div);
        label.position.copy(centroid);
        scene.add(label);

        const volInfo: RhinoVolumeMeasurement = {
            id: volumeId,
            baseVertices,
            height,
            volume,
            baseArea,
            mesh,
            wireframe,
            label,
            centroid
        };

        this._volumes.push(volInfo);

        historyManager.execute({
            name: 'Create Extruded Volume Measurement',
            execute: () => {
                if (!this._volumes.includes(volInfo)) this._volumes.push(volInfo);
                if (this.host.world) {
                    if (!scene.children.includes(mesh)) scene.add(mesh);
                    if (!scene.children.includes(wireframe)) scene.add(wireframe);
                    if (!scene.children.includes(label)) scene.add(label);
                }
            },
            undo: () => {
                const idx = this._volumes.indexOf(volInfo);
                if (idx !== -1) this._volumes.splice(idx, 1);
                if (this.host.world) {
                    scene.remove(mesh);
                    scene.remove(wireframe);
                    scene.remove(label);
                }
            }
        }, false);

        this.cleanupTempPreview();
        this.volumeStep = 'footprint';
        this.volumeBaseVertices = [];

        const formattedVol = formatAreaAndVolume(0, volume, this.host.modelUnitId, this.host.currentUnitMode).volumeStr;
        showToast(`Volume created: ${formattedVol}`, 'success');

        return volInfo;
    }

    public static createExtrudedPrismGeometry(baseVertices: THREE.Vector3[], height: number): THREE.BufferGeometry | null {
        const n = baseVertices.length;
        if (n < 3) return null;

        const pts2D: THREE.Vector2[] = baseVertices.map(v => new THREE.Vector2(v.x, v.y));
        const triangles = THREE.ShapeUtils.triangulateShape(pts2D, []);
        if (!triangles || triangles.length === 0) return null;

        const positions: number[] = [];
        const indices: number[] = [];

        for (const v of baseVertices) {
            positions.push(v.x, v.y, v.z);
        }

        for (const v of baseVertices) {
            positions.push(v.x, v.y, v.z + height);
        }

        for (const tri of triangles) {
            if (height >= 0) {
                indices.push(tri[0], tri[2], tri[1]);
            } else {
                indices.push(tri[0], tri[1], tri[2]);
            }
        }

        for (const tri of triangles) {
            if (height >= 0) {
                indices.push(n + tri[0], n + tri[1], n + tri[2]);
            } else {
                indices.push(n + tri[0], n + tri[2], n + tri[1]);
            }
        }

        for (let i = 0; i < n; i++) {
            const next = (i + 1) % n;
            const b0 = i;
            const b1 = next;
            const t0 = n + i;
            const t1 = n + next;

            indices.push(b0, b1, t1);
            indices.push(b0, t1, t0);
        }

        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geo.setIndex(indices);
        geo.computeVertexNormals();
        return geo;
    }

    public static createExtrudedWireframeGeometry(baseVertices: THREE.Vector3[], height: number): THREE.BufferGeometry {
        const n = baseVertices.length;
        const linePoints: THREE.Vector3[] = [];

        for (let i = 0; i < n; i++) {
            const next = (i + 1) % n;
            linePoints.push(baseVertices[i].clone(), baseVertices[next].clone());
        }

        for (let i = 0; i < n; i++) {
            const next = (i + 1) % n;
            const t0 = baseVertices[i].clone().setZ(baseVertices[i].z + height);
            const t1 = baseVertices[next].clone().setZ(baseVertices[next].z + height);
            linePoints.push(t0, t1);
        }

        for (let i = 0; i < n; i++) {
            const b = baseVertices[i].clone();
            const t = baseVertices[i].clone().setZ(baseVertices[i].z + height);
            linePoints.push(b, t);
        }

        return new THREE.BufferGeometry().setFromPoints(linePoints);
    }

    public formatVolumeHtml(volume: number, baseArea: number, height: number, isPreview: boolean = false): string {
        const formattedVol = formatAreaAndVolume(0, volume, this.host.modelUnitId, this.host.currentUnitMode).volumeStr;
        const formattedArea = formatAreaAndVolume(baseArea, 0, this.host.modelUnitId, this.host.currentUnitMode).areaStr;
        const formattedH = formatMeasurement(Math.abs(height), this.host.modelUnitId, this.host.currentUnitMode);

        const actionsHtml = !isPreview ? `
            <div class="tp-measurement-actions">
                <button class="tp-measure-action-btn tp-vol-copy-btn" title="Copy volume">
                    <svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2">
                        <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
                    </svg>
                </button>
                <button class="tp-measure-action-btn tp-vol-del-btn" title="Delete volume">
                    <svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2">
                        <line x1="18" y1="6" x2="6" y2="18"></line>
                        <line x1="6" y1="6" x2="18" y2="18"></line>
                    </svg>
                </button>
            </div>
        ` : '';

        return `
            <div class="tp-measurement-header">
                <div class="tp-measurement-main">
                    <span class="tp-volume-icon">
                        <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2">
                            <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
                        </svg>
                    </span>
                    <span>${formattedVol}</span>
                </div>
            </div>
            <div class="tp-measurement-deltas ${this.host.showDeltas ? 'is-visible' : ''}">
                <span class="tp-delta-item" title="Base polygon footprint area">A: ${formattedArea}</span>
                <span class="tp-delta-item" title="Extrusion height">H: ${formattedH}</span>
                ${actionsHtml}
            </div>
        `;
    }

    public bindVolumeLabelActions(labelEl: HTMLElement, id: string, volume: number, baseArea: number, height: number): void {
        const btnCopy = labelEl.querySelector('.tp-vol-copy-btn') as HTMLButtonElement | null;
        if (btnCopy) {
            btnCopy.onclick = (e) => {
                e.preventDefault();
                e.stopPropagation();
                const formattedVol = formatAreaAndVolume(0, volume, this.host.modelUnitId, this.host.currentUnitMode).volumeStr;
                const formattedArea = formatAreaAndVolume(baseArea, 0, this.host.modelUnitId, this.host.currentUnitMode).areaStr;
                const formattedH = formatMeasurement(Math.abs(height), this.host.modelUnitId, this.host.currentUnitMode);
                const text = `Volume: ${formattedVol} (Base: ${formattedArea}, Height: ${formattedH})`;
                if (navigator.clipboard?.writeText) {
                    navigator.clipboard.writeText(text);
                    showToast(`Copied: ${text}`, 'success');
                }
            };
        }
        const btnDel = labelEl.querySelector('.tp-vol-del-btn') as HTMLButtonElement | null;
        if (btnDel) {
            btnDel.onclick = (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.deleteVolume(id);
            };
        }
    }

    public deleteVolume(id: string): void {
        const item = this._volumes.find(v => v.id === id);
        if (!item || !this.host.world) return;
        const scene = this.host.world.scene.three;

        historyManager.execute({
            name: 'Delete Volume Measurement',
            execute: () => {
                const idx = this._volumes.findIndex(v => v.id === id);
                if (idx !== -1) this._volumes.splice(idx, 1);
                if (this.host.world) {
                    scene.remove(item.mesh);
                    scene.remove(item.wireframe);
                    scene.remove(item.label);
                }
            },
            undo: () => {
                if (!this._volumes.some(v => v.id === id)) {
                    this._volumes.push(item);
                }
                if (this.host.world) {
                    if (!scene.children.includes(item.mesh)) scene.add(item.mesh);
                    if (!scene.children.includes(item.wireframe)) scene.add(item.wireframe);
                    if (!scene.children.includes(item.label)) scene.add(item.label);
                }
            }
        });
        showToast('Volume measurement deleted.', 'info');
    }

    public updateLabels(): void {
        this._volumes.forEach(v => {
            v.label.element.className = `tp-measurement-label tp-measurement-interactive tp-volume-label ${this.host.showDeltas ? 'show-deltas' : ''}`;
            v.label.element.innerHTML = this.formatVolumeHtml(v.volume, v.baseArea, v.height, false);
            this.bindVolumeLabelActions(v.label.element, v.id, v.volume, v.baseArea, v.height);
        });
    }

    public cleanupTempPreview(): void {
        if (!this.host.world) return;
        const scene = this.host.world.scene.three;
        if (this.tempVolumeMesh) scene.remove(this.tempVolumeMesh);
        this.tempVolumeMesh = null;
        if (this.tempVolumeLines) scene.remove(this.tempVolumeLines);
        this.tempVolumeLines = null;
        if (this.tempVolumeLabel) scene.remove(this.tempVolumeLabel);
        this.tempVolumeLabel = null;
        this.volumeStep = 'footprint';
        this.volumeBaseVertices = [];
    }
}
