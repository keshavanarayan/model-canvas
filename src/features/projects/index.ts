import type { Feature, FeatureContext } from '../index';
import { ProjectUIManager } from './ProjectUIManager';
import { ProjectAccessManager, mountProjectModals } from './ProjectAccessManager';
import {
    getProjectWithAccessCheck,
    loadProjects,
    getStoredLinkedModels,
    invalidateProjectsCache,
    purgeDeletedProject,
    checkCloudFileStatus,
    getRemoteFileModifiedTime,
    updateProjectFileModifiedAt,
    getProjectsCache,
    verifyAndPurgeCloudProjects,
    removeProjectLink
} from '../../core/ProjectService';
import { supabase } from '../../core/Supabase';
import { showLoading, hideLoading, updateLoadingManual, showToast } from '../../shared/DOMUtils';
import { eventBus } from '../../shared/EventBus';
import type { Project, LinkedModelReference } from '../../shared/Types';
import { isValidUuid } from '../../shared/Utilities';
import { resolveCloudHeaders } from '../../shared/CloudUrlResolver';
import { isParentCloudFileDeleted, purgeModelCache } from '../../shared/NetworkUtils';
import { getCurrentUser } from '../../core/AuthService';
import {
    modelLinkingController,
    hasUnsavedLinks,
    confirmExitIfUnsavedLinks,
    promptLoadLinkedModels,
    ModelLinkingController,
    showRequestAccessModal,
    isAccessDeniedError
} from './ModelLinkingController';
import './projects.css';

export {
    hasUnsavedLinks,
    confirmExitIfUnsavedLinks,
    promptLoadLinkedModels,
    modelLinkingController,
    ModelLinkingController,
    showRequestAccessModal,
    isAccessDeniedError
};

/**
 * ProjectFeature
 * Orchestrates project listings, loading workflows, sharing authorizations,
 * and delegates secondary model linking to ModelLinkingController.
 */
export const ProjectFeature: Feature = {
    id: 'projects',

    init: async (context: FeatureContext) => {
        mountProjectModals();
        const { projectManager } = context;

        // Kick off data fetch immediately in background
        loadProjects().catch(() => { /* silent — UI handles error on render */ });

        // 1. Initialize Main Project List
        const mainUI = new ProjectUIManager({
            containerId: 'saved-projects-list',
            allowActions: true,
            onProjectSelect: async (project: Project) => {
                confirmExitIfUnsavedLinks(async () => {
                    await loadProjectHandler(project);
                });
            }
        });

        // 2. Initialize Linking Project List (selection only)
        const linkUI = new ProjectUIManager({
            containerId: 'link-projects-list',
            allowActions: false,
            onProjectSelect: async (project: Project) => {
                await modelLinkingController.handleLinkProject(project);
            }
        });

        // 3. Initialize Model Linking Controller
        modelLinkingController.init(projectManager, linkUI);

        const syncProjectBrowserUrl = () => {
            const currentProj = projectManager.currentProject;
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
        };

        const loadProjectHandler = async (project: Project) => {
            const fileUrl = project.file_url || '';
            try {
                console.info('[ProjectFeature] User selected project:', project.name);
                showLoading(`Initializing ${project.name}...`);

                let headers: Record<string, string> | undefined;

                try {
                    headers = await resolveCloudHeaders(fileUrl, { promptIfMissing: false });
                } catch (authErr: any) {
                    console.warn('[ProjectFeature] Cloud authentication check skipped:', authErr);
                    headers = undefined;
                }

                let shouldForce = false;

                // If remote cloud project, verify remote parent file still exists before opening from cache
                if (fileUrl && !fileUrl.startsWith('blob:') && !fileUrl.startsWith('data:') && isValidUuid(project.id)) {
                    updateLoadingManual('Verifying cloud file status...', 10);
                    const cloudStatus = await checkCloudFileStatus(fileUrl);
                    if (cloudStatus === 'deleted') {
                        hideLoading();
                        console.warn(`[ProjectFeature] Remote cloud file was deleted for project "${project.name}" (${project.id}). Purging cache and database...`);
                        await purgeDeletedProject(project.id, project.file_url, project.name);
                        eventBus.emit('PROJECT_REMOVED', project.id);
                        document.body.classList.add('is-landing');
                        document.getElementById('modal-empty-state')?.classList.remove('hidden');
                        if (window.location.search.includes('project=')) {
                            window.history.replaceState({}, document.title, window.location.pathname);
                        }
                        showToast(`Parent file was deleted in cloud drive. Removed "${project.name}" and cleared all cache.`, 'warning');
                        return;
                    }

                    // Check remote file modification date vs Supabase stored date
                    updateLoadingManual('Checking for remote updates...', 15);
                    const remoteModified = await getRemoteFileModifiedTime(fileUrl, headers);
                    if (remoteModified) {
                        const remoteTimeMs = new Date(remoteModified).getTime();
                        const storedTimeMs = project.file_modified_at ? new Date(project.file_modified_at).getTime() : 0;

                        if (storedTimeMs > 0 && remoteTimeMs > (storedTimeMs + 1000)) {
                            // Remote file is newer than the stored record in Supabase: pull from cloud
                            console.info(`[ProjectFeature] Remote file was modified (${remoteModified} > ${project.file_modified_at}). Pulling fresh model from cloud.`);
                            shouldForce = true;
                            showToast('Remote model was updated in cloud drive. Downloading latest version...', 'info');
                        } else {
                            // File not modified: use the cache whenever available
                            console.info(`[ProjectFeature] Remote file is up to date (${remoteModified} <= ${project.file_modified_at || 'none'}). Using cache if available.`);
                            shouldForce = false;
                        }

                        // Synchronize Supabase with the latest remote modified date
                        if (remoteModified !== project.file_modified_at) {
                            project.file_modified_at = remoteModified;
                            updateProjectFileModifiedAt(project.id, remoteModified);
                        }
                    }
                }

                await projectManager.loadProject(project, { force: shouldForce, incremental: false, headers }, (msg: string, pct: number) => {
                    updateLoadingManual(msg, pct);
                });

                // Dismiss full-screen loading modal immediately
                hideLoading();
                document.getElementById('modal-empty-state')?.classList.add('hidden');
                document.body.classList.remove('is-landing');
                projectManager.zoomExtents(false, true);
                syncProjectBrowserUrl();

                // 1. Resolve linked models from project object, Supabase, or localStorage
                let linksToLoad: LinkedModelReference[] = [];
                if (Array.isArray(project.linked_models) && project.linked_models.length > 0) {
                    linksToLoad = project.linked_models;
                } else if (typeof project.linked_models === 'string') {
                    try {
                        const parsed = JSON.parse(project.linked_models);
                        if (Array.isArray(parsed) && parsed.length > 0) linksToLoad = parsed;
                    } catch (_) { }
                }

                // If not found on project object, query fresh from Supabase
                if (linksToLoad.length === 0 && supabase && isValidUuid(project.id)) {
                    try {
                        const { data: freshProj } = await supabase
                            .from('projects')
                            .select('linked_models')
                            .eq('id', project.id)
                            .maybeSingle();

                        if (freshProj?.linked_models) {
                            const rawLinks = typeof freshProj.linked_models === 'string'
                                ? JSON.parse(freshProj.linked_models)
                                : freshProj.linked_models;
                            if (Array.isArray(rawLinks) && rawLinks.length > 0) {
                                linksToLoad = rawLinks;
                            }
                        }
                    } catch (fetchErr) {
                        console.warn('[ProjectFeature] Failed to query fresh linked models:', fetchErr);
                    }
                }

                // If still empty, check localStorage
                if (linksToLoad.length === 0) {
                    linksToLoad = getStoredLinkedModels(project.id);
                }

                if (linksToLoad && linksToLoad.length > 0) {
                    // Pre-validate linked models: purge and unlink any whose cloud file was deleted (ONLY if owner)
                    const currentUser = await getCurrentUser();
                    const isOwner = !!(currentUser && project && currentUser.id === project.user_id);
                    const validLinks: LinkedModelReference[] = [];
                    let hasDeletedLink = false;

                    for (const link of linksToLoad) {
                        const linkUrl = link.url || (link as any).file_url || '';
                        if (linkUrl && !linkUrl.startsWith('blob:') && !linkUrl.startsWith('data:')) {
                            const status = await checkCloudFileStatus(linkUrl);
                            if (status === 'deleted') {
                                if (isOwner) {
                                    console.warn(`[ProjectFeature] Remote cloud file for linked model "${link.name}" was deleted. Purging link from project "${project.name}"...`);
                                    hasDeletedLink = true;
                                    await removeProjectLink(project.id, link.id || linkUrl);
                                    await purgeModelCache([link.id, linkUrl, link.name].filter(Boolean));
                                    if (link.id && isValidUuid(link.id)) {
                                        await purgeDeletedProject(link.id, linkUrl, link.name);
                                        eventBus.emit('PROJECT_REMOVED', link.id);
                                    }
                                    continue;
                                } else {
                                    console.warn(`[ProjectFeature] Collaborator cannot reach linked model "${link.name}". Retaining link for access request.`);
                                }
                            }
                        }
                        validLinks.push(link);
                    }

                    if (hasDeletedLink) {
                        showToast(`Removed deleted linked model(s) from "${project.name}".`, 'warning');
                    }

                    linksToLoad = validLinks;
                    project.linked_models = validLinks;
                    if (projectManager.currentProject) {
                        projectManager.currentProject.linked_models = validLinks;
                    }

                    const pendingLinks = linksToLoad.filter(l => l.id && !projectManager.loadedModels.has(l.id));
                    if (pendingLinks.length > 0) {
                        promptLoadLinkedModels(linksToLoad, (selected) => {
                            modelLinkingController.streamLinkedModelsBackground(selected);
                        });
                    }
                }
            } catch (e: any) {
                console.error('[ProjectFeature] Load failed:', e);
                hideLoading();

                // If parent drive file was deleted/removed from cloud, purge from Supabase and saved projects list
                if (isParentCloudFileDeleted(e) && isValidUuid(project.id)) {
                    console.warn(`[ProjectFeature] Remote cloud file was deleted for project "${project.name}" (${project.id}). Purging from database...`);
                    try {
                        await purgeDeletedProject(project.id, project.file_url, project.name);
                        eventBus.emit('PROJECT_REMOVED', project.id);
                        document.body.classList.add('is-landing');
                        document.getElementById('modal-empty-state')?.classList.remove('hidden');
                        if (window.location.search.includes('project=')) {
                            window.history.replaceState({}, document.title, window.location.pathname);
                        }
                        showToast(`Parent file was deleted in cloud drive. Removed "${project.name}" and cleared all cache.`, 'warning');
                        return;
                    } catch (purgeErr) {
                        console.error('[ProjectFeature] Error during deleted project purge:', purgeErr);
                    }
                }

                // If access denied (e.g. 401 or 403), prompt for authentication or access request
                if (isAccessDeniedError(e)) {
                    const isGoogle = fileUrl.includes('drive.google.com') || fileUrl.includes('/gdrive?') || fileUrl.includes('googleapis.com');
                    if (isGoogle) {
                        try {
                            const { getGoogleAccessToken } = await import('../landing/google/GoogleDrivePicker');
                            const newToken = await getGoogleAccessToken(true);
                            if (newToken) {
                                showLoading(`Loading ${project.name}...`);
                                await projectManager.loadProject(project, { force: true, incremental: false, headers: { Authorization: `Bearer ${newToken}` } });
                                hideLoading();
                                document.getElementById('modal-empty-state')?.classList.add('hidden');
                                document.body.classList.remove('is-landing');
                                projectManager.zoomExtents(false, true);
                                return;
                            }
                        } catch (_) { }
                    }
                    showRequestAccessModal({ id: project.id, name: project.name, url: fileUrl });
                    return;
                }

                showToast(e.message || 'Failed to load project', 'error');
            } finally {
                hideLoading();
            }
        };

        // Initialize Managers
        await mainUI.init();
        await linkUI.init();
        new ProjectAccessManager(projectManager);

        // Background check on startup: verify if any cloud project's parent file was deleted
        (async () => {
            const cached = getProjectsCache();
            if (!cached?.projects || cached.projects.length === 0) return;
            try {
                const { deletedCount } = await verifyAndPurgeCloudProjects(cached.projects);
                if (deletedCount > 0) {
                    mainUI.refreshProjectsList(undefined, false);
                    linkUI.refreshProjectsList(undefined, false);
                    showToast(`Removed ${deletedCount} deleted cloud project${deletedCount > 1 ? 's' : ''} and cleared model cache.`, 'warning');
                }
            } catch (_) { }
        })().catch(() => {});

        // Manual reload button — bypasses cache and synchronously validates remote cloud files
        const btnReload = document.getElementById('btn-reload-projects') as HTMLButtonElement | null;
        if (btnReload) {
            btnReload.addEventListener('click', async () => {
                const svg = btnReload.querySelector('svg');
                btnReload.disabled = true;
                if (svg) svg.style.transform = 'rotate(360deg)';

                try {
                    await mainUI.refreshProjectsList(undefined, true, true);
                    await linkUI.refreshProjectsList(undefined, true, false);
                } catch (err) {
                    console.error('[ProjectFeature] Manual reload error:', err);
                } finally {
                    btnReload.disabled = false;
                    if (svg) { svg.style.transition = 'none'; svg.style.transform = 'rotate(0deg)'; }
                    setTimeout(() => { if (svg) svg.style.transition = 'transform 0.4s'; }, 50);
                }
            });
        }

        // Setup Event Bus Listeners
        const refreshAll = (forceRefresh = false) => {
            mainUI.refreshProjectsList(undefined, forceRefresh);
            linkUI.refreshProjectsList(undefined, forceRefresh);
        };

        eventBus.on('PROJECT_REMOVED', () => refreshAll(true));
        eventBus.on('PROJECT_MODIFIED', () => refreshAll(true));
        eventBus.on('PROJECTS_CACHE_CLEARED', () => refreshAll(true));
        eventBus.on('PROJECT_LOAD_REQUESTED', async (project: Project) => {
            confirmExitIfUnsavedLinks(async () => {
                await loadProjectHandler(project);
            });
        });

        eventBus.on('PROJECT_URL_UPDATED', (project: Project) => {
            projectManager.loadProject(project, { incremental: true });
            refreshAll();
        });

        eventBus.on('UI_NAVIGATE_HOME_CONFIRMED', () => {
            window.history.replaceState({}, document.title, window.location.pathname);
            refreshAll(false);
        });
        eventBus.on('UI_NAVIGATE_HOME', () => refreshAll(false));
        eventBus.on('UI_MODAL_CLOSED', () => refreshAll(false));

        eventBus.on('AUTH_STATE_CHANGED', (user: any) => {
            if (user) {
                refreshAll(false);
                checkSharedProjectUrl();
            } else {
                invalidateProjectsCache();
                refreshAll(true);
            }
        });

        // Check for ?project=<id> in URL and enforce access check
        let isLoadingSharedProject = false;
        const checkSharedProjectUrl = async () => {
            const params = new URLSearchParams(window.location.search);
            const projectId = params.get('project');
            const token = params.get('token');
            if (!projectId) return;

            const isAlreadyLoaded = (projectManager.currentProjectId === projectId || projectManager.currentProject?.id === projectId) && projectManager.loadedModels.size > 0;
            if (isAlreadyLoaded) {
                console.info('[ProjectFeature] Project is already loaded in viewer. Skipping duplicate load on tab focus.');
                return;
            }

            if (isLoadingSharedProject) {
                console.info('[ProjectFeature] Project load already in progress. Skipping duplicate request.');
                return;
            }

            isLoadingSharedProject = true;
            try {
                console.info('[ProjectFeature] Detected project in URL:', projectId, token ? '(with public token)' : '(private collaborator)');
                showLoading('Checking project authorization...');

                document.getElementById('modal-empty-state')?.classList.add('hidden');
                document.body.classList.remove('is-landing');

                const { project, error } = await getProjectWithAccessCheck(projectId, token);

                if (error === 'AUTH_REQUIRED' || (error && error.includes('Access Denied'))) {
                    hideLoading();

                    const loginOverlay = document.getElementById('login-overlay');
                    const accessAlert = document.getElementById('auth-access-alert');
                    const accessAlertText = document.getElementById('auth-access-alert-text');
                    const authSubtitle = document.getElementById('auth-card-subtitle');

                    if (accessAlert && accessAlertText) {
                        accessAlert.classList.remove('hidden');
                        if (error.includes('Access Denied')) {
                            accessAlertText.textContent = `${error} Please sign in with an invited email account.`;
                        } else {
                            accessAlertText.textContent = 'This project is restricted. Please sign in with your authorized email address.';
                        }
                    }
                    if (authSubtitle) {
                        authSubtitle.textContent = 'Authorized sign-in required to open this project.';
                    }

                    document.getElementById('modal-empty-state')?.classList.add('hidden');
                    document.body.classList.remove('is-landing');

                    loginOverlay?.classList.remove('hidden');
                    showToast(error.includes('Access Denied') ? error : 'Please sign in with your authorized email to view this project.', 'error');
                    return;
                }

                if (error || !project) {
                    hideLoading();
                    showToast(error || 'Unable to open shared project.', 'error');
                    return;
                }

                document.getElementById('login-overlay')?.classList.add('hidden');
                document.getElementById('modal-empty-state')?.classList.add('hidden');
                document.body.classList.remove('is-landing');
                document.getElementById('auth-access-alert')?.classList.add('hidden');

                await loadProjectHandler(project);

                if (params.has('linked')) {
                    params.delete('linked');
                    const cleanQuery = params.toString();
                    const cleanUrl = `${window.location.pathname}${cleanQuery ? '?' + cleanQuery : ''}`;
                    window.history.replaceState({}, document.title, cleanUrl);
                }
            } finally {
                isLoadingSharedProject = false;
            }
        };

        checkSharedProjectUrl();
    }
};
