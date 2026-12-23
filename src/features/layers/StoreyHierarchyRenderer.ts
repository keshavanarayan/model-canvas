import * as THREE from 'three';
import { showToast } from '../../shared/DOMUtils';
import { escapeHTML } from '../../shared/Utilities';
import { eventBus } from '../../shared/EventBus';
import { buildModelHeader } from './ModelHeaderBuilder';
import { createEyeSvg, createEyeOffSvg, createSliceSvg, createFlipSvg, createPlanSvg, createChevronDownSvg } from '../../shared/Icons';
import { historyManager } from '../../core/history/HistoryManager';
import { isRenderableObject, getMeshSpatialInfo, getMeshesForStoreyType, isDefaultHiddenCategoryOrLayer } from './LayerMeshFinder';
import { type FeatureContext } from '../index';
import { ModelAlignmentModal } from './ModelAlignmentModal';

const svgEye = createEyeSvg();
const svgEyeOff = createEyeOffSvg();

export interface StoreyHierarchyHost {
    getContext(): FeatureContext | undefined;
    getCurrentModels(): Map<string, THREE.Object3D>;
    getAlignmentModal(): ModelAlignmentModal;
    getActiveStoreyVisibility(): Map<string, boolean>;
    getActiveLayerVisibility(): Map<string, boolean>;
    applyCompoundVisibility(): void;
    selectRow(rowEl: HTMLElement, targetMeshes: any[], isMulti: boolean): void;
    zoomToMeshes(meshes: any[]): void;
}

/**
 * StoreyHierarchyRenderer renders spatial BIM levels and storey breakdowns.
 * It manages 2D floor plan modes, level section cuts, and storey visibility.
 */
export class StoreyHierarchyRenderer {
    private host: StoreyHierarchyHost;
    private activePlanStorey: string | null = null;
    private activePlanStoreyBox: THREE.Box3 | null = null;
    private isSwitchingPlanMode = false;
    private activeSliceStorey: string | null = null;
    private activeSliceFlipped = false;
    private selectedStorey: string | null = null;
    private expandedStoreys = new Set<string>();
    private storeyCutOffset = 1.4;
    private storeySliceUiUpdaters = new Map<string, (isSliced: boolean) => void>();
    private storeyPlanUiUpdaters = new Map<string, (isActive: boolean) => void>();
    private storeyInvertUiUpdaters = new Map<string, (isFlipped: boolean) => void>();
    private planControlsListener: (() => void) | null = null;
    private isCreateLevelActive = false;
    private createLevelUiUpdaters: Array<(active: boolean) => void> = [];

    constructor(host: StoreyHierarchyHost) {
        this.host = host;

        eventBus.on('tool:activated', (toolId: string | null) => {
            this.isCreateLevelActive = toolId === 'create-level';
            this.createLevelUiUpdaters.forEach(updater => updater(this.isCreateLevelActive));
        });

        eventBus.on('STOREY_CUT_OFFSET_CHANGED', (data?: any) => {
            if (data && typeof data.offset === 'number') {
                this.storeyCutOffset = data.offset;
            }
        });

        eventBus.on('CLEAR_CLIPPING_PLANES', () => {
            this.activeSliceStorey = null;
            this.activeSliceFlipped = false;
            this.storeySliceUiUpdaters.forEach(updater => updater(false));
            this.storeyInvertUiUpdaters.forEach(updater => updater(false));
        });

        eventBus.on('PROJECT_UNLOADED', () => this.resetPlanState());
        eventBus.on('UI_NAVIGATE_HOME', () => this.resetPlanState());

        eventBus.on('CAMERA_MODE_CHANGED', async (data: { mode: 'Persp' | 'Ortho' | 'FPS' }) => {
            if (this.isSwitchingPlanMode || !this.activePlanStorey) return;

            const world = this.host.getContext()?.world;
            const controls = world?.camera?.controls as any;
            if (!controls) return;

            if (data.mode === 'Persp') {
                this.cleanupPlanControls();
                this.restoreOrbitControls(controls);
                if (world?.camera?.three) {
                    world.camera.three.up.set(0, 0, 1);
                    if (typeof controls.updateCameraUp === 'function') {
                        controls.updateCameraUp();
                    }
                }

                const target = new THREE.Vector3();
                controls.getTarget(target);
                const currentPos = new THREE.Vector3();
                controls.getPosition(currentPos);
                const dist = Math.max(currentPos.distanceTo(target), 20);

                const viewDir = new THREE.Vector3().subVectors(currentPos, target).normalize();
                if (Math.abs(viewDir.x) < 0.1 && Math.abs(viewDir.y) < 0.1) {
                    const dir3d = new THREE.Vector3(1, -1, 1).normalize();
                    const newEye = target.clone().addScaledVector(dir3d, dist);
                    await controls.setLookAt(
                        newEye.x, newEye.y, newEye.z,
                        target.x, target.y, target.z,
                        true
                    );
                }
                showToast(`Toggled 3D view for ${this.activePlanStorey}`, 'info');
            } else if (data.mode === 'Ortho') {
                const view = (this.activeSliceStorey === this.activePlanStorey && this.activeSliceFlipped) ? 'bottom' : 'top';
                await this.orientCameraToView(view, this.activePlanStoreyBox || undefined, true);
                this.setupPlanControls(controls);
                showToast(`Toggled 2D plan view for ${this.activePlanStorey}`, 'info');
            }
        });
    }

    public resetPlanState(): void {
        this.cleanupPlanControls();
        const world = this.host.getContext()?.world;
        const controls = world?.camera?.controls as any;
        if (controls) {
            this.restoreOrbitControls(controls);
            if (world?.camera?.three) {
                world.camera.three.up.set(0, 0, 1);
                if (typeof controls.updateCameraUp === 'function') {
                    controls.updateCameraUp();
                }
            }
        }
        this.activePlanStorey = null;
        this.activePlanStoreyBox = null;
        this.storeySliceUiUpdaters.clear();
        this.storeyPlanUiUpdaters.clear();
        this.storeyInvertUiUpdaters.clear();
        this.expandedStoreys.clear();
    }

    public render(container: HTMLElement): void {
        container.innerHTML = '';
        this.storeySliceUiUpdaters.clear();
        this.storeyPlanUiUpdaters.clear();
        this.storeyInvertUiUpdaters.clear();
        this.createLevelUiUpdaters = [];

        const currentModels = this.host.getCurrentModels();
        if (currentModels.size === 0) return;

        currentModels.forEach((object, modelKey) => {
            const storeys = (object.userData?.storeys as any[]) || [];

            const storeyBreakdown = new Map<string, { elevation?: number, types: Map<string, number> }>();
            object.traverse((child: any) => {
                if (!isRenderableObject(child)) return;
                const info = getMeshSpatialInfo(child);
                if (!storeyBreakdown.has(info.storeyName)) {
                    storeyBreakdown.set(info.storeyName, { elevation: info.storeyElevation, types: new Map() });
                }
                const b = storeyBreakdown.get(info.storeyName)!;
                if (typeof b.elevation !== 'number' && typeof info.storeyElevation === 'number' && Number.isFinite(info.storeyElevation)) {
                    b.elevation = info.storeyElevation;
                }
                b.types.set(info.layerName, (b.types.get(info.layerName) || 0) + 1);
            });

            const allStoreyKeys = Array.from(new Set([
                ...storeys.map(s => this.getStoreyEntryName(s)),
                ...Array.from(storeyBreakdown.keys())
            ])).filter((k): k is string => Boolean(k));
            const hasNamedStoreys = storeys.length > 0 || allStoreyKeys.some(k => k !== 'Unassigned Level');

            const header = buildModelHeader({
                object,
                modelKey,
                currentModels,
                alignmentModal: this.host.getAlignmentModal(),
                titleSuffix: ' Levels',
                includeToggle: false
            });
            container.appendChild(header);

            const actionsContainer = header.querySelector('.layer-model-actions');

            if (hasNamedStoreys && allStoreyKeys.length > 0) {

                const cutOffsetBtn = document.createElement('button');
                cutOffsetBtn.type = 'button';
                cutOffsetBtn.className = 'storey-offset-toggle-btn';
                cutOffsetBtn.title = 'Toggle section cut height: +1.4m (Standard Plan) vs Level only (0.0m)';
                const updateCutOffsetLabel = () => {
                    cutOffsetBtn.innerHTML = `<span>Cut: <b>${this.storeyCutOffset === 1.4 ? '+1.4m' : 'Level'}</b></span>`;
                    cutOffsetBtn.classList.toggle('is-level-only', this.storeyCutOffset === 0);
                };
                updateCutOffsetLabel();

                cutOffsetBtn.onclick = (e) => {
                    e.stopPropagation();
                    this.storeyCutOffset = this.storeyCutOffset === 1.4 ? 0.0 : 1.4;
                    updateCutOffsetLabel();
                    eventBus.emit('STOREY_CUT_OFFSET_CHANGED', { offset: this.storeyCutOffset });
                    showToast(`Storey cut height set to ${this.storeyCutOffset === 1.4 ? '+1.4m (Standard Plan)' : 'Level only (0m)'}`, 'info');

                    if (this.activeSliceStorey) {
                        const activeElevation = this.resolveStoreyElevation(this.activeSliceStorey, object, storeyBreakdown);
                        if (activeElevation !== undefined) {
                            eventBus.emit('SLICE_STOREY_ELEVATION', {
                                elevation: activeElevation,
                                name: this.activeSliceStorey,
                                flip: this.activeSliceFlipped,
                                offset: this.storeyCutOffset
                            });
                        }
                    }
                };

                const planHeaderBtn = document.createElement('button');
                planHeaderBtn.type = 'button';
                planHeaderBtn.className = 'storey-plan-header-btn';
                planHeaderBtn.innerHTML = `${createPlanSvg(11)}<span>Plan</span>`;

                const updatePlanHeaderUi = (isActive: boolean) => {
                    planHeaderBtn.classList.toggle('is-active', isActive);
                    planHeaderBtn.title = isActive
                        ? `Exit 2D floor plan for ${this.activePlanStorey || 'level'}`
                        : 'Snap camera to 2D orthographic floor plan';
                };

                this.storeyPlanUiUpdaters.set(modelKey, updatePlanHeaderUi);
                updatePlanHeaderUi(!!this.activePlanStorey);

                planHeaderBtn.onclick = async (e) => {
                    e.stopPropagation();
                    const targetStoreyName = this.activePlanStorey
                        || this.activeSliceStorey
                        || this.selectedStorey
                        || allStoreyKeys[0]
                        || 'Level 1';
                    await this.toggleStoreyPlan(targetStoreyName, object);
                };

                const invertHeaderBtn = document.createElement('button');
                invertHeaderBtn.type = 'button';
                invertHeaderBtn.className = 'storey-invert-header-btn';
                invertHeaderBtn.innerHTML = `${createFlipSvg(11)}<span>Invert</span>`;

                const updateInvertHeaderUi = (isFlipped: boolean) => {
                    invertHeaderBtn.classList.toggle('is-active', isFlipped);
                    invertHeaderBtn.classList.toggle('is-flipped', isFlipped);
                    invertHeaderBtn.title = isFlipped
                        ? 'Cutting direction inverted (Flip back to top-down view)'
                        : 'Invert section cutting direction (Look from below / Reflected Ceiling Plan)';
                };

                this.storeyInvertUiUpdaters.set(modelKey, updateInvertHeaderUi);
                updateInvertHeaderUi(this.activeSliceFlipped);

                invertHeaderBtn.onclick = async (e) => {
                    e.stopPropagation();
                    const targetStoreyName = this.activeSliceStorey
                        || this.activePlanStorey
                        || this.selectedStorey
                        || allStoreyKeys[0]
                        || 'Level 1';

                    const targetElevation = this.resolveStoreyElevation(targetStoreyName, object, storeyBreakdown);
                    this.activeSliceFlipped = !this.activeSliceFlipped;
                    this.storeyInvertUiUpdaters.forEach(updater => updater(this.activeSliceFlipped));

                    if (this.activeSliceStorey || targetElevation !== undefined) {
                        this.activeSliceStorey = targetStoreyName;
                        if (targetElevation !== undefined) {
                            eventBus.emit('SLICE_STOREY_ELEVATION', {
                                elevation: targetElevation,
                                name: targetStoreyName,
                                flip: this.activeSliceFlipped,
                                offset: this.storeyCutOffset
                            });
                        }
                    }

                    if (this.activePlanStorey) {
                        const view = this.activeSliceFlipped ? 'bottom' : 'top';
                        await this.orientCameraToView(view, this.activePlanStoreyBox || undefined, true);
                        showToast(`Viewport updated to ${view === 'bottom' ? 'Bottom (Reflected)' : 'Top'} view`, 'info');
                    } else if (this.activeSliceStorey) {
                        const view = this.activeSliceFlipped ? 'bottom' : 'top';
                        showToast(`Section cut inverted to ${view === 'bottom' ? 'Bottom' : 'Top'} view`, 'info');
                    }
                };

                actionsContainer?.prepend(invertHeaderBtn);
                actionsContainer?.prepend(planHeaderBtn);
                actionsContainer?.prepend(cutOffsetBtn);
            }

            const group = document.createElement('div');
            group.className = 'layer-model-group';

            if (!hasNamedStoreys || allStoreyKeys.length === 0) {
                const emptyNotice = document.createElement('div');
                emptyNotice.className = 'layer-empty-notice';
                emptyNotice.textContent = 'No spatial levels found. Sync levels from your CAD/BIM extension to view them here.';
                group.appendChild(emptyNotice);
                container.appendChild(group);
                return;
            }

            allStoreyKeys.forEach((sName) => {
                const breakdown = storeyBreakdown.get(sName);
                const resolvedElevation = this.resolveStoreyElevation(sName, object, storeyBreakdown);

                const itemDiv = document.createElement('div');
                itemDiv.className = 'layer-item';

                const rowDiv = document.createElement('div');
                rowDiv.className = 'layer-row';

                const infoDiv = document.createElement('div');
                infoDiv.className = 'layer-info';

                const hasChildren = Boolean(breakdown && breakdown.types && breakdown.types.size > 0);
                let childrenContainer: HTMLElement | null = null;

                if (hasChildren) {
                    const chevronBtn = document.createElement('div');
                    chevronBtn.className = 'storey-chevron';
                    chevronBtn.innerHTML = createChevronDownSvg(13);
                    const isExpanded = this.expandedStoreys.has(sName);
                    if (isExpanded) {
                        chevronBtn.classList.add('is-expanded');
                        chevronBtn.title = `Collapse breakdown for ${sName}`;
                    } else {
                        chevronBtn.title = `Expand breakdown for ${sName}`;
                    }

                    chevronBtn.onclick = (e) => {
                        e.stopPropagation();
                        const currentlyExpanded = this.expandedStoreys.has(sName);
                        if (currentlyExpanded) {
                            this.expandedStoreys.delete(sName);
                            chevronBtn.classList.remove('is-expanded');
                            chevronBtn.title = `Expand breakdown for ${sName}`;
                            if (childrenContainer) childrenContainer.classList.add('is-collapsed');
                        } else {
                            this.expandedStoreys.add(sName);
                            chevronBtn.classList.add('is-expanded');
                            chevronBtn.title = `Collapse breakdown for ${sName}`;
                            if (childrenContainer) childrenContainer.classList.remove('is-collapsed');
                        }
                    };
                    infoDiv.appendChild(chevronBtn);
                } else {
                    const spacer = document.createElement('div');
                    spacer.className = 'storey-chevron-spacer';
                    infoDiv.appendChild(spacer);
                }

                const nameSpan = document.createElement('span');
                nameSpan.className = 'layer-name';
                nameSpan.textContent = sName;
                infoDiv.appendChild(nameSpan);

                if (resolvedElevation !== undefined) {
                    const elevSpan = document.createElement('span');
                    elevSpan.className = 'layer-count';
                    elevSpan.textContent = `${resolvedElevation.toFixed(2)}m`;
                    infoDiv.appendChild(elevSpan);
                }

                const actionsDiv = document.createElement('div');
                actionsDiv.className = 'layer-actions';

                const getStoreyMeshes = (): any[] => {
                    const meshes: any[] = [];
                    object.traverse((child: any) => {
                        if (!isRenderableObject(child) || !child.visible) return;
                        const s = child.userData?.storeyName || 'Unassigned Level';
                        if (s === sName) {
                            meshes.push(child);
                        }
                    });
                    return meshes;
                };

                if (resolvedElevation !== undefined) {
                    const sliceGroup = document.createElement('div');
                    sliceGroup.className = 'storey-tool-group';

                    const sliceBtn = document.createElement('button');
                    sliceBtn.type = 'button';
                    sliceBtn.className = 'storey-tool-btn storey-slice-btn';
                    sliceBtn.innerHTML = `${createSliceSvg(11)}<span>Slice</span>`;

                    const updateSliceUi = (isSliced: boolean) => {
                        sliceGroup.classList.toggle('is-active', isSliced);
                        sliceBtn.classList.toggle('is-active', isSliced);
                        sliceBtn.title = isSliced ? `Clear section slice for ${sName}` : `Clip scene to storey level (${resolvedElevation.toFixed(2)}m)`;
                    };

                    this.storeySliceUiUpdaters.set(sName, updateSliceUi);
                    const isCurrentSlice = (this.activeSliceStorey === sName);
                    updateSliceUi(isCurrentSlice);

                    sliceBtn.onclick = (e) => {
                        e.stopPropagation();
                        if (this.activeSliceStorey === sName) {
                            eventBus.emit('CLEAR_CLIPPING_PLANES');
                            showToast(`Cleared section slice for ${sName}`, 'info');
                            this.activeSliceStorey = null;
                            this.activeSliceFlipped = false;
                            this.storeySliceUiUpdaters.forEach(updater => updater(false));
                            this.storeyInvertUiUpdaters.forEach(updater => updater(false));
                        } else {
                            if (this.activeSliceStorey && this.storeySliceUiUpdaters.has(this.activeSliceStorey)) {
                                this.storeySliceUiUpdaters.get(this.activeSliceStorey)!(false);
                            }
                            this.activeSliceStorey = sName;
                            this.selectedStorey = sName;
                            updateSliceUi(true);
                            eventBus.emit('SLICE_STOREY_ELEVATION', {
                                elevation: resolvedElevation,
                                name: sName,
                                flip: this.activeSliceFlipped,
                                offset: this.storeyCutOffset
                            });
                        }
                    };

                    sliceGroup.appendChild(sliceBtn);
                    actionsDiv.appendChild(sliceGroup);
                }

                const zoomBtn = document.createElement('div');
                zoomBtn.className = 'layer-zoom-btn';
                zoomBtn.title = `Zoom to ${sName}`;
                zoomBtn.setAttribute('aria-label', `Zoom to ${sName}`);
                zoomBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line><line x1="11" y1="8" x2="11" y2="14"></line><line x1="8" y1="11" x2="14" y2="11"></line></svg>`;

                zoomBtn.onclick = (e) => {
                    e.stopPropagation();
                    const meshes = getStoreyMeshes();
                    this.host.selectRow(rowDiv, meshes, false);
                    this.host.zoomToMeshes(meshes);
                };
                actionsDiv.appendChild(zoomBtn);

                const subToggleUpdaters: Array<{ key: string; setVis: (vis: boolean) => void; getVis: () => boolean; }> = [];

                const toggleBtn = document.createElement('div');
                toggleBtn.className = 'layer-toggle';
                const activeStoreyVis = this.host.getActiveStoreyVisibility();
                let isStoreyVis = activeStoreyVis.has(sName) ? activeStoreyVis.get(sName)! : true;
                toggleBtn.innerHTML = isStoreyVis ? svgEye : svgEyeOff;

                toggleBtn.onclick = (e) => {
                    e.stopPropagation();
                    isStoreyVis = !isStoreyVis;
                    activeStoreyVis.set(sName, isStoreyVis);
                    toggleBtn.innerHTML = isStoreyVis ? svgEye : svgEyeOff;

                    subToggleUpdaters.forEach(updater => updater.setVis(isStoreyVis));
                    this.host.applyCompoundVisibility();
                };
                actionsDiv.appendChild(toggleBtn);

                rowDiv.onclick = (e) => {
                    this.selectedStorey = sName;
                    const isMulti = e.shiftKey || e.ctrlKey || e.metaKey;
                    const targetMeshes = getStoreyMeshes();
                    this.host.selectRow(rowDiv, targetMeshes, isMulti);
                };

                rowDiv.ondblclick = (e) => {
                    e.stopPropagation();
                    const targetMeshes = getStoreyMeshes();
                    this.host.selectRow(rowDiv, targetMeshes, false);
                    this.host.zoomToMeshes(targetMeshes);
                };

                rowDiv.appendChild(infoDiv);
                rowDiv.appendChild(actionsDiv);
                itemDiv.appendChild(rowDiv);

                if (hasChildren && breakdown) {
                    childrenContainer = document.createElement('div');
                    childrenContainer.className = 'layer-children';
                    if (!this.expandedStoreys.has(sName)) {
                        childrenContainer.classList.add('is-collapsed');
                    }

                    const activeLayerVis = this.host.getActiveLayerVisibility();

                    breakdown.types.forEach((count, typeName) => {
                        const subRow = document.createElement('div');
                        subRow.className = 'layer-row storey-sub-row';

                        const subInfo = document.createElement('div');
                        subInfo.className = 'layer-info';
                        subInfo.innerHTML = `<span class="storey-sub-type">${escapeHTML(typeName)}</span> <span class="storey-sub-count">(${count})</span>`;

                        const subActions = document.createElement('div');
                        subActions.className = 'layer-actions';

                        const getSubMeshes = (): THREE.Mesh[] => getMeshesForStoreyType(object, sName, typeName, true);

                        const subZoomBtn = document.createElement('div');
                        subZoomBtn.className = 'layer-zoom-btn';
                        subZoomBtn.title = `Zoom to ${typeName}`;
                        subZoomBtn.setAttribute('aria-label', `Zoom to ${typeName}`);
                        subZoomBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line><line x1="11" y1="8" x2="11" y2="14"></line><line x1="8" y1="11" x2="14" y2="11"></line></svg>`;
                        subZoomBtn.onclick = (e) => {
                            e.stopPropagation();
                            const meshes = getSubMeshes();
                            this.host.selectRow(subRow, meshes, false);
                            this.host.zoomToMeshes(meshes);
                        };
                        subActions.appendChild(subZoomBtn);

                        const subToggle = document.createElement('div');
                        subToggle.className = 'layer-toggle';
                        const compoundKey = `${sName}::${typeName}`;
                        const isDefaultHidden = isDefaultHiddenCategoryOrLayer(typeName);
                        let isSubVis = activeLayerVis.has(compoundKey) 
                            ? activeLayerVis.get(compoundKey)! 
                            : (isDefaultHidden ? false : isStoreyVis);
                        subToggle.innerHTML = isSubVis ? svgEye : svgEyeOff;

                        if (isDefaultHidden && !activeLayerVis.has(compoundKey)) {
                            activeLayerVis.set(compoundKey, false);
                        }

                        const setStoreyTypeVis = (vis: boolean) => {
                            isSubVis = vis;
                            activeLayerVis.set(compoundKey, vis);
                            subToggle.innerHTML = vis ? svgEye : svgEyeOff;
                            const targetMeshes = getMeshesForStoreyType(object, sName, typeName, false);
                            targetMeshes.forEach((m) => { 
                                m.visible = vis; 
                                m.userData._userVisibilitySet = true;
                            });
                        };

                        subToggleUpdaters.push({
                            key: compoundKey,
                            setVis: setStoreyTypeVis,
                            getVis: () => isSubVis
                        });

                        subToggle.onclick = (e) => {
                            e.stopPropagation();
                            isSubVis = !isSubVis;
                            const prevVis = !isSubVis;
                            setStoreyTypeVis(isSubVis);

                            if (isSubVis && !isStoreyVis) {
                                isStoreyVis = true;
                                activeStoreyVis.set(sName, true);
                                toggleBtn.innerHTML = svgEye;
                            } else if (!isSubVis) {
                                const anyVisible = subToggleUpdaters.some(u => u.getVis());
                                if (!anyVisible && isStoreyVis) {
                                    isStoreyVis = false;
                                    activeStoreyVis.set(sName, false);
                                    toggleBtn.innerHTML = svgEyeOff;
                                }
                            }

                            this.host.applyCompoundVisibility();

                            historyManager.execute({
                                name: `${isSubVis ? 'Show' : 'Hide'} ${sName} - ${typeName}`,
                                execute: () => {
                                    setStoreyTypeVis(isSubVis);
                                    this.host.applyCompoundVisibility();
                                },
                                undo: () => {
                                    setStoreyTypeVis(prevVis);
                                    this.host.applyCompoundVisibility();
                                }
                            }, false);
                        };
                        subActions.appendChild(subToggle);

                        subRow.onclick = (e) => {
                            const isMulti = e.shiftKey || e.ctrlKey || e.metaKey;
                            const targetMeshes = getSubMeshes();
                            this.host.selectRow(subRow, targetMeshes, isMulti);
                        };

                        subRow.ondblclick = (e) => {
                            e.stopPropagation();
                            const targetMeshes = getSubMeshes();
                            this.host.selectRow(subRow, targetMeshes, false);
                            this.host.zoomToMeshes(targetMeshes);
                        };

                        subRow.appendChild(subInfo);
                        subRow.appendChild(subActions);
                        childrenContainer!.appendChild(subRow);
                    });

                    itemDiv.appendChild(childrenContainer!);
                }

                group.appendChild(itemDiv);
            });

            container.appendChild(group);
        });
    }

    private getStoreyEntryName(entry: any): string | undefined {
        if (!entry) return undefined;
        let raw: unknown;
        if (typeof entry === 'string') {
            raw = entry;
        } else if (entry instanceof Map) {
            raw = entry.get('name') ?? entry.get('Name');
        } else {
            raw = entry.name ?? entry.Name;
        }
        if (typeof raw !== 'string') return undefined;
        const trimmed = raw.trim();
        if (!trimmed || trimmed === '[object Map]' || trimmed === '[object Object]') {
            return undefined;
        }
        return trimmed;
    }

    private readStoreyEntryElevation(entry: any): number | undefined {
        if (!entry || typeof entry === 'string') return undefined;
        const raw = entry instanceof Map
            ? (entry.get('elevation') ?? entry.get('elevation_meters'))
            : (entry.elevation ?? entry.elevation_meters);
        return typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined;
    }

    private resolveStoreyElevation(
        sName: string,
        object: THREE.Object3D,
        storeyBreakdown?: Map<string, { elevation?: number; types: Map<string, number> }>
    ): number | undefined {
        const storeys = (object.userData?.storeys as any[]) || [];
        const targetStorey = storeys.find(s => this.getStoreyEntryName(s) === sName);
        const directElev = this.readStoreyEntryElevation(targetStorey);
        if (directElev !== undefined) return directElev;

        const rawLevels = (object.userData?.levels as any[]) || [];
        const levelMatch = rawLevels.find(l => this.getStoreyEntryName(l) === sName);
        const levelElev = this.readStoreyEntryElevation(levelMatch);
        if (levelElev !== undefined) return levelElev;

        const breakdownElev = storeyBreakdown?.get(sName)?.elevation;
        if (typeof breakdownElev === 'number' && Number.isFinite(breakdownElev)) {
            return breakdownElev;
        }

        let meshElev: number | undefined;
        object.traverse((child: any) => {
            if (meshElev !== undefined || !isRenderableObject(child)) return;
            const info = getMeshSpatialInfo(child);
            if (info.storeyName === sName && typeof info.storeyElevation === 'number' && Number.isFinite(info.storeyElevation)) {
                meshElev = info.storeyElevation;
            }
        });
        return meshElev;
    }

    private async toggleStoreyPlan(sName: string, object: THREE.Object3D): Promise<void> {
        this.isSwitchingPlanMode = true;
        try {
            const world = this.host.getContext()?.world;

            if (this.activePlanStorey === sName) {
                this.activePlanStorey = null;
                this.activePlanStoreyBox = null;
                this.storeyPlanUiUpdaters.forEach(updater => updater(false));
                this.cleanupPlanControls();

                const cam = world?.camera as any;
                if (cam) {
                    if (cam.projection?.set) {
                        await cam.projection.set('Perspective');
                    } else if (typeof cam.setProjection === 'function') {
                        cam.setProjection('Perspective');
                    }
                    eventBus.emit('CAMERA_PROJECTION_CHANGED', { projection: 'Perspective' });
                    eventBus.emit('CAMERA_SET_MODE', 'Persp');
                    eventBus.emit('CAMERA_MODE_CHANGED', { mode: 'Persp' });
                }

                const controls = world?.camera?.controls as any;
                if (controls) {
                    if (world?.camera?.three) {
                        world.camera.three.up.set(0, 0, 1);
                        if (typeof controls.updateCameraUp === 'function') {
                            controls.updateCameraUp();
                        }
                    }
                    this.restoreOrbitControls(controls);

                    const target = new THREE.Vector3();
                    controls.getTarget(target);
                    const currentPos = new THREE.Vector3();
                    controls.getPosition(currentPos);
                    const dist = Math.max(currentPos.distanceTo(target), 20);

                    const viewDir = new THREE.Vector3().subVectors(currentPos, target).normalize();
                    if (Math.abs(viewDir.x) < 0.1 && Math.abs(viewDir.y) < 0.1) {
                        const dir3d = new THREE.Vector3(1, -1, 1).normalize();
                        const newEye = target.clone().addScaledVector(dir3d, dist);
                        await controls.setLookAt(
                            newEye.x, newEye.y, newEye.z,
                            target.x, target.y, target.z,
                            false
                        );
                    }
                }

                this.updateWorldRenderer(world);
                showToast(`Switched viewport from 2D to 3D for ${sName}`, 'info');
                return;
            }

            const storeys = (object.userData?.storeys as any[]) || [];
            const targetStorey = storeys.find(s => this.getStoreyEntryName(s) === sName);
            const resolvedElevation = this.resolveStoreyElevation(sName, object);
            const isCustomLevel = Boolean(targetStorey?.isCustom);
            const storeyMeshes: THREE.Mesh[] = [];

            if (isCustomLevel) {
                object.traverse((child: any) => {
                    if (isRenderableObject(child) && child.visible && child instanceof THREE.Mesh) {
                        storeyMeshes.push(child);
                    }
                });
            } else {
                object.traverse((child: any) => {
                    if (isRenderableObject(child) && child.visible) {
                        const info = getMeshSpatialInfo(child);
                        const s = info.storeyName || child.userData?.storeyName || 'Unassigned Level';
                        if (s === sName && child instanceof THREE.Mesh) {
                            storeyMeshes.push(child);
                        }
                    }
                });
                if (storeyMeshes.length === 0) {
                    object.traverse((child: any) => {
                        if (isRenderableObject(child) && child.visible && child instanceof THREE.Mesh) {
                            storeyMeshes.push(child);
                        }
                    });
                }
            }

            if (storeyMeshes.length === 0) {
                showToast(`No geometry found for level "${sName}"`, 'warning');
                this.activePlanStorey = null;
                this.activePlanStoreyBox = null;
                this.storeyPlanUiUpdaters.forEach(updater => updater(false));
                return;
            }

            if (resolvedElevation === undefined) {
                showToast(`Cannot create a clipped plan for "${sName}": level elevation is unavailable`, 'warning');
                return;
            }

            if (this.activeSliceStorey && this.storeySliceUiUpdaters.has(this.activeSliceStorey)) {
                this.storeySliceUiUpdaters.get(this.activeSliceStorey)!(false);
            }
            this.activeSliceStorey = sName;
            this.storeySliceUiUpdaters.get(sName)?.(true);
            eventBus.emit('SLICE_STOREY_ELEVATION', {
                elevation: resolvedElevation,
                name: sName,
                flip: this.activeSliceFlipped,
                offset: this.storeyCutOffset
            });

            this.activePlanStorey = sName;
            this.storeyPlanUiUpdaters.forEach((updater) => {
                updater(true);
            });

            const box = new THREE.Box3();
            for (const m of storeyMeshes) {
                if (m.geometry) {
                    if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
                    if (m.geometry.boundingBox) {
                        const mBox = new THREE.Box3().copy(m.geometry.boundingBox).applyMatrix4(m.matrixWorld);
                        box.union(mBox);
                    }
                }
            }
            this.activePlanStoreyBox = box.clone();

            const cam = world?.camera as any;
            if (cam) {
                if (cam.projection?.set) {
                    await cam.projection.set('Orthographic');
                } else if (typeof cam.setProjection === 'function') {
                    cam.setProjection('Orthographic');
                }
                eventBus.emit('CAMERA_PROJECTION_CHANGED', { projection: 'Orthographic' });
                eventBus.emit('CAMERA_SET_MODE', 'Ortho');
                eventBus.emit('CAMERA_MODE_CHANGED', { mode: 'Ortho' });
            }

            const view = (this.activeSliceStorey === sName && this.activeSliceFlipped) ? 'bottom' : 'top';
            await this.orientCameraToView(view, box, false);

            const controls = world?.camera?.controls as any;
            if (controls) {
                this.setupPlanControls(controls);
            }

            showToast(`Floor plan active for ${sName} (Orthographic 2D)`, 'info');
        } finally {
            this.isSwitchingPlanMode = false;
        }
    }

    private async orientCameraToView(view: 'top' | 'bottom', targetBox?: THREE.Box3, animate: boolean = true): Promise<void> {
        const world = this.host.getContext()?.world;
        const controls = world?.camera?.controls as any;
        if (!controls) return;

        if (typeof controls.setFocalOffset === 'function') {
            controls.setFocalOffset(0, 0, 0, false);
        }

        const center = new THREE.Vector3();
        let radius = 10;
        if (targetBox && !targetBox.isEmpty()) {
            targetBox.getCenter(center);
            const sphere = new THREE.Sphere();
            targetBox.getBoundingSphere(sphere);
            radius = Math.max(sphere.radius, 1.0);
        } else {
            controls.getTarget(center);
        }

        let dist = radius * 2.5;
        if (typeof controls.getDistanceToFitSphere === 'function') {
            dist = controls.getDistanceToFitSphere(radius * 1.15);
        }
        dist = Math.max(dist, 10);

        // Standard Plan View Orientation:
        // Top view: Look down -Z, +Y (North) is Up on screen, +X (East) is Right on screen.
        // Bottom view (Reflected Ceiling Plan): Look up +Z, -Y is Up on screen.
        const upVec = view === 'bottom'
            ? new THREE.Vector3(0, -1, 0)
            : new THREE.Vector3(0, 1, 0);

        if (world?.camera?.three) {
            world.camera.three.up.copy(upVec);
            if (typeof controls.updateCameraUp === 'function') {
                controls.updateCameraUp();
            }
        }

        const eyeZ = view === 'bottom' ? center.z - dist : center.z + dist;

        await controls.setLookAt(
            center.x, center.y, eyeZ,
            center.x, center.y, center.z,
            animate
        );

        if (targetBox && !targetBox.isEmpty()) {
            const size = new THREE.Vector3();
            targetBox.getSize(size);
            const orthoCam = world?.camera?.three as any;
            if (orthoCam && (orthoCam.isOrthographicCamera || typeof orthoCam.zoom === 'number')) {
                const width = typeof orthoCam.right === 'number' && typeof orthoCam.left === 'number'
                    ? (orthoCam.right - orthoCam.left)
                    : 100;
                const height = typeof orthoCam.top === 'number' && typeof orthoCam.bottom === 'number'
                    ? (orthoCam.top - orthoCam.bottom)
                    : 100;
                const maxDimX = Math.max(size.x, 1);
                const maxDimY = Math.max(size.y, 1);
                const targetZoom = Math.min(width / (maxDimX * 1.25), height / (maxDimY * 1.25));
                if (Number.isFinite(targetZoom) && targetZoom > 0) {
                    if (typeof controls.zoomTo === 'function') {
                        await controls.zoomTo(targetZoom, animate);
                    } else {
                        orthoCam.zoom = targetZoom;
                        orthoCam.updateProjectionMatrix();
                    }
                }
            } else if (typeof controls.fitToBox === 'function') {
                await controls.fitToBox(targetBox, animate);
            }
        }

        if (typeof controls.setOrbitPoint === 'function') {
            controls.setOrbitPoint(center.x, center.y, center.z);
        }

        if (typeof controls.update === 'function') {
            controls.update(0);
        }

        this.updateWorldRenderer(world);

        eventBus.emit('VIEWPORT_SYNC_ORIENTATION');
    }

    private setupPlanControls(controls: any): void {
        this.cleanupPlanControls();

        controls.mouseButtons.left = 2; // TRUCK
        controls.mouseButtons.right = 2; // TRUCK
        controls.mouseButtons.middle = 2; // TRUCK
        controls.mouseButtons.wheel = 32; // ZOOM
        controls.touches.one = 128; // TOUCH_TRUCK
        controls.touches.two = 65536; // TOUCH_ZOOM_TRUCK
        controls.touches.three = 0; // NONE
        controls.azimuthRotateSpeed = 0;
        controls.polarRotateSpeed = 0;

        const world = this.host.getContext()?.world;
        const onControl = () => {
            const rend = world?.renderer as any;
            if (rend) {
                rend.needsUpdate = true;
                if (typeof rend.update === 'function') rend.update();
            }
        };

        controls.addEventListener('control', onControl);
        controls.addEventListener('update', onControl);

        this.planControlsListener = () => {
            controls.removeEventListener('control', onControl);
            controls.removeEventListener('update', onControl);
        };
    }

    private restoreOrbitControls(controls: any): void {
        controls.mouseButtons.left = 1; // ROTATE
        controls.mouseButtons.right = 2; // TRUCK
        controls.mouseButtons.middle = 16; // DOLLY
        controls.mouseButtons.wheel = 16; // DOLLY
        controls.touches.one = 64; // TOUCH_ROTATE
        controls.touches.two = 4096; // TOUCH_DOLLY_TRUCK
        controls.touches.three = 0;
        controls.azimuthRotateSpeed = 1;
        controls.polarRotateSpeed = 1;
    }

    private cleanupPlanControls(): void {
        if (this.planControlsListener) {
            this.planControlsListener();
            this.planControlsListener = null;
        }
    }

    private updateWorldRenderer(world: any): void {
        const pp = world?.renderer?.postproduction;
        if (pp) {
            if (typeof pp.updateCamera === 'function') pp.updateCamera();
            if (typeof pp.update === 'function') pp.update();
        }

        const rend = world?.renderer;
        if (rend) {
            rend.needsUpdate = true;
            if (typeof rend.update === 'function') rend.update();
        }
    }
}
