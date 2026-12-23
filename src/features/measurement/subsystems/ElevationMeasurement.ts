import * as THREE from 'three';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { type RhinoElevationMeasurement } from './MeasurementTypes';
import { formatMeasurement } from '../../../shared/RhinoUtils';
import { type UnitMode } from '../../../shared/Types';
import { showToast } from '../../../shared/DOMUtils';
import { historyManager } from '../../../core/history/HistoryManager';

export interface ElevationMeasurementHost {
    world: any;
    modelUnitId: number;
    currentUnitMode: UnitMode;
    showDeltas: boolean;
}

export class ElevationMeasurement {
    private host: ElevationMeasurementHost;
    private _elevations: RhinoElevationMeasurement[] = [];

    constructor(host: ElevationMeasurementHost) {
        this.host = host;
    }

    public get elevations(): RhinoElevationMeasurement[] {
        return this._elevations;
    }

    public set elevations(val: RhinoElevationMeasurement[]) {
        this._elevations = val;
    }

    public handleClick(point: THREE.Vector3): void {
        if (!this.host.world) return;
        this.commitElevation(point);
    }

    public commitElevation(point: THREE.Vector3): RhinoElevationMeasurement {
        const id = 'elev_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);
        const scene = this.host.world!.scene.three;
        const elevation = point.z;

        const markerDiv = document.createElement('div');
        markerDiv.className = 'tp-elevation-marker';
        markerDiv.innerHTML = `
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2">
                <polygon points="12 22 4 8 20 8" fill="rgba(24, 24, 27, 0.9)" stroke="#ffffff" stroke-width="1.5" />
                <line x1="12" y1="2" x2="12" y2="22" stroke="#ffffff" stroke-width="1.5" />
                <circle cx="12" cy="8" r="2.5" fill="#f59e0b" stroke="#ffffff" stroke-width="1" />
            </svg>
        `;
        const marker = new CSS2DObject(markerDiv);
        marker.position.copy(point);
        scene.add(marker);

        const labelDiv = document.createElement('div');
        labelDiv.className = `tp-measurement-label tp-measurement-interactive tp-elevation-label ${this.host.showDeltas ? 'show-deltas' : ''}`;
        labelDiv.dataset.elevationId = id;
        labelDiv.innerHTML = this.formatElevationHtml(elevation, point, false);
        this.bindElevationLabelActions(labelDiv, id, elevation);

        const label = new CSS2DObject(labelDiv);
        label.position.set(point.x, point.y, point.z + 0.35);
        scene.add(label);

        const elevInfo: RhinoElevationMeasurement = {
            id,
            point: point.clone(),
            elevation,
            marker,
            label
        };

        this._elevations.push(elevInfo);

        historyManager.execute({
            name: 'Create Spot Elevation',
            execute: () => {
                if (!this._elevations.includes(elevInfo)) this._elevations.push(elevInfo);
                if (this.host.world) {
                    if (!scene.children.includes(marker)) scene.add(marker);
                    if (!scene.children.includes(label)) scene.add(label);
                }
            },
            undo: () => {
                const idx = this._elevations.indexOf(elevInfo);
                if (idx !== -1) this._elevations.splice(idx, 1);
                if (this.host.world) {
                    scene.remove(marker);
                    scene.remove(label);
                }
            }
        }, false);

        const formattedZ = formatMeasurement(elevation, this.host.modelUnitId, this.host.currentUnitMode);
        const prefix = elevation >= 0 ? '+' : '';
        showToast(`Spot elevation placed: EL ${prefix}${formattedZ}`, 'success');

        return elevInfo;
    }

    public formatElevationHtml(elevation: number, point: THREE.Vector3, isPreview: boolean = false): string {
        const formattedZ = formatMeasurement(elevation, this.host.modelUnitId, this.host.currentUnitMode);
        const prefix = elevation >= 0 ? '+' : '';
        const formattedX = formatMeasurement(point.x, this.host.modelUnitId, this.host.currentUnitMode);
        const formattedY = formatMeasurement(point.y, this.host.modelUnitId, this.host.currentUnitMode);

        const actionsHtml = !isPreview ? `
            <div class="tp-measurement-actions">
                <button class="tp-measure-action-btn tp-elev-copy-btn" title="Copy elevation">
                    <svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2">
                        <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
                    </svg>
                </button>
                <button class="tp-measure-action-btn tp-elev-del-btn" title="Delete elevation">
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
                    <span class="tp-elev-prefix">EL</span>
                    <span>${prefix}${formattedZ}</span>
                </div>
            </div>
            <div class="tp-measurement-deltas ${this.host.showDeltas ? 'is-visible' : ''}">
                <span class="tp-delta-item" title="World X Coordinate">X: ${formattedX}</span>
                <span class="tp-delta-item" title="World Y Coordinate">Y: ${formattedY}</span>
                ${actionsHtml}
            </div>
        `;
    }

    public bindElevationLabelActions(labelEl: HTMLElement, id: string, elevation: number): void {
        const btnCopy = labelEl.querySelector('.tp-elev-copy-btn') as HTMLButtonElement | null;
        if (btnCopy) {
            btnCopy.onclick = (e) => {
                e.preventDefault();
                e.stopPropagation();
                const formattedZ = formatMeasurement(elevation, this.host.modelUnitId, this.host.currentUnitMode);
                const prefix = elevation >= 0 ? '+' : '';
                const text = `EL ${prefix}${formattedZ}`;
                if (navigator.clipboard?.writeText) {
                    navigator.clipboard.writeText(text);
                    showToast(`Copied: ${text}`, 'success');
                }
            };
        }
        const btnDel = labelEl.querySelector('.tp-elev-del-btn') as HTMLButtonElement | null;
        if (btnDel) {
            btnDel.onclick = (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.deleteElevation(id);
            };
        }
    }

    public deleteElevation(id: string): void {
        const item = this._elevations.find(e => e.id === id);
        if (!item || !this.host.world) return;
        const scene = this.host.world.scene.three;

        historyManager.execute({
            name: 'Delete Spot Elevation',
            execute: () => {
                const idx = this._elevations.findIndex(e => e.id === id);
                if (idx !== -1) this._elevations.splice(idx, 1);
                if (this.host.world) {
                    scene.remove(item.marker);
                    scene.remove(item.label);
                }
            },
            undo: () => {
                if (!this._elevations.some(e => e.id === id)) {
                    this._elevations.push(item);
                }
                if (this.host.world) {
                    if (!scene.children.includes(item.marker)) scene.add(item.marker);
                    if (!scene.children.includes(item.label)) scene.add(item.label);
                }
            }
        });
        showToast('Spot elevation deleted.', 'info');
    }

    public updateLabels(): void {
        this._elevations.forEach(e => {
            e.label.element.className = `tp-measurement-label tp-measurement-interactive tp-elevation-label ${this.host.showDeltas ? 'show-deltas' : ''}`;
            e.label.element.innerHTML = this.formatElevationHtml(e.elevation, e.point, false);
            this.bindElevationLabelActions(e.label.element, e.id, e.elevation);
        });
    }
}
