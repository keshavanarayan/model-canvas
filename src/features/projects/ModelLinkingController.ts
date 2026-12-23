import type { Project, LinkedModelReference } from '../../shared/Types';
import { ProjectManager } from '../../core/ProjectManager';
import { ProjectUIManager } from './ProjectUIManager';
import { eventBus } from '../../shared/EventBus';
import { supabase } from '../../core/Supabase';
import { updateProjectLinks, removeProjectLink, getStoredLinkedModels, purgeDeletedProject } from '../../core/ProjectService';
import {
    showLoading,
    hideLoading,
    showToast,
    showConfirmModal,
    bindModalBackdrop
} from '../../shared/DOMUtils';
import { createLinkSvg, createTrashSvg } from '../../shared/Icons';
import { getModelFormatLabel, isCloudProjectId, isValidUuid, detectModelFormat } from '../../shared/Utilities';
import { resolveCloudHeaders } from '../../shared/CloudUrlResolver';
import { isParentCloudFileDeleted, purgeModelCache } from '../../shared/NetworkUtils';
import { getCurrentUser } from '../../core/AuthService';
import linkedModelStreamerHtml from './linked-model-streamer.html?raw';
import requestAccessModalHtml from './request-access-modal.html?raw';

/**
 * ModelLinkingController
 * Manages model linking workflows, active linked models list,
 * background streaming, and unsaved session link dialogs.
 */
export class ModelLinkingController {
    private sessionUnsavedLinks: Map<string, LinkedModelReference> = new Map();
    private projectManager: ProjectManager | null = null;
    private linkUI: ProjectUIManager | null = null;
    private unbindPromptBackdrop: (() => void) | null = null;
    private unbindSaveBackdrop: (() => void) | null = null;
    private isCloudSaved: boolean = false;

    public init(projectManager: ProjectManager, linkUI: ProjectUIManager): void {
        this.projectManager = projectManager;
        this.linkUI = linkUI;

        this.bindModalElements();
        this.initEventListeners();
        this.initBrowserGuards();
    }

    public hasUnsavedLinks(): boolean {
        return this.sessionUnsavedLinks.size > 0;
    }

    public getProjectManager(): ProjectManager | null {
        return this.projectManager;
    }

    public getUnsavedLinks(): Map<string, LinkedModelReference> {
        return this.sessionUnsavedLinks;
    }

    public openModal(): void {
        const modalLink = document.getElementById('modal-link-project');
        if (!modalLink || !this.projectManager) return;

        const loadedIds = Array.from(this.projectManager.loadedModels.keys());
        this.linkUI?.refreshProjectsList(loadedIds);
        this.renderActiveLinkedModelsPanel();
        modalLink.classList.remove('hidden');
    }

    public closeModal(): void {
        const modalLink = document.getElementById('modal-link-project');
        modalLink?.classList.add('hidden');
        eventBus.emit('UI_MODAL_CLOSED');
    }

    public async handleLinkProject(project: Project): Promise<void> {
        if (!this.projectManager) return;
        try {
            showLoading(`Linking ${project.name}...`);
            this.closeModal();

            await this.projectManager.loadProject(project, { incremental: true });

            const linkRef: LinkedModelReference = {
                id: project.id,
                name: project.name,
                url: project.file_url,
                format: project.format,
                created_at: new Date().toISOString()
            };
            this.sessionUnsavedLinks.set(project.id, linkRef);

            // Persist immediately to active parent project
            const currentProj = this.projectManager.currentProject;
            if (currentProj) {
                if (!currentProj.linked_models) {
                    currentProj.linked_models = [];
                }
                const existingIdx = currentProj.linked_models.findIndex(m => m.id === project.id);
                if (existingIdx >= 0) {
                    currentProj.linked_models[existingIdx] = linkRef;
                } else {
                    currentProj.linked_models.push(linkRef);
                }
                this.isCloudSaved = await updateProjectLinks(currentProj.id, currentProj.linked_models);
                this.sessionUnsavedLinks.delete(project.id);
                this.syncProjectBrowserUrl();
                this.renderActiveLinkedModelsPanel();

            }

            showToast(
                this.isCloudSaved
                    ? `Linked and saved to cloud: ${project.name}`
                    : `Linked: ${project.name} (Saved locally only. Cloud save did not persist.)`,
                this.isCloudSaved ? 'success' : 'warning'
            );
        } catch (e: any) {
            console.error('[ModelLinkingController] Failed to link model:', e);
            if (isParentCloudFileDeleted(e) && isValidUuid(project.id)) {
                console.warn(`[ModelLinkingController] Parent file for "${project.name}" was deleted from cloud storage. Purging...`);
                try {
                    await purgeDeletedProject(project.id, project.file_url, project.name);
                    eventBus.emit('PROJECT_REMOVED', project.id);
                    showToast(`Parent file was deleted in cloud drive. Removed "${project.name}" and cleared cache.`, 'warning');
                    return;
                } catch (_) { }
            }
            showToast(e.message || 'Failed to link project', 'error');
        } finally {
            hideLoading();
        }
    }

    public confirmExitIfUnsavedLinks(onProceed: () => void | Promise<void>): void {
        if (this.sessionUnsavedLinks.size === 0) {
            onProceed();
            return;
        }

        const modalSave = document.getElementById('modal-save-links');
        if (!modalSave) {
            onProceed();
            return;
        }

        const parentNameEl = document.getElementById('save-links-parent-name');
        const listEl = document.getElementById('save-links-list');
        const btnConfirm = document.getElementById('btn-confirm-save-links');
        const btnDiscard = document.getElementById('btn-discard-save-links');
        const btnCancel = document.getElementById('btn-cancel-save-links');
        const btnCloseCorner = document.getElementById('btn-close-save-links-corner');

        const activeProj = this.projectManager?.currentProject;
        if (parentNameEl) {
            parentNameEl.textContent = activeProj?.name || 'Active Project';
        }

        if (listEl) {
            listEl.innerHTML = '';
            this.sessionUnsavedLinks.forEach(link => {
                const item = document.createElement('div');
                item.className = 'save-links-item';

                const mainDiv = document.createElement('div');
                mainDiv.className = 'save-links-item-main';

                const iconDiv = document.createElement('div');
                iconDiv.className = 'save-links-item-icon';
                iconDiv.innerHTML = createLinkSvg(14);

                const nameSpan = document.createElement('span');
                nameSpan.className = 'save-links-item-name';
                nameSpan.textContent = link.name;
                nameSpan.title = link.name;

                mainDiv.appendChild(iconDiv);
                mainDiv.appendChild(nameSpan);

                const formatSpan = document.createElement('span');
                formatSpan.className = 'save-links-item-format';
                formatSpan.textContent = getModelFormatLabel(link.format || link.name);

                item.appendChild(mainDiv);
                item.appendChild(formatSpan);
                listEl.appendChild(item);
            });
        }

        const cleanup = () => {
            btnConfirm?.removeEventListener('click', onSaveAndExit);
            btnDiscard?.removeEventListener('click', onDiscardAndExit);
            this.unbindSaveBackdrop?.();
            this.unbindSaveBackdrop = null;
        };

        const closeModal = () => {
            modalSave.classList.add('hidden');
            cleanup();
            eventBus.emit('UI_MODAL_CLOSED');
        };

        const onCancel = () => {
            closeModal();
        };

        const onDiscardAndExit = () => {
            this.sessionUnsavedLinks.clear();
            closeModal();
            showToast('Exited without saving linked models.', 'info');
            onProceed();
        };

        const onSaveAndExit = async () => {
            if (isCloudProjectId(activeProj?.id)) {
                const currentLinks = activeProj.linked_models ? [...activeProj.linked_models] : [];
                this.sessionUnsavedLinks.forEach(link => {
                    if (!currentLinks.some((existing: LinkedModelReference) => existing.id === link.id)) {
                        currentLinks.push(link);
                    }
                });
                activeProj.linked_models = currentLinks;
                try {
                    await updateProjectLinks(activeProj.id, currentLinks);
                    showToast(`Saved linked models to "${activeProj.name}".`, 'success');
                } catch (err) {
                    console.warn('[ModelLinkingController] Failed to save linked models on exit:', err);
                    showToast('Failed to save linked models to cloud.', 'error');
                }
            }
            this.sessionUnsavedLinks.clear();
            closeModal();
            onProceed();
        };

        btnConfirm?.addEventListener('click', onSaveAndExit);
        btnDiscard?.addEventListener('click', onDiscardAndExit);
        this.unbindSaveBackdrop = bindModalBackdrop(modalSave, onCancel, [btnCancel, btnCloseCorner]);

        modalSave.classList.remove('hidden');
    }

    public promptLoadLinkedModels(
        links: LinkedModelReference[],
        onConfirm: (selected: LinkedModelReference[]) => void
    ): void {
        const modalPrompt = document.getElementById('modal-load-links-prompt');
        if (!modalPrompt || !this.projectManager) {
            const pending = links.filter(l => l.id && !this.projectManager?.loadedModels.has(l.id));
            if (pending.length > 0) onConfirm(pending);
            return;
        }

        const subtitleEl = document.getElementById('load-links-modal-subtitle');
        const countEl = document.getElementById('load-links-count');
        const listEl = document.getElementById('load-links-checkbox-list');
        const btnToggleAll = document.getElementById('btn-load-links-toggle-all') as HTMLButtonElement | null;
        const btnSkip = document.getElementById('btn-load-links-skip');
        const btnConfirm = document.getElementById('btn-load-links-confirm');
        const btnCloseCorner = document.getElementById('btn-close-load-links-corner');

        const totalCount = links.length;
        const loadedCount = links.filter(l => l.id && this.projectManager?.loadedModels.has(l.id)).length;
        const pendingCount = totalCount - loadedCount;

        if (subtitleEl) {
            subtitleEl.textContent = `This project has ${totalCount} linked model${totalCount === 1 ? '' : 's'}. Select which models to load into the 3D scene.`;
        }

        if (countEl) {
            countEl.textContent = loadedCount > 0
                ? `${pendingCount} available to load (${loadedCount} already in scene)`
                : `${totalCount} model${totalCount === 1 ? '' : 's'} available to load`;
        }

        if (listEl) {
            listEl.innerHTML = '';
            links.forEach(link => {
                const isAlreadyLoaded = !!(link.id && this.projectManager?.loadedModels.has(link.id));

                const row = document.createElement('div');
                row.className = `load-links-item${isAlreadyLoaded ? ' is-already-loaded' : ''}`;

                const mainDiv = document.createElement('div');
                mainDiv.className = 'load-links-item-main';

                const checkbox = document.createElement('input');
                checkbox.type = 'checkbox';
                checkbox.className = 'load-links-checkbox';
                checkbox.dataset.linkId = link.id;
                checkbox.checked = true;
                if (isAlreadyLoaded) {
                    checkbox.disabled = true;
                }

                const iconDiv = document.createElement('div');
                iconDiv.className = 'load-links-item-icon';
                iconDiv.innerHTML = createLinkSvg(14);

                const infoDiv = document.createElement('div');
                infoDiv.className = 'load-links-item-info';

                const nameSpan = document.createElement('span');
                nameSpan.className = 'load-links-item-name';
                nameSpan.textContent = link.name;
                nameSpan.title = link.name;

                const statusSpan = document.createElement('span');
                statusSpan.className = 'load-links-item-status';
                statusSpan.textContent = isAlreadyLoaded ? 'Already loaded in 3D scene' : 'Ready to load';

                infoDiv.appendChild(nameSpan);
                infoDiv.appendChild(statusSpan);

                mainDiv.appendChild(checkbox);
                mainDiv.appendChild(iconDiv);
                mainDiv.appendChild(infoDiv);

                const metaWrap = document.createElement('div');
                metaWrap.className = 'load-links-meta-wrap';

                if (isAlreadyLoaded) {
                    const loadedTag = document.createElement('span');
                    loadedTag.className = 'load-links-item-loaded-tag';
                    loadedTag.textContent = 'Loaded';
                    metaWrap.appendChild(loadedTag);
                }

                const formatSpan = document.createElement('span');
                formatSpan.className = 'load-links-item-badge';
                formatSpan.textContent = getModelFormatLabel(link.format || link.name);
                metaWrap.appendChild(formatSpan);

                row.appendChild(mainDiv);
                row.appendChild(metaWrap);

                row.addEventListener('click', (e) => {
                    if (isAlreadyLoaded) return;
                    if (e.target !== checkbox) {
                        checkbox.checked = !checkbox.checked;
                    }
                });

                listEl.appendChild(row);
            });
        }

        const cleanup = () => {
            btnConfirm?.removeEventListener('click', handleConfirm);
            btnSkip?.removeEventListener('click', handleSkip);
            btnToggleAll?.removeEventListener('click', handleToggleAll);
            this.unbindPromptBackdrop?.();
            this.unbindPromptBackdrop = null;
        };

        const closeModal = () => {
            modalPrompt.classList.add('hidden');
            cleanup();
            eventBus.emit('UI_MODAL_CLOSED');
        };

        const handleConfirm = () => {
            const checkboxes = listEl?.querySelectorAll<HTMLInputElement>('.load-links-checkbox:not(:disabled)') || [];
            const checkedIds = new Set<string>();
            checkboxes.forEach(cb => {
                if (cb.checked && cb.dataset.linkId) {
                    checkedIds.add(cb.dataset.linkId);
                }
            });

            const selected = links.filter(l => checkedIds.has(l.id) && !this.projectManager?.loadedModels.has(l.id));
            closeModal();

            if (selected.length > 0) {
                onConfirm(selected);
            } else {
                showToast('No additional linked models selected.', 'info');
            }
        };

        const handleSkip = () => {
            closeModal();
            showToast('Skipped loading linked models.', 'info');
        };

        const handleToggleAll = () => {
            const checkboxes = listEl?.querySelectorAll<HTMLInputElement>('.load-links-checkbox:not(:disabled)') || [];
            const anyUnchecked = Array.from(checkboxes).some(cb => !cb.checked);
            checkboxes.forEach(cb => {
                cb.checked = anyUnchecked;
            });
            if (btnToggleAll) {
                btnToggleAll.textContent = anyUnchecked ? 'Deselect All' : 'Select All';
            }
        };

        btnConfirm?.addEventListener('click', handleConfirm);
        btnSkip?.addEventListener('click', handleSkip);
        btnToggleAll?.addEventListener('click', handleToggleAll);
        this.unbindPromptBackdrop = bindModalBackdrop(modalPrompt, handleSkip, [btnCloseCorner, btnSkip]);

        modalPrompt.classList.remove('hidden');
    }

    public renderActiveLinkedModelsPanel(): void {
        const container = document.getElementById('active-linked-models-list');
        const countEl = document.getElementById('active-links-header-count');
        if (!container || !this.projectManager) return;

        const currentProj = this.projectManager.currentProject;
        const currentProjId = currentProj?.id || this.projectManager.currentProjectId;

        const modelsMap = new Map<string, { id: string; name: string; format?: string; isLoaded: boolean }>();

        // 1. Links from current project record
        if (currentProj?.linked_models && Array.isArray(currentProj.linked_models)) {
            currentProj.linked_models.forEach(link => {
                if (link.id) {
                    modelsMap.set(link.id, {
                        id: link.id,
                        name: link.name || 'Linked Model',
                        format: link.format,
                        isLoaded: this.projectManager!.loadedModels.has(link.id)
                    });
                }
            });
        }

        // 2. Links from local storage
        if (currentProjId) {
            const stored = getStoredLinkedModels(currentProjId);
            stored.forEach(link => {
                if (link.id && !modelsMap.has(link.id)) {
                    modelsMap.set(link.id, {
                        id: link.id,
                        name: link.name || 'Linked Model',
                        format: link.format,
                        isLoaded: this.projectManager!.loadedModels.has(link.id)
                    });
                }
            });
        }

        // 3. Models currently in 3D scene that are secondary
        for (const [id, model] of this.projectManager.loadedModels.entries()) {
            if (id !== currentProjId && !modelsMap.has(id)) {
                modelsMap.set(id, {
                    id,
                    name: model.name || 'Overlay Model',
                    format: (model as any).userData?.format,
                    isLoaded: true
                });
            }
        }

        const list = Array.from(modelsMap.values());
        if (countEl) {
            countEl.textContent = `${list.length} Linked`;
        }

        container.innerHTML = '';
        if (list.length === 0) {
            const emptyWrap = document.createElement('div');
            emptyWrap.className = 'no-linked-models-empty';
            emptyWrap.innerHTML = `
                ${createLinkSvg(28)}
                <p>No models linked yet.<br>Choose a saved project from the left to link it here.</p>
            `;
            container.appendChild(emptyWrap);
            return;
        }

        list.forEach(item => {
            const card = document.createElement('div');
            card.className = 'active-link-card';

            const fmt = (item.format || '').toLowerCase().replace('.', '') || detectModelFormat(item.name) || '';
            let iconHTML = createLinkSvg(16);
            if (fmt === 'skp') {
                iconHTML = '<img src="/assets/SketchUp-Logo - Copy.png" alt="SketchUp" />';
            } else if (fmt === '3dm') {
                iconHTML = '<img src="/assets/rhinoceros-3d-logo-png_seeklogo-282934 - Copy.png" alt="Rhino" />';
            } else if (fmt === 'ifc') {
                iconHTML = '<img src="/assets/IFC4x3-logo1.1-wide.png" alt="IFC" />';
            } else if (fmt === 'rvt') {
                iconHTML = '<img src="/assets/revit.svg" alt="Revit" />';
            }

            const mainDiv = document.createElement('div');
            mainDiv.className = 'active-link-main';

            const iconDiv = document.createElement('div');
            iconDiv.className = 'active-link-icon';
            iconDiv.innerHTML = iconHTML;

            const infoDiv = document.createElement('div');
            infoDiv.className = 'active-link-info';

            const nameEl = document.createElement('span');
            nameEl.className = 'active-link-name';
            nameEl.textContent = item.name;
            nameEl.title = item.name;

            const statusRow = document.createElement('div');
            statusRow.className = 'active-link-status-row';

            if (item.isLoaded) {
                const loadedTag = document.createElement('span');
                loadedTag.className = 'load-links-item-loaded-tag';
                loadedTag.textContent = 'Active in 3D';
                statusRow.appendChild(loadedTag);
            } else {
                const savedTag = document.createElement('span');
                savedTag.className = 'project-badge-shared';
                savedTag.textContent = 'Saved Link';
                statusRow.appendChild(savedTag);
            }

            if (fmt) {
                const fmtTag = document.createElement('span');
                fmtTag.className = 'load-links-item-badge';
                fmtTag.textContent = fmt.toUpperCase();
                statusRow.appendChild(fmtTag);
            }

            infoDiv.appendChild(nameEl);
            infoDiv.appendChild(statusRow);

            mainDiv.appendChild(iconDiv);
            mainDiv.appendChild(infoDiv);

            const actionsDiv = document.createElement('div');
            actionsDiv.className = 'active-link-actions';

            const unlinkBtn = document.createElement('button');
            unlinkBtn.className = 'btn-unlink-model';
            unlinkBtn.title = 'Permanently unlink model';
            unlinkBtn.setAttribute('aria-label', 'Permanently unlink model');
            unlinkBtn.innerHTML = `
                ${createTrashSvg(13)}
                <span>Unlink</span>
            `;

            unlinkBtn.onclick = async (e) => {
                e.stopPropagation();
                const confirmed = await showConfirmModal({
                    title: 'Permanently Unlink Model',
                    subtitle: item.name,
                    message: `Are you sure you want to permanently unlink "${item.name}"? This removes the link from this project and unloads it from the 3D scene.`,
                    confirmText: 'Unlink Model',
                    cancelText: 'Cancel',
                    isDestructive: true
                });

                if (!confirmed) return;

                eventBus.emit('PROJECT_REMOVE_LINK', { modelId: item.id });
                setTimeout(() => {
                    const loadedIds = Array.from(this.projectManager!.loadedModels.keys());
                    this.linkUI?.refreshProjectsList(loadedIds);
                    this.renderActiveLinkedModelsPanel();
                }, 50);
            };

            actionsDiv.appendChild(unlinkBtn);
            card.appendChild(mainDiv);
            card.appendChild(actionsDiv);

            container.appendChild(card);
        });
    }

    public async streamLinkedModelsBackground(links: LinkedModelReference[]): Promise<void> {
        if (!this.projectManager) return;
        const pendingLinks = links.filter(l => l.id && !this.projectManager!.loadedModels.has(l.id));
        if (pendingLinks.length === 0) return;

        console.info(`[ModelLinkingController] Streaming ${pendingLinks.length} linked models in background...`);
        linkedModelStreamer.show(pendingLinks.length);

        let completedCount = 0;
        for (let i = 0; i < pendingLinks.length; i++) {
            const link = pendingLinks[i];
            try {
                let targetUrl = link.url || (link as any).file_url || '';
                let targetName = link.name;
                let targetFormat = link.format;

                if (!targetUrl && supabase && isValidUuid(link.id)) {
                    try {
                        const { data: linkedProj } = await supabase
                            .from('projects')
                            .select('file_url, name, format')
                            .eq('id', link.id)
                            .maybeSingle();
                        if (linkedProj?.file_url) {
                            targetUrl = linkedProj.file_url;
                            targetName = targetName || linkedProj.name;
                            targetFormat = targetFormat || linkedProj.format;
                        }
                    } catch (_) { }
                }

                if (!targetUrl) {
                    console.warn(`[ModelLinkingController] Skipping link ${link.name}: Missing file URL.`);
                    continue;
                }

                linkedModelStreamer.updateProgress(targetName, i + 1, pendingLinks.length, 10, 'Connecting…');
                const linkHeaders = await resolveCloudHeaders(targetUrl);

                await this.projectManager.loadProject({
                    id: link.id,
                    name: targetName,
                    file_url: targetUrl,
                    format: targetFormat,
                    created_at: link.created_at || new Date().toISOString()
                }, {
                    incremental: true,
                    headers: linkHeaders
                }, (msg: string, pct: number) => {
                    linkedModelStreamer.updateProgress(targetName, i + 1, pendingLinks.length, pct, msg);
                });

                if (link.position || link.rotation || link.rotationZ !== undefined || link.scale) {
                    const loadedObj = this.projectManager.loadedModels.get(link.id);
                    if (loadedObj) {
                        if (link.position) {
                            loadedObj.position.set(link.position.x, link.position.y, link.position.z);
                        }
                        if (link.rotation) {
                            loadedObj.rotation.set(link.rotation.x, link.rotation.y, link.rotation.z, 'XYZ');
                        } else if (link.rotationZ !== undefined) {
                            loadedObj.rotation.z = link.rotationZ;
                        }
                        if (link.scale) {
                            loadedObj.scale.set(link.scale.x, link.scale.y, link.scale.z);
                        }
                        loadedObj.updateMatrixWorld(true);
                    }
                }

                this.projectManager.invalidateCombinedBounds();
                eventBus.emit('HIERARCHY_READY', { model: this.projectManager.loadedModels.get(link.id) });
                completedCount++;
            } catch (linkErr: any) {
                console.warn(`[ModelLinkingController] Failed to stream linked model (${link.name}):`, linkErr);
                const isAccessDenied = isAccessDeniedError(linkErr);
                if (isAccessDenied) {
                    showRequestAccessModal(link);
                    linkedModelStreamer.showError(link.name, 'Access required');
                } else if (isParentCloudFileDeleted(linkErr)) {
                    const currentProj = this.projectManager?.currentProject;
                    const currentUser = await getCurrentUser();
                    const isOwner = !!(currentUser && currentProj && currentUser.id === currentProj.user_id);

                    if (isOwner) {
                        console.warn(`[ModelLinkingController] Linked model "${link.name}" was deleted from cloud storage. Auto-unlinking...`);
                        try {
                            if (currentProj?.id) {
                                await removeProjectLink(currentProj.id, link.id || link.url);
                                if (currentProj.linked_models) {
                                    currentProj.linked_models = currentProj.linked_models.filter((m: LinkedModelReference) => m.id !== link.id && m.url !== link.url);
                                }
                            }
                            await purgeModelCache([link.id, link.url, link.name].filter(Boolean));
                            if (link.id && isValidUuid(link.id)) {
                                await purgeDeletedProject(link.id, link.url, link.name);
                            }
                            eventBus.emit('PROJECT_REMOVE_LINK', { modelId: link.id });
                        } catch (_) { }
                        linkedModelStreamer.showError(link.name, 'File deleted from cloud drive');
                    } else {
                        // Non-owners may receive 404/not-found from cloud storage due to missing access; prompt to request access instead of auto-unlinking!
                        showRequestAccessModal(link);
                        linkedModelStreamer.showError(link.name, 'Access required');
                    }
                } else {
                    linkedModelStreamer.showError(link.name, linkErr?.message || 'Download failed');
                }
            }
        }

        if (completedCount > 0) {
            linkedModelStreamer.showComplete(completedCount);
        }
    }

    private syncProjectBrowserUrl(): void {
        const currentProj = this.projectManager?.currentProject;
        if (!currentProj) {
            if (window.location.search.includes('project=')) {
                window.history.replaceState({}, document.title, window.location.pathname);
            }
            return;
        }

        const params = new URLSearchParams(window.location.search);
        params.set('project', currentProj.id);
        params.delete('linked');

        const newUrl = `${window.location.pathname}?${params.toString()}`;
        window.history.replaceState({}, document.title, newUrl);
    }

    private bindModalElements(): void {
        const modalLink = document.getElementById('modal-link-project');
        const btnLinkProjectOpen = document.getElementById('btn-link-project');
        btnLinkProjectOpen?.addEventListener('click', () => this.openModal());

        const closeBtn = document.getElementById('btn-close-link-modal');
        const cornerBtn = document.getElementById('btn-close-link-modal-corner');
        const activeCloseBtn = document.getElementById('btn-close-active-links');

        [closeBtn, cornerBtn, activeCloseBtn].forEach(b => {
            b?.addEventListener('click', () => this.closeModal());
        });

        if (modalLink) {
            bindModalBackdrop(modalLink, () => this.closeModal(), [closeBtn, cornerBtn, activeCloseBtn]);
        }

        document.getElementById('btn-link-modal-add-new')?.addEventListener('click', async () => {
            this.closeModal();

            const confirmed = await showConfirmModal({
                title: 'Add New Cloud Model',
                subtitle: 'Home Screen Redirection',
                message: 'You will be redirected to the home screen to add the cloud project first to link in here.',
                confirmText: 'OK',
                cancelText: 'Cancel',
                isDestructive: false
            });

            if (confirmed) {
                eventBus.emit('UI_NAVIGATE_HOME');
            }
        });
    }

    private initEventListeners(): void {
        eventBus.on('UI_PROMPT_PROJECT_LINK', () => this.openModal());

        eventBus.on('UI_CONFIRM_UNSAVED_LINKS', ({ onProceed }) => {
            this.confirmExitIfUnsavedLinks(onProceed);
        });

        eventBus.on('PROJECT_LOADED', (data: any) => {
            if (!data?.incremental) {
                this.sessionUnsavedLinks.clear();
            }
        });

        eventBus.on('UI_NAVIGATE_HOME', async () => {
            const currentProj = this.projectManager?.currentProject;
            if (currentProj && this.sessionUnsavedLinks.size > 0) {
                if (!currentProj.linked_models) {
                    currentProj.linked_models = [];
                }
                this.sessionUnsavedLinks.forEach(link => {
                    const existingIdx = currentProj.linked_models!.findIndex(m => m.id === link.id);
                    if (existingIdx >= 0) {
                        currentProj.linked_models![existingIdx] = link;
                    } else {
                        currentProj.linked_models!.push(link);
                    }
                });
                try {
                    this.isCloudSaved = await updateProjectLinks(currentProj.id, currentProj.linked_models);
                } catch (err) {
                    console.warn('[ModelLinkingController] Failed to save session links on home navigation:', err);
                }
                this.sessionUnsavedLinks.clear();
            }
        });

        eventBus.on('PROJECT_REMOVE_LINK', async ({ modelId }: { modelId: string }) => {
            if (!this.projectManager) return;
            try {
                this.projectManager.unloadModel(modelId);
                eventBus.emit('PROJECT_REMOVED', modelId);

                if (this.sessionUnsavedLinks.has(modelId)) {
                    this.sessionUnsavedLinks.delete(modelId);
                }

                const currentProj = this.projectManager.currentProject;
                if (currentProj?.id) {
                    await removeProjectLink(currentProj.id, modelId);
                    if (currentProj.linked_models) {
                        currentProj.linked_models = currentProj.linked_models.filter((m: LinkedModelReference) => m.id !== modelId);
                    }
                }

                this.syncProjectBrowserUrl();
                this.renderActiveLinkedModelsPanel();

                showToast('Model permanently unlinked.', 'info');
            } catch (err: any) {
                console.error('[ModelLinkingController] Failed to remove project link:', err);
                showToast('Failed to unlink model.', 'error');
            }
        });

        eventBus.on('MODEL_TRANSFORM_CHANGED', ({ model, position, rotationZ, rotation }: any) => {
            if (!this.projectManager) return;
            let targetModelId: string | null = null;
            for (const [key, val] of this.projectManager.loadedModels.entries()) {
                if (val === model) {
                    targetModelId = key;
                    break;
                }
            }
            if (!targetModelId) return;

            const pendingLink = this.sessionUnsavedLinks.get(targetModelId);
            if (pendingLink) {
                pendingLink.position = position;
                pendingLink.rotationZ = rotationZ;
                if (rotation) pendingLink.rotation = rotation;
            }

            const currentProj = this.projectManager.currentProject;
            if (currentProj?.linked_models) {
                const targetLink = currentProj.linked_models.find(m => m.id === targetModelId);
                if (targetLink) {
                    targetLink.position = position;
                    targetLink.rotationZ = rotationZ;
                    if (rotation) targetLink.rotation = rotation;
                }
            }
        });

        eventBus.on('MODEL_ALIGNMENT_CONFIRMED', async ({ modelId, position, rotationZ, rotation, scale }: {
            modelId: string;
            position: { x: number; y: number; z: number };
            rotationZ: number;
            rotation?: { x: number; y: number; z: number };
            scale?: { x: number; y: number; z: number };
        }) => {
            const pendingLink = this.sessionUnsavedLinks.get(modelId);
            if (pendingLink) {
                pendingLink.position = position;
                pendingLink.rotationZ = rotationZ;
                if (rotation) pendingLink.rotation = rotation;
                if (scale) pendingLink.scale = scale;
            }

            const currentProj = this.projectManager?.currentProject;
            if (!currentProj) return;

            if (!currentProj.linked_models) {
                currentProj.linked_models = [];
            }

            let targetLink = currentProj.linked_models.find(m => m.id === modelId);
            if (!targetLink && pendingLink) {
                currentProj.linked_models.push(pendingLink);
                targetLink = pendingLink;
            }

            if (targetLink) {
                targetLink.position = position;
                targetLink.rotationZ = rotationZ;
                if (rotation) targetLink.rotation = rotation;
                if (scale) targetLink.scale = scale;

            }

            try {
                this.isCloudSaved = await updateProjectLinks(currentProj.id, currentProj.linked_models);
                this.sessionUnsavedLinks.delete(modelId);
                if (this.isCloudSaved) {
                    showToast('Model alignment saved to cloud.', 'success');
                } else {
                    showToast('Model alignment saved locally only (cloud save did not persist).', 'warning');
                }
            } catch (err) {
                console.warn('[ModelLinkingController] Failed to save alignment to project:', err);
            }
        });
    }

    private initBrowserGuards(): void {
        window.addEventListener('beforeunload', (e) => {
            if (this.sessionUnsavedLinks.size > 0) {
                e.preventDefault();
                e.returnValue = '';
            }
        });
    }
}

export const modelLinkingController = new ModelLinkingController();

export function hasUnsavedLinks(): boolean {
    return modelLinkingController.hasUnsavedLinks();
}

export function confirmExitIfUnsavedLinks(onProceed: () => void | Promise<void>): void {
    modelLinkingController.confirmExitIfUnsavedLinks(onProceed);
}

export function promptLoadLinkedModels(
    links: LinkedModelReference[],
    onConfirm: (selected: LinkedModelReference[]) => void
): void {
    modelLinkingController.promptLoadLinkedModels(links, onConfirm);
}

/**
 * Manages the floating, non-blocking linked model streamer pill.
 * Allows users to orbit and inspect the parent 3D model while secondary models load in background.
 */
export class LinkedModelStreamer {
    private overlay: HTMLElement | null = null;
    private spinner: HTMLElement | null = null;
    private checkIcon: HTMLElement | null = null;
    private titleEl: HTMLElement | null = null;
    private countEl: HTMLElement | null = null;
    private nameEl: HTMLElement | null = null;
    private pctEl: HTMLElement | null = null;
    private barEl: HTMLElement | null = null;
    private msgEl: HTMLElement | null = null;
    private hideTimeout: ReturnType<typeof setTimeout> | null = null;

    constructor() {
        this.ensureMounted();
        eventBus.on('UI_NAVIGATE_HOME', () => this.hide());
        eventBus.on('PROJECT_UNLOADED', () => this.hide());
    }

    private ensureMounted(): void {
        let el = document.getElementById('linked-model-streamer-overlay');
        if (!el) {
            const container = document.createElement('div');
            container.innerHTML = linkedModelStreamerHtml;
            const firstChild = container.firstElementChild as HTMLElement;
            if (firstChild) {
                document.body.appendChild(firstChild);
                el = firstChild;
            }
        }

        if (el) {
            this.overlay = el;
            this.spinner = el.querySelector('#linked-streamer-spinner');
            this.checkIcon = el.querySelector('#linked-streamer-check');
            this.titleEl = el.querySelector('#linked-streamer-title');
            this.countEl = el.querySelector('#linked-streamer-count');
            this.nameEl = el.querySelector('#linked-streamer-name');
            this.pctEl = el.querySelector('#linked-streamer-pct');
            this.barEl = el.querySelector('#linked-streamer-bar');
            this.msgEl = el.querySelector('#linked-streamer-msg');

            const btnClose = el.querySelector('#btn-close-linked-streamer');
            if (btnClose) {
                btnClose.addEventListener('click', (e) => {
                    e.stopPropagation();
                    this.hide();
                });
            }
        }
    }

    public show(total: number): void {
        this.ensureMounted();
        if (this.hideTimeout) {
            clearTimeout(this.hideTimeout);
            this.hideTimeout = null;
        }

        if (this.spinner) this.spinner.classList.remove('hidden');
        if (this.checkIcon) this.checkIcon.classList.add('hidden');
        if (this.titleEl) this.titleEl.textContent = 'Streaming Linked Models';
        if (this.countEl) this.countEl.textContent = `1 of ${total}`;
        if (this.barEl) this.barEl.style.width = '0%';
        if (this.pctEl) this.pctEl.textContent = '0%';
        if (this.msgEl) this.msgEl.textContent = 'Preparing model…';

        this.overlay?.classList.remove('hidden', 'fade-out');
    }

    public updateProgress(modelName: string, index: number, total: number, pct: number, msg?: string): void {
        this.ensureMounted();
        if (this.hideTimeout) {
            clearTimeout(this.hideTimeout);
            this.hideTimeout = null;
        }

        const clamped = Math.min(100, Math.max(0, Math.round(pct)));

        if (this.spinner) this.spinner.classList.remove('hidden');
        if (this.checkIcon) this.checkIcon.classList.add('hidden');
        if (this.titleEl) this.titleEl.textContent = 'Streaming Linked Models';
        if (this.countEl) this.countEl.textContent = `${index} of ${total}`;
        if (this.nameEl) {
            this.nameEl.textContent = modelName;
            this.nameEl.title = modelName;
        }
        if (this.pctEl) this.pctEl.textContent = `${clamped}%`;
        if (this.barEl) this.barEl.style.width = `${clamped}%`;
        if (this.msgEl && msg) this.msgEl.textContent = msg;

        this.overlay?.classList.remove('hidden', 'fade-out');
    }

    public showComplete(total: number): void {
        this.ensureMounted();
        if (this.spinner) this.spinner.classList.add('hidden');
        if (this.checkIcon) this.checkIcon.classList.remove('hidden');
        if (this.titleEl) this.titleEl.textContent = 'Linked Models Ready';
        if (this.countEl) this.countEl.textContent = `${total} of ${total}`;
        if (this.nameEl) this.nameEl.textContent = 'All secondary models loaded';
        if (this.pctEl) this.pctEl.textContent = '100%';
        if (this.barEl) this.barEl.style.width = '100%';
        if (this.msgEl) this.msgEl.textContent = 'Federated view complete.';

        if (this.hideTimeout) clearTimeout(this.hideTimeout);
        this.hideTimeout = setTimeout(() => {
            this.overlay?.classList.add('fade-out');
            setTimeout(() => {
                this.overlay?.classList.add('hidden');
                this.overlay?.classList.remove('fade-out');
            }, 300);
        }, 2200);
    }

    public showError(modelName: string, errorMsg?: string): void {
        this.ensureMounted();
        if (this.msgEl) {
            this.msgEl.textContent = errorMsg || `Could not load ${modelName}`;
        }
        if (this.hideTimeout) clearTimeout(this.hideTimeout);
        this.hideTimeout = setTimeout(() => {
            this.hide();
        }, 3500);
    }

    public hide(): void {
        if (this.hideTimeout) {
            clearTimeout(this.hideTimeout);
            this.hideTimeout = null;
        }
        this.overlay?.classList.add('hidden');
        this.overlay?.classList.remove('fade-out');
    }
}

export const linkedModelStreamer = new LinkedModelStreamer();

export function isAccessDeniedError(err: any): boolean {
    if (!err) return false;
    if (typeof err.status === 'number' && (err.status === 401 || err.status === 403)) {
        return true;
    }
    const msg = (err.message || String(err)).toLowerCase();
    return (
        msg.includes('403') ||
        msg.includes('401') ||
        msg.includes('forbidden') ||
        msg.includes('unauthorized') ||
        msg.includes('access denied') ||
        msg.includes('access_denied') ||
        msg.includes('permission denied') ||
        msg.includes('permission_denied') ||
        msg.includes('insufficientpermissions') ||
        msg.includes('insufficientfilepermissions') ||
        msg.includes('need access') ||
        msg.includes('request access') ||
        msg.includes('not authorized')
    );
}

export function showRequestAccessModal(link: LinkedModelReference): void {
    let overlay = document.getElementById('modal-request-access-overlay');
    if (!overlay) {
        const temp = document.createElement('div');
        temp.innerHTML = requestAccessModalHtml.trim();
        overlay = temp.firstElementChild as HTMLElement;
        if (overlay) {
            document.body.appendChild(overlay);
        }
    }
    if (!overlay) return;

    const subtitleEl = overlay.querySelector('#request-access-modal-subtitle');
    const messageEl = overlay.querySelector('#request-access-message');
    const btnClose = overlay.querySelector('#btn-close-request-access');
    const btnDismiss = overlay.querySelector('#btn-dismiss-request-access');
    const btnOpen = overlay.querySelector('#btn-open-request-access') as HTMLButtonElement | null;

    if (subtitleEl) {
        subtitleEl.textContent = link.name || 'Linked Model';
    }
    if (messageEl) {
        messageEl.textContent = `You do not have permission to view the linked model "${link.name}".`;
    }

    const close = () => {
        unbind();
        overlay?.classList.add('hidden');
    };

    const unbind = bindModalBackdrop(overlay, close, [btnClose as HTMLElement, btnDismiss as HTMLElement]);

    if (btnOpen) {
        btnOpen.onclick = async () => {
            btnOpen.disabled = true;
            btnOpen.textContent = 'Sending…';

            try {
                const currentUser = await getCurrentUser();
                if (!currentUser) {
                    showToast('Please sign in to request access.', 'warning');
                    close();
                    return;
                }

                const currentProj = modelLinkingController.getProjectManager()?.currentProject;
                let ownerId = currentProj?.user_id;

                if (!ownerId && supabase && isValidUuid(link.id)) {
                    try {
                        const { data } = await supabase
                            .from('projects')
                            .select('user_id')
                            .eq('id', link.id)
                            .maybeSingle();
                        if (data?.user_id) ownerId = data.user_id;
                    } catch (_) {}
                }

                if (!ownerId) {
                    showToast('Could not resolve project owner for this model.', 'error');
                    close();
                    return;
                }

                const payload = {
                    project_id: currentProj?.id || (isValidUuid(link.id) ? link.id : null),
                    linked_model_id: link.id,
                    model_name: link.name || 'Linked Model',
                    model_url: link.url || (link as any).file_url || null,
                    requester_id: currentUser.id,
                    requester_email: currentUser.email,
                    requester_name: currentUser.full_name,
                    owner_id: ownerId,
                    status: 'pending'
                };

                const { error } = await supabase
                    .from('model_access_requests')
                    .insert([payload]);

                if (error) {
                    console.error('[ModelLinkingController] Failed to insert access request:', error);
                    showToast('Failed to send access request. Please try again.', 'error');
                } else {
                    showToast(`Access request sent to the owner for "${link.name}".`, 'success');
                }
            } catch (err: any) {
                console.error('[ModelLinkingController] Error sending access request:', err);
                showToast(err.message || 'Error sending request.', 'error');
            } finally {
                btnOpen.disabled = false;
                btnOpen.textContent = 'Send Request';
                close();
            }
        };
    }

    overlay.classList.remove('hidden');
}

