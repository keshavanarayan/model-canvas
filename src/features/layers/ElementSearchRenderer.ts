import * as THREE from 'three';
import { ElementSearchService } from './ElementSearchService';
import { escapeHTML } from '../../shared/Utilities';
import { showToast } from '../../shared/DOMUtils';
import { eventBus } from '../../shared/EventBus';
import { createEyeSvg, createEyeOffSvg } from '../../shared/Icons';

const svgEye = createEyeSvg();
const svgEyeOff = createEyeOffSvg();

export interface ElementSearchHost {
    getElementSearch(): ElementSearchService;
    getCurrentModels(): Map<string, THREE.Object3D>;
    selectRow(rowEl: HTMLElement, targetMeshes: any[], isMulti: boolean): void;
    setActiveSelectedMeshes(meshes: any[]): void;
}

/**
 * ElementSearchRenderer renders element search results across all active BIM/CAD models.
 * Displays match statistics, category badges, spatial hierarchy paths, and mesh isolation.
 */
export class ElementSearchRenderer {
    private host: ElementSearchHost;
    private selectedRowElement: HTMLElement | null = null;

    constructor(host: ElementSearchHost) {
        this.host = host;
    }

    public deselect(): void {
        if (this.selectedRowElement) {
            this.selectedRowElement.classList.remove('selected');
            this.selectedRowElement = null;
        }
    }

    public render(container: HTMLElement, query: string): void {
        container.innerHTML = '';
        const elementSearch = this.host.getElementSearch();
        const currentModels = this.host.getCurrentModels();

        const clean = query.trim();
        if (!clean) {
            const emptyPrompt = document.createElement('div');
            emptyPrompt.className = 'element-search-empty';
            emptyPrompt.innerHTML = `
                <div class="element-search-count">${elementSearch.totalElements} Elements Indexed</div>
                <p class="element-search-tip">Search by name, category, or property value:</p>
                <div class="element-search-examples">
                    <code>material:concrete</code>
                    <code>type:door</code>
                    <code>height>3</code>
                    <code>level:L1</code>
                </div>
            `;
            container.appendChild(emptyPrompt);
            return;
        }

        const results = elementSearch.search(clean, 80);
        if (results.length === 0) {
            const emptyNotice = document.createElement('div');
            emptyNotice.className = 'element-search-empty';
            emptyNotice.innerHTML = `
                <div class="element-search-count">No matches found</div>
                <p class="element-search-tip">No elements matched "${escapeHTML(clean)}". Try a broader category, layer, or level name.</p>
            `;
            container.appendChild(emptyNotice);
            return;
        }

        const summaryBar = document.createElement('div');
        summaryBar.className = 'element-search-summary';

        const countSpan = document.createElement('span');
        countSpan.className = 'element-match-count';
        countSpan.textContent = `${results.length} match${results.length > 1 ? 'es' : ''}`;
        summaryBar.appendChild(countSpan);

        const actionsDiv = document.createElement('div');
        actionsDiv.className = 'element-search-actions';

        const btnIsolate = document.createElement('button');
        btnIsolate.className = 'pill-btn secondary sm';
        btnIsolate.textContent = 'Isolate All';
        btnIsolate.title = 'Isolate all matching elements';
        btnIsolate.onclick = (e) => {
            e.stopPropagation();
            const meshes = results.map(r => r.element.mesh);
            elementSearch.isolateMeshes(currentModels, meshes);
            showToast(`Isolated ${results.length} matching elements`, 'info');
        };
        actionsDiv.appendChild(btnIsolate);

        const btnRestore = document.createElement('button');
        btnRestore.className = 'pill-btn secondary sm';
        btnRestore.textContent = 'Show All';
        btnRestore.title = 'Restore visibility of all elements';
        btnRestore.onclick = (e) => {
            e.stopPropagation();
            elementSearch.restoreVisibility(currentModels);
            showToast('All elements restored', 'info');
        };
        actionsDiv.appendChild(btnRestore);

        summaryBar.appendChild(actionsDiv);
        container.appendChild(summaryBar);

        const resultsList = document.createElement('div');
        resultsList.className = 'element-results-list';

        results.forEach((res) => {
            const item = document.createElement('div');
            item.className = 'element-result-row';
            item.title = `Click to select and focus ${res.element.name}`;

            const badge = document.createElement('span');
            badge.className = 'element-category-badge';
            badge.textContent = res.element.category;
            item.appendChild(badge);

            const metaGroup = document.createElement('div');
            metaGroup.className = 'element-meta-group';

            const nameEl = document.createElement('div');
            nameEl.className = 'element-name-text';
            nameEl.textContent = res.element.name;
            metaGroup.appendChild(nameEl);

            const subEl = document.createElement('div');
            subEl.className = 'element-sub-text';
            subEl.textContent = `${res.element.layer} • ${res.element.storey}`;
            metaGroup.appendChild(subEl);

            if (res.matchedBadges && res.matchedBadges.length > 0) {
                const badgeWrap = document.createElement('div');
                badgeWrap.className = 'element-matched-badges';
                res.matchedBadges.slice(0, 3).forEach((badgeText) => {
                    const propBadge = document.createElement('span');
                    propBadge.className = 'element-prop-badge';
                    propBadge.textContent = badgeText;
                    badgeWrap.appendChild(propBadge);
                });
                metaGroup.appendChild(badgeWrap);
            }

            item.appendChild(metaGroup);

            const elemToggle = document.createElement('div');
            elemToggle.className = 'layer-toggle element-row-toggle';
            const isMeshVis = res.element.mesh.visible !== false;
            elemToggle.innerHTML = isMeshVis ? svgEye : svgEyeOff;
            elemToggle.title = isMeshVis ? 'Hide element' : 'Show element';

            elemToggle.onclick = (e) => {
                e.stopPropagation();
                const nextVis = !(res.element.mesh.visible !== false);
                res.element.mesh.visible = nextVis;
                elemToggle.innerHTML = nextVis ? svgEye : svgEyeOff;
                elemToggle.title = nextVis ? 'Hide element' : 'Show element';
                if (nextVis) {
                    let parentObj: THREE.Object3D | null = res.element.mesh.parent;
                    while (parentObj) {
                        parentObj.visible = true;
                        parentObj = parentObj.parent;
                    }
                }
            };
            item.appendChild(elemToggle);

            item.onclick = () => {
                if (this.selectedRowElement) {
                    this.selectedRowElement.classList.remove('selected');
                }
                this.selectedRowElement = item;
                item.classList.add('selected');

                this.host.setActiveSelectedMeshes([res.element.mesh]);
                eventBus.emit('SELECT_MESHES', { meshes: [res.element.mesh], multiSelect: false });
                eventBus.emit('CAMERA_FOCUS_SELECTED', { meshes: [res.element.mesh] });
            };

            resultsList.appendChild(item);
        });

        container.appendChild(resultsList);
    }
}
