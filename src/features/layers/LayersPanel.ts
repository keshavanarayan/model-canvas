import * as THREE from 'three';
import { isMobileViewport, showToast } from '../../shared/DOMUtils';
import layersCardHtml from './layers-card.html?raw';
import { eventBus } from '../../shared/EventBus';
import { ModelAlignmentModal } from './ModelAlignmentModal';
import { type FeatureContext } from '../index';
import './layers.css';
import './text-dots.css';
import { 
    invalidateLayerMeshIndex, 
    getMeshSpatialInfo, 
    isRenderableObject,
    applyDefaultLayerVisibility,
    isDefaultHiddenCategoryOrLayer,
    isDatumCategoryOrLayer
} from './LayerMeshFinder';
import { ElementSearchService } from './ElementSearchService';
import { StoreyHierarchyRenderer } from './StoreyHierarchyRenderer';
import { LayerHierarchyRenderer } from './LayerHierarchyRenderer';
import { ElementSearchRenderer } from './ElementSearchRenderer';

/**
 * Ensures the layers card element is mounted in the right sidebar stack.
 */
export function mountLayersCard(parent: HTMLElement = document.getElementById('app') || document.body): void {
    if (document.getElementById('layers-card')) return;

    let stack = parent.querySelector('.right-sidebar-stack');
    if (!stack) {
        stack = document.createElement('div');
        stack.className = 'right-sidebar-stack';
        parent.appendChild(stack);
    }

    const temp = document.createElement('div');
    temp.innerHTML = layersCardHtml;
    const card = temp.firstElementChild as HTMLElement | null;
    if (card) {
        if (isMobileViewport()) {
            card.classList.add('collapsed');
        }
        stack.appendChild(card);
    }
}

/**
 * LayersPanel manages the UI tree for Rhino, IFC, and SketchUp models.
 * Coordinates layers, spatial storeys, and element search sub-renderers.
 */
export class LayersPanel {
    private context?: FeatureContext;
    private layerList: HTMLElement | null = null;
    private currentMode: 'layer' | 'storey' | 'element' = 'layer';
    public colorMode: 'material' | 'category' = 'material';
    private currentModels: Map<string, THREE.Object3D> = new Map();
    private elementSearch = new ElementSearchService();
    private alignmentModal = new ModelAlignmentModal();

    private activeLayerVisibility = new Map<string, boolean>();
    private activeStoreyVisibility = new Map<string, boolean>();
    private selectedRowElement: HTMLElement | null = null;
    private activeSelectedMeshes: any[] = [];
    private searchQuery: string = '';
    private indexBuilt = false;

    private storeyRenderer: StoreyHierarchyRenderer;
    private layerRenderer: LayerHierarchyRenderer;
    private elementRenderer: ElementSearchRenderer;

    constructor(context?: FeatureContext) {
        this.context = context;

        this.storeyRenderer = new StoreyHierarchyRenderer({
            getContext: () => this.context,
            getCurrentModels: () => this.currentModels,
            getAlignmentModal: () => this.alignmentModal,
            getActiveStoreyVisibility: () => this.activeStoreyVisibility,
            getActiveLayerVisibility: () => this.activeLayerVisibility,
            applyCompoundVisibility: () => this.applyCompoundVisibility(),
            selectRow: (rowEl, meshes, isMulti) => this.selectRow(rowEl, meshes, isMulti),
            zoomToMeshes: (meshes) => this.zoomToMeshes(meshes)
        });

        this.layerRenderer = new LayerHierarchyRenderer({
            getContext: () => this.context,
            getCurrentModels: () => this.currentModels,
            getAlignmentModal: () => this.alignmentModal,
            selectRow: (rowEl, meshes, isMulti) => this.selectRow(rowEl, meshes, isMulti),
            zoomToMeshes: (meshes) => this.zoomToMeshes(meshes),
            onReRenderRequested: () => {
                if (this.currentMode === 'layer' && this.layerList) {
                    this.layerRenderer.render(this.layerList);
                }
            },
            onLayerVisibilityToggled: (layerName, visible) => {
                this.activeLayerVisibility.set(layerName, visible);
                const suffix = `::${layerName}`;
                for (const key of Array.from(this.activeLayerVisibility.keys())) {
                    if (key.endsWith(suffix)) {
                        this.activeLayerVisibility.delete(key);
                    }
                }
            }
        });

        this.elementRenderer = new ElementSearchRenderer({
            getElementSearch: () => this.elementSearch,
            getCurrentModels: () => this.currentModels,
            selectRow: (rowEl, meshes, isMulti) => this.selectRow(rowEl, meshes, isMulti),
            setActiveSelectedMeshes: (meshes) => { this.activeSelectedMeshes = meshes; }
        });

        eventBus.on('COLOR_MODE_SET', (mode: any) => {
            this.layerRenderer.setColorMode(mode);
        });

        eventBus.on('DESELECT_GEOMETRY', () => {
            if (this.selectedRowElement) {
                this.selectedRowElement.classList.remove('selected');
                this.selectedRowElement = null;
            }
            this.elementRenderer.deselect();
            this.activeSelectedMeshes = [];
        });

        eventBus.on('CAMERA_FOCUS_SELECTED', (data?: any) => {
            if ((!data || !data.meshes || data.meshes.length === 0) && this.activeSelectedMeshes.length > 0) {
                eventBus.emit('CAMERA_FOCUS_SELECTED', { meshes: this.activeSelectedMeshes });
            }
        });

        eventBus.on('OPEN_ELEMENT_SEARCH', () => {
            eventBus.emit('UI_EXPAND_HIERARCHY');
            const layersCard = document.getElementById('layers-card');
            if (layersCard) {
                layersCard.classList.remove('hidden', 'collapsed');
            }
            this.switchToElementMode();
            const searchInput = document.getElementById('layer-search-input') as HTMLInputElement | null;
            searchInput?.focus();
            searchInput?.select();
        });

        eventBus.on('HIERARCHY_READY', (data?: any) => {
            if (data?.model) {
                invalidateLayerMeshIndex(data.model);
            }
            if (this.currentModels.size > 0) {
                this.currentModels.forEach(m => invalidateLayerMeshIndex(m));
                this.render(this.currentModels);
            }
        });

        eventBus.on('CUSTOM_LEVELS_UPDATED', () => {
            if (this.currentMode === 'storey' && this.layerList && this.currentModels.size > 0) {
                this.storeyRenderer.render(this.layerList);
            }
        });
    }

    public resetState(): void {
        this.activeLayerVisibility.clear();
        this.activeStoreyVisibility.clear();
        this.selectedRowElement = null;
        this.activeSelectedMeshes = [];
        this.searchQuery = '';
        this.indexBuilt = false;
        this.layerRenderer.resetState();

        const searchInput = document.getElementById('layer-search-input') as HTMLInputElement | null;
        if (searchInput) searchInput.value = '';
        const btnClearSearch = document.getElementById('btn-clear-layer-search');
        btnClearSearch?.classList.add('hidden');
    }

    public render(models: Map<string, THREE.Object3D>): void {
        mountLayersCard();
        this.alignmentModal.ensureMounted(this.context?.world, this.context?.container);
        this.currentModels = models;
        models.forEach(m => {
            invalidateLayerMeshIndex(m);
            applyDefaultLayerVisibility(m);
        });
        this.layerList = document.getElementById('layer-list');
        if (!this.layerList) return;

        this.bindModeButtons();
        this.indexBuilt = false;

        const schedule = (window as any).requestIdleCallback || ((cb: () => void) => setTimeout(cb, 500));
        schedule(() => {
            if (!this.indexBuilt && this.currentModels === models) {
                this.elementSearch.buildIndexAsync(models, () => {
                    this.indexBuilt = true;
                });
            }
        });

        if (this.currentMode === 'storey') {
            this.storeyRenderer.render(this.layerList);
            if (this.searchQuery) this.filterLayerTree();
        } else if (this.currentMode === 'element') {
            this.ensureSearchIndex();
            this.elementRenderer.render(this.layerList, this.searchQuery);
        } else {
            this.layerRenderer.render(this.layerList);
            if (this.searchQuery) this.filterLayerTree();
        }
    }

    public setColorMode(mode: 'layer' | 'material' | 'object'): void {
        this.layerRenderer.setColorMode(mode);
    }

    public applyCompoundVisibility(): void {
        this.currentModels.forEach((object) => {
            const layers = Array.isArray(object.userData?.layers) ? object.userData.layers : [];
            const layerVisByName = new Map<string, boolean>();
            const layerVisByIdx = new Map<number, boolean>();
            layers.forEach((l: any, idx: number) => {
                if (typeof l?.visible === 'boolean') {
                    if (l.name) layerVisByName.set(String(l.name).trim().toLowerCase(), l.visible);
                    const resolvedIdx = typeof l.index === 'number' ? l.index : (typeof l.id === 'number' ? l.id : idx);
                    layerVisByIdx.set(resolvedIdx, l.visible);
                }
            });

            object.traverse((child: any) => {
                if (!isRenderableObject(child)) return;
                const info = getMeshSpatialInfo(child);
                const isDatum = isDatumCategoryOrLayer(info.layerName) ||
                    isDatumCategoryOrLayer(child.userData?.ifcType) ||
                    isDatumCategoryOrLayer(child.userData?.category);
                const isAnnotation = !isDatum && Boolean(child.userData?.isAnnotation || child.userData?.attributes?.isAnnotation);
                const isDefaultHidden = isDefaultHiddenCategoryOrLayer(info.layerName, isAnnotation) ||
                    isDefaultHiddenCategoryOrLayer(child.userData?.ifcType) || 
                    isDefaultHiddenCategoryOrLayer(child.userData?.category);

                const compoundKey = `${info.storeyName}::${info.layerName}`;
                const cleanLayerName = String(info.layerName || '').trim().toLowerCase();
                const modelLayerVis = (info.layerIndex !== undefined && layerVisByIdx.has(Number(info.layerIndex)))
                    ? layerVisByIdx.get(Number(info.layerIndex))!
                    : (layerVisByName.has(cleanLayerName) ? layerVisByName.get(cleanLayerName)! : undefined);

                const layerVisible = this.activeLayerVisibility.has(compoundKey)
                    ? this.activeLayerVisibility.get(compoundKey)!
                    : (this.activeLayerVisibility.has(info.layerName)
                        ? this.activeLayerVisibility.get(info.layerName)!
                        : (modelLayerVis !== undefined ? modelLayerVis : (isDefaultHidden ? false : true)));
                const storeyVisible = this.activeStoreyVisibility.has(info.storeyName)
                    ? this.activeStoreyVisibility.get(info.storeyName)!
                    : true;
                child.visible = (modelLayerVis === false) ? false : (layerVisible && storeyVisible);
            });
        });
    }







    public selectRow(rowEl: HTMLElement, targetMeshes: any[], isMulti: boolean): void {
        eventBus.emit('CLEAR_HOVER');

        if (!isMulti) {
            if (this.selectedRowElement && this.selectedRowElement !== rowEl) {
                this.selectedRowElement.classList.remove('selected');
            }
            this.selectedRowElement = rowEl;
            rowEl.classList.add('selected');
            this.activeSelectedMeshes = targetMeshes;
        } else {
            rowEl.classList.toggle('selected');
            if (rowEl.classList.contains('selected')) {
                this.selectedRowElement = rowEl;
                const set = new Set([...this.activeSelectedMeshes, ...targetMeshes]);
                this.activeSelectedMeshes = Array.from(set);
            } else {
                const removeSet = new Set(targetMeshes);
                this.activeSelectedMeshes = this.activeSelectedMeshes.filter(m => !removeSet.has(m));
            }
        }

        eventBus.emit('SELECT_MESHES', { meshes: targetMeshes, multiSelect: isMulti });
    }

    public zoomToMeshes(meshes: any[]): void {
        if (meshes.length === 0) return;
        eventBus.emit('CAMERA_FOCUS_SELECTED', { meshes });
    }

    public toggleModelAndAllLayers(object: THREE.Object3D, isVisible: boolean): void {
        this.layerRenderer.toggleModelAndAllLayers(object, isVisible);
    }

    public toggleLayerAndChildren(layer: any, isVisible: boolean, object?: any): void {
        this.layerRenderer.toggleLayerAndChildren(layer, isVisible, object);
    }

    public soloLayer(layer: any, object: THREE.Object3D): void {
        this.layerRenderer.isolateLayer(layer, object);
    }

    private ensureSearchIndex(): void {
        if (!this.indexBuilt && this.currentModels) {
            this.elementSearch.buildIndex(this.currentModels);
            this.indexBuilt = true;
        }
    }

    private bindModeButtons(): void {
        const btnLayer = document.getElementById('btn-tree-mode-layer');
        const btnStorey = document.getElementById('btn-tree-mode-storey');
        const btnElement = document.getElementById('btn-tree-mode-element');
        const searchInput = document.getElementById('layer-search-input') as HTMLInputElement | null;

        if (btnLayer) {
            btnLayer.onclick = () => {
                eventBus.emit('UI_EXPAND_HIERARCHY');
                if (this.currentMode === 'layer') return;
                this.currentMode = 'layer';
                btnLayer.className = 'pill-btn primary hierarchy-tab-btn';
                if (btnStorey) btnStorey.className = 'pill-btn secondary hierarchy-tab-btn';
                if (btnElement) btnElement.className = 'pill-btn secondary hierarchy-tab-btn';
                if (searchInput) searchInput.placeholder = 'Filter layers...';
                if (this.layerList) this.layerRenderer.render(this.layerList);
            };
        }

        if (btnStorey) {
            btnStorey.onclick = () => {
                eventBus.emit('UI_EXPAND_HIERARCHY');
                if (this.currentMode === 'storey') return;
                this.currentMode = 'storey';
                btnStorey.className = 'pill-btn primary hierarchy-tab-btn';
                if (btnLayer) btnLayer.className = 'pill-btn secondary hierarchy-tab-btn';
                if (btnElement) btnElement.className = 'pill-btn secondary hierarchy-tab-btn';
                if (searchInput) searchInput.placeholder = 'Filter levels...';
                if (this.layerList) this.storeyRenderer.render(this.layerList);
            };
        }

        if (btnElement) {
            btnElement.onclick = () => {
                eventBus.emit('UI_EXPAND_HIERARCHY');
                this.switchToElementMode();
            };
        }

        const btnToggleColor = document.getElementById('btn-toggle-color-mode');
        if (btnToggleColor) {
            btnToggleColor.onclick = (e) => {
                e.stopPropagation();
                eventBus.emit('UI_EXPAND_HIERARCHY');
                this.colorMode = this.colorMode === 'material' ? 'category' : 'material';
                const isCat = this.colorMode === 'category';
                btnToggleColor.textContent = isCat ? 'Category' : 'Material';
                btnToggleColor.classList.toggle('active', isCat);
                btnToggleColor.title = isCat
                    ? 'Active: Color by Category. Click to restore Materials.'
                    : 'Active: Color by Material. Click to color by Category.';
                this.layerRenderer.setColorMode(this.colorMode);
                showToast(isCat ? 'Color Mode: Category (BIM)' : 'Color Mode: Material', 'info');
                eventBus.emit('COLOR_MODE_SET', this.colorMode);
            };
        }

        const btnClearSearch = document.getElementById('btn-clear-layer-search');
        if (searchInput) {
            const updateClearButton = () => {
                if (btnClearSearch) {
                    btnClearSearch.classList.toggle('hidden', searchInput.value.length === 0);
                }
            };

            searchInput.oninput = () => {
                this.searchQuery = searchInput.value.trim().toLowerCase();
                updateClearButton();
                if (this.currentMode === 'element') {
                    if (this.layerList) this.elementRenderer.render(this.layerList, this.searchQuery);
                } else {
                    this.filterLayerTree();
                }
            };

            if (btnClearSearch) {
                btnClearSearch.onclick = () => {
                    searchInput.value = '';
                    this.searchQuery = '';
                    updateClearButton();
                    if (this.currentMode === 'element') {
                        if (this.layerList) this.elementRenderer.render(this.layerList, '');
                    } else {
                        this.filterLayerTree();
                    }
                    searchInput.focus();
                };
            }
        }
    }

    private switchToElementMode(): void {
        if (this.currentMode === 'element') return;
        this.currentMode = 'element';
        const btnLayer = document.getElementById('btn-tree-mode-layer');
        const btnStorey = document.getElementById('btn-tree-mode-storey');
        const btnElement = document.getElementById('btn-tree-mode-element');
        if (btnElement) btnElement.className = 'pill-btn primary hierarchy-tab-btn';
        if (btnLayer) btnLayer.className = 'pill-btn secondary hierarchy-tab-btn';
        if (btnStorey) btnStorey.className = 'pill-btn secondary hierarchy-tab-btn';

        const searchInput = document.getElementById('layer-search-input') as HTMLInputElement | null;
        if (searchInput) {
            searchInput.placeholder = 'Search name or key:val (e.g. material:glass, height>3)...';
        }
        this.ensureSearchIndex();
        if (this.layerList) this.elementRenderer.render(this.layerList, this.searchQuery);
    }

    private filterLayerTree(): void {
        if (!this.layerList) return;
        const items = this.layerList.querySelectorAll('.layer-item');
        items.forEach((el) => {
            const item = el as HTMLElement;
            const text = item.textContent?.toLowerCase() || '';
            if (!this.searchQuery || text.includes(this.searchQuery)) {
                item.classList.remove('hidden');
            } else {
                item.classList.add('hidden');
            }
        });

        const groups = this.layerList.querySelectorAll('.layer-category-group');
        groups.forEach((groupEl) => {
            const group = groupEl as HTMLElement;
            const countEl = group.querySelector('.layer-category-group-count') as HTMLElement | null;
            if (countEl && !countEl.dataset.totalCount) {
                countEl.dataset.totalCount = countEl.textContent || '0';
            }
            const groupItems = Array.from(group.querySelectorAll('.layer-group-body > .layer-item')) as HTMLElement[];
            const visibleCount = groupItems.filter((item) => !item.classList.contains('hidden')).length;

            if (this.searchQuery) {
                group.classList.toggle('hidden', visibleCount === 0);
                if (countEl) countEl.textContent = String(visibleCount);
            } else {
                group.classList.remove('hidden');
                if (countEl && countEl.dataset.totalCount) {
                    countEl.textContent = countEl.dataset.totalCount;
                }
            }
        });
    }
}
