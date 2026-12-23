import * as THREE from 'three';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { type RhinoMeasurement } from './MeasurementTypes';
import { AreaMeasurement } from './AreaMeasurement';
import { formatAreaAndVolume, formatMeasurement } from '../../../shared/RhinoUtils';
import { type UnitMode } from '../../../shared/Types';
import { MEASUREMENT_LINE_COLOR } from '../../../shared/Constants';
import { showToast } from '../../../shared/DOMUtils';
import { historyManager } from '../../../core/history/HistoryManager';

export interface DistanceMeasurementHost {
    world: any;
    modelUnitId: number;
    currentUnitMode: UnitMode;
    showDeltas: boolean;
}

export class DistanceMeasurement {
    private host: DistanceMeasurementHost;
    private _measurements: RhinoMeasurement[] = [];

    // Continuous Polyline State
    public activeChainId: string | null = null;
    public activeChainCumulative = 0;
    public chainSegmentCount = 0;
    public lastPlacedPoint: THREE.Vector3 | null = null;
    public activeChainVertices: THREE.Vector3[] = [];

    // Temporary Preview Objects
    public tempLine: THREE.Line | null = null;
    public tempLabel: CSS2DObject | null = null;
    public tempStartMarker: CSS2DObject | null = null;
    public tempEndMarker: CSS2DObject | null = null;
    public markerStyle: 'tick' | 'dot' | 'cross' = 'tick';

    constructor(host: DistanceMeasurementHost) {
        this.host = host;
    }

    public get measurements(): RhinoMeasurement[] {
        return this._measurements;
    }

    public set measurements(val: RhinoMeasurement[]) {
        this._measurements = val;
    }

    public createMarkerObject(position: THREE.Vector3): CSS2DObject {
        const div = document.createElement('div');
        div.className = `tp-measurement-marker marker-${this.markerStyle}`;
        const marker = new CSS2DObject(div);
        marker.position.copy(position);
        return marker;
    }

    public setMarkerStyle(style: 'tick' | 'dot' | 'cross'): void {
        this.markerStyle = style;
        this._measurements.forEach((m) => {
            if (m.startMarker?.element) {
                m.startMarker.element.className = `tp-measurement-marker marker-${style}`;
            }
            if (m.endMarker?.element) {
                m.endMarker.element.className = `tp-measurement-marker marker-${style}`;
            }
        });
    }

    public createPreview(start: THREE.Vector3): void {
        if (!this.host.world) return;

        const geometry = new THREE.BufferGeometry().setFromPoints([start, start]);
        const material = new THREE.LineDashedMaterial({
            color: MEASUREMENT_LINE_COLOR,
            dashSize: 0.2,
            gapSize: 0.1,
            depthTest: false,
            transparent: true,
            opacity: 0.85
        });

        this.tempLine = new THREE.Line(geometry, material);
        this.tempLine.computeLineDistances();
        this.host.world.scene.three.add(this.tempLine);

        const div = document.createElement('div');
        div.className = 'tp-measurement-label tp-measurement-preview';
        div.textContent = '0.00';

        this.tempLabel = new CSS2DObject(div);
        this.tempLabel.position.copy(start);
        this.host.world.scene.three.add(this.tempLabel);

        this.tempStartMarker = this.createMarkerObject(start);
        this.host.world.scene.three.add(this.tempStartMarker);
    }

    public updatePreview(point: THREE.Vector3): void {
        if (!this.lastPlacedPoint || !this.tempLine || !this.tempLabel || !this.host.world) return;

        const startPoint = this.lastPlacedPoint;
        let endPoint = point;
        let isClosingSnap = false;

        if (this.activeChainVertices.length >= 3) {
            const startVertex = this.activeChainVertices[0];
            if (point.distanceTo(startVertex) < 0.35 || point.equals(startVertex)) {
                endPoint = startVertex;
                isClosingSnap = true;
            }
        }

        const geo = this.tempLine.geometry as THREE.BufferGeometry;
        geo.setFromPoints([startPoint, endPoint]);
        this.tempLine.computeLineDistances();

        if (!this.tempEndMarker) {
            this.tempEndMarker = this.createMarkerObject(endPoint);
            this.host.world.scene.three.add(this.tempEndMarker);
        } else {
            this.tempEndMarker.position.copy(endPoint);
            this.tempEndMarker.visible = true;
        }

        const center = new THREE.Vector3().lerpVectors(startPoint, endPoint, 0.5);
        this.tempLabel.position.copy(center);

        if (isClosingSnap) {
            const potentialVertices = [...this.activeChainVertices];
            const { areaPlan, perimeter } = AreaMeasurement.computePolygonAreaAndPerimeter(potentialVertices);
            const formattedArea = formatAreaAndVolume(areaPlan, 0, this.host.modelUnitId, this.host.currentUnitMode).areaStr;
            const formattedPerim = formatMeasurement(perimeter, this.host.modelUnitId, this.host.currentUnitMode);
            this.tempLabel.element.innerHTML = `
                <div class="tp-measurement-header">
                    <div class="tp-measurement-main tp-preview-close-badge">
                        <span>Close Loop (Click or 'C')</span>
                    </div>
                </div>
                <div class="tp-measurement-deltas">
                    <span class="tp-delta-item" title="Enclosed Plan Area">Area: ${formattedArea}</span>
                    <span class="tp-delta-item" title="Total Perimeter">P: ${formattedPerim}</span>
                </div>
            `;
        } else {
            let previewAngle: number | undefined;
            if (this.activeChainVertices.length >= 2) {
                const prev = this.activeChainVertices[this.activeChainVertices.length - 2];
                const v1 = prev.clone().sub(startPoint).normalize();
                const v2 = endPoint.clone().sub(startPoint).normalize();
                const dot = Math.max(-1, Math.min(1, v1.dot(v2)));
                previewAngle = (Math.acos(dot) * 180) / Math.PI;
            }
            const activeCumulative = this.activeChainCumulative + startPoint.distanceTo(endPoint);
            this.tempLabel.element.innerHTML = this.formatMeasurementHtml(
                startPoint,
                endPoint,
                activeCumulative,
                this.chainSegmentCount + 1,
                true,
                previewAngle
            );
        }
    }

    public commitSegment(
        start: THREE.Vector3,
        end: THREE.Vector3,
        length: number,
        chainId?: string,
        cumulative?: number,
        segmentIndex?: number,
        _cornerAngle?: number
    ): RhinoMeasurement {
        const id = 'meas_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);

        const geometry = new THREE.BufferGeometry().setFromPoints([start, end]);
        const solidMat = new THREE.LineBasicMaterial({
            color: MEASUREMENT_LINE_COLOR,
            linewidth: 2,
            depthTest: false,
            transparent: true,
            opacity: 1
        });
        const line = new THREE.Line(geometry, solidMat);
        line.computeLineDistances();
        this.host.world!.scene.three.add(line);

        const center = new THREE.Vector3().lerpVectors(start, end, 0.5);
        const div = document.createElement('div');
        div.className = `tp-measurement-label tp-measurement-interactive ${this.host.showDeltas ? 'show-deltas' : ''}`;
        div.dataset.measureId = id;
        div.innerHTML = this.formatMeasurementHtml(start, end, cumulative, segmentIndex, false, _cornerAngle);

        this.bindLabelActions(div, id, length);

        const label = new CSS2DObject(div);
        label.position.copy(center);
        this.host.world!.scene.three.add(label);

        const startMarker = this.createMarkerObject(start);
        const endMarker = this.createMarkerObject(end);
        this.host.world!.scene.three.add(startMarker);
        this.host.world!.scene.three.add(endMarker);

        const info: RhinoMeasurement = {
            id,
            chainId,
            start,
            end,
            line,
            label,
            startMarker,
            endMarker,
            length
        };

        this._measurements.push(info);

        historyManager.execute({
            name: 'Add Measurement Segment',
            execute: () => {
                if (!this._measurements.includes(info)) this._measurements.push(info);
                if (this.host.world) {
                    if (!this.host.world.scene.three.children.includes(info.line)) this.host.world.scene.three.add(info.line);
                    if (!this.host.world.scene.three.children.includes(info.label)) this.host.world.scene.three.add(info.label);
                    if (info.startMarker && !this.host.world.scene.three.children.includes(info.startMarker)) this.host.world.scene.three.add(info.startMarker);
                    if (info.endMarker && !this.host.world.scene.three.children.includes(info.endMarker)) this.host.world.scene.three.add(info.endMarker);
                }
            },
            undo: () => {
                const idx = this._measurements.indexOf(info);
                if (idx !== -1) this._measurements.splice(idx, 1);
                if (this.host.world) {
                    this.host.world.scene.three.remove(info.line);
                    this.host.world.scene.three.remove(info.label);
                    if (info.startMarker) this.host.world.scene.three.remove(info.startMarker);
                    if (info.endMarker) this.host.world.scene.three.remove(info.endMarker);
                }
            }
        }, false);

        return info;
    }

    public finishPolyline(silent: boolean = false): void {
        if (!this.host.world) return;

        if (!silent && this.chainSegmentCount > 0) {
            const formattedTotal = formatMeasurement(this.activeChainCumulative, this.host.modelUnitId, this.host.currentUnitMode);
            showToast(`Polyline finished: ${this.chainSegmentCount} segment${this.chainSegmentCount > 1 ? 's' : ''} (${formattedTotal} total)`, 'success');
        }

        this.cleanupTempPreview();
        this.lastPlacedPoint = null;
        this.activeChainId = null;
        this.activeChainCumulative = 0;
        this.chainSegmentCount = 0;
        this.activeChainVertices = [];
    }

    public formatMeasurementHtml(
        start: THREE.Vector3,
        end: THREE.Vector3,
        cumulative?: number,
        segmentIndex?: number,
        isPreview: boolean = false,
        _cornerAngle?: number
    ): string {
        const dist = start.distanceTo(end);
        const formattedDist = formatMeasurement(dist, this.host.modelUnitId, this.host.currentUnitMode);

        const dx = Math.abs(end.x - start.x);
        const dy = Math.abs(end.y - start.y);
        const dPlan = Math.sqrt(dx * dx + dy * dy);
        const dz = Math.abs(end.z - start.z);

        const formattedPlan = formatMeasurement(dPlan, this.host.modelUnitId, this.host.currentUnitMode);
        const formattedZ = formatMeasurement(dz, this.host.modelUnitId, this.host.currentUnitMode);

        const totalBadge = (cumulative !== undefined && segmentIndex !== undefined && segmentIndex > 1)
            ? `<span class="tp-cumulative-badge" title="Cumulative polyline length">Σ ${formatMeasurement(cumulative, this.host.modelUnitId, this.host.currentUnitMode)}</span>`
            : '';

        const actionsHtml = !isPreview ? `
            <div class="tp-measurement-actions">
                <button class="tp-measure-action-btn tp-measure-copy-btn" title="Copy length">
                    <svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2">
                        <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
                    </svg>
                </button>
                <button class="tp-measure-action-btn tp-measure-del-btn" title="Delete measurement">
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
                    <span>${formattedDist}</span>
                    ${totalBadge}
                </div>
            </div>
            <div class="tp-measurement-deltas ${this.host.showDeltas ? 'is-visible' : ''}">
                <span class="tp-delta-item" title="Plan projection distance">ΔXY ${formattedPlan}</span>
                <span class="tp-delta-item" title="Vertical elevation difference">ΔZ ${formattedZ}</span>
                ${_cornerAngle !== undefined && Number.isFinite(_cornerAngle) ? `<span class="tp-delta-item" title="Corner angle between segments">∠ ${_cornerAngle.toFixed(1)}°</span>` : ''}
                ${actionsHtml}
            </div>
        `;
    }

    public bindLabelActions(labelEl: HTMLElement, id: string, length: number): void {
        const btnCopy = labelEl.querySelector('.tp-measure-copy-btn') as HTMLButtonElement | null;
        if (btnCopy) {
            btnCopy.onclick = (e) => {
                e.preventDefault();
                e.stopPropagation();
                const formatted = formatMeasurement(length, this.host.modelUnitId, this.host.currentUnitMode);
                if (navigator.clipboard?.writeText) {
                    navigator.clipboard.writeText(formatted);
                    showToast(`Copied measurement: ${formatted}`, 'success');
                }
            };
        }

        const btnDel = labelEl.querySelector('.tp-measure-del-btn') as HTMLButtonElement | null;
        if (btnDel) {
            btnDel.onclick = (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.deleteMeasurement(id);
            };
        }
    }

    public deleteMeasurement(id: string): void {
        const item = this._measurements.find(m => m.id === id);
        if (!item || !this.host.world) return;

        historyManager.execute({
            name: 'Delete Single Measurement',
            execute: () => {
                const idx = this._measurements.findIndex(m => m.id === id);
                if (idx !== -1) this._measurements.splice(idx, 1);
                if (this.host.world) {
                    this.host.world.scene.three.remove(item.line);
                    this.host.world.scene.three.remove(item.label);
                    if (item.startMarker) this.host.world.scene.three.remove(item.startMarker);
                    if (item.endMarker) this.host.world.scene.three.remove(item.endMarker);
                }
            },
            undo: () => {
                if (!this._measurements.some(m => m.id === id)) {
                    this._measurements.push(item);
                }
                if (this.host.world) {
                    this.host.world.scene.three.add(item.line);
                    this.host.world.scene.three.add(item.label);
                    if (item.startMarker) this.host.world.scene.three.add(item.startMarker);
                    if (item.endMarker) this.host.world.scene.three.add(item.endMarker);
                }
            }
        });
        showToast('Measurement deleted.', 'info');
    }

    public updateLabels(): void {
        this._measurements.forEach(m => {
            m.label.element.className = `tp-measurement-label tp-measurement-interactive ${this.host.showDeltas ? 'show-deltas' : ''}`;
            m.label.element.innerHTML = this.formatMeasurementHtml(m.start, m.end, undefined, undefined, false);
            this.bindLabelActions(m.label.element, m.id, m.length);
        });
    }

    public cleanupTempPreview(): void {
        if (!this.host.world) return;
        const scene = this.host.world.scene.three;
        if (this.tempLine) scene.remove(this.tempLine);
        if (this.tempLabel) scene.remove(this.tempLabel);
        if (this.tempStartMarker) scene.remove(this.tempStartMarker);
        if (this.tempEndMarker) scene.remove(this.tempEndMarker);
        this.tempLine = null;
        this.tempLabel = null;
        this.tempStartMarker = null;
        this.tempEndMarker = null;
    }
}
