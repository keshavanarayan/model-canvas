import * as THREE from 'three';
import { showToast } from '../../shared/DOMUtils';
import { eventBus } from '../../shared/EventBus';
import { buildModelHeader } from './ModelHeaderBuilder';
import { createEyeSvg, createEyeOffSvg } from '../../shared/Icons';
import { historyManager } from '../../core/history/HistoryManager';
import { 
    buildLayerMeshIndex, 
    getMeshesForLayer, 
    isAnnotationCategoryOrLayer,
    isRenderableObject,
    applyDefaultLayerVisibility
} from './LayerMeshFinder';
import { type FeatureContext } from '../index';
import { ModelAlignmentModal } from './ModelAlignmentModal';

const svgEye = createEyeSvg();
const svgEyeOff = createEyeOffSvg();

export interface LayerHierarchyHost {
    getContext(): FeatureContext | undefined;
    getCurrentModels(): Map<string, THREE.Object3D>;
    getAlignmentModal(): ModelAlignmentModal;
    selectRow(rowEl: HTMLElement, targetMeshes: any[], isMulti: boolean): void;
    zoomToMeshes(meshes: any[]): void;
    onReRenderRequested(): void;
    onLayerVisibilityToggled?: (layerName: string, visible: boolean) => void;
}

/**
 * LayerHierarchyRenderer manages the CAD/IFC layer tree UI.
 * Handles visibility toggles, layer isolation, swatches, and hierarchy selection.
 */
export class LayerHierarchyRenderer {
    private host: LayerHierarchyHost;
    private isolatedLayerKey: string | number | null = null;
    private savedLayerVisibilities = new Map<any, boolean>();
    private levelsToggleEl: HTMLElement | null = null;
    private gridsToggleEl: HTMLElement | null = null;
    private roomTagsToggleEl: HTMLElement | null = null;
    private modelGroupEyeEl: HTMLElement | null = null;
    private annotationGroupEyeEl: HTMLElement | null = null;
    private modelCategoryEntries: Array<{ layer: any; object: THREE.Object3D }> = [];
    private annotationCategoryEntries: Array<{ layer: any; object: THREE.Object3D }> = [];
    private levelsVisibleState = true;
    private gridsVisibleState = true;
    private roomTagsVisibleState = false;
    private hasLevelsInGroup = false;
    private hasGridsInGroup = false;
    private hasRoomTagsInGroup = false;
    private lastHasRoomTagsState = false;
    private isModelCatExpanded = true;
    private isAnnotationCatExpanded = true;

    constructor(host: LayerHierarchyHost) {
        this.host = host;
        eventBus.on('LEVELS_3D_VISIBILITY_CHANGED', (data: { visible: boolean; hasLevels?: boolean }) => {
            this.levelsVisibleState = Boolean(data?.visible);
            if (data?.hasLevels && !this.levelsToggleEl) {
                this.host.onReRenderRequested();
                return;
            }
            if (this.levelsToggleEl) {
                this.levelsToggleEl.innerHTML = this.levelsVisibleState ? svgEye : svgEyeOff;
            }
            this.syncCategoryGroupEyes();
        });
        eventBus.on('GRIDS_3D_VISIBILITY_CHANGED', (data: { visible: boolean; hasGrids?: boolean }) => {
            this.gridsVisibleState = Boolean(data?.visible);
            if (data?.hasGrids && !this.gridsToggleEl) {
                this.host.onReRenderRequested();
                return;
            }
            if (this.gridsToggleEl) {
                this.gridsToggleEl.innerHTML = this.gridsVisibleState ? svgEye : svgEyeOff;
            }
            this.syncCategoryGroupEyes();
        });
        eventBus.on('ROOM_TAGS_VISIBILITY_CHANGED', (data: { visible: boolean; hasRooms?: boolean }) => {
            this.roomTagsVisibleState = Boolean(data?.visible);
            const hasRoomTags = Boolean(data?.hasRooms);
            if (hasRoomTags !== this.lastHasRoomTagsState || (hasRoomTags && !this.roomTagsToggleEl)) {
                this.lastHasRoomTagsState = hasRoomTags;
                this.host.onReRenderRequested();
                return;
            }
            if (this.roomTagsToggleEl) {
                this.roomTagsToggleEl.innerHTML = this.roomTagsVisibleState ? svgEye : svgEyeOff;
            }
            this.syncCategoryGroupEyes();
        });
        eventBus.on('LAYER_VISIBILITY_CHANGED', () => {
            this.syncCategoryGroupEyes();
        });
    }

    public resetState(): void {
        this.isolatedLayerKey = null;
        this.savedLayerVisibilities.clear();
        this.levelsToggleEl = null;
        this.gridsToggleEl = null;
        this.roomTagsToggleEl = null;
        this.modelGroupEyeEl = null;
        this.annotationGroupEyeEl = null;
        this.modelCategoryEntries = [];
        this.annotationCategoryEntries = [];
        this.levelsVisibleState = true;
        this.gridsVisibleState = true;
        this.roomTagsVisibleState = false;
        this.hasLevelsInGroup = false;
        this.hasGridsInGroup = false;
        this.hasRoomTagsInGroup = false;
        this.lastHasRoomTagsState = false;
    }

    private isManagedDatumLayer(rawName?: string): boolean {
        const n = String(rawName || '').trim().toLowerCase();
        return (
            n === 'grids' ||
            n === 'structural_grids' ||
            n === 'structural grids' ||
            n === 'levels' ||
            n === 'room tags' ||
            n === 'room tag'
        );
    }

    private isRoomGeometryCategoryName(rawName?: string): boolean {
        const n = String(rawName || '').trim().toLowerCase();
        return (
            n === 'rooms' ||
            n === 'room' ||
            n === 'spaces' ||
            n === 'space' ||
            n === 'areas' ||
            n === 'area' ||
            n === 'ifcspace'
        );
    }

    private isAnnotationCategoryName(rawName?: string): boolean {
        return isAnnotationCategoryOrLayer(String(rawName || ''));
    }

    private areModelCategoriesVisible(): boolean {
        return this.modelCategoryEntries.some(({ layer }) => layer.visible !== false);
    }

    private areAnnotationCategoriesVisible(): boolean {
        if (this.hasLevelsInGroup && this.levelsVisibleState) return true;
        if (this.hasGridsInGroup && this.gridsVisibleState) return true;
        if (this.hasRoomTagsInGroup && this.roomTagsVisibleState) return true;
        return this.annotationCategoryEntries.some(({ layer }) => layer.visible !== false);
    }

    private syncCategoryGroupEyes(): void {
        if (this.modelGroupEyeEl) {
            const vis = this.areModelCategoriesVisible();
            this.modelGroupEyeEl.innerHTML = vis ? svgEye : svgEyeOff;
            this.modelGroupEyeEl.title = vis ? 'Hide all Model Categories' : 'Show all Model Categories';
        }
        if (this.annotationGroupEyeEl) {
            const vis = this.areAnnotationCategoriesVisible();
            this.annotationGroupEyeEl.innerHTML = vis ? svgEye : svgEyeOff;
            this.annotationGroupEyeEl.title = vis ? 'Hide all Annotation Categories' : 'Show all Annotation Categories';
        }
    }

    private createCategoryGroupSection(options: {
        groupKey: 'model' | 'annotation';
        title: string;
        count: number;
        expanded: boolean;
        isVisible: boolean;
        onToggleExpand: (nextExpanded: boolean) => void;
        onToggleVisibility: (nextVisible: boolean) => void;
    }): { sectionEl: HTMLElement; bodyEl: HTMLElement; eyeEl: HTMLElement } {
        const sectionEl = document.createElement('div');
        sectionEl.className = 'layer-category-group';
        sectionEl.dataset.group = options.groupKey;

        const headerEl = document.createElement('div');
        headerEl.className = 'layer-category-group-header';
        headerEl.tabIndex = 0;

        const leftEl = document.createElement('div');
        leftEl.className = 'layer-category-group-left';

        const chevron = document.createElement('span');
        chevron.className = 'layer-chevron';
        chevron.textContent = options.expanded ? '▾' : '▸';
        leftEl.appendChild(chevron);

        const titleEl = document.createElement('span');
        titleEl.className = 'layer-category-group-title';
        titleEl.textContent = options.title;
        leftEl.appendChild(titleEl);

        const countEl = document.createElement('span');
        countEl.className = 'layer-category-group-count';
        countEl.textContent = String(options.count);
        leftEl.appendChild(countEl);

        const actionsEl = document.createElement('div');
        actionsEl.className = 'layer-actions';

        const eyeEl = document.createElement('div');
        eyeEl.className = 'layer-toggle layer-group-toggle';
        eyeEl.innerHTML = options.isVisible ? svgEye : svgEyeOff;
        eyeEl.title = options.isVisible ? `Hide all ${options.title}` : `Show all ${options.title}`;
        eyeEl.setAttribute('aria-label', `Toggle ${options.title}`);
        eyeEl.onclick = (e) => {
            e.stopPropagation();
            const currentVis = options.groupKey === 'model'
                ? this.areModelCategoriesVisible()
                : this.areAnnotationCategoriesVisible();
            options.onToggleVisibility(!currentVis);
        };
        actionsEl.appendChild(eyeEl);

        const bodyEl = document.createElement('div');
        bodyEl.className = options.expanded ? 'layer-model-group layer-group-body' : 'layer-model-group layer-group-body is-collapsed';

        headerEl.onclick = () => {
            const nextExpanded = bodyEl.classList.contains('is-collapsed');
            bodyEl.classList.toggle('is-collapsed', !nextExpanded);
            chevron.textContent = nextExpanded ? '▾' : '▸';
            options.onToggleExpand(nextExpanded);
        };

        headerEl.appendChild(leftEl);
        headerEl.appendChild(actionsEl);
        sectionEl.appendChild(headerEl);
        sectionEl.appendChild(bodyEl);

        return { sectionEl, bodyEl, eyeEl };
    }

    public render(container: HTMLElement): void {
        container.innerHTML = '';
        this.levelsToggleEl = null;
        this.gridsToggleEl = null;
        this.roomTagsToggleEl = null;
        this.modelGroupEyeEl = null;
        this.annotationGroupEyeEl = null;
        this.modelCategoryEntries = [];
        this.annotationCategoryEntries = [];
        this.hasLevelsInGroup = false;
        this.hasGridsInGroup = false;
        this.hasRoomTagsInGroup = false;

        const currentModels = this.host.getCurrentModels();
        if (currentModels.size === 0) return;

        currentModels.forEach((object, modelKey) => {
            applyDefaultLayerVisibility(object);
            const layers = object.userData?.layers;
            if (!layers || layers.length === 0) return;

            buildLayerMeshIndex(object);

            const header = buildModelHeader({
                object,
                modelKey,
                currentModels,
                alignmentModal: this.host.getAlignmentModal(),
                includeToggle: true,
                onToggle: (visible: boolean) => {
                    this.toggleModelAndAllLayers(object, visible);
                    this.syncCategoryGroupEyes();
                }
            });
            container.appendChild(header);

            const layerMap = new Map();
            const modelRootLayers: any[] = [];
            const annotationRootLayers: any[] = [];

            layers.forEach((layer: any, i: number) => {
                layer.originalIndex = i;
                layer.children = [];
                layerMap.set(layer.id, layer);
            });

            layers.forEach((layer: any) => {
                if (this.isManagedDatumLayer(layer.name)) return;
                if (layer.parentLayerId && layer.parentLayerId !== '00000000-0000-0000-0000-000000000000' && layerMap.has(layer.parentLayerId)) {
                    layerMap.get(layer.parentLayerId).children.push(layer);
                } else if (!this.isRoomGeometryCategoryName(layer.name) && (layer.isAnnotation === true || this.isAnnotationCategoryName(layer.name))) {
                    annotationRootLayers.push(layer);
                    this.annotationCategoryEntries.push({ layer, object });
                } else {
                    modelRootLayers.push(layer);
                    this.modelCategoryEntries.push({ layer, object });
                }
            });

            if (modelRootLayers.length > 0) {
                const { sectionEl, bodyEl, eyeEl } = this.createCategoryGroupSection({
                    groupKey: 'model',
                    title: 'Model Categories',
                    count: modelRootLayers.length,
                    expanded: this.isModelCatExpanded,
                    isVisible: modelRootLayers.some((l) => l.visible !== false),
                    onToggleExpand: (next) => {
                        this.isModelCatExpanded = next;
                    },
                    onToggleVisibility: (nextVisible) => {
                        modelRootLayers.forEach((layer) => {
                            this.toggleLayerAndChildren(layer, nextVisible, object);
                        });
                        this.updateModelHeaderToggleState(object);
                        this.syncCategoryGroupEyes();
                    }
                });
                this.modelGroupEyeEl = eyeEl;
                modelRootLayers.forEach((layer) => {
                    bodyEl.appendChild(this.createLayerNode(layer, object));
                });
                container.appendChild(sectionEl);
            }
        });

        this.appendAnnotationCategories(container, currentModels);
        this.syncCategoryGroupEyes();
    }

    private appendAnnotationCategories(container: HTMLElement, currentModels: Map<string, THREE.Object3D>): void {
        let datumState = {
            hasLevels: false,
            hasGrids: false,
            levelsVisible: this.levelsVisibleState,
            gridsVisible: this.gridsVisibleState
        };
        eventBus.emit('REQUEST_3D_DATUM_VISIBILITY', (state: typeof datumState) => {
            if (state) datumState = state;
        });

        let roomTagsState: {
            hasRooms: boolean;
            visible: boolean;
            rooms: Array<{ id: string; name: string; number?: string; area?: string; level?: string; color?: string; spatialKind?: string; visible: boolean }>;
        } = {
            hasRooms: false,
            visible: this.roomTagsVisibleState,
            rooms: []
        };
        eventBus.emit('REQUEST_ROOM_TAGS_VISIBILITY', (state: typeof roomTagsState) => {
            if (state) roomTagsState = state;
        });

        let hasModelLevels = datumState.hasLevels;
        let hasModelGrids = datumState.hasGrids;
        currentModels.forEach((obj) => {
            const levels = obj.userData?.levels || obj.userData?.storeys;
            const grids = obj.userData?.grids || obj.userData?.structuralGrids;
            const layers = Array.isArray(obj.userData?.layers) ? obj.userData.layers : [];
            if (Array.isArray(levels) && levels.length > 0) hasModelLevels = true;
            if (Array.isArray(grids) && grids.length > 0) hasModelGrids = true;
            if (layers.some((l: any) => {
                const n = String(l?.name || '').trim().toLowerCase();
                return n === 'grids' || n === 'structural_grids' || n === 'structural grids';
            })) {
                hasModelGrids = true;
            }
            if (layers.some((l: any) => String(l?.name || '').trim().toLowerCase() === 'levels')) {
                hasModelLevels = true;
            }
            obj.traverse((child: any) => {
                if (child?.userData?.isGridGroup || child?.userData?.isGridLine || child?.userData?.isGridBubble || child?.name === 'Structural_Grids') {
                    hasModelGrids = true;
                }
            });
        });

        this.levelsVisibleState = datumState.levelsVisible;
        this.gridsVisibleState = datumState.gridsVisible;
        this.roomTagsVisibleState = roomTagsState.visible;
        this.lastHasRoomTagsState = roomTagsState.hasRooms;
        this.hasLevelsInGroup = hasModelLevels;
        this.hasGridsInGroup = hasModelGrids;
        this.hasRoomTagsInGroup = roomTagsState.hasRooms;

        const datumCount = Number(hasModelLevels) + Number(hasModelGrids) + Number(roomTagsState.hasRooms);
        const totalCount = datumCount + this.annotationCategoryEntries.length;
        if (totalCount === 0) return;

        const { sectionEl, bodyEl, eyeEl } = this.createCategoryGroupSection({
            groupKey: 'annotation',
            title: 'Annotation Categories',
            count: totalCount,
            expanded: this.isAnnotationCatExpanded,
            isVisible: this.areAnnotationCategoriesVisible(),
            onToggleExpand: (next) => {
                this.isAnnotationCatExpanded = next;
            },
            onToggleVisibility: (nextVisible) => {
                if (this.hasLevelsInGroup) {
                    this.levelsVisibleState = nextVisible;
                    eventBus.emit('SET_3D_LEVELS_VISIBLE', { visible: nextVisible });
                    this.toggleDatumLayerMeshes(currentModels, ['levels'], nextVisible);
                }
                if (this.hasGridsInGroup) {
                    this.gridsVisibleState = nextVisible;
                    eventBus.emit('SET_3D_GRIDS_VISIBLE', { visible: nextVisible });
                    this.toggleDatumLayerMeshes(currentModels, ['grids', 'structural_grids', 'structural grids'], nextVisible);
                }
                if (this.hasRoomTagsInGroup) {
                    this.roomTagsVisibleState = nextVisible;
                    eventBus.emit('SET_ROOM_TAGS_VISIBLE', { visible: nextVisible });
                }
                const updatedObjects = new Set<THREE.Object3D>();
                this.annotationCategoryEntries.forEach(({ layer, object }) => {
                    this.toggleLayerAndChildren(layer, nextVisible, object);
                    updatedObjects.add(object);
                });
                updatedObjects.forEach((obj) => this.updateModelHeaderToggleState(obj));
                this.syncCategoryGroupEyes();
            }
        });
        this.annotationGroupEyeEl = eyeEl;
        const datumGroup = bodyEl;

        const createDatumRow = (
            label: string,
            swatchClass: string,
            isVisible: boolean,
            onToggle: (next: boolean) => void
        ): { rowWrap: HTMLElement; toggleEl: HTMLElement } => {
            const item = document.createElement('div');
            item.className = 'layer-item';

            const row = document.createElement('div');
            row.className = 'layer-row';
            row.tabIndex = 0;

            const info = document.createElement('div');
            info.className = 'layer-info';

            const swatch = document.createElement('div');
            swatch.className = `layer-color-swatch ${swatchClass}`;
            info.appendChild(swatch);

            const nameSpan = document.createElement('span');
            nameSpan.className = 'layer-name';
            nameSpan.textContent = label;
            info.appendChild(nameSpan);

            const actions = document.createElement('div');
            actions.className = 'layer-actions';

            const toggleBtn = document.createElement('div');
            toggleBtn.className = 'layer-toggle';
            toggleBtn.title = `Show / Hide ${label}`;
            toggleBtn.setAttribute('aria-label', `Toggle ${label}`);
            toggleBtn.innerHTML = isVisible ? svgEye : svgEyeOff;

            toggleBtn.onclick = (e) => {
                e.stopPropagation();
                onToggle(!this.getDatumVisibilityState(label));
            };

            row.onclick = () => {
                onToggle(!this.getDatumVisibilityState(label));
            };

            actions.appendChild(toggleBtn);
            row.appendChild(info);
            row.appendChild(actions);
            item.appendChild(row);
            return { rowWrap: item, toggleEl: toggleBtn };
        };

        if (hasModelLevels) {
            const { rowWrap, toggleEl } = createDatumRow(
                'Levels',
                'datum-swatch-levels',
                this.levelsVisibleState,
                (nextVisible) => {
                    this.levelsVisibleState = nextVisible;
                    eventBus.emit('SET_3D_LEVELS_VISIBLE', { visible: nextVisible });
                    this.toggleDatumLayerMeshes(currentModels, ['levels'], nextVisible);
                }
            );
            this.levelsToggleEl = toggleEl;
            datumGroup.appendChild(rowWrap);
        }

        if (hasModelGrids) {
            const { rowWrap, toggleEl } = createDatumRow(
                'Grids',
                'datum-swatch-grids',
                this.gridsVisibleState,
                (nextVisible) => {
                    this.gridsVisibleState = nextVisible;
                    eventBus.emit('SET_3D_GRIDS_VISIBLE', { visible: nextVisible });
                    this.toggleDatumLayerMeshes(currentModels, ['grids', 'structural_grids', 'structural grids'], nextVisible);
                }
            );
            this.gridsToggleEl = toggleEl;
            datumGroup.appendChild(rowWrap);
        }

        if (roomTagsState.hasRooms) {
            const { rowWrap, toggleEl } = createDatumRow(
                `Room Tags (${roomTagsState.rooms.length})`,
                'datum-swatch-room-tags',
                this.roomTagsVisibleState,
                (nextVisible) => {
                    this.roomTagsVisibleState = nextVisible;
                    eventBus.emit('SET_ROOM_TAGS_VISIBLE', { visible: nextVisible });
                }
            );
            this.roomTagsToggleEl = toggleEl;
            datumGroup.appendChild(rowWrap);
        }

        this.annotationCategoryEntries.forEach(({ layer, object }) => {
            datumGroup.appendChild(this.createLayerNode(layer, object));
        });

        container.appendChild(sectionEl);
    }

    private getDatumVisibilityState(label: string): boolean {
        if (label === 'Levels') return this.levelsVisibleState;
        if (label === 'Grids') return this.gridsVisibleState;
        return this.roomTagsVisibleState;
    }

    private toggleDatumLayerMeshes(
        currentModels: Map<string, THREE.Object3D>,
        targetNames: string[],
        visible: boolean
    ): void {
        const nameSet = new Set(targetNames);
        currentModels.forEach((obj) => {
            const layers = Array.isArray(obj.userData?.layers) ? obj.userData.layers : [];
            const matchedIndices = new Set<number>();
            layers.forEach((l: any, idx: number) => {
                const n = String(l?.name || '').trim().toLowerCase();
                if (nameSet.has(n)) {
                    l.visible = visible;
                    matchedIndices.add(typeof l.index === 'number' ? l.index : idx);
                }
            });
            obj.traverse((child: any) => {
                const layerName = String(child.userData?.layer || child.userData?.category || '').trim().toLowerCase();
                const layerIdx = child.userData?.layerIndex;
                const isGridObj = nameSet.has('grids') && (
                    child.userData?.isGridGroup ||
                    child.userData?.isGridLine ||
                    child.userData?.isGridBubble ||
                    child.name === 'Structural_Grids'
                );
                if (isGridObj || nameSet.has(layerName) || (typeof layerIdx === 'number' && matchedIndices.has(layerIdx))) {
                    child.visible = visible;
                }
            });
        });
    }

    public setColorMode(mode: 'layer' | 'material' | 'category' | 'object'): void {
        if (mode === 'category') {
            this.applyCategoryColors();
        } else if (mode === 'layer') {
            this.applyLayerColors();
        } else {
            this.restoreOriginalMaterials();
        }
    }

    private applyCategoryColors(): void {
        // High-contrast BIM category palette strictly excluding pure blue hues and blue gradients
        const categoryPalette: Record<string, THREE.Color> = {
            wall: new THREE.Color(0xd4c5b9),
            door: new THREE.Color(0xea580c),
            window: new THREE.Color(0x14b8a6),
            curtainwall: new THREE.Color(0x0d9488),
            slab: new THREE.Color(0x64748b),
            floor: new THREE.Color(0x64748b),
            roof: new THREE.Color(0xb91c1c),
            column: new THREE.Color(0xd97706),
            beam: new THREE.Color(0xe11d48),
            stair: new THREE.Color(0x9333ea),
            railing: new THREE.Color(0x059669),
            covering: new THREE.Color(0xe2e8f0),
            ceiling: new THREE.Color(0xe2e8f0),
            pipe: new THREE.Color(0x65a30d),
            duct: new THREE.Color(0x0891b2),
            cable: new THREE.Color(0xb45309),
            conduit: new THREE.Color(0xb45309),
            mep: new THREE.Color(0x0f766e),
            electrical: new THREE.Color(0xd97706),
            flowterminal: new THREE.Color(0xf43f5e),
            sanitary: new THREE.Color(0xf43f5e),
            plumbing: new THREE.Color(0xf43f5e),
            rebar: new THREE.Color(0xb45309),
            pad: new THREE.Color(0x78716c),
            'slab edge': new THREE.Color(0x78716c),
            'wall sweep': new THREE.Color(0xc2b280),
            ramp: new THREE.Color(0x8f5246),
            parking: new THREE.Color(0x52525b),
            entourage: new THREE.Color(0xa16207),
            planting: new THREE.Color(0x4d7c0f),
            topography: new THREE.Color(0x84a98c),
            mass: new THREE.Color(0xd6d3d1),
            'curtain panel': new THREE.Color(0x99f6e4),
            mullion: new THREE.Color(0x475569),
            area: new THREE.Color(0x71717a),
            space: new THREE.Color(0xfef08a),
            site: new THREE.Color(0x4d7c0f)
        };

        const fallbackHues = [20, 40, 75, 135, 165, 280, 310, 345, 15, 110, 150, 295];
        const assignedDynamicColors = new Map<string, THREE.Color>();

        this.host.getCurrentModels().forEach((object) => {
            object.traverse((child: any) => {
                if (!isRenderableObject(child)) return;

                const rawCat = (
                    child.userData?.ifcType ||
                    child.userData?.category ||
                    child.userData?.attributes?.category ||
                    child.userData?.attributes?.objectType ||
                    child.name?.split('_')[0] ||
                    child.userData?.layer ||
                    'element'
                ).toLowerCase();

                let targetColor: THREE.Color | null = null;
                for (const [key, col] of Object.entries(categoryPalette)) {
                    if (rawCat.includes(key)) {
                        targetColor = col;
                        break;
                    }
                }

                if (!targetColor) {
                    if (!assignedDynamicColors.has(rawCat)) {
                        const hue = fallbackHues[assignedDynamicColors.size % fallbackHues.length];
                        assignedDynamicColors.set(rawCat, new THREE.Color().setHSL(hue / 360, 0.70, 0.52));
                    }
                    targetColor = assignedDynamicColors.get(rawCat)!;
                }

                const mats = Array.isArray(child.material) ? child.material : (child.material ? [child.material] : []);
                mats.forEach((m: any) => {
                    if (!m.userData) m.userData = {};
                    if (!m.userData.origColor && 'color' in m) m.userData.origColor = m.color.clone();
                    if (!m.userData.origMaterial) m.userData.origMaterial = m;
                    if ('color' in m && !m.transparent) {
                        m.color.copy(targetColor!);
                        m.needsUpdate = true;
                    }
                });
            });
        });
        this.host.onReRenderRequested();
    }

    private restoreOriginalMaterials(): void {
        this.host.getCurrentModels().forEach((object) => {
            const layers = object.userData?.layers;
            if (layers) {
                layers.forEach((l: any) => { if (l.userData?.origColor) l.color = l.userData.origColor; });
            }
            object.traverse((child: any) => {
                if (!isRenderableObject(child)) return;
                const mats = Array.isArray(child.material) ? child.material : (child.material ? [child.material] : []);
                mats.forEach((m: any) => {
                    if (m?.userData?.origColor && 'color' in m) m.color.copy(m.userData.origColor);
                });
            });
        });
        this.host.onReRenderRequested();
    }

    private applyLayerColors(): void {
        const allowedHues = [25, 45, 80, 140, 168, 280, 310, 340, 15, 120, 155, 295];
        this.host.getCurrentModels().forEach((object) => {
            const layers = object.userData?.layers;
            if (!layers || layers.length === 0) return;
            const layerColorMap = new Map<string, { r: number, g: number, b: number }>();
            layers.forEach((layer: any, idx: number) => {
                if (!layer.userData) layer.userData = {};
                if (!layer.userData.origColor) layer.userData.origColor = layer.color ? { ...layer.color } : null;
                if (!layer.color || (layer.color.r === layer.color.g && layer.color.g === layer.color.b)) {
                    const tempCol = new THREE.Color().setHSL(allowedHues[idx % allowedHues.length] / 360, 0.72, 0.52);
                    layer.color = { r: Math.round(tempCol.r * 255), g: Math.round(tempCol.g * 255), b: Math.round(tempCol.b * 255) };
                }
                layerColorMap.set(layer.name, layer.color);
            });
            object.traverse((child: any) => {
                if (!isRenderableObject(child)) return;
                const layerName = child.userData?.layer ?? child.userData?.ifcType ?? child.userData?.attributes?.layerName;
                if (!layerName || !layerColorMap.has(layerName)) return;
                const col = layerColorMap.get(layerName)!;
                const threeCol = new THREE.Color(col.r / 255, col.g / 255, col.b / 255);
                const mats = Array.isArray(child.material) ? child.material : (child.material ? [child.material] : []);
                mats.forEach((m: any) => {
                    if (!m.userData) m.userData = {};
                    if (!m.userData.origColor && 'color' in m) m.userData.origColor = m.color.clone();
                    if ('color' in m && !m.transparent) m.color.copy(threeCol);
                });
            });
        });
        this.host.onReRenderRequested();
    }

    public toggleModelAndAllLayers(object: THREE.Object3D, isVisible: boolean): void {
        object.visible = true;

        const layers = object.userData?.layers;
        if (layers) {
            layers.forEach((layer: any) => {
                layer.visible = isVisible;
                layer._userVisibilitySet = true;
                if (layer.uiToggleElement) {
                    layer.uiToggleElement.innerHTML = isVisible ? svgEye : svgEyeOff;
                    layer.uiToggleElement.parentElement?.parentElement?.setAttribute(
                        'aria-label',
                        `${layer.name || 'Layer'}, ${isVisible ? 'visible' : 'hidden'}`
                    );
                }
                eventBus.emit('LAYER_VISIBILITY_CHANGED', { layer, visible: isVisible, model: object });
        if (layer?.name) {
            this.host.onLayerVisibilityToggled?.(String(layer.name), isVisible);
        }
            });
        }

        object.traverse((child: any) => {
            if (isRenderableObject(child)) {
                child.visible = isVisible;
                child.userData._userVisibilitySet = true;
            }
        });

        if (this.isolatedLayerKey !== null) {
            this.isolatedLayerKey = null;
            if (layers) {
                layers.forEach((l: any) => {
                    if (l.uiIsolateElement) l.uiIsolateElement.classList.remove('active');
                });
            }
        }

        this.updateModelHeaderToggleState(object);
    }

    private updateModelHeaderToggleState(object: any): void {
        if (!object) return;
        const toggleEl = (object as any).uiToggleElement as HTMLElement | undefined;
        if (!toggleEl) return;

        const layers = object.userData?.layers as any[] | undefined;
        let hasVisible = false;
        if (layers && layers.length > 0) {
            hasVisible = layers.some((l) => l.visible !== false);
        } else {
            object.traverse((child: any) => {
                if (isRenderableObject(child) && child.visible) {
                    hasVisible = true;
                }
            });
        }

        toggleEl.innerHTML = hasVisible ? svgEye : svgEyeOff;
        toggleEl.title = hasVisible ? 'Hide all layers in model' : 'Show all layers in model';
    }

    public toggleLayerAndChildren(layer: any, isVisible: boolean, object: any): void {
        layer.visible = isVisible;
        layer._userVisibilitySet = true;
        if (layer.uiToggleElement) {
            layer.uiToggleElement.innerHTML = isVisible ? svgEye : svgEyeOff;
            layer.uiToggleElement.parentElement?.parentElement?.setAttribute(
                'aria-label',
                `${layer.name || 'Layer'}, ${isVisible ? 'visible' : 'hidden'}`
            );
        }

        if (object) {
            object.visible = true;
        }

        const meshes = getMeshesForLayer(layer, object, false);
        meshes.forEach((m) => {
            m.visible = isVisible;
            m.userData._userVisibilitySet = true;
        });

        eventBus.emit('LAYER_VISIBILITY_CHANGED', { layer, visible: isVisible, model: object });
        if (layer?.name) {
            this.host.onLayerVisibilityToggled?.(String(layer.name), isVisible);
        }

        if (layer.children) {
            layer.children.forEach((childLayer: any) => {
                this.toggleLayerAndChildren(childLayer, isVisible, object);
            });
        }

        this.updateModelHeaderToggleState(object);
    }

    private toggleLayerWithHistory(layer: any, nextVisible: boolean, object: any): void {
        const prevVisible = layer.visible !== false;
        this.toggleLayerAndChildren(layer, nextVisible, object);
        historyManager.execute({
            name: `${nextVisible ? 'Show' : 'Hide'} Layer: ${layer.name || 'Layer'}`,
            execute: () => {
                this.toggleLayerAndChildren(layer, nextVisible, object);
            },
            undo: () => {
                this.toggleLayerAndChildren(layer, prevVisible, object);
            }
        }, false);
    }

    private setHighlight(layer: any, highlight: boolean, object: any): void {
        if (highlight) {
            const meshes = getMeshesForLayer(layer, object, true);
            if (meshes.length > 0) {
                eventBus.emit('HOVER_MESHES', { meshes });
            }
        } else {
            eventBus.emit('CLEAR_HOVER');
        }
    }

    public isolateLayer(targetLayer: any, object: THREE.Object3D): void {
        const layerKey = targetLayer.id || targetLayer.name || (targetLayer.originalIndex ?? targetLayer.index);
        const currentModels = this.host.getCurrentModels();

        if (this.isolatedLayerKey === layerKey) {
            this.isolatedLayerKey = null;
            currentModels.forEach((obj) => {
                const layers = obj.userData?.layers;
                if (layers) {
                    layers.forEach((l: any) => {
                        const saved = this.savedLayerVisibilities.get(l);
                        const vis = saved !== undefined ? saved : true;
                        l.visible = vis;
                        if (l.uiToggleElement) l.uiToggleElement.innerHTML = vis ? svgEye : svgEyeOff;
                        if (l.uiIsolateElement) l.uiIsolateElement.classList.remove('active');
                        eventBus.emit('LAYER_VISIBILITY_CHANGED', { layer: l, visible: vis, model: obj });
                    });
                }
                obj.traverse((child: any) => {
                    if (isRenderableObject(child)) {
                        const saved = this.savedLayerVisibilities.get(child);
                        child.visible = saved !== undefined ? saved : true;
                    }
                });
            });
            this.savedLayerVisibilities.clear();
            showToast('Layer isolation deactivated.', 'info');
            return;
        }

        if (this.isolatedLayerKey === null) {
            this.savedLayerVisibilities.clear();
            currentModels.forEach((obj) => {
                const layers = obj.userData?.layers;
                if (layers) {
                    layers.forEach((l: any) => this.savedLayerVisibilities.set(l, l.visible !== false));
                }
                obj.traverse((child: any) => {
                    if (isRenderableObject(child)) {
                        this.savedLayerVisibilities.set(child, child.visible !== false);
                    }
                });
            });
        }

        this.isolatedLayerKey = layerKey;
        const targetMeshes = new Set(getMeshesForLayer(targetLayer, object, false));

        currentModels.forEach((obj) => {
            const layers = obj.userData?.layers;
            if (layers) {
                layers.forEach((l: any) => {
                    const isTarget = (l === targetLayer) || (targetLayer.children && targetLayer.children.includes(l));
                    l.visible = isTarget;
                    if (l.uiToggleElement) l.uiToggleElement.innerHTML = isTarget ? svgEye : svgEyeOff;
                    if (l.uiIsolateElement) {
                        l.uiIsolateElement.classList.toggle('active', isTarget);
                    }
                    eventBus.emit('LAYER_VISIBILITY_CHANGED', { layer: l, visible: isTarget, model: obj });
                });
            }
            obj.traverse((child: any) => {
                if (isRenderableObject(child)) {
                    child.visible = targetMeshes.has(child);
                }
            });
        });

        showToast(`Isolating "${targetLayer.name || 'layer'}".`, 'info');
    }

    private createLayerNode(layer: any, object: any): HTMLElement {
        const div = document.createElement('div');
        const allLayerMeshes = getMeshesForLayer(layer, object, false);
        const hasMeshes = allLayerMeshes.length > 0;
        div.className = hasMeshes ? 'layer-item' : 'layer-item is-empty';

        const rowDiv = document.createElement('div');
        rowDiv.className = 'layer-row';
        rowDiv.tabIndex = 0;
        rowDiv.setAttribute('role', 'treeitem');
        rowDiv.setAttribute('aria-label', `${layer.name || 'Layer'}, ${layer.visible !== false ? 'visible' : 'hidden'}`);

        rowDiv.onkeydown = (e: KeyboardEvent) => {
            if (e.key === ' ' || e.key === 'Spacebar') { e.preventDefault(); toggleBtn.click(); }
            else if (e.key === 'i' || e.key === 'I' || e.key === 's' || e.key === 'S') { e.preventDefault(); isolateBtn.click(); }
            else if (e.key === 'Enter') {
                e.preventDefault();
                const targetMeshes = getMeshesForLayer(layer, object, true);
                if (targetMeshes.length === 0) { showToast(`Layer "${layer.name || 'Layer'}" has no 3D elements to zoom to`, 'info'); return; }
                this.host.selectRow(rowDiv, targetMeshes, false);
                this.host.zoomToMeshes(targetMeshes);
            } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                const allRows = Array.from(document.querySelectorAll<HTMLElement>('.layer-row'));
                const idx = allRows.indexOf(rowDiv);
                const nextIdx = e.key === 'ArrowDown' ? idx + 1 : idx - 1;
                if (nextIdx >= 0 && nextIdx < allRows.length) allRows[nextIdx].focus();
            }
        };

        const infoDiv = document.createElement('div');
        infoDiv.className = 'layer-info';

        const swatch = document.createElement('div');
        swatch.className = 'layer-color-swatch';
        const c = layer.color;
        if (c && c.r !== undefined) {
            swatch.style.backgroundColor = `rgb(${c.r}, ${c.g}, ${c.b})`;
        } else if (typeof c === 'string') {
            swatch.style.backgroundColor = c;
        } else {
            swatch.style.backgroundColor = '#888888';
        }
        infoDiv.appendChild(swatch);

        const nameSpan = document.createElement('span');
        nameSpan.className = 'layer-name';
        nameSpan.textContent = layer.name || `Layer ${layer.originalIndex ?? layer.index ?? ''}`;
        infoDiv.appendChild(nameSpan);

        if (!hasMeshes) {
            const emptyTag = document.createElement('span');
            emptyTag.className = 'layer-empty-tag';
            emptyTag.textContent = 'Empty';
            infoDiv.appendChild(emptyTag);
        }

        const actionsDiv = document.createElement('div');
        actionsDiv.className = 'layer-actions';

        const zoomBtn = document.createElement('div');
        zoomBtn.className = 'layer-zoom-btn';
        zoomBtn.title = `Zoom to ${layer.name || 'layer'}`;
        zoomBtn.setAttribute('aria-label', `Zoom to ${layer.name || 'layer'}`);
        zoomBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line><line x1="11" y1="8" x2="11" y2="14"></line><line x1="8" y1="11" x2="14" y2="11"></line></svg>`;

        zoomBtn.onclick = (e) => {
            e.stopPropagation();
            const meshes = getMeshesForLayer(layer, object, true);
            if (meshes.length === 0) {
                showToast(`Layer "${layer.name || 'Layer'}" has no 3D elements to zoom to`, 'info');
                return;
            }
            this.host.selectRow(rowDiv, meshes, false);
            this.host.zoomToMeshes(meshes);
        };
        actionsDiv.appendChild(zoomBtn);

        const isolateBtn = document.createElement('div');
        isolateBtn.className = 'layer-isolate-btn';
        isolateBtn.title = `Isolate ${layer.name || 'layer'} (Hide all other layers)`;
        isolateBtn.setAttribute('aria-label', `Isolate ${layer.name || 'layer'}`);
        isolateBtn.textContent = 'I';
        layer.uiIsolateElement = isolateBtn;
        const layerKey = layer.id || layer.name || (layer.originalIndex ?? layer.index);
        if (this.isolatedLayerKey === layerKey) {
            isolateBtn.classList.add('active');
            isolateBtn.title = 'Layer isolated. Click to restore all layers';
        }
        isolateBtn.onclick = (e) => {
            e.stopPropagation();
            this.isolateLayer(layer, object);
            if (this.isolatedLayerKey === layerKey) {
                isolateBtn.title = 'Layer isolated. Click to restore all layers';
            } else {
                isolateBtn.title = `Isolate ${layer.name || 'layer'} (Hide all other layers)`;
            }
        };
        actionsDiv.appendChild(isolateBtn);

        const toggleBtn = document.createElement('div');
        toggleBtn.className = 'layer-toggle';
        layer.uiToggleElement = toggleBtn;

        const isVisible = layer.visible !== false;
        toggleBtn.innerHTML = isVisible ? svgEye : svgEyeOff;

        toggleBtn.onclick = (e) => {
            e.stopPropagation();
            const nextVisible = !(layer.visible !== false);
            this.toggleLayerWithHistory(layer, nextVisible, object);
        };
        actionsDiv.appendChild(toggleBtn);

        rowDiv.onmouseenter = () => this.setHighlight(layer, true, object);
        rowDiv.onmouseleave = () => this.setHighlight(layer, false, object);

        rowDiv.onclick = (e) => {
            const isMulti = e.shiftKey || e.ctrlKey || e.metaKey;
            const targetMeshes = getMeshesForLayer(layer, object, true);
            this.host.selectRow(rowDiv, targetMeshes, isMulti);
        };

        rowDiv.ondblclick = (e) => {
            e.stopPropagation();
            const targetMeshes = getMeshesForLayer(layer, object, true);
            if (targetMeshes.length === 0) {
                showToast(`Layer "${layer.name || 'Layer'}" has no 3D elements to zoom to`, 'info');
                return;
            }
            this.host.selectRow(rowDiv, targetMeshes, false);
            this.host.zoomToMeshes(targetMeshes);
        };

        rowDiv.appendChild(infoDiv);
        rowDiv.appendChild(actionsDiv);
        div.appendChild(rowDiv);

        if (layer.children && layer.children.length > 0) {
            const childrenContainer = document.createElement('div');
            childrenContainer.className = 'layer-children';
            layer.children.forEach((child: any) => {
                childrenContainer.appendChild(this.createLayerNode(child, object));
            });
            div.appendChild(childrenContainer);
        }

        return div;
    }
}
