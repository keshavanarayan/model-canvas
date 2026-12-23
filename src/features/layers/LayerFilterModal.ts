import templateHtml from './layer-filter-modal.html?raw';
import './layer-filter-modal.css';
import { bindModalBackdrop } from '../../shared/DOMUtils';

export interface LayerInfo {
    index: number;
    name: string;
    count?: number;
    color?: { r: number; g: number; b: number };
    visible?: boolean;
    parentLayerId?: string;
    id?: string;
    parentName?: string;
    children?: LayerInfo[];
}

export interface LayerFilterModalOptions {
    fileName: string;
    fileSizeMB: number;
    layers: LayerInfo[];
}

let isMounted = false;

function ensureMounted(): void {
    if (isMounted || document.getElementById('modal-layer-filter-overlay')) {
        isMounted = true;
        return;
    }
    const host = document.getElementById('modal-container') || document.body;
    const div = document.createElement('div');
    div.innerHTML = templateHtml;
    if (div.firstElementChild) {
        host.appendChild(div.firstElementChild);
    }
    isMounted = true;
}

const DRAFTING_2D_REGEX = /^(2d|draft|grid|dim|annotation|text|contour|cad|line|hatch)/i;

function getDescendants(layer: LayerInfo): LayerInfo[] {
    const list: LayerInfo[] = [];
    if (layer.children) {
        for (const child of layer.children) {
            list.push(child);
            list.push(...getDescendants(child));
        }
    }
    return list;
}

/**
 * Displays a frosted glass dialog allowing the user to select specific layers
 * to decode, dramatically reducing processing time for models > 100 MB.
 * 
 * Returns a Set of selected layer indices, or null if loading all layers.
 */
export function showLayerFilterModal(options: LayerFilterModalOptions): Promise<Set<number> | null> {
    return new Promise((resolve) => {
        ensureMounted();

        const overlay = document.getElementById('modal-layer-filter-overlay')!;
        const subtitleEl = document.getElementById('layer-filter-modal-subtitle')!;
        const searchInput = document.getElementById('layer-filter-search-input') as HTMLInputElement;
        const listContainer = document.getElementById('layer-filter-list')!;
        const selectedCountEl = document.getElementById('layer-filter-selected-count')!;
        const totalCountEl = document.getElementById('layer-filter-total-count')!;
        const btnAll = document.getElementById('btn-layer-filter-all')!;
        const btnNone = document.getElementById('btn-layer-filter-none')!;
        const btn3D = document.getElementById('btn-layer-filter-3d')!;
        const btnLoadAll = document.getElementById('btn-layer-filter-load-all')!;
        const btnConfirm = document.getElementById('btn-layer-filter-confirm')!;
        const btnClose = document.getElementById('btn-close-layer-filter')!;

        const storageKey = `prevue_layer_pref_${options.fileName}`;
        const selectedIndices = new Set<number>();
        const totalLayers = options.layers.length;
        totalCountEl.textContent = String(totalLayers);

        // Map parent hierarchy and build tree
        const layerMap = new Map<string, LayerInfo>();
        const rootLayers: LayerInfo[] = [];

        options.layers.forEach((l) => {
            l.children = [];
            (l as any).parent = undefined;
            if (l.id) layerMap.set(l.id, l);
        });

        options.layers.forEach((l) => {
            if (l.parentLayerId && 
                l.parentLayerId !== '00000000-0000-0000-0000-000000000000' && 
                layerMap.has(l.parentLayerId)) {
                const parent = layerMap.get(l.parentLayerId)!;
                parent.children!.push(l);
                l.parentName = parent.name;
                (l as any).parent = parent;
            } else {
                rootLayers.push(l);
            }
        });

        const syncAllCheckboxes = () => {
            const allCheckboxes = listContainer.querySelectorAll<HTMLInputElement>('.layer-filter-checkbox');
            allCheckboxes.forEach((chk) => {
                const idx = Number(chk.dataset.index);
                const layer = options.layers.find((l) => l.index === idx);
                if (!layer) return;

                if (layer.children && layer.children.length > 0) {
                    const desc = getDescendants(layer);
                    const checkedDesc = desc.filter((d) => selectedIndices.has(d.index)).length;
                    if (checkedDesc === desc.length && desc.length > 0) {
                        chk.checked = true;
                        chk.indeterminate = false;
                    } else if (checkedDesc > 0) {
                        chk.checked = false;
                        chk.indeterminate = true;
                    } else {
                        chk.checked = selectedIndices.has(layer.index);
                        chk.indeterminate = false;
                    }
                } else {
                    chk.checked = selectedIndices.has(layer.index);
                    chk.indeterminate = false;
                }
            });
        };

        const toggleLayerSelection = (layer: LayerInfo, isChecked: boolean) => {
            if (isChecked) {
                selectedIndices.add(layer.index);
            } else {
                selectedIndices.delete(layer.index);
            }

            // Cascade to all child layers
            const descendants = getDescendants(layer);
            descendants.forEach((d) => {
                if (isChecked) {
                    selectedIndices.add(d.index);
                } else {
                    selectedIndices.delete(d.index);
                }
            });

            // Update ancestors up the hierarchy
            let p = (layer as any).parent as LayerInfo | undefined;
            while (p) {
                const pDesc = getDescendants(p);
                const allChecked = pDesc.every((d) => selectedIndices.has(d.index));
                const anyChecked = pDesc.some((d) => selectedIndices.has(d.index));
                if (allChecked) {
                    selectedIndices.add(p.index);
                } else if (!anyChecked) {
                    selectedIndices.delete(p.index);
                }
                p = (p as any).parent;
            }

            syncAllCheckboxes();
            updateSummary();
        };

        let hasSavedPref = false;
        try {
            const savedRaw = localStorage.getItem(storageKey);
            if (savedRaw) {
                const savedNames = new Set<string>(JSON.parse(savedRaw));
                options.layers.forEach((l) => {
                    if (savedNames.has(l.name)) {
                        selectedIndices.add(l.index);
                        hasSavedPref = true;
                    }
                });
            }
        } catch { }

        if (!hasSavedPref) {
            // Pre-select 3D layers by default
            options.layers.forEach((l) => {
                const is2D = DRAFTING_2D_REGEX.test(l.name.trim());
                if (!is2D) {
                    selectedIndices.add(l.index);
                }
            });
            if (selectedIndices.size === 0) {
                options.layers.forEach(l => selectedIndices.add(l.index));
            }
        }

        subtitleEl.textContent = hasSavedPref
            ? `${options.fileName} (${options.fileSizeMB} MB) — Saved layer preferences pre-selected.`
            : `${options.fileName} (${options.fileSizeMB} MB) — Select layers to open in seconds.`;
        if (searchInput) searchInput.value = '';

        const updateSummary = () => {
            selectedCountEl.textContent = String(selectedIndices.size);
            btnConfirm.textContent = selectedIndices.size === totalLayers
                ? 'Load All Layers'
                : `Load Selected Layers (${selectedIndices.size})`;
            (btnConfirm as HTMLButtonElement).disabled = selectedIndices.size === 0;
        };

        const createLayerRow = (layer: LayerInfo, showPathBadge: boolean = false): HTMLElement => {
            const hasChildren = Boolean(layer.children && layer.children.length > 0);

            const itemContainer = document.createElement('div');
            itemContainer.className = 'layer-filter-tree-item';

            const row = document.createElement('div');
            row.className = 'layer-filter-item';

            // Collapse / expand toggle button if layer has children
            const collapseBtn = document.createElement('button');
            collapseBtn.type = 'button';
            collapseBtn.className = hasChildren ? 'layer-filter-collapse-btn' : 'layer-filter-collapse-btn is-hidden';
            collapseBtn.title = 'Toggle sublayers';
            collapseBtn.setAttribute('aria-label', 'Toggle sublayers');
            collapseBtn.innerHTML = `<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 12 15 18 9"></polyline></svg>`;

            const chk = document.createElement('input');
            chk.type = 'checkbox';
            chk.className = 'layer-filter-checkbox';
            chk.dataset.index = String(layer.index);

            // Set initial state
            if (hasChildren) {
                const desc = getDescendants(layer);
                const checkedDesc = desc.filter((d) => selectedIndices.has(d.index)).length;
                if (checkedDesc === desc.length && desc.length > 0) {
                    chk.checked = true;
                    chk.indeterminate = false;
                } else if (checkedDesc > 0) {
                    chk.checked = false;
                    chk.indeterminate = true;
                } else {
                    chk.checked = selectedIndices.has(layer.index);
                    chk.indeterminate = false;
                }
            } else {
                chk.checked = selectedIndices.has(layer.index);
                chk.indeterminate = false;
            }

            chk.addEventListener('change', (e) => {
                e.stopPropagation();
                toggleLayerSelection(layer, chk.checked);
            });

            const swatch = document.createElement('span');
            swatch.className = 'layer-filter-swatch';
            const col = layer.color || { r: 200, g: 200, b: 200 };
            swatch.style.backgroundColor = `rgb(${col.r}, ${col.g}, ${col.b})`;

            const label = document.createElement('span');
            label.className = 'layer-filter-label';
            if (showPathBadge && layer.parentName) {
                const parentBadge = document.createElement('span');
                parentBadge.className = 'layer-filter-parent';
                parentBadge.textContent = `${layer.parentName} › `;
                label.appendChild(parentBadge);
            }
            const nameNode = document.createTextNode(layer.name || `Layer ${layer.index}`);
            label.appendChild(nameNode);
            if (layer.count !== undefined) {
                const countSpan = document.createElement('span');
                countSpan.className = 'layer-filter-count';
                countSpan.textContent = ` (${layer.count.toLocaleString()})`;
                label.appendChild(countSpan);
            }
            label.title = layer.parentName ? `${layer.parentName} > ${layer.name}` : layer.name;

            // Clicking row (outside collapse button) toggles checkbox
            row.addEventListener('click', (e) => {
                if (e.target === collapseBtn || collapseBtn.contains(e.target as Node)) {
                    return;
                }
                if (e.target !== chk) {
                    chk.checked = !chk.checked;
                    toggleLayerSelection(layer, chk.checked);
                }
            });

            row.appendChild(collapseBtn);
            row.appendChild(chk);
            row.appendChild(swatch);
            row.appendChild(label);
            itemContainer.appendChild(row);

            // Sublayers container (in tree mode)
            if (hasChildren && !showPathBadge) {
                const childrenContainer = document.createElement('div');
                childrenContainer.className = 'layer-filter-children';

                collapseBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const isCollapsed = childrenContainer.classList.toggle('collapsed');
                    collapseBtn.classList.toggle('collapsed', isCollapsed);
                });

                layer.children!.forEach((child) => {
                    childrenContainer.appendChild(createLayerRow(child, false));
                });

                itemContainer.appendChild(childrenContainer);
            }

            return itemContainer;
        };

        const renderList = (filterText: string = '') => {
            listContainer.innerHTML = '';
            const query = filterText.toLowerCase().trim();

            if (!query) {
                // Hierarchical tree view matching LayersPanel in 3D viewer
                rootLayers.forEach((layer) => {
                    listContainer.appendChild(createLayerRow(layer, false));
                });
                return;
            }

            // Search filter view
            const filtered = options.layers.filter(l => 
                l.name.toLowerCase().includes(query) || 
                (l.parentName && l.parentName.toLowerCase().includes(query))
            );

            if (filtered.length === 0) {
                const empty = document.createElement('div');
                empty.className = 'layer-filter-empty-message';
                empty.textContent = 'No matching layers found';
                listContainer.appendChild(empty);
                return;
            }

            filtered.forEach((layer) => {
                listContainer.appendChild(createLayerRow(layer, true));
            });
        };

        renderList();
        updateSummary();

        // Search filtering
        const onSearchInput = () => {
            renderList(searchInput.value);
        };
        searchInput?.addEventListener('input', onSearchInput);

        // Quick action pills
        const onAllClick = () => {
            options.layers.forEach(l => selectedIndices.add(l.index));
            syncAllCheckboxes();
            updateSummary();
        };
        const onNoneClick = () => {
            selectedIndices.clear();
            syncAllCheckboxes();
            updateSummary();
        };
        const on3DClick = () => {
            selectedIndices.clear();
            options.layers.forEach((l) => {
                if (!DRAFTING_2D_REGEX.test(l.name.trim())) {
                    selectedIndices.add(l.index);
                }
            });
            rootLayers.forEach((r) => {
                const desc = getDescendants(r);
                if (desc.length > 0 && desc.every(d => selectedIndices.has(d.index))) {
                    selectedIndices.add(r.index);
                }
            });
            syncAllCheckboxes();
            updateSummary();
        };

        btnAll?.addEventListener('click', onAllClick);
        btnNone?.addEventListener('click', onNoneClick);
        btn3D?.addEventListener('click', on3DClick);

        let unbindBackdrop: (() => void) | null = null;
        let cleanupCalled = false;
        const cleanup = () => {
            if (cleanupCalled) return;
            cleanupCalled = true;
            if (unbindBackdrop) {
                unbindBackdrop();
                unbindBackdrop = null;
            }
            overlay.classList.add('hidden');
            searchInput?.removeEventListener('input', onSearchInput);
            btnAll?.removeEventListener('click', onAllClick);
            btnNone?.removeEventListener('click', onNoneClick);
            btn3D?.removeEventListener('click', on3DClick);
            btnLoadAll?.removeEventListener('click', onLoadAll);
            btnConfirm?.removeEventListener('click', onConfirm);
            window.removeEventListener('keydown', onKeyDown);
        };

        const onLoadAll = () => {
            cleanup();
            try {
                localStorage.removeItem(storageKey);
            } catch { }
            resolve(null);
        };

        const onConfirm = () => {
            cleanup();
            if (selectedIndices.size === totalLayers || selectedIndices.size === 0) {
                try {
                    localStorage.removeItem(storageKey);
                } catch { }
                resolve(null);
            } else {
                try {
                    const selectedNames = options.layers
                        .filter(l => selectedIndices.has(l.index))
                        .map(l => l.name);
                    localStorage.setItem(storageKey, JSON.stringify(selectedNames));
                } catch { }
                resolve(new Set(selectedIndices));
            }
        };

        const onClose = () => {
            cleanup();
            resolve(null);
        };

        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.stopPropagation();
                onClose();
            } else if (e.key === 'Enter' && selectedIndices.size > 0) {
                e.preventDefault();
                onConfirm();
            }
        };

        unbindBackdrop = bindModalBackdrop(overlay, onClose, [btnClose]);
        btnLoadAll?.addEventListener('click', onLoadAll);
        btnConfirm?.addEventListener('click', onConfirm);
        window.addEventListener('keydown', onKeyDown);

        // Show modal
        overlay.classList.remove('hidden');
        searchInput?.focus();
    });
}

