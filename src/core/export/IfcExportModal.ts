import templateHtml from './ifc-export-modal.html?raw';
import './ifc-export-modal.css';
import { bindModalBackdrop } from '../../shared/DOMUtils';
import type { UnitMode } from '../../shared/Types';
import {
    IFC_EXPORT_CATEGORIES,
    IFC_SKIP_CATEGORY,
    getElevationUnitMeta,
    sortLevelsAscending,
    suggestIfcCategory,
    type ExportLevelInput
} from './IfcExportConstants';

export interface ExportLayerSummary {
    name: string;
    meshCount: number;
    colorHex?: string;
    defaultCategory?: string;
}

export interface IfcExportModalOptions {
    projectName: string;
    layers: ExportLayerSummary[];
    savedCategoryMap?: Record<string, string>;
    hasExistingLevels: boolean;
    modelMinZ: number;
    modelMaxZ: number;
    modelUnitId?: number;
    unitMode?: UnitMode;
}

export interface IfcExportModalResult {
    layerCategoryMap: Record<string, string>;
    createdLevels: ExportLevelInput[] | null;
}

interface EditableLevelRow {
    name: string;
    displayElevation: string;
}

function ensureMounted(): void {
    if (document.getElementById('modal-ifc-export-overlay')) {
        return;
    }
    const host = document.getElementById('modal-container') || document.getElementById('app') || document.body;
    const temp = document.createElement('div');
    temp.innerHTML = templateHtml;
    if (temp.firstElementChild) {
        host.appendChild(temp.firstElementChild);
    }
}

function isValidExportCategory(val?: string): boolean {
    if (!val) return false;
    return IFC_EXPORT_CATEGORIES.some((c) => c.value === val);
}

/**
 * Displays the pre-export IFC4 setup modal for non-RVT/non-IFC models.
 * Prompts for layer-to-category mapping and, when levels are not set, building levels.
 * Resolves to null if cancelled.
 */
export function showIfcExportModal(options: IfcExportModalOptions): Promise<IfcExportModalResult | null> {
    return new Promise((resolve) => {
        ensureMounted();

        const overlay = document.getElementById('modal-ifc-export-overlay')!;
        const subtitleEl = document.getElementById('ifc-export-modal-subtitle')!;
        const layerCountEl = document.getElementById('ifc-export-layer-count')!;
        const searchInput = document.getElementById('ifc-export-layer-search') as HTMLInputElement;
        const layerListEl = document.getElementById('ifc-export-layer-list')!;
        const btnAutoMap = document.getElementById('btn-ifc-export-automap')!;
        const levelsSection = document.getElementById('ifc-export-levels-section')!;
        const zRangeEl = document.getElementById('ifc-export-z-range')!;
        const levelsListEl = document.getElementById('ifc-export-levels-list')!;
        const btnAddLevel = document.getElementById('btn-ifc-export-add-level')!;
        const errorBanner = document.getElementById('ifc-export-modal-error')!;
        const btnCancel = document.getElementById('btn-ifc-export-cancel')!;
        const btnConfirm = document.getElementById('btn-ifc-export-confirm')!;
        const btnClose = document.getElementById('btn-close-ifc-export')!;

        const unitMeta = getElevationUnitMeta(options.modelUnitId ?? 4, options.unitMode ?? 'auto');
        const categoryState = new Map<string, string>();

        options.layers.forEach((layer) => {
            const saved = options.savedCategoryMap?.[layer.name];
            if (isValidExportCategory(saved)) {
                categoryState.set(layer.name, saved!);
            } else if (isValidExportCategory(layer.defaultCategory)) {
                categoryState.set(layer.name, layer.defaultCategory!);
            } else {
                categoryState.set(layer.name, suggestIfcCategory(layer.name));
            }
        });

        subtitleEl.textContent = options.hasExistingLevels
            ? `${options.projectName} — Map each layer to an IFC4 category before exporting.`
            : `${options.projectName} — Map layers to IFC4 categories and set building levels.`;

        layerCountEl.textContent = `${options.layers.length} ${options.layers.length === 1 ? 'layer' : 'layers'}`;
        if (searchInput) searchInput.value = '';
        errorBanner.classList.add('hidden');
        errorBanner.textContent = '';

        const rowElements: Array<{ row: HTMLElement; layerName: string; select: HTMLSelectElement }> = [];

        const renderLayers = () => {
            layerListEl.innerHTML = '';
            rowElements.length = 0;

            if (options.layers.length === 0) {
                const empty = document.createElement('div');
                empty.className = 'ifc-export-empty-notice';
                empty.textContent = 'No layers found.';
                layerListEl.appendChild(empty);
                return;
            }

            options.layers.forEach((layer) => {
                const row = document.createElement('div');
                row.className = 'ifc-export-layer-row';

                const info = document.createElement('div');
                info.className = 'ifc-export-layer-info';

                const swatch = document.createElement('span');
                swatch.className = 'ifc-export-swatch';
                swatch.style.setProperty('--swatch-color', layer.colorHex || '#a1a1aa');

                const nameSpan = document.createElement('span');
                nameSpan.className = 'ifc-export-layer-name';
                nameSpan.textContent = layer.name;
                nameSpan.title = layer.name;

                const countSpan = document.createElement('span');
                countSpan.className = 'ifc-export-layer-mesh-count';
                countSpan.textContent = `(${layer.meshCount})`;

                info.appendChild(swatch);
                info.appendChild(nameSpan);
                info.appendChild(countSpan);

                const select = document.createElement('select');
                select.className = 'ifc-export-category-select';
                select.setAttribute('aria-label', `IFC category for layer ${layer.name}`);

                IFC_EXPORT_CATEGORIES.forEach((cat) => {
                    const opt = document.createElement('option');
                    opt.value = cat.value;
                    opt.textContent = cat.label;
                    select.appendChild(opt);
                });

                const currentVal = categoryState.get(layer.name) || 'IfcBuildingElementProxy';
                select.value = currentVal;
                row.classList.toggle('is-skipped', currentVal === IFC_SKIP_CATEGORY);

                select.addEventListener('change', () => {
                    categoryState.set(layer.name, select.value);
                    row.classList.toggle('is-skipped', select.value === IFC_SKIP_CATEGORY);
                    hideError();
                });

                row.appendChild(info);
                row.appendChild(select);
                layerListEl.appendChild(row);
                rowElements.push({ row, layerName: layer.name, select });
            });
        };

        const filterLayers = (query: string) => {
            const q = query.trim().toLowerCase();
            rowElements.forEach(({ row, layerName }) => {
                const matches = !q || layerName.toLowerCase().includes(q);
                row.classList.toggle('hidden', !matches);
            });
        };

        const hideError = () => {
            errorBanner.classList.add('hidden');
            errorBanner.textContent = '';
        };

        const showError = (msg: string) => {
            errorBanner.textContent = msg;
            errorBanner.classList.remove('hidden');
        };

        // Section 2: Levels setup (strictly hidden if levels are already set)
        const levelRows: EditableLevelRow[] = [];

        const renderLevelRows = () => {
            levelsListEl.innerHTML = '';
            const disableRemove = levelRows.length <= 1;

            levelRows.forEach((lvl, idx) => {
                const row = document.createElement('div');
                row.className = 'ifc-export-level-row';

                const nameInput = document.createElement('input');
                nameInput.type = 'text';
                nameInput.className = 'ifc-export-level-name-input';
                nameInput.placeholder = `Level ${idx}`;
                nameInput.value = lvl.name;
                nameInput.setAttribute('aria-label', `Level ${idx + 1} name`);
                nameInput.addEventListener('input', () => {
                    lvl.name = nameInput.value;
                    hideError();
                });

                const elevWrap = document.createElement('div');
                elevWrap.className = 'ifc-export-level-elev-wrap';

                const elevInput = document.createElement('input');
                elevInput.type = 'number';
                elevInput.step = unitMeta.step;
                elevInput.className = 'ifc-export-level-elev-input';
                elevInput.value = lvl.displayElevation;
                elevInput.setAttribute('aria-label', `Level ${idx + 1} elevation in ${unitMeta.unitLabel}`);
                elevInput.addEventListener('input', () => {
                    lvl.displayElevation = elevInput.value;
                    hideError();
                });

                const unitSpan = document.createElement('span');
                unitSpan.className = 'ifc-export-level-unit';
                unitSpan.textContent = unitMeta.unitLabel;

                elevWrap.appendChild(elevInput);
                elevWrap.appendChild(unitSpan);

                const removeBtn = document.createElement('button');
                removeBtn.type = 'button';
                removeBtn.className = 'ifc-export-level-remove-btn';
                removeBtn.title = 'Remove level';
                removeBtn.setAttribute('aria-label', `Remove ${lvl.name || 'level'}`);
                removeBtn.disabled = disableRemove;
                removeBtn.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';
                removeBtn.addEventListener('click', () => {
                    if (levelRows.length <= 1) return;
                    levelRows.splice(idx, 1);
                    renderLevelRows();
                    hideError();
                });

                row.appendChild(nameInput);
                row.appendChild(elevWrap);
                row.appendChild(removeBtn);
                levelsListEl.appendChild(row);
            });
        };

        if (options.hasExistingLevels) {
            levelsSection.classList.add('hidden');
        } else {
            levelsSection.classList.remove('hidden');
            const minDisp = unitMeta.fromMeters(options.modelMinZ).toFixed(unitMeta.decimals);
            const maxDisp = unitMeta.fromMeters(options.modelMaxZ).toFixed(unitMeta.decimals);
            zRangeEl.textContent = `Z: ${minDisp} to ${maxDisp} ${unitMeta.unitLabel}`;

            const defaultBaseMeters = Math.abs(options.modelMinZ) < 0.05 ? 0 : options.modelMinZ;
            levelRows.push({
                name: 'Level 0',
                displayElevation: String(unitMeta.fromMeters(defaultBaseMeters))
            });
            renderLevelRows();
        }

        renderLayers();

        const onAddLevel = () => {
            const lastRow = levelRows[levelRows.length - 1];
            const lastVal = lastRow ? parseFloat(lastRow.displayElevation) : 0;
            const stepMeters = 3.0;
            const stepDisplay = unitMeta.fromMeters(stepMeters);
            const nextElev = Number.isFinite(lastVal)
                ? Number((lastVal + stepDisplay).toFixed(unitMeta.decimals))
                : 0;
            levelRows.push({
                name: `Level ${levelRows.length}`,
                displayElevation: String(nextElev)
            });
            renderLevelRows();
            hideError();
        };

        const onAutoMap = () => {
            options.layers.forEach((layer) => {
                const suggested = isValidExportCategory(layer.defaultCategory)
                    ? layer.defaultCategory!
                    : suggestIfcCategory(layer.name);
                categoryState.set(layer.name, suggested);
            });
            rowElements.forEach(({ row, layerName, select }) => {
                const val = categoryState.get(layerName) || 'IfcBuildingElementProxy';
                select.value = val;
                row.classList.toggle('is-skipped', val === IFC_SKIP_CATEGORY);
            });
            hideError();
        };

        const onSearchInput = () => {
            filterLayers(searchInput.value);
        };

        let settled = false;
        let removeBackdrop: (() => void) | undefined;

        const cleanup = () => {
            overlay.classList.add('hidden');
            searchInput?.removeEventListener('input', onSearchInput);
            btnAutoMap.removeEventListener('click', onAutoMap);
            btnAddLevel.removeEventListener('click', onAddLevel);
            btnCancel.removeEventListener('click', onCancel);
            btnClose.removeEventListener('click', onCancel);
            btnConfirm.removeEventListener('click', onConfirm);
            window.removeEventListener('keydown', onKeyDown);
            removeBackdrop?.();
        };

        const finish = (result: IfcExportModalResult | null) => {
            if (settled) return;
            settled = true;
            cleanup();
            resolve(result);
        };

        const onCancel = () => finish(null);

        const onConfirm = () => {
            const mapping: Record<string, string> = {};
            let activeLayerCount = 0;

            options.layers.forEach((layer) => {
                const cat = categoryState.get(layer.name) || 'IfcBuildingElementProxy';
                mapping[layer.name] = cat;
                if (cat !== IFC_SKIP_CATEGORY) {
                    activeLayerCount++;
                }
            });

            if (activeLayerCount === 0) {
                showError('At least one layer must be mapped to an IFC category (not skipped).');
                return;
            }

            let createdLevels: ExportLevelInput[] | null = null;
            if (!options.hasExistingLevels) {
                if (levelRows.length === 0) {
                    showError('Add at least one building level before exporting.');
                    return;
                }

                const parsed: ExportLevelInput[] = [];
                const seenNames = new Set<string>();

                for (let i = 0; i < levelRows.length; i++) {
                    const row = levelRows[i];
                    const cleanName = row.name.trim();
                    const rawElev = parseFloat(row.displayElevation);

                    if (!cleanName) {
                        showError(`Level ${i + 1} requires a name.`);
                        return;
                    }
                    if (!Number.isFinite(rawElev)) {
                        showError(`Level "${cleanName}" requires a valid numeric elevation.`);
                        return;
                    }
                    const lowerName = cleanName.toLowerCase();
                    if (seenNames.has(lowerName)) {
                        showError(`Duplicate level name "${cleanName}". Use unique names.`);
                        return;
                    }
                    seenNames.add(lowerName);
                    parsed.push({
                        name: cleanName,
                        elevation: unitMeta.toMeters(rawElev)
                    });
                }

                createdLevels = sortLevelsAscending(parsed);
            }

            finish({
                layerCategoryMap: mapping,
                createdLevels
            });
        };

        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                finish(null);
            }
        };

        searchInput?.addEventListener('input', onSearchInput);
        btnAutoMap.addEventListener('click', onAutoMap);
        btnAddLevel.addEventListener('click', onAddLevel);
        btnCancel.addEventListener('click', onCancel);
        btnClose.addEventListener('click', onCancel);
        btnConfirm.addEventListener('click', onConfirm);
        window.addEventListener('keydown', onKeyDown);
        removeBackdrop = bindModalBackdrop(overlay, onCancel);

        overlay.classList.remove('hidden');
    });
}
