import { ProjectManager } from '../../core/ProjectManager';
import { eventBus } from '../../shared/EventBus';
import { showLoading, hideLoading, updateLoadingManual, bindModalBackdrop, showToast, showConfirmModal } from '../../shared/DOMUtils';
import type { Project } from '../../shared/Types';
import { saveProject, getProjectsCache, getRemoteFileModifiedTime } from '../../core/ProjectService';
import { supabase } from '../../core/Supabase';
import {
    extractGoogleDriveFileId,
    extractEgnyteFileId,
    extractZohoFileId,
    getCloudProviderName
} from '../../shared/CloudUrlResolver';

import emptyStateHtml from './empty-state.html?raw';
import zohoPickerModalHtml from './zoho/zoho-picker-modal.html?raw';
import cloudPrivacyModalHtml from './cloud-privacy-modal.html?raw';
import googleAccountModalHtml from './google/google-account-modal.html?raw';
import egnytePickerModalHtml from './egnyte/egnyte-picker-modal.html?raw';
import sharepointPickerModalHtml from './sharepoint/sharepoint-picker-modal.html?raw';
import dropboxPickerModalHtml from './dropbox/dropbox-picker-modal.html?raw';
import boxPickerModalHtml from './box/box-picker-modal.html?raw';
import { isSupportedModelFile, isExplicitlyUnsupportedFile, stripModelExtension, extractFileExtension } from '../../shared/Utilities';
import { getAnalyticsConsent, setAnalyticsConsent, track } from '../../shared/Analytics';
import { CONFIG } from '../../shared/Config';
import { getZohoRegion } from '../../shared/cloud-auth/ZohoAuthStorage';

/**
 * Ensures the Empty State modal and related dialogs are mounted in the DOM.
 */
export function mountEmptyState(parent: HTMLElement = document.getElementById('app') || document.body): void {
    if (document.getElementById('modal-empty-state')) return;

    // Temporary container to parse the template
    const temp = document.createElement('div');
    temp.innerHTML = emptyStateHtml;

    // 1. Mount the Empty State modal container with the 3 feature boxes
    const modal = document.createElement('div');
    modal.id = 'modal-empty-state';
    const hasProjectParam = new URLSearchParams(window.location.search).has('project');
    const hasSession = !!localStorage.getItem('rhinocloudsync-auth-session');
    modal.className = (hasSession && !hasProjectParam) ? 'center-modal' : 'center-modal hidden';

    const boxes = temp.querySelectorAll('.empty-state-box');
    boxes.forEach(box => modal.appendChild(box));
    parent.appendChild(modal);

    // 2. Mount overlay dialogs directly to the parent so they are never trapped
    // inside the transformed or hidden center-modal
    const overlays = temp.querySelectorAll('.overlay');
    overlays.forEach(overlay => parent.appendChild(overlay));

    // Helper to mount modular HTML overlays
    const mountModularOverlay = (template: string) => {
        const wrap = document.createElement('div');
        wrap.innerHTML = template;
        while (wrap.firstElementChild) {
            parent.appendChild(wrap.firstElementChild);
        }
    };

    // 3. Mount modular Zoho WorkDrive modal
    if (!document.getElementById('modal-zoho-picker')) {
        mountModularOverlay(zohoPickerModalHtml);
    }

    // 4. Mount modular Cloud Privacy modal
    if (!document.getElementById('modal-cloud-privacy')) {
        mountModularOverlay(cloudPrivacyModalHtml);
    }

    // 5. Mount modular Google Drive Account modals
    if (!document.getElementById('modal-gdrive-connect')) {
        mountModularOverlay(googleAccountModalHtml);
    }

    // 6. Mount modular Egnyte picker modal
    if (!document.getElementById('modal-egnyte-picker')) {
        mountModularOverlay(egnytePickerModalHtml);
    }

    // 7. Mount modular SharePoint & OneDrive picker modal
    if (!document.getElementById('modal-sharepoint-picker')) {
        mountModularOverlay(sharepointPickerModalHtml);
    }

    // 8. Mount modular Dropbox picker modal
    if (!document.getElementById('modal-dropbox-picker')) {
        mountModularOverlay(dropboxPickerModalHtml);
    }

    // 9. Mount modular Box picker modal
    if (!document.getElementById('modal-box-picker')) {
        mountModularOverlay(boxPickerModalHtml);
    }
}

/**
 * LandingManager
 * Handles the logic for the empty state / landing screen.
 * Coordinates URL loading and project bootstrapping.
 */
export class LandingManager {
    private projectManager: ProjectManager;

    // UI Elements
    private modalEmpty: HTMLElement;
    private btnLoadUrl: HTMLElement;
    private btnSubmitUrl: HTMLElement;
    private btnCancelUrl: HTMLElement;
    private urlContainer: HTMLElement;
    private urlField: HTMLInputElement;
    private nameField: HTMLInputElement;
    private fileInput: HTMLInputElement;

    constructor(projectManager: ProjectManager) {
        mountEmptyState();
        this.projectManager = projectManager;
        this.modalEmpty = document.getElementById('modal-empty-state')!;
        this.btnLoadUrl = document.getElementById('btn-load-url')!;
        this.btnSubmitUrl = document.getElementById('btn-submit-url')!;
        this.btnCancelUrl = document.getElementById('btn-cancel-url')!;
        this.urlContainer = document.getElementById('url-input-container')!;
        this.urlField = document.getElementById('input-url-field') as HTMLInputElement;
        this.nameField = document.getElementById('input-project-name') as HTMLInputElement;
        this.fileInput = document.getElementById('file-input-center') as HTMLInputElement;

        // Measure the real header height and write it as a CSS custom property
        // so .center-modal top: calc(var(--header-h) + gap) is always accurate.
        // Defer to next frame so the browser has completed layout.
        requestAnimationFrame(() => this._syncHeaderHeight());
        window.addEventListener('resize', () => this._syncHeaderHeight());
        window.addEventListener('orientationchange', () => setTimeout(() => this._syncHeaderHeight(), 150));

        this.initListeners();
    }

    /** Reads the actual header element height and updates --header-h on :root. */
    private _syncHeaderHeight(): void {
        const header = document.querySelector('.top-header') as HTMLElement | null;
        if (!header) return;
        const h = Math.round(header.getBoundingClientRect().height);
        document.documentElement.style.setProperty('--header-h', `${h}px`);
    }

    private initListeners() {
        // Google Drive In-App Picker
        const btnPickGdrive = document.getElementById('btn-pick-gdrive');
        if (btnPickGdrive) {
            btnPickGdrive.onclick = async (e: MouseEvent) => {
                console.info('[LandingManager] Google Drive button clicked.');
                try {
                    const { openGoogleDrivePicker, showGoogleDriveAccountModal } = await import('./google/GoogleDrivePicker');

                    const onFilePicked = async ({ id, name, token }: { id: string; name: string; token: string }) => {
                        console.info('[LandingManager] onFilePicked:', { id, name, hasToken: !!token });
                        if (!isSupportedModelFile(name)) {
                            showToast(`Unsupported file format: "${name}". Prevue supports .3dm, .skp, .ifc, .rvt, .dxf, .dwg, .pdf, .igz, and .blend files only.`, 'error');
                            return;
                        }

                        // 1. Ensure Google Drive file permission is set to "anyone with the link can view" (read-only)
                        try {
                            const { grantGoogleDriveLinkPermission } = await import('../../shared/cloud-auth/GoogleDriveSync');
                            console.info('[LandingManager] Updating Google Drive file link permission to reader...');
                            await grantGoogleDriveLinkPermission(id, 'reader');
                        } catch (permErr) {
                            console.warn('[LandingManager] Could not update Google Drive link permission:', permErr);
                        }

                        const proxyBase = CONFIG.PROXY_BASE || 'https://rhino-viewer-proxy.prevueapp.workers.dev';
                        // Token travels only in the Authorization header (never in the URL, to keep it out of logs/history).
                        const directUrl = `${proxyBase}/gdrive?id=${id}&filename=${encodeURIComponent(name)}`;
                        const headers = token ? { Authorization: `Bearer ${token}` } : undefined;
                        console.info('[LandingManager] Submitting Google Drive model via proxy:', directUrl);

                        this.urlField.value = `https://drive.google.com/file/d/${id}/view`;
                        this.nameField.value = name; // <--- KEEP FULL NAME WITH EXTENSION (e.g. "model.skp")

                        await this.handleUrlSubmit({ overrideFetchUrl: directUrl, headers });
                    };

                    // If Alt key or right click or if shift is pressed, show account manager
                    if (e.altKey || e.shiftKey) {
                        showGoogleDriveAccountModal(onFilePicked);
                        return;
                    }

                    // Otherwise open picker directly without forcing sign-in!
                    openGoogleDrivePicker(onFilePicked);
                } catch (err: any) {
                    console.error('[LandingManager] Google Picker failed to launch:', err);
                    showToast(err.message || 'Could not open Google Drive', 'error');
                }
            };
        }

        // Zoho WorkDrive In-App Picker (disabled)
        const btnPickZoho = document.getElementById('btn-pick-zoho');
        if (btnPickZoho) {
            btnPickZoho.onclick = async () => {
                if (btnPickZoho.hasAttribute('disabled') || btnPickZoho.classList.contains('disabled')) return;
                track('cloud_source_click', { provider: 'zoho' });
                try {
                    const { openZohoWorkDrivePicker } = await import('./zoho/ZohoWorkDrivePicker');
                    openZohoWorkDrivePicker(async ({ id, name, downloadUrl, token, isPrivate }) => {
                        if (!isSupportedModelFile(name)) {
                            showToast(`Unsupported file format: "${name}". Prevue supports .3dm, .skp, .ifc, .rvt, .dxf, .dwg, .pdf, .igz, and .blend files only.`, 'error');
                            return;
                        }
                        const headers = token ? { Authorization: `Zoho-oauthtoken ${token}` } : undefined;
                        const privacyHash = isPrivate ? '#private' : '';
                        const region = getZohoRegion();
                        const zohoHost = region === 'com' ? 'workdrive.zoho.com' : `workdrive.zoho.${region}`;
                        this.urlField.value = `https://${zohoHost}/file/${id}${privacyHash}`;
                        this.nameField.value = name;
                        await this.handleUrlSubmit({ overrideFetchUrl: downloadUrl, headers });
                    });
                } catch (err: any) {
                    console.error('[LandingManager] Zoho Picker failed to launch:', err);
                    showToast(err.message || 'Could not open Zoho WorkDrive', 'error');
                }
            };
        }

        // SharePoint & OneDrive In-App Picker
        const btnPickSharePoint = document.getElementById('btn-pick-sharepoint');
        if (btnPickSharePoint) {
            btnPickSharePoint.onclick = async () => {
                if (btnPickSharePoint.hasAttribute('disabled') || btnPickSharePoint.classList.contains('disabled')) return;
                track('cloud_source_click', { provider: 'sharepoint' });
                try {
                    const { openSharePointPicker } = await import('./sharepoint/SharePointPicker');
                    openSharePointPicker(async ({ url, name }) => {
                        if (!isSupportedModelFile(name)) {
                            showToast(`Unsupported file format: "${name}". Prevue supports .3dm, .skp, .ifc, .rvt, .dxf, .dwg, .pdf, .igz, and .blend files only.`, 'error');
                            return;
                        }
                        this.urlField.value = url;
                        this.nameField.value = name;
                        await this.handleUrlSubmit({ overrideFetchUrl: url });
                    });
                } catch (err: any) {
                    console.error('[LandingManager] SharePoint Picker failed to launch:', err);
                    showToast(err.message || 'Could not open SharePoint', 'error');
                }

            };
        }

        // Egnyte In-App Picker & Cloud Loader
        const btnPickEgnyte = document.getElementById('btn-pick-egnyte');
        if (btnPickEgnyte) {
            if (import.meta.env.DEV) {
                btnPickEgnyte.removeAttribute('disabled');
                btnPickEgnyte.classList.remove('disabled');
                btnPickEgnyte.removeAttribute('title');
                btnPickEgnyte.querySelector('.cloud-load-badge')?.remove();
            }

            btnPickEgnyte.onclick = async () => {
                if (btnPickEgnyte.hasAttribute('disabled') || btnPickEgnyte.classList.contains('disabled')) return;
                track('cloud_source_click', { provider: 'egnyte' });
                try {
                    const { openEgnytePicker } = await import('./egnyte/EgnytePicker');
                    openEgnytePicker(async ({ url, name, token }) => {
                        if (!isSupportedModelFile(name)) {
                            showToast(`Unsupported file format: "${name}". Prevue supports .3dm, .skp, .ifc, .rvt, .dxf, .dwg, .pdf, .igz, and .blend files only.`, 'error');
                            return;
                        }
                        const headers = token ? { Authorization: `Bearer ${token}` } : undefined;
                        this.urlField.value = url;
                        this.nameField.value = name;
                        await this.handleUrlSubmit({ overrideFetchUrl: url, headers });
                    });
                } catch (err: any) {
                    console.error('[LandingManager] Egnyte Picker failed to launch:', err);
                    showToast(err.message || 'Could not open Egnyte', 'error');
                }
            };
        }

        // Dropbox Cloud Model Loader
        const btnPickDropbox = document.getElementById('btn-pick-dropbox');
        if (btnPickDropbox) {
            btnPickDropbox.onclick = async () => {
                if (btnPickDropbox.hasAttribute('disabled') || btnPickDropbox.classList.contains('disabled')) {
                    track('cloud_source_click', { provider: 'dropbox_coming_soon' });
                    showToast('Dropbox integration is temporarily disabled. Use Load URL to paste links.', 'info');
                    return;
                }
                track('cloud_source_click', { provider: 'dropbox' });
                try {
                    const { openDropboxPicker } = await import('./dropbox/DropboxPicker');
                    openDropboxPicker(async ({ url, name }) => {
                        if (!isSupportedModelFile(name)) {
                            showToast(`Unsupported file format: "${name}". Prevue supports .3dm, .skp, .ifc, .rvt, .dxf, .dwg, .pdf, .igz, and .blend files only.`, 'error');
                            return;
                        }
                        this.urlField.value = url;
                        this.nameField.value = name;
                        await this.handleUrlSubmit({ overrideFetchUrl: url });
                    });
                } catch (err: any) {
                    console.error('[LandingManager] Dropbox Picker failed to launch:', err);
                    showToast(err.message || 'Could not open Dropbox', 'error');
                }
            };
        }

        // Box Cloud Model Loader
        const btnPickBox = document.getElementById('btn-pick-box');
        if (btnPickBox) {
            btnPickBox.onclick = async () => {
                if (btnPickBox.hasAttribute('disabled') || btnPickBox.classList.contains('disabled')) return;
                track('cloud_source_click', { provider: 'box' });
                try {
                    const { openBoxPicker } = await import('./box/BoxPicker');
                    openBoxPicker(async ({ url, name }) => {
                        if (!isSupportedModelFile(name)) {
                            showToast(`Unsupported file format: "${name}". Prevue supports .3dm, .skp, .ifc, .rvt, .dxf, .dwg, .pdf, .igz, and .blend files only.`, 'error');
                            return;
                        }
                        this.urlField.value = url;
                        this.nameField.value = name;
                        await this.handleUrlSubmit({ overrideFetchUrl: url });
                    });
                } catch (err: any) {
                    console.error('[LandingManager] Box Picker failed to launch:', err);
                    showToast(err.message || 'Could not open Box', 'error');
                }
            };
        }

        // CAD Plugins & Desktop Sync Modal
        const btnLandingPlugins = document.getElementById('btn-landing-plugins');
        if (btnLandingPlugins) {
            btnLandingPlugins.onclick = () => {
                if (btnLandingPlugins.hasAttribute('disabled') || btnLandingPlugins.classList.contains('disabled')) {
                    showToast('CAD Plugins & Desktop Sync are coming soon.', 'info');
                    return;
                }
                track('cloud_source_click', { provider: 'cad_plugins' });
                eventBus.emit('OPEN_PLUGINS_MODAL');
            };
        }

        // Check startup query parameters (e.g. ?zohoId=..., ?gdriveId=..., ?modelUrl=...)
        this.checkStartupUrlParams();

        // Toggle URL Input
        this.btnLoadUrl.onclick = () => {
            const isVisible = this.urlContainer.style.display === 'flex';
            this.urlContainer.style.display = isVisible ? 'none' : 'flex';
            this.btnLoadUrl.style.display = isVisible ? 'inline-flex' : 'none';
            if (!isVisible) {
                track('cloud_source_click', { provider: 'url_load' });
                this.urlField.focus();
            }
        };

        // URL Guide Buttons
        const guideButtons: Array<{ id: string, provider: 'zoho' | 'gdrive' | 'sharepoint' | 'egnyte' | 'dropbox' }> = [
            { id: 'btn-guide-zoho', provider: 'zoho' },
            { id: 'btn-guide-gdrive', provider: 'gdrive' },
            { id: 'btn-guide-sharepoint', provider: 'sharepoint' },
            { id: 'btn-guide-egnyte', provider: 'egnyte' },
            { id: 'btn-guide-dropbox', provider: 'dropbox' },
        ];
        for (const item of guideButtons) {
            const btn = document.getElementById(item.id);
            if (btn) {
                btn.onclick = (e) => {
                    if (btn.hasAttribute('disabled') || btn.classList.contains('disabled')) return;
                    e.preventDefault();
                    e.stopPropagation();
                    track('cloud_source_click', { provider: `guide_${item.provider}` });
                    eventBus.emit('SHOW_CLOUD_GUIDE', item.provider);
                };
            }
        }

        // Cancel URL Input
        this.btnCancelUrl.onclick = () => {
            this.urlContainer.style.display = 'none';
            this.btnLoadUrl.style.display = 'inline-flex';
            this.urlField.value = '';
            this.nameField.value = '';
        };

        // Submit URL
        this.btnSubmitUrl.onclick = () => this.handleUrlSubmit();

        // Listen for enter key in URL field
        this.urlField.onkeydown = (e) => {
            if (e.key === 'Enter') this.handleUrlSubmit();
        };

        // File Input Change
        if (this.fileInput) {
            this.fileInput.onchange = () => {
                track('cloud_source_click', { provider: 'local_file' });
                this.handleFileSelect();
            };
        }

        // Cloud Privacy Policy Modal
        const btnPrivacy = document.getElementById('btn-cloud-privacy-info');
        const modalPrivacy = document.getElementById('modal-cloud-privacy');
        const btnClosePrivacy = document.getElementById('btn-close-cloud-privacy');
        const btnConfirmPrivacy = document.getElementById('btn-cloud-privacy-confirm');
        const analyticsConsent = document.getElementById('privacy-analytics-consent') as HTMLInputElement | null;

        const openPrivacyModal = (e: MouseEvent) => {
            e.stopPropagation();
            if (analyticsConsent) analyticsConsent.checked = getAnalyticsConsent();
            modalPrivacy?.classList.remove('hidden');
        };

        const closePrivacyModal = () => {
            modalPrivacy?.classList.add('hidden');
            eventBus.emit('UI_MODAL_CLOSED');
        };

        if (btnPrivacy) btnPrivacy.onclick = openPrivacyModal;
        if (btnConfirmPrivacy) {
            btnConfirmPrivacy.onclick = () => {
                setAnalyticsConsent(analyticsConsent?.checked === true);
            };
        }
        bindModalBackdrop(modalPrivacy, closePrivacyModal, [btnClosePrivacy, btnConfirmPrivacy]);
    }

    private async handleFileSelect() {
        const file = this.fileInput.files?.[0];
        if (!file) return;
        if (!isSupportedModelFile(file.name)) {
            showToast(`Unsupported file format: "${file.name}". Prevue supports .3dm, .skp, .ifc, and .rvt files only.`, 'error');
            this.fileInput.value = '';
            return;
        }
        await this.loadFromFile(file);
        this.fileInput.value = '';
    }

    private async loadFromFile(file: File) {
        if (!isSupportedModelFile(file.name)) {
            showToast(`Unsupported file format: "${file.name}". Prevue supports .3dm, .skp, .ifc, and .rvt files only.`, 'error');
            return;
        }

        const { data: { user } } = await supabase.auth.getUser();
        if (!user) {
            showToast('Please sign in to open models', 'error');
            document.getElementById('login-overlay')?.classList.remove('hidden');
            return;
        }

        let blobUrl: string | null = null;
        try {
            console.info('[LandingManager] Loading file:', file.name);
            showLoading(`Reading ${file.name}...`);

            blobUrl = URL.createObjectURL(file);
            const project = this.createLocalProject(blobUrl, file.name, file.lastModified);

            // Load the project
            await this.projectManager.loadProject(project, { force: false, incremental: false }, (msg, pct) => {
                updateLoadingManual(msg, pct);
            });

            // Cleanup UI
            document.body.classList.remove('is-landing');
            this.modalEmpty.classList.add('hidden');
            this.projectManager.zoomExtents?.(false, true);
            showToast(`Loaded ${file.name}`, 'success');

        } catch (e: any) {
            console.error('[LandingManager] File Load Failed:', e);
            showToast(e.message || 'Failed to load file', 'error');
        } finally {
            if (blobUrl) {
                URL.revokeObjectURL(blobUrl);
            }
            hideLoading();
        }
    }

    private async handleUrlSubmit(options: { overrideFetchUrl?: string, headers?: Record<string, string> } = {}) {
        if (!supabase) return;
        const { data: { user } } = await supabase.auth.getUser();

        if (!user) {
            showToast('Please sign in to load cloud models', 'error');
            document.getElementById('login-overlay')?.classList.remove('hidden');
            return;
        }

        const url = this.urlField.value.trim();
        const name = this.nameField.value.trim() || 'Untitled Project';

        if (!url) {
            showToast('Please enter a valid URL', 'error');
            return;
        }

        // ✅ Only blocks unsupported file extensions on the actual URL or raw filename BEFORE loading
        const targetUrl = options.overrideFetchUrl || url;
        if (isExplicitlyUnsupportedFile(targetUrl)) {
            showToast('Unsupported file format. Prevue supports .3dm, .skp, .ifc, .rvt, .dwg, .dxf, .pdf, .igz, and .blend files only.', 'error');
            return;
        }

        // Check for duplicate project with the same file URL or cloud ID
        const submittedDriveId = extractGoogleDriveFileId(url);
        const submittedEgnyteId = extractEgnyteFileId(url);
        const submittedZohoId = extractZohoFileId(url);
        const cached = getProjectsCache()?.projects || [];
        const existingProject = cached.find(p => {
            if (!p.file_url) return false;
            if (p.file_url === url) return true;
            if (submittedDriveId && extractGoogleDriveFileId(p.file_url) === submittedDriveId) return true;
            if (submittedEgnyteId && extractEgnyteFileId(p.file_url) === submittedEgnyteId) return true;
            if (submittedZohoId && extractZohoFileId(p.file_url) === submittedZohoId) return true;
            return false;
        });

        if (existingProject) {
            const providerCandidate = getCloudProviderName(url);
            const providerFallback = getCloudProviderName(existingProject.file_url);
            const providerName = providerCandidate !== 'Cloud' ? providerCandidate : providerFallback;
            const shouldOpenExisting = await showConfirmModal({
                title: 'Duplicate Project Detected',
                message: `A project with this ${providerName} file already exists in your cloud: "${existingProject.name}".`,
                subtitle: 'Do you want to open the existing project or create a duplicate?',
                confirmText: 'Open Existing Project',
                cancelText: 'Create Duplicate',
                isDestructive: false
            });

            if (shouldOpenExisting) {
                this.urlContainer.style.display = 'none';
                this.btnLoadUrl.style.display = 'inline-flex';
                this.urlField.value = '';
                this.nameField.value = '';
                eventBus.emit('PROJECT_LOAD_REQUESTED', existingProject);
                return;
            }
        }

        try {
            showLoading(`Loading model from ${new URL(url).hostname}...`);

            // 1. Load the model first with a temporary local project.
            //    If overrideFetchUrl is present, fetch with user's OAuth token directly.
            const fetchUrl = options.overrideFetchUrl || url;
            const tempProject = this.createLocalProject(fetchUrl, name);
            await this.projectManager.loadProject(
                tempProject,
                { force: false, incremental: false, headers: options.headers },
                (msg, pct) => {
                    updateLoadingManual(msg, pct);
                }
            );

            // 2. Load succeeded — determine format before stripping or from overrideFetchUrl
            let format: string | undefined;

            // Check original name, the target URL, and any override URL (which carries &filename=)
            const combinedIdentifier = `${name} ${url} ${options.overrideFetchUrl || ''}`.toLowerCase();

            if (combinedIdentifier.includes('.3dm')) {
                format = '3dm';
            } else if (combinedIdentifier.includes('.skp')) {
                format = 'skp';
            } else if (combinedIdentifier.includes('.ifc')) {
                format = 'ifc';
            } else if (combinedIdentifier.includes('.rvt')) {
                format = 'rvt';
            } else if (combinedIdentifier.includes('.dwg')) {
                format = 'dwg';
            } else if (combinedIdentifier.includes('.dxf')) {
                format = 'dxf';
            } else if (combinedIdentifier.includes('.pdf')) {
                format = 'pdf';
            } else if (combinedIdentifier.includes('.igz') || combinedIdentifier.includes('ingetrazo')) {
                format = 'igz';
            } else if (combinedIdentifier.includes('.blend')) {
                format = 'blend';
            }

            // Fallback: Check the loaded Three.js model's internal metadata
            if (!format) {
                const loadedModel: any = this.projectManager.loadedModels?.get(tempProject.id) || this.projectManager.currentProject;
                if (loadedModel && 'userData' in loadedModel && loadedModel.userData?.format) {
                    format = loadedModel.userData.format;
                } else if (loadedModel?.isIfc) {
                    format = 'ifc';
                }
            }

            const cleanName = stripModelExtension(name) || 'Untitled Project';
            const remoteModified = await getRemoteFileModifiedTime(url, options.headers).catch(() => null);
            const saved = await saveProject(url, cleanName, format, remoteModified);
            if (saved) {
                // Transfer the loaded Three.js model from temporary project id to the real project id
                const loadedModel = this.projectManager.loadedModels?.get(tempProject.id) || this.projectManager.currentProject;
                if (loadedModel) {
                    this.projectManager.loadedModels?.delete(tempProject.id);
                    this.projectManager.loadedModels?.set(saved.id, loadedModel as any);
                    this.projectManager.currentProjectId = saved.id;
                    this.projectManager.currentProject = saved;
                }

                // Notify listeners that temporary project ID has been replaced
                eventBus.emit('PROJECT_REMOVED', tempProject.id);

                // Re-emit PROJECT_LOADED with the real Supabase project and active model reference
                // so layers panel, ViewCube, and comments panel stay fully functional!
                eventBus.emit('PROJECT_LOADED', {
                    project: saved,
                    model: loadedModel,
                    units: this.projectManager.modelUnitId,
                    docStrings: null,
                    incremental: false
                });
                eventBus.emit('PROJECT_MODIFIED', saved);
                this.projectManager.zoomExtents?.(false, true);
                showToast('Project saved to your cloud.', 'success');
            }

            // 3. Cleanup UI
            document.body.classList.remove('is-landing');
            this.modalEmpty.classList.add('hidden');
            this.urlContainer.style.display = 'none';
            this.btnLoadUrl.style.display = 'inline-flex';
            this.urlField.value = '';
            this.nameField.value = '';

        } catch (e: any) {
            console.error('[LandingManager] URL Load Failed:', e);
            showToast(e.message || 'Failed to load URL', 'error');
        } finally {
            hideLoading();
        }
    }

    private createLocalProject(url: string, name: string, lastModified?: number): Project {
        const ext = extractFileExtension(name)?.replace('.', '') || undefined;
        return {
            id: 'local-' + Math.random().toString(36).substr(2, 9),
            name: name,
            file_url: url,
            format: ext,
            created_at: new Date().toISOString(),
            file_modified_at: lastModified ? new Date(lastModified).toISOString() : undefined
            // user_id is optional now
        };
    }

    private async checkStartupUrlParams(): Promise<void> {
        const params = new URLSearchParams(window.location.search);
        const zohoId = params.get('zohoId');
        const gdriveId = params.get('gdriveId');
        const token = params.get('token');
        const modelUrl = params.get('modelUrl');
        const egnyteUrl = params.get('egnyteUrl');
        const dropboxUrl = params.get('dropboxUrl');
        const boxUrl = params.get('boxUrl');
        const sharepointUrl = params.get('sharepointUrl') || params.get('onedriveUrl');

        if (zohoId) {
            console.info('[LandingManager] Auto-loading Zoho WorkDrive model from URL:', zohoId);
            const targetUrl = `https://workdrive.zoho.com/file/${zohoId}`;
            this.urlField.value = targetUrl;
            this.nameField.value = 'Zoho WorkDrive Model';
            await this.handleUrlSubmit();
        } else if (gdriveId) {
            console.info('[LandingManager] Auto-loading Google Drive model from URL:', gdriveId);
            const fileName = params.get('name') || params.get('filename') || 'Google Drive Model';
            const tokenParam = token ? `&token=${encodeURIComponent(token)}` : '';
            const proxyBase = CONFIG.PROXY_BASE || 'https://rhino-viewer-proxy.prevueapp.workers.dev';
            const directUrl = `${proxyBase}/gdrive?id=${gdriveId}${tokenParam}&filename=${encodeURIComponent(fileName)}`;
            const headers = token ? { Authorization: `Bearer ${token}` } : undefined;
            this.urlField.value = `https://drive.google.com/file/d/${gdriveId}/view`;
            this.nameField.value = fileName;
            await this.handleUrlSubmit({ overrideFetchUrl: directUrl, headers });
        } else if (egnyteUrl) {
            console.info('[LandingManager] Auto-loading Egnyte model from URL:', egnyteUrl);
            const fileName = params.get('name') || params.get('filename') || 'Egnyte Model';
            const headers = token ? { Authorization: `Bearer ${token}` } : undefined;
            this.urlField.value = egnyteUrl;
            this.nameField.value = fileName;
            await this.handleUrlSubmit({ headers });
        } else if (sharepointUrl) {
            console.info('[LandingManager] Auto-loading SharePoint model from URL:', sharepointUrl);
            const fileName = params.get('name') || params.get('filename') || 'SharePoint Model';
            this.urlField.value = sharepointUrl;
            this.nameField.value = fileName;
            await this.handleUrlSubmit();
        } else if (dropboxUrl) {
            console.info('[LandingManager] Auto-loading Dropbox model from URL:', dropboxUrl);
            const fileName = params.get('name') || params.get('filename') || 'Dropbox Model';
            this.urlField.value = dropboxUrl;
            this.nameField.value = fileName;
            await this.handleUrlSubmit();
        } else if (boxUrl) {
            console.info('[LandingManager] Auto-loading Box model from URL:', boxUrl);
            const fileName = params.get('name') || params.get('filename') || 'Box Model';
            this.urlField.value = boxUrl;
            this.nameField.value = fileName;
            await this.handleUrlSubmit();
        } else if (modelUrl) {
            console.info('[LandingManager] Auto-loading direct model from URL:', modelUrl);
            this.urlField.value = modelUrl;
            this.nameField.value = 'Cloud Model';
            await this.handleUrlSubmit();
        }
    }
}