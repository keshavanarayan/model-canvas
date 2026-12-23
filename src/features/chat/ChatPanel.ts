import * as THREE from 'three';
import * as OBC from '@thatopen/components';
import { eventBus } from '../../shared/EventBus';
import { formatDate } from '../../shared/Utilities';
import { getColorForUser, showToast } from '../../shared/DOMUtils';
import { getCurrentUser } from '../../core/AuthService';
import { 
    fetchProjectMessages, 
    saveProjectMessage, 
    type ProjectChatMessage, 
    type ChatViewpoint 
} from './ChatService';
import { MentionAutocomplete, formatMentions } from '../../shared/mentions/MentionAutocomplete';
import { fetchProjectCollaborators, buildCollaboratorInfo } from '../../shared/ProjectCollaborators';
import chatMessageItemHtml from './chat-message-item.html?raw';
import './chat.css';

/**
 * Mounts the Project Chat card into the left sidebar stack.
 * Reveals the Chat button on the toolbar if present.
 */
export function mountChatUI(_parent: HTMLElement | null = document.getElementById('app') || document.body): void {
    // Disabled: Standalone chat card removed from left sidebar in favor of unified issue discussion
    return;
}

/**
 * ChatPanel
 * Completely decoupled controller for project-wide chat discussions.
 */
export class ChatPanel {
    private world: OBC.World;

    private card: HTMLElement;
    private btnCollapse: HTMLButtonElement | null = null;
    private btnFullscreen: HTMLButtonElement;

    private messagesList: HTMLElement;
    private emptyHint: HTMLElement;

    private composerInput: HTMLTextAreaElement;
    private btnSend: HTMLButtonElement;
    private btnAttach: HTMLButtonElement;
    private inputFile: HTMLInputElement;
    private btnCamera: HTMLButtonElement;

    private pendingPreview: HTMLElement;
    private pendingFilename: HTMLElement;
    private btnRemovePending: HTMLButtonElement;

    private projectId: string | null = null;
    private currentUser: any = null;
    private rawCollaboratorEmails: string[] = [];

    private pendingViewpoint: ChatViewpoint | null = null;
    private pendingAttachmentUrl: string | null = null;
    private mentionAutocomplete: MentionAutocomplete;

    constructor(world: OBC.World, _container?: HTMLElement) {
        mountChatUI();
        this.world = world;

        this.card = document.getElementById('chat-card') || document.createElement('div');
        this.btnCollapse = document.getElementById('btn-chat-collapse') as HTMLButtonElement | null;
        this.btnFullscreen = (document.getElementById('btn-chat-fullscreen') as HTMLButtonElement) || document.createElement('button');

        this.messagesList = document.getElementById('chat-messages-list') || document.createElement('div');
        this.emptyHint = document.getElementById('chat-empty-hint') || document.createElement('div');

        this.composerInput = (document.getElementById('chat-composer-input') as HTMLTextAreaElement) || document.createElement('textarea');
        this.btnSend = (document.getElementById('btn-chat-send') as HTMLButtonElement) || document.createElement('button');
        this.btnAttach = (document.getElementById('btn-chat-attach') as HTMLButtonElement) || document.createElement('button');
        this.inputFile = (document.getElementById('input-chat-file') as HTMLInputElement) || document.createElement('input');
        this.btnCamera = (document.getElementById('btn-chat-camera') as HTMLButtonElement) || document.createElement('button');

        this.pendingPreview = document.getElementById('chat-pending-preview') || document.createElement('div');
        this.pendingFilename = document.getElementById('chat-pending-filename') || document.createElement('div');
        this.btnRemovePending = (document.getElementById('btn-chat-remove-attachment') as HTMLButtonElement) || document.createElement('button');

        const composerWrap = this.card.querySelector('.chat-composer-input-row') as HTMLElement | null;
        this.mentionAutocomplete = new MentionAutocomplete(this.composerInput, composerWrap || undefined);

        this.initEvents();
    }

    private initEvents(): void {
        // Fullscreen toggle
        if (this.btnFullscreen) {
            this.btnFullscreen.onclick = (e) => {
                e.stopPropagation();
                this.card.classList.toggle('fullscreen');
                const isFs = this.card.classList.contains('fullscreen');
                this.btnFullscreen.querySelector('.icon-expand')?.classList.toggle('hidden', isFs);
                this.btnFullscreen.querySelector('.icon-collapse')?.classList.toggle('hidden', !isFs);
            };
        }

        // Collapse button
        if (this.btnCollapse) {
            this.btnCollapse.onclick = (e) => {
                e.stopPropagation();
                this.collapse();
            };
        }

        // Send message
        if (this.btnSend) {
            this.btnSend.onclick = () => this.handleSendMessage();
        }

        // Composer keydown
        if (this.composerInput) {
            this.composerInput.onkeydown = (e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    this.handleSendMessage();
                }
            };
        }

        // Attach file
        if (this.btnAttach && this.inputFile) {
            this.btnAttach.onclick = () => this.inputFile.click();
            this.inputFile.onchange = () => {
                const file = this.inputFile.files?.[0];
                if (!file) return;

                const reader = new FileReader();
                reader.onload = () => {
                    this.pendingAttachmentUrl = reader.result as string;
                    this.showPendingAttachment(file.name);
                };
                reader.readAsDataURL(file);
            };
        }

        // Attach camera viewpoint
        if (this.btnCamera) {
            this.btnCamera.onclick = () => {
                const cam = this.world.camera.three;
                const controls = this.world.camera.controls as any;
                const target = controls?.getTarget ? controls.getTarget(new THREE.Vector3()) : new THREE.Vector3();

                this.pendingViewpoint = {
                    cameraPosition: { x: cam.position.x, y: cam.position.y, z: cam.position.z },
                    target: { x: target.x, y: target.y, z: target.z }
                };

                this.showPendingAttachment('3D Camera Viewpoint');
            };
        }

        // Remove pending attachment
        if (this.btnRemovePending) {
            this.btnRemovePending.onclick = () => {
                this.clearPendingAttachment();
            };
        }

        // System Events (Decoupled via EventBus)
        eventBus.on('PROJECT_LOADED', async (project: any) => {
            this.projectId = project?.id || null;
            this.currentUser = await getCurrentUser();
            this.card.classList.remove('hidden');

            // Independently fetch collaborators for the project
            if (this.projectId) {
                fetchProjectCollaborators(this.projectId)
                    .then(emails => {
                        this.rawCollaboratorEmails = emails;
                        this.updateCollaboratorList();
                    })
                    .catch(() => {});
            }

            await this.loadProjectMessages();
        });

        // Optionally enrich with comment authors if CommentFeature is active
        eventBus.on('COMMENTS_LOADED', (comments: any[]) => {
            this.updateCollaboratorList(comments);
        });

        eventBus.on('UI_NAVIGATE_HOME', () => {
            this.projectId = null;
            this.card.classList.add('hidden', 'collapsed');
            document.body.classList.remove('has-chat-open');
            this.clearChat();
        });

        eventBus.on('UI_EXPAND_CHAT', () => this.expand());
        eventBus.on('UI_COLLAPSE_CHAT', () => this.collapse());
        eventBus.on('UI_TOGGLE_CHAT', () => this.toggle());
    }

    public expand(): void {
        this.card.classList.remove('collapsed', 'hidden');
        document.body.classList.add('has-chat-open');
        this.composerInput?.focus();
        this.scrollToBottom();
    }

    public collapse(): void {
        this.card.classList.add('collapsed');
        this.card.classList.remove('fullscreen');
        document.body.classList.remove('has-chat-open');
        this.btnFullscreen?.querySelector('.icon-expand')?.classList.remove('hidden');
        this.btnFullscreen?.querySelector('.icon-collapse')?.classList.add('hidden');
    }

    public toggle(): void {
        if (this.card.classList.contains('collapsed')) {
            this.expand();
        } else {
            this.collapse();
        }
    }

    private updateCollaboratorList(comments: any[] = []): void {
        const list = buildCollaboratorInfo(this.rawCollaboratorEmails, comments, this.currentUser);
        this.mentionAutocomplete.setCollaborators(list);
    }

    private async loadProjectMessages(): Promise<void> {
        if (!this.projectId) return;

        this.messagesList.innerHTML = `
            <div class="chat-loading-state">
                <span>Loading project chat...</span>
            </div>
        `;

        const messages = await fetchProjectMessages(this.projectId);
        this.renderMessages(messages);
    }

    private renderMessages(messages: ProjectChatMessage[]): void {
        this.messagesList.innerHTML = '';

        if (!messages || messages.length === 0) {
            this.emptyHint?.classList.remove('hidden');
            return;
        }

        this.emptyHint?.classList.add('hidden');
        messages.forEach(msg => {
            const el = this.createMessageElement(msg);
            this.messagesList.appendChild(el);
        });

        this.scrollToBottom();
    }

    private createMessageElement(msg: ProjectChatMessage): HTMLElement {
        const temp = document.createElement('div');
        temp.innerHTML = chatMessageItemHtml;
        const el = temp.firstElementChild as HTMLElement;

        el.dataset.id = msg.id;
        const isOwn = Boolean(this.currentUser && (msg.user_id === this.currentUser.id || msg.author_email === this.currentUser.email));
        el.classList.toggle('is-own-message', isOwn);

        // Avatar
        const avatar = el.querySelector('.chat-msg-avatar') as HTMLElement | null;
        if (avatar) {
            const userColor = getColorForUser(msg.author_email);
            avatar.style.setProperty('--user-color', userColor);
            const initials = (msg.author_name || 'U')
                .split(' ')
                .map(n => n[0])
                .slice(0, 2)
                .join('')
                .toUpperCase();
            avatar.textContent = initials;
        }

        // Author name
        const authorEl = el.querySelector('.chat-msg-author');
        if (authorEl) {
            authorEl.textContent = msg.author_name || msg.author_email || 'Member';
        }

        // Role tag
        const roleEl = el.querySelector('.chat-msg-role');
        if (roleEl) {
            const role = msg.role || (isOwn ? 'Author' : 'Member');
            roleEl.textContent = role.toUpperCase();
        }

        // Time
        const timeEl = el.querySelector('.chat-msg-time');
        if (timeEl) {
            timeEl.textContent = formatDate(msg.created_at);
        }

        // Text with @mention formatting
        const textEl = el.querySelector('.chat-msg-text');
        if (textEl) {
            textEl.innerHTML = formatMentions(msg.message);
        }

        // Viewpoint button
        const vpWrap = el.querySelector('.chat-msg-viewpoint') as HTMLElement | null;
        if (vpWrap && msg.viewpoint) {
            vpWrap.classList.remove('hidden');
            const vpBtn = vpWrap.querySelector('.chat-viewpoint-pill') as HTMLButtonElement | null;
            if (vpBtn) {
                vpBtn.onclick = (e) => {
                    e.stopPropagation();
                    this.flyToViewpoint(msg.viewpoint!);
                };
            }
        }

        // Attachment link
        const attWrap = el.querySelector('.chat-msg-attachment') as HTMLElement | null;
        if (attWrap && msg.attachment_url) {
            attWrap.classList.remove('hidden');
            const link = attWrap.querySelector('.chat-msg-link') as HTMLAnchorElement | null;
            if (link) {
                link.href = msg.attachment_url;
                if (msg.attachment_url.startsWith('data:image')) {
                    const img = document.createElement('img');
                    img.src = msg.attachment_url;
                    img.alt = 'Attached image';
                    img.className = 'chat-msg-thumb';
                    attWrap.replaceChildren(img);
                }
            }
        }

        return el;
    }

    private flyToViewpoint(vp: ChatViewpoint): void {
        const controls = this.world.camera.controls as any;
        if (controls?.setLookAt) {
            controls.setLookAt(
                vp.cameraPosition.x,
                vp.cameraPosition.y,
                vp.cameraPosition.z,
                vp.target.x,
                vp.target.y,
                vp.target.z,
                true
            );
            showToast('Flying to 3D viewpoint...', 'info');
        }
    }

    private async handleSendMessage(): Promise<void> {
        const text = this.composerInput.value.trim();
        if (!text && !this.pendingViewpoint && !this.pendingAttachmentUrl) return;
        if (!this.projectId) {
            showToast('Open a cloud project to start chatting.', 'info');
            return;
        }

        const msg = await saveProjectMessage(this.projectId, text || 'Attached viewpoint', {
            attachmentUrl: this.pendingAttachmentUrl || undefined,
            viewpoint: this.pendingViewpoint || undefined,
            user: this.currentUser
        });

        if (msg) {
            this.emptyHint?.classList.add('hidden');
            const el = this.createMessageElement(msg);
            this.messagesList.appendChild(el);
            this.scrollToBottom();
        }

        this.composerInput.value = '';
        this.clearPendingAttachment();
    }

    private showPendingAttachment(name: string): void {
        this.pendingPreview.classList.remove('hidden');
        this.pendingFilename.textContent = name;
        this.btnCamera?.classList.add('has-attachment');
    }

    private clearPendingAttachment(): void {
        this.pendingViewpoint = null;
        this.pendingAttachmentUrl = null;
        if (this.inputFile) this.inputFile.value = '';
        this.pendingPreview.classList.add('hidden');
        this.btnCamera?.classList.remove('has-attachment');
    }

    private clearChat(): void {
        this.messagesList.innerHTML = '';
        this.emptyHint?.classList.remove('hidden');
        this.clearPendingAttachment();
    }

    private scrollToBottom(): void {
        const stream = this.card.querySelector('.chat-messages-stream');
        if (stream) {
            requestAnimationFrame(() => {
                stream.scrollTop = stream.scrollHeight;
            });
        }
    }
}
