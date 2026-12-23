import * as THREE from 'three';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { type RhinoAngleMeasurement } from './MeasurementTypes';
import { MEASUREMENT_LINE_COLOR } from '../../../shared/Constants';
import { showToast } from '../../../shared/DOMUtils';
import { historyManager } from '../../../core/history/HistoryManager';

export interface AngleMeasurementHost {
    world: any;
    modelUnitId: number;
    showDeltas: boolean;
}

export class AngleMeasurement {
    private host: AngleMeasurementHost;
    private _angles: RhinoAngleMeasurement[] = [];
    private _anglePoints: THREE.Vector3[] = [];
    private _tempAngleLines: THREE.Line[] = [];
    private _tempAngleArc: THREE.Line | null = null;
    private _tempAngleLabel: CSS2DObject | null = null;

    constructor(host: AngleMeasurementHost) {
        this.host = host;
    }

    public get angles(): RhinoAngleMeasurement[] {
        return this._angles;
    }

    public set angles(val: RhinoAngleMeasurement[]) {
        this._angles = val;
    }

    public handleClick(point: THREE.Vector3): void {
        if (!this.host.world) return;

        if (this._anglePoints.length === 0) {
            this._anglePoints = [point.clone()];
            showToast('Angle: Apex placed. Click first arm point.', 'info');
        } else if (this._anglePoints.length === 1) {
            if (point.distanceTo(this._anglePoints[0]) < 0.001) return;
            this._anglePoints.push(point.clone());
            showToast('Angle: Arm 1 placed. Click second arm point.', 'info');
        } else if (this._anglePoints.length === 2) {
            const apex = this._anglePoints[0];
            const p1 = this._anglePoints[1];
            const p2 = point.clone();
            if (p2.distanceTo(apex) < 0.001) return;

            const v1 = p1.clone().sub(apex).normalize();
            const v2 = p2.clone().sub(apex).normalize();
            const dot = Math.max(-1, Math.min(1, v1.dot(v2)));
            const angleDeg = (Math.acos(dot) * 180) / Math.PI;

            this.cleanupTempPreview();
            this.commitAngle(apex, p1, p2, angleDeg);
            this._anglePoints = [];
            showToast(`Angle measured: ${angleDeg.toFixed(1)}°`, 'success');
        }
    }

    public updatePreview(point: THREE.Vector3): void {
        if (!this.host.world || this._anglePoints.length === 0) return;
        const scene = this.host.world.scene.three;

        if (this._anglePoints.length === 1) {
            const apex = this._anglePoints[0];
            if (this._tempAngleLines.length === 0) {
                const geo = new THREE.BufferGeometry().setFromPoints([apex, point]);
                const mat = new THREE.LineDashedMaterial({
                    color: MEASUREMENT_LINE_COLOR,
                    dashSize: 0.2,
                    gapSize: 0.1,
                    depthTest: false,
                    transparent: true,
                    opacity: 0.85
                });
                const line = new THREE.Line(geo, mat);
                line.computeLineDistances();
                scene.add(line);
                this._tempAngleLines.push(line);
            } else {
                const geo = this._tempAngleLines[0].geometry as THREE.BufferGeometry;
                geo.setFromPoints([apex, point]);
                this._tempAngleLines[0].computeLineDistances();
            }
        } else if (this._anglePoints.length === 2) {
            const apex = this._anglePoints[0];
            const p1 = this._anglePoints[1];
            const p2 = point;

            if (this._tempAngleLines.length === 0) {
                const geo1 = new THREE.BufferGeometry().setFromPoints([apex, p1]);
                const mat1 = new THREE.LineBasicMaterial({ color: MEASUREMENT_LINE_COLOR, linewidth: 2, depthTest: false });
                const line1 = new THREE.Line(geo1, mat1);
                scene.add(line1);
                this._tempAngleLines.push(line1);
            } else {
                const geo1 = this._tempAngleLines[0].geometry as THREE.BufferGeometry;
                geo1.setFromPoints([apex, p1]);
            }

            if (this._tempAngleLines.length < 2) {
                const geo2 = new THREE.BufferGeometry().setFromPoints([apex, p2]);
                const mat2 = new THREE.LineDashedMaterial({
                    color: MEASUREMENT_LINE_COLOR,
                    dashSize: 0.2,
                    gapSize: 0.1,
                    depthTest: false,
                    transparent: true,
                    opacity: 0.85
                });
                const line2 = new THREE.Line(geo2, mat2);
                line2.computeLineDistances();
                scene.add(line2);
                this._tempAngleLines.push(line2);
            } else {
                const geo2 = this._tempAngleLines[1].geometry as THREE.BufferGeometry;
                geo2.setFromPoints([apex, p2]);
                this._tempAngleLines[1].computeLineDistances();
            }

            const v1 = p1.clone().sub(apex).normalize();
            const v2 = p2.clone().sub(apex).normalize();
            const dot = Math.max(-1, Math.min(1, v1.dot(v2)));
            const angleDeg = (Math.acos(dot) * 180) / Math.PI;

            const { arcPoints, labelPos } = AngleMeasurement.generateArcPoints(apex, p1, p2);
            if (!this._tempAngleArc) {
                const arcGeo = new THREE.BufferGeometry().setFromPoints(arcPoints);
                const arcMat = new THREE.LineBasicMaterial({ color: 0xf59e0b, linewidth: 2, depthTest: false });
                this._tempAngleArc = new THREE.Line(arcGeo, arcMat);
                scene.add(this._tempAngleArc);
            } else {
                const arcGeo = this._tempAngleArc.geometry as THREE.BufferGeometry;
                arcGeo.setFromPoints(arcPoints);
            }

            if (!this._tempAngleLabel) {
                const div = document.createElement('div');
                div.className = 'tp-measurement-label tp-measurement-preview';
                this._tempAngleLabel = new CSS2DObject(div);
                scene.add(this._tempAngleLabel);
            }
            this._tempAngleLabel.position.copy(labelPos);
            this._tempAngleLabel.element.innerHTML = this.formatAngleHtml(angleDeg, true);
        }
    }

    public static generateArcPoints(apex: THREE.Vector3, p1: THREE.Vector3, p2: THREE.Vector3): { arcPoints: THREE.Vector3[]; labelPos: THREE.Vector3 } {
        const d1 = apex.distanceTo(p1);
        const d2 = apex.distanceTo(p2);
        const radius = Math.min(Math.max(Math.min(d1, d2) * 0.35, 0.25), 2.5);

        const u = p1.clone().sub(apex).normalize();
        const v = p2.clone().sub(apex).normalize();
        const dot = Math.max(-1, Math.min(1, u.dot(v)));
        const theta = Math.acos(dot);

        let normal = new THREE.Vector3().crossVectors(u, v);
        if (normal.lengthSq() < 1e-6) {
            normal = Math.abs(u.z) < 0.9 ? new THREE.Vector3(0, 0, 1).cross(u).normalize() : new THREE.Vector3(0, 1, 0).cross(u).normalize();
        } else {
            normal.normalize();
        }
        const w = new THREE.Vector3().crossVectors(normal, u).normalize();

        const segments = 24;
        const arcPoints: THREE.Vector3[] = [];
        for (let i = 0; i <= segments; i++) {
            const frac = i / segments;
            const phi = frac * theta;
            const pt = apex.clone()
                .addScaledVector(u, Math.cos(phi) * radius)
                .addScaledVector(w, Math.sin(phi) * radius);
            arcPoints.push(pt);
        }

        const midPhi = theta * 0.5;
        const labelPos = apex.clone()
            .addScaledVector(u, Math.cos(midPhi) * (radius * 1.35))
            .addScaledVector(w, Math.sin(midPhi) * (radius * 1.35));

        return { arcPoints, labelPos };
    }

    public commitAngle(apex: THREE.Vector3, p1: THREE.Vector3, p2: THREE.Vector3, angleDeg: number): RhinoAngleMeasurement {
        const id = 'angle_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);
        const scene = this.host.world!.scene.three;

        const geo1 = new THREE.BufferGeometry().setFromPoints([apex, p1]);
        const geo2 = new THREE.BufferGeometry().setFromPoints([apex, p2]);
        const mat = new THREE.LineBasicMaterial({ color: MEASUREMENT_LINE_COLOR, linewidth: 2, depthTest: false, transparent: true, opacity: 0.9 });
        const line1 = new THREE.Line(geo1, mat);
        const line2 = new THREE.Line(geo2, mat);
        scene.add(line1);
        scene.add(line2);

        const { arcPoints, labelPos } = AngleMeasurement.generateArcPoints(apex, p1, p2);
        const arcGeo = new THREE.BufferGeometry().setFromPoints(arcPoints);
        const arcMat = new THREE.LineBasicMaterial({ color: 0xf59e0b, linewidth: 2, depthTest: false });
        const arcLine = new THREE.Line(arcGeo, arcMat);
        scene.add(arcLine);

        const div = document.createElement('div');
        div.className = `tp-measurement-label tp-measurement-interactive ${this.host.showDeltas ? 'show-deltas' : ''}`;
        div.dataset.angleId = id;
        div.innerHTML = this.formatAngleHtml(angleDeg, false);
        this.bindAngleLabelActions(div, id, angleDeg);

        const label = new CSS2DObject(div);
        label.position.copy(labelPos);
        scene.add(label);

        const angleInfo: RhinoAngleMeasurement = {
            id,
            apex,
            point1: p1,
            point2: p2,
            angleDegrees: angleDeg,
            lines: [line1, line2],
            arcLine,
            label
        };

        this._angles.push(angleInfo);

        historyManager.execute({
            name: 'Create Angle Measurement',
            execute: () => {
                if (!this._angles.includes(angleInfo)) this._angles.push(angleInfo);
                if (this.host.world) {
                    if (!scene.children.includes(line1)) scene.add(line1);
                    if (!scene.children.includes(line2)) scene.add(line2);
                    if (!scene.children.includes(arcLine)) scene.add(arcLine);
                    if (!scene.children.includes(label)) scene.add(label);
                }
            },
            undo: () => {
                const idx = this._angles.indexOf(angleInfo);
                if (idx !== -1) this._angles.splice(idx, 1);
                if (this.host.world) {
                    scene.remove(line1);
                    scene.remove(line2);
                    scene.remove(arcLine);
                    scene.remove(label);
                }
            }
        }, false);

        return angleInfo;
    }

    public formatAngleHtml(angleDeg: number, isPreview: boolean = false): string {
        const rad = ((angleDeg * Math.PI) / 180).toFixed(4);
        const actionsHtml = !isPreview ? `
            <div class="tp-measurement-actions">
                <button class="tp-measure-action-btn tp-angle-copy-btn" title="Copy angle">
                    <svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2">
                        <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
                    </svg>
                </button>
                <button class="tp-measure-action-btn tp-angle-del-btn" title="Delete angle">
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
                    <span class="tp-angle-symbol">∠</span>
                    <span>${angleDeg.toFixed(1)}°</span>
                </div>
            </div>
            <div class="tp-measurement-deltas ${this.host.showDeltas ? 'is-visible' : ''}">
                <span class="tp-delta-item" title="Angle in radians">${rad} rad</span>
                ${actionsHtml}
            </div>
        `;
    }

    public bindAngleLabelActions(labelEl: HTMLElement, id: string, angleDeg: number): void {
        const btnCopy = labelEl.querySelector('.tp-angle-copy-btn') as HTMLButtonElement | null;
        if (btnCopy) {
            btnCopy.onclick = (e) => {
                e.preventDefault();
                e.stopPropagation();
                const text = `${angleDeg.toFixed(1)}°`;
                if (navigator.clipboard?.writeText) {
                    navigator.clipboard.writeText(text);
                    showToast(`Copied angle: ${text}`, 'success');
                }
            };
        }
        const btnDel = labelEl.querySelector('.tp-angle-del-btn') as HTMLButtonElement | null;
        if (btnDel) {
            btnDel.onclick = (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.deleteAngle(id);
            };
        }
    }

    public deleteAngle(id: string): void {
        const item = this._angles.find(a => a.id === id);
        if (!item || !this.host.world) return;
        const scene = this.host.world.scene.three;

        historyManager.execute({
            name: 'Delete Angle Measurement',
            execute: () => {
                const idx = this._angles.findIndex(a => a.id === id);
                if (idx !== -1) this._angles.splice(idx, 1);
                if (this.host.world) {
                    item.lines.forEach(l => scene.remove(l));
                    scene.remove(item.arcLine);
                    scene.remove(item.label);
                }
            },
            undo: () => {
                if (!this._angles.some(a => a.id === id)) {
                    this._angles.push(item);
                }
                if (this.host.world) {
                    item.lines.forEach(l => { if (!scene.children.includes(l)) scene.add(l); });
                    if (!scene.children.includes(item.arcLine)) scene.add(item.arcLine);
                    if (!scene.children.includes(item.label)) scene.add(item.label);
                }
            }
        });
        showToast('Angle measurement deleted.', 'info');
    }

    public updateLabels(): void {
        this._angles.forEach(ang => {
            ang.label.element.className = `tp-measurement-label tp-measurement-interactive ${this.host.showDeltas ? 'show-deltas' : ''}`;
            ang.label.element.innerHTML = this.formatAngleHtml(ang.angleDegrees, false);
            this.bindAngleLabelActions(ang.label.element, ang.id, ang.angleDegrees);
        });
    }

    public cleanupTempPreview(): void {
        if (!this.host.world) return;
        const scene = this.host.world.scene.three;
        this._tempAngleLines.forEach(l => scene.remove(l));
        this._tempAngleLines = [];
        if (this._tempAngleArc) scene.remove(this._tempAngleArc);
        this._tempAngleArc = null;
        if (this._tempAngleLabel) scene.remove(this._tempAngleLabel);
        this._tempAngleLabel = null;
        this._anglePoints = [];
    }
}
