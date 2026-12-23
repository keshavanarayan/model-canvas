import {
    saveProject,
    deleteProject,
    updateProjectUrl,
    loadProjects,
    getProjectsCache,
    verifyAndPurgeCloudProjects
} from '../../core/ProjectService';
import { eventBus } from '../../shared/EventBus';
import type { Project } from '../../shared/Types';
import { escapeHTML, showToast } from '../../shared/DOMUtils';
import { stripModelExtension, formatDate, detectModelFormat, getModelFormatLabel, isSupportedModelFile } from '../../shared/Utilities';
import { createTrashSvg } from '../../shared/Icons';
import './projects.css';

interface UIManagerOptions {
    onProjectSelect: (project: Project) => void;
    containerId: string;
    allowActions?: boolean;
}

/**
 * Manages the Project List UI, rendering project cards,
 * and handling UI-level interactions (clicks, share, delete triggers).
 */
export class ProjectUIManager {
    private container: HTMLElement | null;
    private options: UIManagerOptions;

    constructor(options: UIManagerOptions) {
        this.options = {
            allowActions: true,
            ...options
        };
        this.container = document.getElementById(options.containerId);
    }

    private getContainer(): HTMLElement | null {
        if (!this.container) {
            this.container = document.getElementById(this.options.containerId);
        }
        return this.container;
    }

    public async init() {
        await this.waitForContainer();
        await this.refreshProjectsList();
    }

    /** Resolves when the container element appears in the DOM. */
    private waitForContainer(): Promise<void> {
        return new Promise(resolve => {
            if (this.getContainer()) { resolve(); return; }

            const observer = new MutationObserver(() => {
                if (this.getContainer()) {
                    observer.disconnect();
                    resolve();
                }
            });
            observer.observe(document.body, { childList: true, subtree: true });
        });
    }

    public async refreshProjectsList(excludeIds?: string[], forceRefresh = false, verifyCloud = false) {
        const container = this.getContainer();
        if (!container) return;

        try {
            const stale = (!forceRefresh && !verifyCloud) ? getProjectsCache() : null;

            if (stale) {
                // Render cached data immediately — zero network latency
                await this.renderProjects(stale.projects, stale.userId, excludeIds);
            } else {
                // Cold start or manual reload — show skeletons, then query Supabase
                this.showSkeletons(container, 3);
                let { projects, userId } = await loadProjects(forceRefresh);

                if (verifyCloud && projects.length > 0) {
                    const { remaining, deletedCount } = await verifyAndPurgeCloudProjects(projects);
                    projects = remaining;
                    if (deletedCount > 0) {
                        showToast(`Removed ${deletedCount} deleted cloud project${deletedCount > 1 ? 's' : ''} and cleared model cache.`, 'warning');
                    }
                }

                await this.renderProjects(projects, userId, excludeIds);
            }
        } catch (e) {
            console.error('[ProjectUIManager] Refresh failed:', e);
            container.innerHTML = '<p class="no-projects-msg project-load-error">Error loading projects.</p>';
        }
    }

    private showSkeletons(container: HTMLElement, count: number) {
        container.innerHTML = Array.from({ length: count }, () => `
            <div class="project-card is-skeleton">
                <div class="project-card-icon project-skeleton-icon"></div>
                <div class="project-card-content project-skeleton-content">
                    <div class="project-skeleton-line title"></div>
                    <div class="project-skeleton-line sub"></div>
                </div>
            </div>
        `).join('');
    }

    private rawProjects: Project[] = [];
    private currentUserId: string = '';
    private currentExcludeIds?: string[];
    private searchQuery: string = '';
    private activeFormatFilter: string = 'all';
    private activeSort: 'date-desc' | 'date-asc' | 'name-asc' | 'name-desc' = 'date-desc';
    private isFiltersBound: boolean = false;

    private static readonly DASHBOARD_SORT_KEY = 'prevue_dashboard_sort';
    private static readonly DASHBOARD_FILTER_KEY = 'prevue_dashboard_filter';

    private bindFilterControls() {
        if (this.isFiltersBound || this.options.containerId !== 'saved-projects-list') return;

        try {
            const savedSort = localStorage.getItem(ProjectUIManager.DASHBOARD_SORT_KEY);
            if (savedSort && ['date-desc', 'date-asc', 'name-asc', 'name-desc'].includes(savedSort)) {
                this.activeSort = savedSort as any;
            }
            const savedFilter = localStorage.getItem(ProjectUIManager.DASHBOARD_FILTER_KEY);
            if (savedFilter && ['all', '3dm', 'skp', 'ifc', 'rvt', 'dwg', 'dxf', 'blend', 'igz', 'shared'].includes(savedFilter)) {
                this.activeFormatFilter = savedFilter;
            }
        } catch { }

        const searchInput = document.getElementById('saved-projects-search-input') as HTMLInputElement | null;
        const btnClear = document.getElementById('btn-clear-project-search') as HTMLButtonElement | null;
        const filterContainer = document.getElementById('saved-projects-filter-chips');
        const sortSelect = document.getElementById('saved-projects-sort-select') as HTMLSelectElement | null;

        if (searchInput) {
            searchInput.oninput = () => {
                this.searchQuery = searchInput.value.trim().toLowerCase();
                if (btnClear) {
                    btnClear.classList.toggle('hidden', this.searchQuery.length === 0);
                }
                this.applyFilterAndRender();
            };
        }

        if (btnClear && searchInput) {
            btnClear.onclick = () => {
                searchInput.value = '';
                this.searchQuery = '';
                btnClear.classList.add('hidden');
                searchInput.focus();
                this.applyFilterAndRender();
            };
        }

        if (filterContainer) {
            filterContainer.querySelectorAll<HTMLButtonElement>('.project-filter-pill').forEach((btn) => {
                const filterVal = btn.dataset.filter || 'all';
                btn.classList.toggle('active', filterVal === this.activeFormatFilter);
                btn.onclick = () => {
                    filterContainer.querySelectorAll('.project-filter-pill').forEach((b) => b.classList.remove('active'));
                    btn.classList.add('active');
                    this.activeFormatFilter = filterVal;
                    try {
                        localStorage.setItem(ProjectUIManager.DASHBOARD_FILTER_KEY, this.activeFormatFilter);
                    } catch { }
                    this.applyFilterAndRender();
                };
            });
        }

        if (sortSelect) {
            sortSelect.value = this.activeSort;
            sortSelect.onchange = () => {
                this.activeSort = (sortSelect.value as any) || 'date-desc';
                try {
                    localStorage.setItem(ProjectUIManager.DASHBOARD_SORT_KEY, this.activeSort);
                } catch { }
                this.applyFilterAndRender();
            };
        }

        this.isFiltersBound = true;
    }

    private applyFilterAndRender() {
        const container = this.getContainer();
        if (!container) return;

        let list = this.rawProjects;
        if (this.currentExcludeIds && this.currentExcludeIds.length > 0) {
            list = list.filter((p) => !this.currentExcludeIds!.includes(p.id));
        }

        // Apply format / category filter
        if (this.activeFormatFilter !== 'all') {
            if (this.activeFormatFilter === 'shared') {
                list = list.filter((p) => Boolean(p.is_shared) || (this.currentUserId && p.user_id !== this.currentUserId));
            } else {
                const targetFmt = this.activeFormatFilter.toLowerCase();
                list = list.filter((p) => {
                    const fmt = (p.format || '').toLowerCase().replace('.', '');
                    const name = (p.name || '').toLowerCase();
                    const url = (p.file_url || '').toLowerCase();
                    return fmt === targetFmt || name.endsWith(`.${targetFmt}`) || url.includes(`.${targetFmt}`);
                });
            }
        }

        // Apply search query filter
        if (this.searchQuery) {
            const q = this.searchQuery;
            list = list.filter((p) => {
                const name = (p.name || '').toLowerCase();
                const fmt = (p.format || '').toLowerCase();
                const url = (p.file_url || '').toLowerCase();
                return name.includes(q) || fmt.includes(q) || url.includes(q);
            });
        }

        // Apply sorting
        list = [...list].sort((a, b) => {
            if (this.activeSort === 'date-desc') {
                return new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();
            }
            if (this.activeSort === 'date-asc') {
                return new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime();
            }
            if (this.activeSort === 'name-asc') {
                return (a.name || '').localeCompare(b.name || '');
            }
            if (this.activeSort === 'name-desc') {
                return (b.name || '').localeCompare(a.name || '');
            }
            return 0;
        });

        container.innerHTML = '';

        if (list.length === 0) {
            const msg = this.searchQuery || this.activeFormatFilter !== 'all'
                ? 'No matching projects found.'
                : 'No projects found.';
            container.innerHTML = `<p class="no-projects-msg">${msg}</p>`;
            return;
        }

        this.renderCardElements(list, this.currentUserId, container);
    }

    private async renderProjects(projects: Project[], currentUserId: string, excludeIds?: string[]) {
        this.rawProjects = projects;
        this.currentUserId = currentUserId;
        this.currentExcludeIds = excludeIds;

        this.bindFilterControls();
        this.applyFilterAndRender();
    }

    private renderCardElements(filtered: Project[], currentUserId: string, container: HTMLElement) {
        filtered.forEach((project: Project) => {
            const isOwner = currentUserId === project.user_id;
            const url = project.file_url || '';
            let sourceName = 'External Link';
            let iconHTML = `
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                    <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />
                </svg>
            `;

            let sourceClass = '';

            if (url.includes('workdrive.zoho')) {
                sourceName = 'Zoho';
                sourceClass = 'source-zoho';
            } else if (url.includes('drive.google')) {
                sourceName = 'Google';
                sourceClass = 'source-google';
            } else if (url.includes('sharepoint')) {
                sourceName = 'SharePoint';
                sourceClass = 'source-sharepoint';
            } else if (url.includes('1drv.ms') || url.includes('onedrive')) {
                sourceName = 'OneDrive';
                sourceClass = 'source-onedrive';
            } else if (url.includes('egnyte.com') || url.includes('egnyte.eu') || url.includes('egnyte')) {
                sourceName = 'Egnyte';
                sourceClass = 'source-egnyte';
            } else if (url.includes('dropbox.com') || url.includes('dropboxusercontent.com')) {
                sourceName = 'Dropbox';
                sourceClass = 'source-dropbox';
            } else if (url.includes('box.com') || url.includes('boxcloud.com')) {
                sourceName = 'Box';
                sourceClass = 'source-box';
            } else if (url.startsWith('blob:') || url.startsWith('data:')) {
                sourceName = 'Local Session';
                sourceClass = 'source-local';
            }

            // Determine file format to render format logo icon
            const format = (project.format || '').toLowerCase().replace('.', '');
            const formatKey = format || detectModelFormat(project.name) || detectModelFormat(url) || '';

            if (formatKey === 'skp') {
                iconHTML = `<img src="/assets/SketchUp-Logo - Copy.png" alt="SketchUp" class="project-card-brand-img" />`;
            } else if (formatKey === '3dm') {
                iconHTML = `<img src="/assets/rhinoceros-3d-logo-png_seeklogo-282934 - Copy.png" alt="Rhino" class="project-card-brand-img" />`;
            } else if (formatKey === 'ifc') {
                iconHTML = `<img src="/assets/IFC4x3-logo1.1-wide.png" alt="IFC" class="project-card-brand-img" />`;
            } else if (formatKey === 'rvt') {
                iconHTML = `<img src="/assets/revit.svg" alt="Revit" class="project-card-brand-img" />`;
            } else if (formatKey === 'dwg') {
                iconHTML = `<img src="/assets/dwg_logo.png" alt="DWG" class="project-card-brand-img" />`;
            } else if (formatKey === 'dxf') {
                iconHTML = `<img src="/assets/dxf_logo.png" alt="DXF" class="project-card-brand-img" />`;
            } else if (formatKey === 'blend') {
                iconHTML = `<img src="/assets/blender_logo.png" alt="Blender" class="project-card-brand-img" />`;
            } else if (formatKey === 'igz' || formatKey === 'ingetrazo') {
                iconHTML = `<img src="/assets/ingetrazo_logo.png" alt="IngeTrazo" class="project-card-brand-img" />`;
            } else if (url.includes('workdrive.zoho')) {
                iconHTML = `<img src="/assets/zoho_logo.png" alt="Zoho WorkDrive" class="project-card-brand-img" />`;
            } else if (url.includes('drive.google')) {
                iconHTML = `<img src="/assets/gdrive_logo.png" alt="Google Drive" class="project-card-brand-img" />`;
            } else if (url.includes('sharepoint')) {
                iconHTML = `<img src="/assets/sharepoint_logo.png" alt="SharePoint" class="project-card-brand-img" />`;
            } else if (url.includes('1drv.ms') || url.includes('onedrive')) {
                iconHTML = `<img src="/assets/onedrive_logo.png" alt="OneDrive" class="project-card-brand-img" />`;
            } else if (url.includes('egnyte.com') || url.includes('egnyte.eu') || url.includes('egnyte')) {
                iconHTML = `<img src="/assets/egnyte_logo.png" alt="Egnyte" class="project-card-brand-img" />`;
            } else if (url.includes('dropbox.com') || url.includes('dropboxusercontent.com')) {
                iconHTML = `<img src="/assets/dropbox_logo.png" alt="Dropbox" class="project-card-brand-img" />`;
            } else if (url.startsWith('blob:') || url.startsWith('data:')) {
                iconHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>`;
            }

            const card = document.createElement('div');
            card.className = 'project-card';

            const isZoho = url.includes('workdrive.zoho');
            const isZohoPrivate = isZoho && (url.includes('#private') || url.includes('private=true') || (!url.includes('/links/') && !url.includes('external')));

            const shareTitle = !isOwner
                ? 'View members'
                : isZohoPrivate
                    ? 'Zoho personal files cannot be shared. Click to view options.'
                    : 'Share project';

            const shareClass = isZohoPrivate ? 'project-card-share is-disabled-zoho' : 'project-card-share';

            const actionsHTML = this.options.allowActions ? `
                <div class="project-card-actions">
                    <button class="project-card-rename" title="${isOwner ? 'Edit Project' : 'Ownership Required'}" ${isOwner ? '' : 'disabled'}>
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75">
                            <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
                            <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
                        </svg>
                    </button>
                    <button class="${shareClass}" title="${shareTitle}">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75">
                            <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/>
                            <line x1="19" y1="8" x2="19" y2="14"/><line x1="22" y1="11" x2="16" y2="11"/>
                        </svg>
                    </button>
                    <button class="project-card-delete" title="${isOwner ? 'Delete project' : 'Only owner can delete'}" ${isOwner ? '' : 'disabled'}>
                        ${createTrashSvg(14)}
                    </button>
                </div>
            ` : '';

            card.innerHTML = `
                <div class="project-card-icon">${iconHTML}</div>
                <div class="project-card-content">
                    <div class="project-card-title-row">
                        <span class="project-name">${escapeHTML(stripModelExtension(project.name))}</span>
                        <span class="project-date">${formatDate(project.created_at)}</span>
                    </div>
                    <div class="project-meta-row">
                        <span class="project-source-tag ${sourceClass}">${sourceName}</span>
                        ${project.format || isSupportedModelFile(project.name) ? `<span class="project-badge-shared">${escapeHTML(getModelFormatLabel(project.format || project.name))}</span>` : ''}
                        ${isOwner ? (project.is_shared ? '<span class="project-badge-shared">Shared</span>' : '') : '<span class="project-badge-collaborator">Collaborator</span>'}
                    </div>
                </div>
                ${actionsHTML}
            `;

            card.onclick = (e) => {
                if ((e.target as HTMLElement).closest('.project-card-actions')) return;
                this.options.onProjectSelect(project);
            };

            if (this.options.allowActions) {
                const renameBtn = card.querySelector('.project-card-rename') as HTMLButtonElement;
                const shareBtn  = card.querySelector('.project-card-share') as HTMLButtonElement;
                const deleteBtn = card.querySelector('.project-card-delete') as HTMLButtonElement;

                renameBtn.onclick = (e) => { e.stopPropagation(); eventBus.emit('PROJECT_EDIT_URL_REQUESTED', project); };
                shareBtn.onclick  = (e) => {
                    e.stopPropagation();
                    if (isZohoPrivate) {
                        const modalZohoGuide = document.getElementById('modal-zoho-share-guide');
                        if (modalZohoGuide) {
                            modalZohoGuide.classList.remove('hidden');
                            return;
                        }
                    }
                    eventBus.emit('PROJECT_SHARE_REQUESTED', project);
                };
                deleteBtn.onclick = (e) => { e.stopPropagation(); eventBus.emit('PROJECT_DELETE_REQUESTED', project); };
            }

            container.appendChild(card);
        });
    }

    public show() {
        // This usually refers to showing the parent modal, but since this manager
        // is just lists, we might not need a global show here.
        // Keeping it for interface compatibility if needed.
    }

    public hide() {
        // Same as show
    }

    // Supabase proxies
    public async deleteProjectById(id: string) {
        return await deleteProject(id);
    }

    public async saveNewProject(url: string, name: string) {
        return await saveProject(url, name);
    }

    public async updateLink(id: string, url: string) {
        return await updateProjectUrl(id, url);
    }
}
