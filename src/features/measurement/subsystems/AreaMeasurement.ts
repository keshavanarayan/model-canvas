import * as THREE from 'three';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { type RhinoAreaMeasurement } from './MeasurementTypes';
import { formatAreaAndVolume, formatMeasurement } from '../../../shared/RhinoUtils';
import { type UnitMode } from '../../../shared/Types';
import { showToast } from '../../../shared/DOMUtils';
import { historyManager } from '../../../core/history/HistoryManager';

export interface AreaMeasurementHost {
    world: any;
    modelUnitId: number;
    currentUnitMode: UnitMode;
    showDeltas: boolean;
}

export class AreaMeasurement {
    private host: AreaMeasurementHost;
    private _areas: RhinoAreaMeasurement[] = [];

    constructor(host: AreaMeasurementHost) {
        this.host = host;
    }

    public get areas(): RhinoAreaMeasurement[] {
        return this._areas;
    }

    public set areas(val: RhinoAreaMeasurement[]) {
        this._areas = val;
    }

    public static computePolygonAreaAndPerimeter(vertices: THREE.Vector3[]): {
        areaPlan: number;
        area3D: number;
        perimeter: number;
        normal: THREE.Vector3;
        centroid: THREE.Vector3;
    } {
        const n = vertices.length;
        const centroid = new THREE.Vector3();
        let perimeter = 0;

        if (n < 3) {
            return { areaPlan: 0, area3D: 0, perimeter: 0, normal: new THREE.Vector3(0, 0, 1), centroid };
        }

        for (let i = 0; i < n; i++) {
            centroid.add(vertices[i]);
            const next = vertices[(i + 1) % n];
            perimeter += vertices[i].distanceTo(next);
        }
        centroid.divideScalar(n);

        // Newell's method for polygon normal and 3D area
        let nx = 0;
        let ny = 0;
        let nz = 0;

        for (let i = 0; i < n; i++) {
            const cur = vertices[i];
            const next = vertices[(i + 1) % n];
            nx += (cur.y - next.y) * (cur.z + next.z);
            ny += (cur.z - next.z) * (cur.x + next.x);
            nz += (cur.x - next.x) * (cur.y + next.y);
        }

        const normal = new THREE.Vector3(nx, ny, nz);
        const normalLen = normal.length();
        const area3D = normalLen * 0.5;
        const areaPlan = Math.abs(nz) * 0.5;

        if (normalLen > 1e-6) {
            normal.normalize();
        } else {
            normal.set(0, 0, 1);
        }

        return { areaPlan, area3D, perimeter, normal, centroid };
    }

    public createPolygonMesh(vertices: THREE.Vector3[], normal: THREE.Vector3, centroid: THREE.Vector3): THREE.Mesh | null {
        const n = vertices.length;
        if (n < 3) return null;

        let up = new THREE.Vector3(0, 0, 1);
        if (Math.abs(normal.z) > 0.95) {
            up = new THREE.Vector3(0, 1, 0);
        }
        const uAxis = new THREE.Vector3().crossVectors(normal, up).normalize();
        const vAxis = new THREE.Vector3().crossVectors(normal, uAxis).normalize();

        const pts2D: THREE.Vector2[] = vertices.map(v => {
            const diff = new THREE.Vector3().subVectors(v, centroid);
            return new THREE.Vector2(diff.dot(uAxis), diff.dot(vAxis));
        });

        const triangles = THREE.ShapeUtils.triangulateShape(pts2D, []);
        if (!triangles || triangles.length === 0) return null;

        const positions: number[] = [];
        for (const v of vertices) {
            positions.push(v.x, v.y, v.z);
        }

        const indices: number[] = [];
        for (const tri of triangles) {
            indices.push(tri[0], tri[1], tri[2]);
        }

        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geo.setIndex(indices);
        geo.computeVertexNormals();

        const mat = new THREE.MeshBasicMaterial({
            color: 0x18181b,
            transparent: true,
            opacity: 0.22,
            side: THREE.DoubleSide,
            depthWrite: false
        });

        return new THREE.Mesh(geo, mat);
    }

    public createAreaMeasurement(
        vertices: THREE.Vector3[],
        chainId?: string
    ): RhinoAreaMeasurement | null {
        if (!this.host.world || vertices.length < 3) return null;

        const { areaPlan, area3D, perimeter, normal, centroid } = AreaMeasurement.computePolygonAreaAndPerimeter(vertices);
        const mesh = this.createPolygonMesh(vertices, normal, centroid);
        if (!mesh) return null;

        const loopGeo = new THREE.BufferGeometry().setFromPoints(vertices);
        const loopMat = new THREE.LineBasicMaterial({
            color: 0x18181b,
            linewidth: 2,
            depthTest: false,
            transparent: true,
            opacity: 0.95
        });
        const outline = new THREE.LineLoop(loopGeo, loopMat);

        const areaId = 'area_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);
        const div = document.createElement('div');
        div.className = `tp-measurement-label tp-measurement-interactive tp-area-label ${this.host.showDeltas ? 'show-deltas' : ''}`;
        div.dataset.areaId = areaId;
        div.innerHTML = this.formatAreaHtml(areaPlan, area3D, perimeter, false);

        this.bindAreaLabelActions(div, areaId, areaPlan, perimeter);

        const label = new CSS2DObject(div);
        label.position.copy(centroid);

        this.host.world.scene.three.add(mesh);
        this.host.world.scene.three.add(outline);
        this.host.world.scene.three.add(label);

        const areaInfo: RhinoAreaMeasurement = {
            id: areaId,
            chainId,
            mesh,
            outline,
            label,
            areaPlan,
            area3D,
            perimeter,
            centroid,
            vertices
        };

        this._areas.push(areaInfo);

        historyManager.execute({
            name: 'Create Closed Area Measurement',
            execute: () => {
                if (!this._areas.includes(areaInfo)) this._areas.push(areaInfo);
                if (this.host.world) {
                    if (!this.host.world.scene.three.children.includes(areaInfo.mesh)) this.host.world.scene.three.add(areaInfo.mesh);
                    if (!this.host.world.scene.three.children.includes(areaInfo.outline)) this.host.world.scene.three.add(areaInfo.outline);
                    if (!this.host.world.scene.three.children.includes(areaInfo.label)) this.host.world.scene.three.add(areaInfo.label);
                }
            },
            undo: () => {
                const idx = this._areas.indexOf(areaInfo);
                if (idx !== -1) this._areas.splice(idx, 1);
                if (this.host.world) {
                    this.host.world.scene.three.remove(areaInfo.mesh);
                    this.host.world.scene.three.remove(areaInfo.outline);
                    this.host.world.scene.three.remove(areaInfo.label);
                }
            }
        }, false);

        const formattedArea = formatAreaAndVolume(areaPlan, 0, this.host.modelUnitId, this.host.currentUnitMode).areaStr;
        const formattedPerim = formatMeasurement(perimeter, this.host.modelUnitId, this.host.currentUnitMode);
        showToast(`Closed Loop Created: ${formattedArea} (Perimeter: ${formattedPerim})`, 'success');

        return areaInfo;
    }

    public formatAreaHtml(
        areaPlan: number,
        area3D: number,
        perimeter: number,
        isPreview: boolean = false
    ): string {
        const formattedPlan = formatAreaAndVolume(areaPlan, 0, this.host.modelUnitId, this.host.currentUnitMode).areaStr;
        const formatted3D = formatAreaAndVolume(area3D, 0, this.host.modelUnitId, this.host.currentUnitMode).areaStr;
        const formattedPerim = formatMeasurement(perimeter, this.host.modelUnitId, this.host.currentUnitMode);
        const isTilted = Math.abs(area3D - areaPlan) > 0.05 * Math.max(area3D, 0.01);

        const actionsHtml = !isPreview ? `
            <div class="tp-measurement-actions">
                <button class="tp-measure-action-btn tp-area-copy-btn" title="Copy area">
                    <svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2">
                        <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
                    </svg>
                </button>
                <button class="tp-measure-action-btn tp-area-del-btn" title="Delete area">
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
                    <span class="tp-area-icon">
                        <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2">
                            <polygon points="12 2 22 8.5 22 15.5 12 22 2 15.5 2 8.5 12 2"></polygon>
                        </svg>
                    </span>
                    <span>${formattedPlan}</span>
                </div>
            </div>
            <div class="tp-measurement-deltas ${this.host.showDeltas ? 'is-visible' : ''}">
                <span class="tp-delta-item" title="Perimeter">P: ${formattedPerim}</span>
                ${isTilted ? `<span class="tp-delta-item" title="3D Surface Area">3D: ${formatted3D}</span>` : ''}
                ${actionsHtml}
            </div>
        `;
    }

    public bindAreaLabelActions(labelEl: HTMLElement, id: string, areaPlan: number, perimeter: number): void {
        const btnCopy = labelEl.querySelector('.tp-area-copy-btn') as HTMLButtonElement | null;
        if (btnCopy) {
            btnCopy.onclick = (e) => {
                e.preventDefault();
                e.stopPropagation();
                const formattedArea = formatAreaAndVolume(areaPlan, 0, this.host.modelUnitId, this.host.currentUnitMode).areaStr;
                const formattedPerim = formatMeasurement(perimeter, this.host.modelUnitId, this.host.currentUnitMode);
                const text = `Area: ${formattedArea}, Perimeter: ${formattedPerim}`;
                if (navigator.clipboard?.writeText) {
                    navigator.clipboard.writeText(text);
                    showToast(`Copied: ${text}`, 'success');
                }
            };
        }

        const btnDel = labelEl.querySelector('.tp-area-del-btn') as HTMLButtonElement | null;
        if (btnDel) {
            btnDel.onclick = (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.deleteArea(id);
            };
        }
    }

    public deleteArea(id: string): void {
        const item = this._areas.find(a => a.id === id);
        if (!item || !this.host.world) return;

        historyManager.execute({
            name: 'Delete Area Measurement',
            execute: () => {
                const idx = this._areas.findIndex(a => a.id === id);
                if (idx !== -1) this._areas.splice(idx, 1);
                if (this.host.world) {
                    this.host.world.scene.three.remove(item.mesh);
                    this.host.world.scene.three.remove(item.outline);
                    this.host.world.scene.three.remove(item.label);
                }
            },
            undo: () => {
                if (!this._areas.some(a => a.id === id)) {
                    this._areas.push(item);
                }
                if (this.host.world) {
                    this.host.world.scene.three.add(item.mesh);
                    this.host.world.scene.three.add(item.outline);
                    this.host.world.scene.three.add(item.label);
                }
            }
        });
        showToast('Area measurement deleted.', 'info');
    }

    public updateLabels(): void {
        this._areas.forEach(a => {
            a.label.element.className = `tp-measurement-label tp-measurement-interactive tp-area-label ${this.host.showDeltas ? 'show-deltas' : ''}`;
            a.label.element.innerHTML = this.formatAreaHtml(a.areaPlan, a.area3D, a.perimeter, false);
            this.bindAreaLabelActions(a.label.element, a.id, a.areaPlan, a.perimeter);
        });
    }
}
