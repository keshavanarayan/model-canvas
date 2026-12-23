import { eventBus } from '../../shared/EventBus';
import { createCloseSvg } from '../../shared/Icons';
import { copyToClipboard, bindModalBackdrop, showToast } from '../../shared/DOMUtils';
import {
    shareProject,
    getProjectShares,
    revokeAccess,
    enablePublicShare,
    disablePublicShare,
    getStoredLinkedModels,
    deleteProject,
    updateProject
} from '../../core/ProjectService';
import {
    extractZohoFileId,
    grantZohoPermission,
    revokeZohoPermission
} from './ZohoWorkDriveSync';
import { supabase } from '../../core/Supabase';
import type { Project } from '../../shared/Types';
import { escapeHTML, validateEmail } from '../../shared/Utilities';

import projectShareModalHtml from './project-share-modal.html?raw';
import projectEditModalHtml from './project-edit-modal.html?raw';
import projectDeleteModalHtml from './project-delete-modal.html?raw';
import projectLinkModalHtml from './project-link-modal.html?raw';

export function mountProjectModals(parent: HTMLElement = document.getElementById('app') || document.body): void {
    if (document.getElementById('modal-project-access')) return;

    const wrapper = document.createElement('div');
    wrapper.id = 'project-modals-container';
    wrapper.innerHTML = [
        projectShareModalHtml,
        projectEditModalHtml,
        projectDeleteModalHtml,
        projectLinkModalHtml
    ].join('\n');

    parent.appendChild(wrapper);
}

/**
 * Manages the UI/modals for Project Sharing and Deletion.
 */
export class ProjectAccessManager {
    // Sharing Modal
    private modalShare: HTMLElement;
    private shareEmailInput: HTMLTextAreaElement;
    private shareInviteSection: HTMLElement;
    private btnSubmitShare: HTMLElement;
    private btnCloseShare: HTMLElement;
    private btnCloseShareCorner: HTMLElement | null;
    private accessListContainer: HTMLElement;
    private accessModalTitle: HTMLElement;
    private accessModalSubtitle: HTMLElement;
    private shareUrlInput: HTMLInputElement | null;
    private btnCopyShareUrl: HTMLElement | null;
    private btnEmailShareLink: HTMLElement | null;
    private sharePublicUrlInput: HTMLInputElement | null;
    private btnCopyPublicUrl: HTMLElement | null;
    private btnTogglePublicShare: HTMLButtonElement | null;
    private btnRegenPublicToken: HTMLElement | null;
    private sharePublicActiveBlock: HTMLElement | null;
    private sharePublicDisabledBlock: HTMLElement | null;
    private shareEmbedUrlInput: HTMLInputElement | null;
    private btnCopyEmbedUrl: HTMLElement | null;
    private btnCopyEmbedIframe: HTMLElement | null;
    private btnOpenEditUrl: HTMLElement | null = null;

    private activeProject: Project | null = null;
    private projectManager?: any;
    private activeLinkedQuery: string = '';

    constructor(projectManager?: any) {
        this.projectManager = projectManager;
        mountProjectModals();
        this.modalShare = document.getElementById('modal-project-access')!;
        this.shareEmailInput = document.getElementById('share-emails-input') as HTMLTextAreaElement;
        this.shareInviteSection = document.getElementById('share-invite-section')!;
        this.btnSubmitShare = document.getElementById('btn-submit-share')!;
        this.btnCloseShare = document.getElementById('btn-close-access')!;
        this.btnCloseShareCorner = document.getElementById('btn-close-access-corner');
        this.accessListContainer = document.getElementById('access-list')!;
        this.accessModalTitle = document.getElementById('access-modal-title')!;
        this.accessModalSubtitle = document.getElementById('access-modal-subtitle')!;
        this.shareUrlInput = document.getElementById('share-project-url-input') as HTMLInputElement;
        this.btnCopyShareUrl = document.getElementById('btn-copy-share-url');
        this.btnEmailShareLink = document.getElementById('btn-email-share-link');
        this.sharePublicUrlInput = document.getElementById('share-public-url-input') as HTMLInputElement | null;
        this.btnCopyPublicUrl = document.getElementById('btn-copy-public-url');
        this.btnTogglePublicShare = document.getElementById('btn-toggle-public-share') as HTMLButtonElement | null;
        this.btnRegenPublicToken = document.getElementById('btn-regen-public-token');
        this.sharePublicActiveBlock = document.getElementById('share-public-active-block');
        this.sharePublicDisabledBlock = document.getElementById('share-public-disabled-block');
        this.shareEmbedUrlInput = document.getElementById('share-embed-url-input') as HTMLInputElement | null;
        this.btnCopyEmbedUrl = document.getElementById('btn-copy-embed-url');
        this.btnCopyEmbedIframe = document.getElementById('btn-copy-embed-iframe');

        this.btnOpenEditUrl = document.getElementById('btn-open-edit-url');
        new ProjectLifecycleModals();

        // Zoho Guidance Modal
        const modalZohoGuide = document.getElementById('modal-zoho-share-guide');
        const btnCloseZohoGuide = document.getElementById('btn-close-zoho-guide');
        const btnCloseZohoGuideFooter = document.getElementById('btn-close-zoho-guide-footer');
        const closeZohoGuide = () => {
            modalZohoGuide?.classList.add('hidden');
            eventBus.emit('UI_MODAL_CLOSED');
        };
        bindModalBackdrop(modalZohoGuide, closeZohoGuide, [btnCloseZohoGuide, btnCloseZohoGuideFooter]);

        this.initListeners();
    }

    private initListeners() {
        // Event Listeners from UI
        eventBus.on('PROJECT_SHARE_REQUESTED', (project: Project) => this.showShareModal(project));

        // Share Modal Submit
        this.btnSubmitShare.onclick = () => this.handleShare();

        // Toggle Public Share
        if (this.btnTogglePublicShare) {
            this.btnTogglePublicShare.onclick = async () => {
                if (!this.activeProject) return;
                const isCurrentlyEnabled = Boolean(this.activeProject.public_token);
                try {
                    if (isCurrentlyEnabled) {
                        await disablePublicShare(this.activeProject.id);
                        this.activeProject.public_token = null;
                        this.updatePublicShareUI(null, true);
                        showToast('Public link disabled. Non-invited users cannot access.', 'info');
                    } else {
                        const newToken = await enablePublicShare(this.activeProject.id);
                        this.activeProject.public_token = newToken;
                        this.updatePublicShareUI(newToken, true);
                        showToast('Public link enabled! Anyone with this link can view.', 'success');
                    }
                } catch (err: any) {
                    console.error('[ProjectAccessManager] Public share toggle failed:', err);
                    showToast('Failed to update public share. Please run the Supabase SQL migration.', 'error');
                }
            };
        }

        // Regenerate Public Token
        if (this.btnRegenPublicToken) {
            this.btnRegenPublicToken.onclick = async () => {
                if (!this.activeProject) return;
                try {
                    const newToken = await enablePublicShare(this.activeProject.id);
                    this.activeProject.public_token = newToken;
                    this.updatePublicShareUI(newToken, true);
                    showToast('New public link generated. Old links are revoked.', 'success');
                } catch (err: any) {
                    console.error('[ProjectAccessManager] Regenerate token failed:', err);
                    showToast('Failed to regenerate public link.', 'error');
                }
            };
        }

        // Copy Share URLs
        if (this.btnCopyShareUrl) {
            this.btnCopyShareUrl.onclick = () => this.copyShareUrl();
        }
        if (this.btnCopyPublicUrl) {
            this.btnCopyPublicUrl.onclick = () => this.copyPublicUrl();
        }

        // Copy Embed Links
        if (this.btnCopyEmbedUrl) {
            this.btnCopyEmbedUrl.onclick = () => this.copyEmbedUrl();
        }
        if (this.btnCopyEmbedIframe) {
            this.btnCopyEmbedIframe.onclick = () => this.copyEmbedIframe();
        }

        // Email Share Link via mailto
        if (this.btnEmailShareLink) {
            this.btnEmailShareLink.onclick = () => this.emailShareLink();
        }

        // Modal dismissals via backdrop and buttons
        bindModalBackdrop(this.modalShare, () => this.hideShareModal(), [this.btnCloseShare, this.btnCloseShareCorner]);

        if (this.btnOpenEditUrl) {
            this.btnOpenEditUrl.onclick = () => {
                if (this.activeProject) {
                    eventBus.emit('PROJECT_EDIT_URL_REQUESTED', this.activeProject);
                }
            };
        }

        // Reset active project reference when modals close via global Escape in LayoutManager
        eventBus.on('UI_MODAL_CLOSED', () => {
            this.activeProject = null;
        });
    }

    // --- Share Logic ---

    private async showShareModal(project: Project) {
        this.activeProject = project;
        this.modalShare.classList.remove('hidden');

        // Extract any linked models (from project.linked_models, stored cache, or active session)
        const linkedIds: string[] = [];
        const linkedNames: string[] = [];

        const savedLinks = project.linked_models || getStoredLinkedModels(project.id);
        if (Array.isArray(savedLinks)) {
            for (const link of savedLinks) {
                if (link.id && link.id !== project.id && !linkedIds.includes(link.id)) {
                    linkedIds.push(link.id);
                    if (link.name) linkedNames.push(link.name);
                }
            }
        }

        if (this.projectManager && this.projectManager.currentProject?.id === project.id && this.projectManager.loadedModels) {
            for (const [id, modelObj] of this.projectManager.loadedModels.entries()) {
                if (id && id !== project.id && !linkedIds.includes(id)) {
                    linkedIds.push(id);
                    const name = (modelObj as any)?.userData?.projectName || (modelObj as any)?.name || 'Linked Model';
                    if (!linkedNames.includes(name)) linkedNames.push(name);
                }
            }
        }
        // Secondary linked models belong to the Supabase project record; keep URLs clean without query bloat
        this.activeLinkedQuery = '';

        // Update indicator UI in modal
        const indicatorEl = document.getElementById('share-linked-indicator');
        const textEl = document.getElementById('share-linked-names-text');
        if (indicatorEl && textEl) {
            if (linkedIds.length > 0) {
                indicatorEl.classList.remove('hidden');
                textEl.textContent = `Includes ${linkedIds.length} linked model${linkedIds.length > 1 ? 's' : ''}: ${linkedNames.join(', ')}`;
            } else {
                indicatorEl.classList.add('hidden');
            }
        }

        // Populate direct Prevue Collaborator URL (Private)
        const shareUrl = `${window.location.origin}/?project=${encodeURIComponent(project.id)}${this.activeLinkedQuery}`;
        if (this.shareUrlInput) {
            this.shareUrlInput.value = shareUrl;
        }

        const { data: { user } } = await supabase.auth.getUser();
        const isOwner = !!(user && user.id === project.user_id);

        // Update Public Link section
        this.updatePublicShareUI(project.public_token, isOwner);

        // UI Customization based on Ownership
        if (isOwner) {
            this.accessModalTitle.textContent = 'Share Project';
            this.accessModalSubtitle.textContent = 'Share with collaborators or generate public/embed links.';
            this.shareInviteSection.classList.remove('hidden');
            this.btnOpenEditUrl?.classList.remove('hidden');
        } else {
            this.accessModalTitle.textContent = 'Project Members';
            this.accessModalSubtitle.textContent = 'List of collaborators with comment access.';
            this.shareInviteSection.classList.add('hidden');
            this.btnOpenEditUrl?.classList.add('hidden');
        }

        this.shareEmailInput.value = '';
        this.renderAccessList(isOwner);
    }

    private updatePublicShareUI(publicToken: string | null | undefined, isOwner: boolean) {
        const hasToken = Boolean(publicToken);

        if (this.btnTogglePublicShare) {
            if (isOwner) {
                this.btnTogglePublicShare.classList.remove('hidden');
                if (hasToken) {
                    this.btnTogglePublicShare.textContent = 'Disable Public Link';
                    this.btnTogglePublicShare.className = 'pill-btn secondary sm share-toggle-pill';
                } else {
                    this.btnTogglePublicShare.textContent = 'Enable Public Link';
                    this.btnTogglePublicShare.className = 'pill-btn primary sm share-toggle-pill';
                }
            } else {
                this.btnTogglePublicShare.classList.add('hidden');
            }
        }

        if (this.btnRegenPublicToken) {
            if (isOwner && hasToken) {
                this.btnRegenPublicToken.classList.remove('hidden');
            } else {
                this.btnRegenPublicToken.classList.add('hidden');
            }
        }

        if (hasToken && this.activeProject) {
            this.sharePublicActiveBlock?.classList.remove('hidden');
            this.sharePublicDisabledBlock?.classList.add('hidden');

            const publicUrl = `${window.location.origin}/?project=${encodeURIComponent(this.activeProject.id)}&token=${encodeURIComponent(publicToken!)}${this.activeLinkedQuery}`;
            const embedUrl = `${window.location.origin}/?project=${encodeURIComponent(this.activeProject.id)}&token=${encodeURIComponent(publicToken!)}&embed=true${this.activeLinkedQuery}`;

            if (this.sharePublicUrlInput) {
                this.sharePublicUrlInput.value = publicUrl;
            }
            if (this.shareEmbedUrlInput) {
                this.shareEmbedUrlInput.value = embedUrl;
            }
        } else {
            this.sharePublicActiveBlock?.classList.add('hidden');
            this.sharePublicDisabledBlock?.classList.remove('hidden');
            if (this.sharePublicUrlInput) this.sharePublicUrlInput.value = '';
            if (this.shareEmbedUrlInput) this.shareEmbedUrlInput.value = '';
        }
    }

    private copyShareUrl() {
        if (!this.shareUrlInput || !this.shareUrlInput.value) return;
        copyToClipboard(this.shareUrlInput.value, 'Private collaborator link copied to clipboard!');
    }

    private copyPublicUrl() {
        if (!this.sharePublicUrlInput || !this.sharePublicUrlInput.value) return;
        copyToClipboard(this.sharePublicUrlInput.value, 'Public project link copied to clipboard!');
    }

    private copyEmbedUrl() {
        if (!this.shareEmbedUrlInput || !this.shareEmbedUrlInput.value) return;
        copyToClipboard(this.shareEmbedUrlInput.value, 'Embed link copied to clipboard!');
    }

    private copyEmbedIframe() {
        if (!this.activeProject) return;
        const embedUrl = this.shareEmbedUrlInput?.value || `${window.location.origin}/?project=${encodeURIComponent(this.activeProject.id)}&embed=true${this.activeLinkedQuery}`;
        const iframeSnippet = `<iframe src="${embedUrl}" width="100%" height="600" frameborder="0" allow="fullscreen" allowfullscreen></iframe>`;
        copyToClipboard(iframeSnippet, 'Embed <iframe> snippet copied to clipboard!');
    }

    private emailShareLink() {
        if (!this.activeProject) return;
        const shareUrl = `${window.location.origin}/?project=${encodeURIComponent(this.activeProject.id)}${this.activeLinkedQuery}`;
        const recipients = this.shareEmailInput?.value.trim() || '';
        const subject = encodeURIComponent(`Invitation to review 3D Model: ${this.activeProject.name}`);
        const body = encodeURIComponent(
            `Hello,\n\nYou have been invited to review the 3D model "${this.activeProject.name}" on Prevue.\n\n` +
            `Open the project here:\n${shareUrl}\n\n` +
            `Note: Please sign in with your invited email address to access the model.\n\nBest regards,\nSpacio Techtonics`
        );
        const mailtoUrl = recipients 
            ? `mailto:${encodeURIComponent(recipients)}?subject=${subject}&body=${body}`
            : `mailto:?subject=${subject}&body=${body}`;

        // Create temporary anchor and click to ensure OS triggers default email client without popup blockers
        const a = document.createElement('a');
        a.href = mailtoUrl;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        
        showToast('Opening email client...', 'success');
    }

    private hideShareModal() {
        this.modalShare.classList.add('hidden');
        this.activeProject = null;
        eventBus.emit('UI_MODAL_CLOSED');
    }

    private async handleShare() {
        if (!this.activeProject) return;
        const emailsRaw = this.shareEmailInput.value.trim();
        if (!emailsRaw) return;

        this.btnSubmitShare.textContent = 'Adding...';
        (this.btnSubmitShare as HTMLButtonElement).disabled = true;

        const emailList = emailsRaw.split(',').map(e => e.trim().toLowerCase()).filter(Boolean);
        if (emailList.length === 0) {
            this.btnSubmitShare.textContent = 'Add to Access List';
            (this.btnSubmitShare as HTMLButtonElement).disabled = false;
            return;
        }

        // Validate emails for disposable domains and spam patterns
        for (const email of emailList) {
            const check = validateEmail(email);
            if (!check.isValid) {
                showToast(`Cannot invite ${email}: ${check.error}`, 'warning');
                this.btnSubmitShare.textContent = 'Add to Access List';
                (this.btnSubmitShare as HTMLButtonElement).disabled = false;
                return;
            }
        }
        const zohoFileId = extractZohoFileId(this.activeProject.file_url);

        // If hosted on Zoho WorkDrive, verify WorkDrive permission first
        if (zohoFileId) {
            this.btnSubmitShare.textContent = 'Syncing WorkDrive...';
            const syncResults = await Promise.all(
                emailList.map(email => grantZohoPermission(zohoFileId, email))
            );
            const failures = syncResults.filter(r => !r.success);
            if (failures.length > 0) {
                showToast('Zoho WorkDrive policy restricts sharing private files. Opening options...', 'error');
                this.btnSubmitShare.textContent = 'Invite';
                (this.btnSubmitShare as HTMLButtonElement).disabled = false;

                // Open the dedicated Zoho Guidance Modal with action choices
                const modalZohoGuide = document.getElementById('modal-zoho-share-guide');
                modalZohoGuide?.classList.remove('hidden');
                return;
            }

            // If an automated external share link was established, update project.file_url in Supabase
            const generatedLink = syncResults.find(r => r.shareLink)?.shareLink;
            if (generatedLink && this.activeProject.file_url !== generatedLink) {
                this.activeProject.file_url = generatedLink;
                updateProject(this.activeProject.id, { file_url: generatedLink }).catch(err => {
                    console.warn('[ProjectAccessManager] Failed to update project file_url with share link:', err);
                });
            }
        }

        // Grant access on Prevue (adds project to collaborator's dashboard)
        this.btnSubmitShare.textContent = 'Saving...';
        const success = await shareProject(this.activeProject.id, emailList);

        if (success) {
            showToast('Collaborator added to project successfully!', 'success');
            this.shareEmailInput.value = '';
            this.renderAccessList(true);
        } else {
            showToast('Failed to record collaborator in project database.', 'error');
        }

        this.btnSubmitShare.textContent = 'Add to Access List';
        (this.btnSubmitShare as HTMLButtonElement).disabled = false;
    }

    private async renderAccessList(currentUserIsOwner: boolean = false) {
        if (!this.activeProject) return;
        this.accessListContainer.innerHTML = '<p class="no-projects-msg">Loading collaborators...</p>';

        const shares = await getProjectShares(this.activeProject.id);
        this.accessListContainer.innerHTML = '';

        // Add Owner first
        const ownerRow = document.createElement('div');
        ownerRow.className = 'access-member-item';
        ownerRow.innerHTML = `
            <div class="access-member-info">
                <span class="access-owner-label">Project Owner</span>
                <span class="access-admin-sub">(Administrative Access)</span>
            </div>
        `;
        this.accessListContainer.appendChild(ownerRow);

        if (shares.length === 0) {
            // If no shares, we still showed owner above
            return;
        }

        shares.forEach(share => {
            const row = document.createElement('div');
            row.className = 'access-member-item';

            row.innerHTML = `
                <span class="access-email-label">${escapeHTML(share.email)}</span>
                ${currentUserIsOwner ? `
                <button class="icon-btn sm access-revoke-btn revoke-btn" title="Revoke Access">
                    ${createCloseSvg(14)}
                </button>` : ''}
            `;

            if (currentUserIsOwner) {
                const btnRevoke = row.querySelector('.revoke-btn') as HTMLButtonElement;
                btnRevoke.onclick = async () => {
                    btnRevoke.disabled = true;

                    // Revoke in Supabase
                    const ok = await revokeAccess(share.id);
                    if (ok) {
                        // Revoke in Zoho WorkDrive if model is hosted there
                        const fileUrl = this.activeProject?.file_url || '';
                        const zohoFileId = extractZohoFileId(fileUrl);
                        if (zohoFileId) {
                            await revokeZohoPermission(zohoFileId, share.email);
                        }

                        showToast('Access revoked.', 'success');
                        this.renderAccessList(true);
                    } else {
                        btnRevoke.disabled = false;
                        showToast('Failed to revoke access.', 'error');
                    }
                };
            }

            this.accessListContainer.appendChild(row);
        });
    }

}

/**
 * ProjectLifecycleModals
 * Handles Edit Project Name and Delete Project confirmation modals.
 */
export class ProjectLifecycleModals {
    private modalDelete: HTMLElement | null = null;
    private deleteTitle: HTMLElement | null = null;
    private btnSubmitDelete: HTMLElement | null = null;
    private btnCancelDelete: HTMLElement | null = null;

    private modalEditUrl: HTMLElement | null = null;
    private editNameInput: HTMLInputElement | null = null;
    private editUrlInput: HTMLInputElement | null = null;
    private btnSubmitEditUrl: HTMLElement | null = null;
    private btnCancelEditUrl: HTMLElement | null = null;
    private btnCloseEditUrlCorner: HTMLElement | null = null;

    private activeProject: Project | null = null;

    constructor() {
        this.initDOM();
        this.initListeners();
    }

    private initDOM(): void {
        this.modalDelete = document.getElementById('modal-delete-project');
        this.deleteTitle = document.getElementById('delete-project-title');
        this.btnSubmitDelete = document.getElementById('btn-submit-delete-project');
        this.btnCancelDelete = document.getElementById('btn-cancel-delete-project');

        this.modalEditUrl = document.getElementById('modal-edit-url');
        this.editNameInput = document.getElementById('edit-project-name-input') as HTMLInputElement | null;
        this.editUrlInput = document.getElementById('edit-project-url-input') as HTMLInputElement | null;
        this.btnSubmitEditUrl = document.getElementById('btn-submit-edit-url');
        this.btnCancelEditUrl = document.getElementById('btn-cancel-edit-url');
        this.btnCloseEditUrlCorner = document.getElementById('btn-close-edit-url-corner');

        if (this.modalDelete) {
            bindModalBackdrop(this.modalDelete, () => this.hideDeleteModal(), [
                this.btnCancelDelete,
                document.getElementById('btn-close-delete-corner')
            ]);
        }

        if (this.modalEditUrl) {
            bindModalBackdrop(this.modalEditUrl, () => this.hideEditUrlModal(), [
                this.btnCancelEditUrl,
                this.btnCloseEditUrlCorner
            ]);
        }

        if (this.btnSubmitDelete) {
            this.btnSubmitDelete.onclick = () => this.handleDelete();
        }

        if (this.btnSubmitEditUrl) {
            this.btnSubmitEditUrl.onclick = () => this.handleEditSubmit();
        }
    }

    private initListeners(): void {
        eventBus.on('PROJECT_DELETE_REQUESTED', (project: Project) => this.showDeleteModal(project));
        eventBus.on('PROJECT_EDIT_URL_REQUESTED', (project: Project) => this.showEditUrlModal(project));
        eventBus.on('UI_MODAL_CLOSED', () => {
            this.activeProject = null;
        });
    }

    public showDeleteModal(project: Project): void {
        this.activeProject = project;
        if (this.deleteTitle) this.deleteTitle.textContent = `Delete "${project.name}"?`;
        if (this.btnSubmitDelete) {
            this.btnSubmitDelete.textContent = 'Delete';
            (this.btnSubmitDelete as HTMLButtonElement).disabled = false;
        }
        this.modalDelete?.classList.remove('hidden');
    }

    public hideDeleteModal(): void {
        this.modalDelete?.classList.add('hidden');
        if (this.btnSubmitDelete) {
            this.btnSubmitDelete.textContent = 'Delete';
            (this.btnSubmitDelete as HTMLButtonElement).disabled = false;
        }
        this.activeProject = null;
        eventBus.emit('UI_MODAL_CLOSED');
    }

    private async handleDelete(): Promise<void> {
        if (!this.activeProject) return;

        if (this.btnSubmitDelete) {
            this.btnSubmitDelete.textContent = 'Deleting...';
            (this.btnSubmitDelete as HTMLButtonElement).disabled = true;
        }

        try {
            const success = await deleteProject(this.activeProject.id);
            if (success) {
                showToast('Project deleted permanently.', 'success');
                eventBus.emit('PROJECT_REMOVED', this.activeProject.id);
                this.hideDeleteModal();
            } else {
                showToast('Failed to delete project.', 'error');
                if (this.btnSubmitDelete) {
                    this.btnSubmitDelete.textContent = 'Delete';
                    (this.btnSubmitDelete as HTMLButtonElement).disabled = false;
                }
            }
        } catch (err) {
            console.error('[ProjectLifecycleModals] Delete error:', err);
            showToast('Failed to delete project.', 'error');
            if (this.btnSubmitDelete) {
                this.btnSubmitDelete.textContent = 'Delete';
                (this.btnSubmitDelete as HTMLButtonElement).disabled = false;
            }
        }
    }

    public async showEditUrlModal(project?: Project): Promise<void> {
        if (project) this.activeProject = project;
        if (!this.activeProject) return;

        if (this.editNameInput) this.editNameInput.value = this.activeProject.name || '';

        const { data: { user } } = await supabase.auth.getUser();
        const isOwner = Boolean(user && user.id === this.activeProject.user_id);
        const groupSourceUrl = document.getElementById('group-edit-source-url');

        if (isOwner) {
            groupSourceUrl?.classList.remove('hidden');
            if (this.editUrlInput) this.editUrlInput.value = this.activeProject.file_url || '';
        } else {
            groupSourceUrl?.classList.add('hidden');
            if (this.editUrlInput) this.editUrlInput.value = '';
        }

        this.modalEditUrl?.classList.remove('hidden');
    }

    public hideEditUrlModal(): void {
        this.modalEditUrl?.classList.add('hidden');
        eventBus.emit('UI_MODAL_CLOSED');
    }

    private async handleEditSubmit(): Promise<void> {
        if (!this.activeProject) return;
        const newName = this.editNameInput?.value.trim();

        if (!newName) {
            showToast('Project name cannot be empty.', 'error');
            return;
        }

        if (this.btnSubmitEditUrl) {
            this.btnSubmitEditUrl.textContent = 'Saving...';
            (this.btnSubmitEditUrl as HTMLButtonElement).disabled = true;
        }

        const success = await updateProject(this.activeProject.id, {
            name: newName
        });

        if (success) {
            showToast('Project name updated successfully.', 'success');
            this.activeProject.name = newName;
            eventBus.emit('PROJECT_MODIFIED', this.activeProject);

            this.hideEditUrlModal();
            document.getElementById('modal-project-access')?.classList.add('hidden');
        } else {
            showToast('Failed to update project name.', 'error');
        }

        if (this.btnSubmitEditUrl) {
            this.btnSubmitEditUrl.textContent = 'Save Changes';
            (this.btnSubmitEditUrl as HTMLButtonElement).disabled = false;
        }
    }
}

