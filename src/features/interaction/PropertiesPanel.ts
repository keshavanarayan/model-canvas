import * as THREE from 'three';
import { SelectionManager } from './SelectionManager';
import { type RoomTagMetadata, type UnitMode } from '../../shared/Types';
import { eventBus } from '../../shared/EventBus';
import { formatMeasurement, formatAreaAndVolume, getDefaultUnitMode } from '../../shared/RhinoUtils';
import { escapeHTML } from '../../shared/Utilities';
import { createPropRow } from '../../shared/DOMUtils';
import { calculateMeshMetrics, isMeshClosed, type MeshMetrics } from '../../shared/GeometryMetrics';
import { renderMultiSelection } from './PropertiesMultiSelection';

/**
 * PropertiesPanel manages the display of metadata, dimensions, 
 * and focus mode controls for a selected 3D object.
 */
export class PropertiesPanel {
    // Dynamic DOM accessors (ponytail: prevent stale null references when UI mounts asynchronously)
    private get panel(): HTMLElement | null {
        return document.getElementById('properties-panel');
    }
    private get coreContainer(): HTMLElement | null {
        return document.getElementById('prop-core');
    }
    private get userAttrsContainer(): HTMLElement | null {
        return document.getElementById('prop-user-attrs');
    }
    private get userDivider(): HTMLElement | null {
        return document.getElementById('prop-user-divider');
    }
    private get userLabel(): HTMLElement | null {
        return document.getElementById('prop-user-label');
    }

    private selectionManager: SelectionManager;
    
    private modelUnitId = 4; // Default to meters
    private currentUnitMode: UnitMode = 'auto';
    private currentMesh: THREE.Mesh | null = null;

    private getLoadedModel: () => THREE.Object3D | null;
    private onZoomRequest: () => void;

    constructor(
        selectionManager: SelectionManager,
        _measureManager: any, // Unused, kept for signature compatibility
        providers: {
            getLoadedModel: () => THREE.Object3D | null;
            onZoomRequest: () => void;
        }
    ) {
        this.selectionManager = selectionManager;
        this.getLoadedModel = providers.getLoadedModel;
        this.onZoomRequest = providers.onZoomRequest;

        // Sync with global units
        eventBus.on('PROJECT_UNITS_UPDATED', (data: { units: number }) => {
            this.modelUnitId = data.units;
            this.currentUnitMode = getDefaultUnitMode(data.units);
            if (this.currentMesh && this.panel && !this.panel.classList.contains('hidden')) {
                this.show(this.currentMesh);
            }
        });

        eventBus.on('TOGGLE_UNIT_MODE', (mode: UnitMode) => {
            this.currentUnitMode = mode;
            if (this.currentMesh && this.panel && !this.panel.classList.contains('hidden')) {
                this.show(this.currentMesh);
            }
        });
    }

    /**
     * Helper to verify if a geometry forms a closed (watertight) surface.
     */
    public isMeshClosed(mesh: THREE.Mesh): boolean {
        return isMeshClosed(mesh);
    }

    /**
     * Computes surface area and solid volume in world meters.
     */
    public calculateMeshMetrics(mesh: THREE.Mesh): MeshMetrics {
        return calculateMeshMetrics(mesh);
    }

    /**
     * Updates and reveals the properties panel for multiple selected meshes or curves.
     * Uses Fast Proxy Bounding Boxes for large collections to guarantee instant UI responsiveness.
     */
    public showSelection(meshes: any[]) {
        if (meshes.length === 0) {
            this.hide();
            return;
        }
        if (meshes.length === 1) {
            this.show(meshes[0]);
            return;
        }

        const core = this.coreContainer;
        const userAttrs = this.userAttrsContainer;
        const panel = this.panel;
        if (!core || !userAttrs || !panel) return;

        core.innerHTML = '';
        userAttrs.innerHTML = '';
        const wasHidden = panel.classList.contains('hidden');
        panel.classList.remove('hidden');
        if (wasHidden) {
            panel.classList.add('collapsed');
        }

        // Action Buttons Row (Zoom + Section Box + Focus Selected)
        const actionRow = document.createElement('div');
        actionRow.className = 'prop-action-buttons';

        const zoomBtn = document.createElement('button');
        zoomBtn.className = 'pill-btn secondary btn-full-width prop-action-btn';
        zoomBtn.innerHTML = `
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" class="prop-btn-icon">
                <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>
            </svg> Zoom to Selected (F)
        `;
        zoomBtn.onclick = () => this.onZoomRequest();

        const sectionBoxBtn = this.createSectionBoxBtn(meshes);

        const sm = this.selectionManager;
        const focusBtn = document.createElement('button');
        focusBtn.id = 'btn-focus-mode';
        focusBtn.className = `pill-btn ${sm.isFocusMode ? 'primary' : 'secondary'} btn-full-width prop-action-btn`;
        focusBtn.innerHTML = `
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" class="prop-btn-icon">
                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
                <circle cx="12" cy="12" r="3"></circle>
            </svg>
            ${sm.isFocusMode ? 'Exit Focus Mode' : 'Focus Selected'}
        `;
        focusBtn.onclick = () => {
            sm.toggleFocusMode();
            this.showSelection(meshes);
        };

        actionRow.appendChild(zoomBtn);
        actionRow.appendChild(sectionBoxBtn);
        actionRow.appendChild(focusBtn);

        renderMultiSelection({
            meshes,
            core,
            unitId: this.modelUnitId,
            mode: this.currentUnitMode,
            getLayerName: (idx) => this.getLayerName(idx),
            actionRow
        });
    }

    /**
     * Updates and reveals the properties panel for a specific mesh or curve.
     */
    public show(mesh: any) {
        const core = this.coreContainer;
        const userAttrs = this.userAttrsContainer;
        const panel = this.panel;

        if (!core || !userAttrs || !panel) {
            console.warn('[PropertiesPanel] Target elements not found in DOM.');
            return;
        }

        const attrs = mesh.userData?.attributes ?? {};
        core.innerHTML = '';
        userAttrs.innerHTML = '';

        // 1. Core Attributes
        if (attrs.name) core.appendChild(this.makePropRow('Name', attrs.name));
        
        // Definition / Component / Block Name (SketchUp, Rhino, IFC)
        const defName = attrs.definitionName || (mesh as any).userData?.definitionName || (mesh as any).userData?.blockName;
        if (defName) {
            core.appendChild(this.makePropRow('Component', String(defName)));
        }

        if (mesh instanceof THREE.InstancedMesh && mesh.userData._selectedInstanceId !== undefined) {
            const instId = mesh.userData._selectedInstanceId;
            core.appendChild(this.makePropRow('Instance', `#${instId + 1} of ${mesh.count}`));
        }

        const layerIdx = attrs.layerIndex ?? attrs.LayerIndex ?? (mesh as any).userData?.layerIndex;
        if (layerIdx !== undefined) {
            core.appendChild(this.makePropRow('Layer', this.getLayerName(layerIdx)));
        } else if ((mesh as any).userData?.layer || (mesh as any).userData?.ifcType) {
            core.appendChild(this.makePropRow('Layer', (mesh as any).userData.layer || (mesh as any).userData.ifcType));
        }

        const objType = attrs.objectType ?? (mesh as any).userData?.ifcType;
        if (objType !== undefined) {
            core.appendChild(this.makePropRow('Type', String(objType)));
        }

        const category = (mesh as any).userData?.category ?? attrs.category;
        if (category) {
            core.appendChild(this.makePropRow('Category', String(category)));
        }

        const familyName = (mesh as any).userData?.familyName ?? (mesh as any).userData?.family ?? attrs.familyName ?? attrs.family;
        if (familyName && familyName !== category) {
            core.appendChild(this.makePropRow('Family', String(familyName)));
        }

        const symbolName = (mesh as any).userData?.symbolName ?? (mesh as any).userData?.typeName ?? attrs.symbolName ?? attrs.typeName;
        if (symbolName && symbolName !== attrs.name) {
            core.appendChild(this.makePropRow('Family Type', String(symbolName)));
        }

        const phaseCreated = (mesh as any).userData?.phaseCreated ?? attrs.phaseCreated;
        if (phaseCreated) {
            core.appendChild(this.makePropRow('Phase', String(phaseCreated)));
        }

        const annKind = (mesh as any).userData?.annotationKind ?? attrs.annotationKind;
        if (annKind) {
            core.appendChild(this.makePropRow('Annotation Kind', String(annKind)));
        }

        const curveKind = (mesh as any).userData?.curveKind ?? attrs.curveKind;
        if (curveKind) {
            core.appendChild(this.makePropRow('Curve Kind', String(curveKind)));
        }

        const fillPattern = (mesh as any).userData?.fillPattern ?? attrs.fillPattern;
        if (fillPattern) {
            core.appendChild(this.makePropRow('Fill Pattern', String(fillPattern)));
        }

        const textVal = (mesh as any).userData?.text ?? attrs.text;
        if (textVal) {
            core.appendChild(this.makePropRow('Text', String(textVal)));
        }

        const spatialKind = (mesh as any).userData?.spatialKind ?? attrs.spatialKind;
        if (spatialKind) {
            core.appendChild(this.makePropRow('Spatial Kind', String(spatialKind)));
        }

        const roomNumber = (mesh as any).userData?.number;
        if (roomNumber !== undefined && roomNumber !== null && String(roomNumber).trim() !== '') {
            core.appendChild(this.makePropRow('Number', String(roomNumber).trim(), true));
        }

        if ((mesh as any).userData?.globalId || attrs.globalId) {
            core.appendChild(this.makePropRow('Global ID', String((mesh as any).userData?.globalId || attrs.globalId), true));
        }

        if ((mesh as any).userData?.expressId) {
            core.appendChild(this.makePropRow('Express ID', String((mesh as any).userData.expressId)));
        }

        const storeyName = (mesh as any).userData?.storeyName || attrs?.storeyName;
        if (storeyName) {
            core.appendChild(this.makePropRow('Level', String(storeyName)));
        }

        const storeyElev = (mesh as any).userData?.storeyElevation ?? attrs?.storeyElevation;
        if (storeyElev !== undefined && typeof storeyElev === 'number') {
            core.appendChild(this.makePropRow('Elevation', `${storeyElev.toFixed(2)}m`));
        }

        const objColor = attrs.color;
        if (objColor) {
            const hex = this.rgbToHex(objColor.r, objColor.g, objColor.b);
            core.appendChild(this.makeColorRow('Color', hex));
        }

        // 2. User Strings & BIM Parameters (Rhino Metadata / Revit Parameters)
        const userStrings: [string, string][] = [...(attrs.userStrings ?? [])];
        const paramsObj = (mesh as any).userData?.parameters ?? attrs.parameters;
        if (paramsObj && typeof paramsObj === 'object') {
            for (const [k, v] of Object.entries(paramsObj)) {
                if (k && v !== undefined && v !== null && String(v).trim() !== '') {
                    userStrings.push([k, String(v)]);
                }
            }
        }
        if (this.userDivider) {
            this.userDivider.classList.remove('hidden');
            this.userDivider.style.display = userStrings.length > 0 ? '' : 'none';
        }
        if (this.userLabel) {
            this.userLabel.classList.remove('hidden');
            this.userLabel.style.display = userStrings.length > 0 ? '' : 'none';
        }
        if (userStrings.length > 0) {
            userStrings.forEach(([k, v]) => userAttrs.appendChild(this.makePropRow(k, v)));
        }

        // 3. Auto-Dimensions (Bounding Box)
        const bbox = new THREE.Box3();
        if (mesh instanceof THREE.InstancedMesh && mesh.userData._selectedInstanceMatrix && mesh.geometry?.boundingBox) {
            bbox.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.userData._selectedInstanceMatrix);
        } else {
            bbox.setFromObject(mesh);
        }
        const size = new THREE.Vector3();
        bbox.getSize(size);

        // Precise geometry area and closed-solid volume
        const { area: meshArea, volume: meshVol, isClosed } = this.calculateMeshMetrics(mesh);

        this.currentMesh = mesh;

        const dimDivider = document.createElement('div');
        dimDivider.className = 'prop-divider';
        core.appendChild(dimDivider);

        const bboxHeader = document.createElement('div');
        bboxHeader.className = 'panel-label';
        bboxHeader.style.marginTop = '8px';
        bboxHeader.textContent = 'Bounding Box (Extents)';
        core.appendChild(bboxHeader);

        const unitId = this.modelUnitId;
        const mode = this.currentUnitMode;

        core.appendChild(this.makePropRow('Length (X)', formatMeasurement(size.x, unitId, mode)));
        core.appendChild(this.makePropRow('Width (Y)', formatMeasurement(size.y, unitId, mode)));
        core.appendChild(this.makePropRow('Height (Z)', formatMeasurement(size.z, unitId, mode)));

        // 4. Object Surface Quantities
        if (meshArea > 0) {
            const qtyDivider = document.createElement('div');
            qtyDivider.className = 'prop-divider';
            core.appendChild(qtyDivider);

            const qtyHeader = document.createElement('div');
            qtyHeader.className = 'panel-label';
            qtyHeader.style.marginTop = '8px';
            qtyHeader.textContent = 'Object Geometry Quantities';
            core.appendChild(qtyHeader);

            const q = formatAreaAndVolume(meshArea, meshVol, unitId, mode);
            core.appendChild(this.makePropRow('Surface Area (Mesh)', q.areaStr));
            
            // Only calculate and display solid volume for closed/watertight geometry
            if (isClosed && meshVol > 0) {
                core.appendChild(this.makePropRow('Solid Volume (Mesh)', `${q.volStr} (Closed)`));
            } else {
                core.appendChild(this.makePropRow('Solid Volume (Mesh)', 'None (Open Surface)'));
            }
        }

        // 4. Action Buttons (Zoom + Section Box + Focus Mode)
        const actionRow = document.createElement('div');
        actionRow.className = 'prop-action-buttons';

        const zoomBtn = document.createElement('button');
        zoomBtn.className = 'pill-btn secondary btn-full-width prop-action-btn';
        zoomBtn.innerHTML = `
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" class="prop-btn-icon">
                <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>
            </svg> Zoom to Object (F)
        `;
        zoomBtn.onclick = () => this.onZoomRequest();

        const sectionBoxBtn = this.createSectionBoxBtn([mesh]);

        actionRow.appendChild(zoomBtn);
        actionRow.appendChild(sectionBoxBtn);
        this.renderFocusControls(mesh, actionRow);

        core.insertBefore(actionRow, core.firstChild);

        const wasHidden = panel.classList.contains('hidden');
        panel.classList.remove('hidden');
        if (wasHidden) {
            panel.classList.add('collapsed');
        }
    }

    public showRoomMetadata(tag: RoomTagMetadata): void {
        const core = this.coreContainer;
        const userAttrs = this.userAttrsContainer;
        const panel = this.panel;

        if (!core || !userAttrs || !panel) {
            console.warn('[PropertiesPanel] Target elements not found in DOM.');
            return;
        }

        this.currentMesh = null;
        core.innerHTML = '';
        userAttrs.innerHTML = '';

        const actionRow = document.createElement('div');
        actionRow.className = 'prop-action-buttons';

        const zoomBtn = document.createElement('button');
        zoomBtn.className = 'pill-btn secondary btn-full-width prop-action-btn';
        zoomBtn.innerHTML = `
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" class="prop-btn-icon">
                <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>
            </svg> Zoom to Room
        `;
        zoomBtn.onclick = () => {
            eventBus.emit('FOCUS_ROOM_TAG', { id: tag.id });
        };
        actionRow.appendChild(zoomBtn);
        core.appendChild(actionRow);

        const kindLabel = String(tag.spatialKind || tag.data?.Kind || 'Room');
        core.appendChild(this.makePropRow('Category', kindLabel));
        core.appendChild(this.makePropRow('Name', tag.name || kindLabel));
        if (tag.number?.trim()) core.appendChild(this.makePropRow('Number', tag.number.trim(), true));
        if (tag.level?.trim()) core.appendChild(this.makePropRow('Level', tag.level.trim()));
        if (tag.phase?.trim()) core.appendChild(this.makePropRow('Phase', tag.phase.trim()));
        if (tag.area?.trim()) core.appendChild(this.makePropRow('Area', tag.area.trim()));
        if (tag.volume?.trim()) core.appendChild(this.makePropRow('Volume', tag.volume.trim()));
        if (tag.perimeter?.trim()) core.appendChild(this.makePropRow('Perimeter', tag.perimeter.trim()));
        if (tag.height?.trim()) core.appendChild(this.makePropRow('Height', tag.height.trim()));
        if (tag.department?.trim()) core.appendChild(this.makePropRow('Department', tag.department.trim()));
        if (tag.occupancy?.trim()) core.appendChild(this.makePropRow('Occupancy', tag.occupancy.trim()));

        const extraEntries: Array<[string, string]> = [];
        const skipKeys = new Set([
            'name', 'number', 'area', 'level', 'storey',
            'volume', 'height', 'perimeter', 'department', 'occupancy'
        ]);
        if (tag.data && typeof tag.data === 'object') {
            for (const [k, v] of Object.entries(tag.data)) {
                const valStr = String(v ?? '').trim();
                if (!valStr || skipKeys.has(k.toLowerCase())) continue;
                extraEntries.push([k, valStr]);
            }
        }

        if (extraEntries.length > 0) {
            if (this.userDivider) {
                this.userDivider.style.display = '';
                this.userDivider.classList.remove('hidden');
            }
            if (this.userLabel) {
                this.userLabel.style.display = '';
                this.userLabel.classList.remove('hidden');
            }
            extraEntries.forEach(([k, v]) => userAttrs.appendChild(this.makePropRow(k, v)));
        } else {
            this.userDivider?.classList.add('hidden');
            this.userLabel?.classList.add('hidden');
        }

        panel.classList.remove('hidden');
        panel.classList.remove('collapsed');
    }

    public hide() {
        this.currentMesh = null;
        if (this.panel) {
            this.panel.classList.add('hidden');
            this.panel.classList.add('collapsed');
        }
    }

    private renderFocusControls(mesh: THREE.Mesh, container: HTMLElement) {
        const sm = this.selectionManager;

        const focusBtn = document.createElement('button');
        focusBtn.id = 'btn-focus-mode';
        focusBtn.className = `pill-btn ${sm.isFocusMode ? 'primary' : 'secondary'} btn-full-width prop-action-btn`;
        focusBtn.innerHTML = `
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" class="prop-btn-icon">
                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
                <circle cx="12" cy="12" r="3"></circle>
            </svg>
            ${sm.isFocusMode ? 'Exit Focus Mode' : 'Focus Mode'}
        `;

        focusBtn.onclick = () => {
            sm.toggleFocusMode();
            this.show(mesh); // Re-render to show slider if enabled
        };
        container.appendChild(focusBtn);

        // If focus mode is on, render the ghost opacity slider
        if (sm.isFocusMode) {
            const sliderWrap = document.createElement('div');
            sliderWrap.className = 'prop-focus-slider-wrap';

            const sliderLabel = document.createElement('div');
            sliderLabel.className = 'prop-focus-slider-label';
            sliderLabel.innerHTML = `<span>Context Opacity</span><span id="focus-opacity-val">${Math.round(sm.focusOpacity * 100)}%</span>`;

            const slider = document.createElement('input');
            slider.type = 'range';
            slider.min = '0';
            slider.max = '100';
            slider.value = String(Math.round(sm.focusOpacity * 100));
            slider.className = 'prop-focus-slider';
            slider.oninput = () => {
                const val = parseFloat(slider.value) / 100;
                sm.setGhostOpacity(val);
                const label = document.getElementById('focus-opacity-val');
                if (label) label.textContent = `${slider.value}%`;
            };

            sliderWrap.appendChild(sliderLabel);
            sliderWrap.appendChild(slider);
            container.appendChild(sliderWrap);
        }
    }

    private makePropRow(key: string, value: string, mono = false): HTMLElement {
        return createPropRow(key, value, mono);
    }

    private makeColorRow(key: string, hex: string): HTMLElement {
        const row = document.createElement('div');
        row.className = 'prop-row';
        row.innerHTML = `
            <span class="prop-key">${escapeHTML(key)}</span>
            <div class="prop-value prop-color-val">
                <div class="prop-color-swatch"></div>
                <span class="mono">${hex}</span>
            </div>
        `;
        const swatch = row.querySelector('.prop-color-swatch') as HTMLElement | null;
        if (swatch) {
            swatch.style.setProperty('--swatch-color', hex);
        }
        return row;
    }

    private rgbToHex(r: number, g: number, b: number): string {
        return "#" + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1).toUpperCase();
    }

    private getLayerName(layerIndex: number): string {
        const model = this.getLoadedModel();
        if (model) {
            const layers: any[] = (model as any).userData?.layers ?? [];
            if (layers[layerIndex]) return layers[layerIndex].name ?? `Layer ${layerIndex}`;
        }
        return `Layer ${layerIndex}`;
    }

    private createSectionBoxBtn(meshes: any[]): HTMLButtonElement {
        const btn = document.createElement('button');
        btn.id = 'btn-prop-section-box';
        btn.className = 'pill-btn secondary btn-full-width prop-action-btn';
        btn.title = 'Create 3D section box around selected elements';
        btn.innerHTML = `
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" class="prop-btn-icon">
                <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"></path>
                <polyline points="3.27 6.96 12 12.01 20.73 6.96"></polyline>
                <line x1="12" y1="22.08" x2="12" y2="12"></line>
            </svg> Section Box Selected
        `;
        btn.onclick = () => {
            eventBus.emit('SECTION_BOX_FIT_SELECTION', { meshes });
        };
        return btn;
    }
}
