import * as OBC from '@thatopen/components';
import { type Comment, type CommentReply } from '../../shared/Types';
import { formatDate } from '../../shared/Utilities';
import { getColorForUser, showToast } from '../../shared/DOMUtils';
import { fetchCommentReplies, saveCommentReply, updateCommentReply, deleteCommentReply, updateComment } from './CommentService';
import { CommentManager } from './CommentManager';
import { getCurrentUser } from '../../core/AuthService';
import { eventBus } from '../../shared/EventBus';
import threadMessageHtml from './comment-thread-message.html?raw';
import { MentionAutocomplete, formatMentions, type CollaboratorInfo, type IssueMentionInfo } from '../../shared/mentions/MentionAutocomplete';

/**
 * CommentThreadController manages the dedicated discussion column for a single review issue.
 * Enables live back-and-forth messaging between users and partners with direct issue resolution.
 */
export class CommentThreadController {
    private container: HTMLElement;
    private threadColumn: HTMLElement;
    private world: OBC.World;
    private commentManager: CommentManager;

    private activeComment: Comment | null = null;
    private currentUser: any = null;

    // Header elements
    private titleEl: HTMLElement;
    private priorityEl: HTMLElement;
    private btnResolve: HTMLButtonElement;
    private btnClose: HTMLButtonElement;
    private btnBack: HTMLButtonElement;

    // Viewpoint elements
    private vpAuthor: HTMLElement;
    private vpMeta: HTMLElement;
    private btnFlyView: HTMLButtonElement;

    // Note elements
    private noteDesc: HTMLElement;
    private noteDate: HTMLElement;
    private noteClash: HTMLElement;

    // Message stream
    private streamEl: HTMLElement;
    private repliesListEl: HTMLElement;
    private emptyRepliesHint: HTMLElement;

    // Composer elements
    private composerInput: HTMLTextAreaElement;
    private btnSend: HTMLButtonElement;
    private btnAttach: HTMLButtonElement;
    private inputAttachment: HTMLInputElement;
    private btnCamera: HTMLButtonElement;

    private pendingAttachmentUrl: string | null = null;
    private mentionAutocomplete: MentionAutocomplete;

    public onStatusChange?: (comment: Comment) => void;
    public onReplyAdded?: (commentId: string, replyCount: number) => void;

    constructor(
        container: HTMLElement,
        world: OBC.World,
        commentManager: CommentManager
    ) {
        this.container = container;
        this.world = world;
        this.commentManager = commentManager;

        this.threadColumn = container.querySelector('#comments-thread-column') as HTMLElement;
        this.titleEl = container.querySelector('#thread-issue-title') as HTMLElement;
        this.priorityEl = container.querySelector('#thread-priority-badge') as HTMLElement;
        this.btnResolve = container.querySelector('#btn-thread-resolve') as HTMLButtonElement;
        this.btnClose = container.querySelector('#btn-thread-close') as HTMLButtonElement;
        this.btnBack = container.querySelector('#btn-thread-back') as HTMLButtonElement;

        this.vpAuthor = container.querySelector('#thread-vp-author') as HTMLElement;
        this.vpMeta = container.querySelector('#thread-vp-meta') as HTMLElement;
        this.btnFlyView = container.querySelector('#btn-thread-fly-view') as HTMLButtonElement;

        this.noteDesc = container.querySelector('#thread-note-desc') as HTMLElement;
        this.noteDate = container.querySelector('#thread-note-date') as HTMLElement;
        this.noteClash = container.querySelector('#thread-note-clash') as HTMLElement;

        this.streamEl = container.querySelector('#thread-messages-stream') as HTMLElement;
        this.repliesListEl = container.querySelector('#thread-replies-list') as HTMLElement;
        this.emptyRepliesHint = container.querySelector('#thread-empty-replies') as HTMLElement;

        this.composerInput = container.querySelector('#thread-composer-input') as HTMLTextAreaElement;
        this.btnSend = container.querySelector('#btn-thread-send') as HTMLButtonElement;
        this.btnAttach = container.querySelector('#btn-thread-attach') as HTMLButtonElement;
        this.inputAttachment = container.querySelector('#input-thread-file') as HTMLInputElement;
        this.btnCamera = container.querySelector('#btn-thread-camera') as HTMLButtonElement;

        const composerInputWrap = this.threadColumn.querySelector('.thread-composer-input-row') as HTMLElement | null;
        this.mentionAutocomplete = new MentionAutocomplete(this.composerInput, composerInputWrap || undefined);

        this.initEventListeners();
    }

    public setCollaborators(collaborators: CollaboratorInfo[]): void {
        this.mentionAutocomplete.setCollaborators(collaborators);
    }

    public setIssues(issues: IssueMentionInfo[]): void {
        this.mentionAutocomplete.setIssues(issues);
    }

    private initEventListeners(): void {
        // Issue reference tag navigation
        if (this.streamEl) {
            this.streamEl.addEventListener('click', (e: MouseEvent) => {
                const target = e.target as HTMLElement | null;
                const tag = target?.closest('.chat-issue-tag') as HTMLElement | null;
                if (!tag) return;
                e.stopPropagation();

                const issueId = tag.dataset.issueId;
                const indexStr = tag.dataset.issueIndex;
                const index = indexStr ? parseInt(indexStr, 10) : undefined;
                eventBus.emit('NAVIGATE_TO_ISSUE', { id: issueId, index });
            });
        }
        if (this.btnClose) {
            this.btnClose.onclick = () => this.closeThread();
        }

        if (this.btnBack) {
            this.btnBack.onclick = () => this.closeThread();
        }

        if (this.btnFlyView) {
            this.btnFlyView.onclick = (e) => {
                e.stopPropagation();
                if (this.activeComment) {
                    this.commentManager.flyToComment(this.activeComment);
                    eventBus.emit('COMMENT_SELECTED', this.activeComment);
                }
            };
        }

        if (this.btnResolve) {
            this.btnResolve.onclick = async (e) => {
                e.stopPropagation();
                if (!this.activeComment) return;

                const nextCompleted = !this.activeComment.is_completed;
                const label = this.btnResolve.querySelector('.thread-resolve-label');
                if (label) label.textContent = '...';
                this.btnResolve.disabled = true;

                const ok = await updateComment(this.activeComment.id, { is_completed: nextCompleted });
                if (ok) {
                    this.activeComment.is_completed = nextCompleted;
                    this.updateResolutionUI(nextCompleted);
                    this.onStatusChange?.(this.activeComment);
                    eventBus.emit('COMMENT_STATUS_CHANGED', { id: this.activeComment.id, is_completed: nextCompleted });

                    const statusMsg = nextCompleted ? 'Marked issue as Resolved ✓' : 'Reopened issue';
                    showToast(statusMsg, 'success');
                } else {
                    showToast('Failed to update issue status.', 'error');
                }
                this.btnResolve.disabled = false;
            };
        }

        if (this.btnSend) {
            this.btnSend.onclick = () => this.sendReply();
        }

        if (this.composerInput) {
            this.composerInput.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    this.sendReply();
                }
            });
        }

        if (this.btnAttach && this.inputAttachment) {
            this.btnAttach.onclick = () => this.inputAttachment.click();
            this.inputAttachment.onchange = () => {
                const file = this.inputAttachment.files?.[0];
                if (!file) return;

                const reader = new FileReader();
                reader.onload = () => {
                    this.pendingAttachmentUrl = reader.result as string;
                    this.btnAttach.classList.add('has-attachment');
                    this.btnAttach.title = `Attached: ${file.name}`;
                    showToast(`Attached file: ${file.name}`, 'info');
                };
                reader.readAsDataURL(file);
            };
        }

        if (this.btnCamera) {
            this.btnCamera.onclick = () => {
                if (!this.world?.renderer?.three?.domElement) return;
                try {
                    const canvas = this.world.renderer.three.domElement;
                    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
                    this.pendingAttachmentUrl = dataUrl;
                    this.btnCamera.classList.add('has-attachment');
                    this.btnCamera.title = 'Attached current 3D viewport';
                    showToast('Captured 3D perspective to message', 'info');
                } catch (e) {
                    console.warn('[CommentThreadController] Viewport capture failed:', e);
                }
            };
        }
    }

    public async openThread(comment: Comment): Promise<void> {
        this.activeComment = comment;
        if (!this.currentUser) {
            this.currentUser = await getCurrentUser();
        }

        // Header info
        if (this.titleEl) {
            this.titleEl.textContent = comment.title;
        }

        const priority = (comment.priority || 'medium').toLowerCase();
        if (this.priorityEl) {
            this.priorityEl.textContent = priority;
            this.priorityEl.className = `comment-priority-badge ${priority}`;
        }

        this.updateResolutionUI(Boolean(comment.is_completed));

        // 3D Viewpoint Card
        if (this.vpAuthor) {
            this.vpAuthor.textContent = `Author: ${comment.author_name || comment.author_email || 'Anonymous'}`;
        }
        if (this.vpMeta) {
            this.vpMeta.textContent = `Pin: (${comment.x.toFixed(1)}, ${comment.y.toFixed(1)}, ${comment.z.toFixed(1)}) • ${formatDate(comment.created_at)}`;
        }

        // Initial Note
        if (this.noteDesc) {
            this.noteDesc.innerHTML = formatMentions(comment.description || 'No description provided');
        }
        if (this.noteDate) {
            this.noteDate.textContent = formatDate(comment.created_at);
        }

        if (this.noteClash) {
            if (comment.clash_data) {
                this.noteClash.classList.remove('hidden');
                this.noteClash.textContent = `Collision: ${comment.clash_data.sourceLayer || 'A'} × ${comment.clash_data.targetLayer || 'B'}`;
            } else {
                this.noteClash.classList.add('hidden');
            }
        }

        // Load Discussion Messages
        if (this.repliesListEl) {
            this.repliesListEl.innerHTML = `
                <div class="thread-loading-state">
                    <div class="comments-loading-spinner sm"></div>
                    <span>Loading discussion...</span>
                </div>
            `;
        }

        // Open Thread Column
        this.threadColumn.classList.remove('hidden');
        this.container.classList.add('has-active-thread');
        this.container.parentElement?.classList.add('has-active-thread');
        eventBus.emit('UI_COLLAPSE_HIERARCHY');
        eventBus.emit('THREAD_OPENED', comment);

        try {
            const replies = await fetchCommentReplies(comment.id);
            this.renderReplies(replies);
            this.onReplyAdded?.(comment.id, replies.length);
        } catch (e) {
            console.error('[CommentThreadController] Failed to load replies:', e);
            this.renderReplies([]);
        }

        this.scrollToBottom();
        this.composerInput?.focus();
    }

    public closeThread(): void {
        this.threadColumn.classList.add('hidden');
        this.container.classList.remove('has-active-thread');
        this.container.parentElement?.classList.remove('has-active-thread');
        this.activeComment = null;
        this.clearPendingAttachments();
        eventBus.emit('THREAD_CLOSED');
    }

    public getActiveCommentId(): string | null {
        return this.activeComment?.id || null;
    }

    private updateResolutionUI(isResolved: boolean): void {
        if (!this.btnResolve) return;
        this.btnResolve.classList.toggle('resolved', isResolved);
        const label = this.btnResolve.querySelector('.thread-resolve-label');
        if (label) {
            label.textContent = isResolved ? 'Resolved ✓' : 'Resolve Issue';
        }
        this.btnResolve.title = isResolved ? 'Click to Reopen Issue' : 'Click to Mark Issue as Resolved';
    }

    private renderReplies(replies: CommentReply[]): void {
        if (!this.repliesListEl) return;
        this.repliesListEl.innerHTML = '';

        if (replies.length === 0) {
            if (this.emptyRepliesHint) this.emptyRepliesHint.classList.remove('hidden');
            return;
        }

        if (this.emptyRepliesHint) this.emptyRepliesHint.classList.add('hidden');

        replies.forEach(reply => {
            const msgEl = this.createReplyElement(reply);
            this.repliesListEl.appendChild(msgEl);
        });

        this.scrollToBottom();
    }

    private createReplyElement(reply: CommentReply): HTMLElement {
        const temp = document.createElement('div');
        temp.innerHTML = threadMessageHtml;
        const el = temp.firstElementChild as HTMLElement;

        el.dataset.id = reply.id;
        const isOwn = Boolean(this.currentUser && (reply.user_id === this.currentUser.id || reply.author_email === this.currentUser.email));
        el.classList.toggle('is-own-message', isOwn);

        const avatar = el.querySelector('.thread-msg-avatar') as HTMLElement;
        if (avatar) {
            const userColor = getColorForUser(reply.author_email);
            avatar.style.setProperty('--user-color', userColor);
            const initials = (reply.author_name || 'U')
                .split(' ')
                .map(n => n[0])
                .slice(0, 2)
                .join('')
                .toUpperCase();
            avatar.textContent = initials;
        }

        const authorEl = el.querySelector('.thread-msg-author') as HTMLElement;
        if (authorEl) {
            authorEl.textContent = reply.author_name || reply.author_email || 'Member';
        }

        const roleEl = el.querySelector('.thread-msg-role') as HTMLElement;
        if (roleEl) {
            const role = reply.role || (isOwn ? 'Author' : 'Member');
            roleEl.textContent = role.toUpperCase();
            roleEl.className = `thread-msg-role ${role.toLowerCase()}`;
        }

        const timeEl = el.querySelector('.thread-msg-time') as HTMLElement;
        if (timeEl) {
            timeEl.textContent = formatDate(reply.created_at);
        }

        const textEl = el.querySelector('.thread-msg-text') as HTMLElement;
        if (textEl) {
            textEl.innerHTML = formatMentions(reply.message);
        }

        const actionsEl = el.querySelector('.thread-msg-actions') as HTMLElement | null;
        if (actionsEl && isOwn) {
            actionsEl.classList.remove('hidden');
            const editBtn = actionsEl.querySelector('.thread-msg-edit') as HTMLButtonElement | null;
            const deleteBtn = actionsEl.querySelector('.thread-msg-delete') as HTMLButtonElement | null;

            if (editBtn && textEl) {
                editBtn.onclick = (e) => {
                    e.stopPropagation();
                    if (el.querySelector('.thread-msg-edit-box')) return;

                    const editBox = document.createElement('div');
                    editBox.className = 'thread-msg-edit-box';
                    const textarea = document.createElement('textarea');
                    textarea.className = 'comment-edit-textarea';
                    textarea.value = reply.message;
                    textarea.rows = 2;

                    const btnRow = document.createElement('div');
                    btnRow.className = 'comment-edit-actions';
                    const saveBtn = document.createElement('button');
                    saveBtn.className = 'pill-btn primary xs';
                    saveBtn.type = 'button';
                    saveBtn.textContent = 'Save';
                    const cancelBtn = document.createElement('button');
                    cancelBtn.className = 'pill-btn secondary xs';
                    cancelBtn.type = 'button';
                    cancelBtn.textContent = 'Cancel';

                    btnRow.append(saveBtn, cancelBtn);
                    editBox.append(textarea, btnRow);

                    textEl.classList.add('hidden');
                    textEl.parentElement?.insertBefore(editBox, textEl.nextSibling);
                    textarea.focus();

                    cancelBtn.onclick = () => {
                        editBox.remove();
                        textEl.classList.remove('hidden');
                    };

                    saveBtn.onclick = async () => {
                        const nextMsg = textarea.value.trim();
                        if (!nextMsg) return;
                        saveBtn.disabled = true;
                        const ok = await updateCommentReply(reply.comment_id, reply.id, nextMsg);
                        if (ok) {
                            reply.message = nextMsg;
                            textEl.innerHTML = formatMentions(nextMsg);
                            editBox.remove();
                            textEl.classList.remove('hidden');
                        } else {
                            saveBtn.disabled = false;
                            showToast('Failed to update reply.', 'error');
                        }
                    };
                };
            }

            if (deleteBtn) {
                deleteBtn.onclick = async (e) => {
                    e.stopPropagation();
                    const ok = await deleteCommentReply(reply.comment_id, reply.id);
                    if (ok) {
                        el.remove();
                        const remainingCount = this.repliesListEl?.querySelectorAll('.thread-msg-item').length || 0;
                        if (remainingCount === 0 && this.emptyRepliesHint) {
                            this.emptyRepliesHint.classList.remove('hidden');
                        }
                        if (this.activeComment) {
                            this.activeComment.reply_count = remainingCount;
                            this.onReplyAdded?.(this.activeComment.id, remainingCount);
                        }
                    } else {
                        showToast('Failed to delete reply.', 'error');
                    }
                };
            }
        }

        const attachmentEl = el.querySelector('.thread-msg-attachment') as HTMLElement;
        if (attachmentEl && reply.attachment_url) {
            attachmentEl.classList.remove('hidden');
            const link = attachmentEl.querySelector('.thread-msg-link') as HTMLAnchorElement;
            if (link) {
                link.href = reply.attachment_url;
                if (reply.attachment_url.startsWith('data:image')) {
                    const img = document.createElement('img');
                    img.src = reply.attachment_url;
                    img.alt = 'Attached 3D view';
                    img.className = 'thread-msg-thumb';
                    attachmentEl.replaceChildren(img);
                }
            }
        }

        return el;
    }

    private async sendReply(): Promise<void> {
        if (!this.activeComment || !this.composerInput) return;
        const message = this.composerInput.value.trim();
        if (!message && !this.pendingAttachmentUrl) return;

        this.btnSend.disabled = true;
        const originalText = this.btnSend.textContent;
        this.btnSend.textContent = '...';

        try {
            const attachment = this.pendingAttachmentUrl || undefined;
            const saved = await saveCommentReply(
                this.activeComment.id,
                message || (attachment ? 'Shared an attachment' : ''),
                attachment,
                this.currentUser
            );

            if (saved) {
                this.composerInput.value = '';
                this.clearPendingAttachments();

                if (this.emptyRepliesHint) {
                    this.emptyRepliesHint.classList.add('hidden');
                }

                const msgEl = this.createReplyElement(saved);
                this.repliesListEl.appendChild(msgEl);
                this.scrollToBottom();

                const newCount = this.repliesListEl.querySelectorAll('.thread-msg-item').length;
                this.activeComment.reply_count = newCount;
                this.onReplyAdded?.(this.activeComment.id, newCount);

                showToast('Message sent to thread', 'success');
            } else {
                showToast('Could not send message.', 'error');
            }
        } finally {
            this.btnSend.disabled = false;
            this.btnSend.textContent = originalText;
        }
    }

    private clearPendingAttachments(): void {
        this.pendingAttachmentUrl = null;
        if (this.inputAttachment) this.inputAttachment.value = '';
        this.btnAttach?.classList.remove('has-attachment');
        this.btnCamera?.classList.remove('has-attachment');
        if (this.btnAttach) this.btnAttach.title = 'Attach image or PDF';
        if (this.btnCamera) this.btnCamera.title = 'Attach current camera view';
    }

    private scrollToBottom(): void {
        requestAnimationFrame(() => {
            if (this.streamEl) {
                this.streamEl.scrollTop = this.streamEl.scrollHeight;
            }
        });
    }
}
