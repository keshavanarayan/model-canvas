import { type Comment } from '../../shared/Types';
import { escapeHTML, formatDate } from '../../shared/Utilities';
import { getColorForUser, showToast } from '../../shared/DOMUtils';
import { deleteComment, updateComment, fetchCommentReplies } from './CommentService';
import { CommentManager } from './CommentManager';
import { MarkupCanvasManager } from './MarkupCanvasManager';
import { eventBus } from '../../shared/EventBus';
import { formatMentions } from '../../shared/mentions/MentionAutocomplete';
import commentItemCardHtml from './comment-item-card.html?raw';

export interface CommentItemCallbacks {
    onSelect: (comment: Comment) => void;
    onStatusChange: () => void;
    onCheckboxToggle?: (id: string, checked: boolean) => void;
}

/**
 * Creates and binds an interactive comment card element for the comments panel.
 * Uses dedicated HTML template (comment-item-card.html) per Prevue guidelines.
 */
export function createCommentItemElement(
    comment: Comment,
    collaborators: string[],
    commentManager: CommentManager,
    callbacks: CommentItemCallbacks,
    sourceName?: string
): HTMLElement {
    const item = document.createElement('div');
    item.className = `comment-item ${comment.is_completed ? 'completed' : ''}`;
    item.dataset.id = comment.id;
    item.dataset.priority = (comment.priority || 'medium').toLowerCase();
    item.dataset.author = (comment.author_name || comment.author_email || '').toLowerCase();
    item.dataset.assignee = (comment.assignee_email || '').toLowerCase();
    item.dataset.createdAt = comment.created_at || '';

    item.innerHTML = commentItemCardHtml;

    // 1. Selection Checkbox
    const rowCheckbox = item.querySelector('.comment-row-checkbox') as HTMLInputElement | null;
    if (rowCheckbox) {
        rowCheckbox.dataset.id = comment.id;
        rowCheckbox.setAttribute('aria-label', `Select issue ${comment.title}`);
        rowCheckbox.onclick = (e) => {
            e.stopPropagation();
            callbacks.onCheckboxToggle?.(comment.id, rowCheckbox.checked);
        };
    }

    // 2. Status / Resolution Button
    const resolveBtn = item.querySelector('.comment-resolve-btn') as HTMLButtonElement | null;
    if (resolveBtn) {
        resolveBtn.classList.toggle('resolved', Boolean(comment.is_completed));
        resolveBtn.textContent = comment.is_completed ? 'Resolved' : 'Resolve';
        resolveBtn.title = comment.is_completed ? 'Mark as Open' : 'Mark as Resolved';

        resolveBtn.onclick = async (e) => {
            e.stopPropagation();
            const nextCompleted = !comment.is_completed;
            resolveBtn.textContent = '...';
            resolveBtn.disabled = true;

            const ok = await updateComment(comment.id, { is_completed: nextCompleted });
            if (ok) {
                comment.is_completed = nextCompleted;
                item.classList.toggle('completed', nextCompleted);
                resolveBtn.classList.toggle('resolved', nextCompleted);
                resolveBtn.textContent = nextCompleted ? 'Resolved' : 'Resolve';
                callbacks.onStatusChange();
                eventBus.emit('COMMENT_STATUS_CHANGED', { id: comment.id, is_completed: nextCompleted });
            }
            resolveBtn.disabled = false;
        };
    }

    // 3. Status Indicator Dot & Color
    const statusIndicator = item.querySelector('.comment-status-indicator') as HTMLElement | null;
    if (statusIndicator) {
        const userColor = getColorForUser(comment.author_email);
        statusIndicator.style.setProperty('--user-color', userColor);
    }

    // 4. Content (Title, Description, Source)
    const titleSpan = item.querySelector('.comment-item-title') as HTMLElement | null;
    if (titleSpan) {
        titleSpan.textContent = comment.title;
    }

    const descDiv = item.querySelector('.comment-item-desc') as HTMLElement | null;
    if (descDiv) {
        descDiv.innerHTML = formatMentions(comment.description || 'No description provided');
    }

    const sourceSpan = item.querySelector('.comment-item-source') as HTMLElement | null;
    if (sourceSpan) {
        if (sourceName) {
            sourceSpan.textContent = sourceName;
        } else {
            sourceSpan.remove();
        }
    }

    // 5. Priority Badges
    const priority = (comment.priority || 'medium').toLowerCase();
    item.querySelectorAll('.comment-priority-badge').forEach((badgeEl) => {
        const el = badgeEl as HTMLElement;
        el.classList.remove('critical', 'high', 'medium', 'low');
        el.classList.add(priority);
        el.textContent = priority;
    });

    // 6. Explicit Chat Button & Reply Count Badge
    const chatBtn = item.querySelector('.comment-chat-action-btn') as HTMLButtonElement | null;
    const replyCountNumber = item.querySelector('.chat-reply-count-badge') as HTMLElement | null;
    const updateReplyCount = (count: number) => {
        if (replyCountNumber) {
            replyCountNumber.textContent = String(count);
            replyCountNumber.classList.toggle('hidden', count === 0);
        }
        if (chatBtn) {
            chatBtn.classList.toggle('has-replies', count > 0);
            chatBtn.title = count > 0 ? `Open discussion chat (${count} ${count === 1 ? 'reply' : 'replies'})` : 'Open discussion chat';
        }
    };

    if (chatBtn) {
        chatBtn.onclick = (e) => {
            e.stopPropagation();
            callbacks.onSelect(comment);
        };
    }

    if (typeof comment.reply_count === 'number') {
        updateReplyCount(comment.reply_count);
    } else {
        fetchCommentReplies(comment.id).then(replies => {
            comment.reply_count = replies.length;
            updateReplyCount(replies.length);
        }).catch(() => {});
    }

    // 7. Clash Box
    const clashBox = item.querySelector('.comment-clash-box') as HTMLElement | null;
    if (clashBox && comment.clash_data) {
        clashBox.classList.remove('hidden');
        const clashLayers = clashBox.querySelector('.comment-clash-layers') as HTMLElement | null;
        if (clashLayers) {
            clashLayers.textContent = `${comment.clash_data.sourceLayer || 'Layer A'} × ${comment.clash_data.targetLayer || 'Layer B'}`;
        }

        const clashIds = clashBox.querySelector('.comment-clash-ids') as HTMLElement | null;
        if (clashIds) {
            const idA = comment.clash_data.elementA?.nativeId;
            const idB = comment.clash_data.elementB?.nativeId;
            let idsHtml = '';
            if (idA) idsHtml += `<span class="comment-clash-badge" title="Native CAD/BIM ID">A: ${escapeHTML(String(idA))}</span>`;
            if (idB) idsHtml += `<span class="comment-clash-badge" title="Native CAD/BIM ID">B: ${escapeHTML(String(idB))}</span>`;
            clashIds.innerHTML = idsHtml;
        }

        const btnIsolateClash = clashBox.querySelector('.comment-clash-isolate-btn') as HTMLElement | null;
        if (btnIsolateClash) {
            btnIsolateClash.onclick = (e) => {
                e.stopPropagation();
                const clashData = {
                    clashPoint: [comment.x, comment.y, comment.z],
                    sourceLayer: comment.clash_data?.sourceLayer,
                    targetLayer: comment.clash_data?.targetLayer,
                    elementA: comment.clash_data?.elementA,
                    elementB: comment.clash_data?.elementB
                };
                eventBus.emit('UI_ISOLATE_CLASH', { clash: clashData });
            };
        }
    }

    // 8. Viewpoint / Markup Slot
    const viewportSlot = item.querySelector('.comment-viewport-slot') as HTMLElement | null;
    if (viewportSlot) {
        if (comment.viewport_snapshot) {
            const thumbWrap = document.createElement('div');
            thumbWrap.className = 'comment-viewport-thumb';
            thumbWrap.title = 'Click to fly to 3D viewpoint';

            const img = document.createElement('img');
            img.src = comment.viewport_snapshot;
            img.alt = '3D Viewpoint';
            img.className = 'comment-viewport-img';

            const badge = document.createElement('div');
            badge.className = 'comment-viewport-badge';
            badge.textContent = '3D View';

            thumbWrap.appendChild(img);
            thumbWrap.appendChild(badge);
            viewportSlot.appendChild(thumbWrap);

            thumbWrap.onclick = (e) => {
                e.stopPropagation();
                callbacks.onSelect(comment);
            };
        } else if (comment.markup_data) {
            let embeddedSnapshot: string | null = null;
            let isSheetMarkup = false;
            try {
                const parsed = JSON.parse(comment.markup_data);
                if (parsed?.snapshot && typeof parsed.snapshot === 'string') {
                    embeddedSnapshot = parsed.snapshot;
                }
                isSheetMarkup = Boolean(parsed?.sheetContext?.sheetId);
            } catch {}

            const thumbUrl = embeddedSnapshot || MarkupCanvasManager.generateThumbnail(comment.markup_data, 180, 96);
            if (thumbUrl) {
                const thumbWrap = document.createElement('div');
                thumbWrap.className = 'comment-viewport-thumb';
                thumbWrap.title = isSheetMarkup ? 'Click to open 2D sheet markup' : 'Click to fly to 3D markup';

                const img = document.createElement('img');
                img.src = thumbUrl;
                img.alt = isSheetMarkup ? 'Sheet Markup' : '3D Markup';
                img.className = 'comment-viewport-img';

                const badge = document.createElement('div');
                badge.className = 'comment-viewport-badge';
                badge.textContent = isSheetMarkup ? 'Sheet' : 'Markup';

                const editMarkupBtn = document.createElement('button');
                editMarkupBtn.className = 'icon-btn xs comment-edit-markup-btn';
                editMarkupBtn.type = 'button';
                editMarkupBtn.title = 'Edit markup strokes';
                editMarkupBtn.setAttribute('aria-label', 'Edit markup strokes');
                editMarkupBtn.innerHTML = `<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 19l7-7 3 3-7 7-3-3z"></path><path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z"></path></svg>`;
                editMarkupBtn.onclick = (e) => {
                    e.stopPropagation();
                    eventBus.emit('EDIT_SAVED_MARKUP', comment);
                };

                thumbWrap.appendChild(img);
                thumbWrap.appendChild(badge);
                thumbWrap.appendChild(editMarkupBtn);
                viewportSlot.appendChild(thumbWrap);

                thumbWrap.onclick = (e) => {
                    e.stopPropagation();
                    callbacks.onSelect(comment);
                };
            } else {
                const markupBadge = document.createElement('div');
                markupBadge.className = 'comment-markup-badge';
                markupBadge.title = 'Has attached 3D viewpoint markups';
                markupBadge.innerHTML = `
                    <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2">
                        <path d="M12 19l7-7 3 3-7 7-3-3z"></path>
                        <path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z"></path>
                        <circle cx="11" cy="11" r="2"></circle>
                    </svg>
                    <span>3D Markup</span>
                `;
                viewportSlot.appendChild(markupBadge);
            }
        } else {
            const dash = document.createElement('span');
            dash.className = 'comment-muted-dash fullscreen-only';
            dash.textContent = '—';
            viewportSlot.appendChild(dash);
        }
    }

    // 9. Author & Dates
    const authorSpan = item.querySelector('.comment-item-author') as HTMLElement | null;
    if (authorSpan) {
        authorSpan.textContent = comment.author_name || comment.author_email || 'Author';
    }

    const dateFormatted = formatDate(comment.created_at);
    item.querySelectorAll('.comment-item-date').forEach(el => {
        el.textContent = dateFormatted;
    });

    // 10. Assignee Dropdown
    const assigneeSelect = item.querySelector('.comment-assignee-select') as HTMLSelectElement | null;
    if (assigneeSelect) {
        assigneeSelect.innerHTML = '<option value="">Unassigned</option>';
        collaborators.forEach(email => {
            const opt = document.createElement('option');
            opt.value = email;
            opt.textContent = email;
            if (comment.assignee_email === email) {
                opt.selected = true;
            }
            assigneeSelect.appendChild(opt);
        });

        assigneeSelect.onchange = async () => {
            const email = assigneeSelect.value;
            const ok = await updateComment(comment.id, { assignee_email: email || undefined });
            if (ok) {
                comment.assignee_email = email || undefined;
                item.dataset.assignee = (email || '').toLowerCase();
                callbacks.onStatusChange();
            } else {
                assigneeSelect.value = comment.assignee_email || '';
            }
        };
    }

    // 11. Delete Actions
    const delBtn = item.querySelector('.comment-item-delete') as HTMLElement | null;
    const confirmArea = item.querySelector('.comment-confirm-actions') as HTMLElement | null;
    const btnConfirm = item.querySelector('.comment-btn-confirm') as HTMLElement | null;
    const btnCancel = item.querySelector('.comment-btn-cancel') as HTMLElement | null;

    if (delBtn && confirmArea && btnConfirm && btnCancel) {
        delBtn.onclick = (e) => {
            e.stopPropagation();
            delBtn.classList.add('hidden');
            confirmArea.classList.remove('hidden');
        };

        btnCancel.onclick = (e) => {
            e.stopPropagation();
            delBtn.classList.remove('hidden');
            confirmArea.classList.add('hidden');
        };

        btnConfirm.onclick = async (e) => {
            e.stopPropagation();
            btnConfirm.textContent = '...';
            const ok = await deleteComment(comment.id);
            if (ok) {
                item.remove();
                commentManager.removeMarker(comment.id);
                callbacks.onStatusChange();
                eventBus.emit('COMMENT_DELETED', comment.id);
            } else {
                showToast('Failed to delete comment.', 'error');
                delBtn.classList.remove('hidden');
                confirmArea.classList.add('hidden');
                btnConfirm.textContent = 'Delete?';
            }
        };
    }

    // 12. Inline Edit Handlers
    const viewMode = item.querySelector('.comment-view-mode') as HTMLElement | null;
    const editMode = item.querySelector('.comment-edit-mode') as HTMLElement | null;
    const editBtnInline = item.querySelector('.comment-inline-edit-btn') as HTMLElement | null;
    const editBtnAction = item.querySelector('.comment-item-edit') as HTMLElement | null;
    const saveEditBtn = item.querySelector('.comment-edit-save-btn') as HTMLButtonElement | null;
    const cancelEditBtn = item.querySelector('.comment-edit-cancel-btn') as HTMLButtonElement | null;
    const inputTitle = item.querySelector('.comment-edit-title-input') as HTMLInputElement | null;
    const inputDesc = item.querySelector('.comment-edit-desc-input') as HTMLTextAreaElement | null;

    const startEditing = (e?: Event) => {
        if (e) e.stopPropagation();
        if (!viewMode || !editMode || !inputTitle || !inputDesc) return;
        viewMode.classList.add('hidden');
        editMode.classList.remove('hidden');
        inputTitle.value = comment.title;
        inputDesc.value = comment.description || '';
        inputTitle.focus();
        inputTitle.select();
    };

    const stopEditing = (e?: Event) => {
        if (e) e.stopPropagation();
        if (!viewMode || !editMode) return;
        editMode.classList.add('hidden');
        viewMode.classList.remove('hidden');
    };

    const saveEditing = async (e?: Event) => {
        if (e) e.stopPropagation();
        if (!inputTitle || !inputDesc || !saveEditBtn) return;
        const newTitle = inputTitle.value.trim() || 'Untitled Issue';
        const newDesc = inputDesc.value.trim();

        saveEditBtn.textContent = '...';
        saveEditBtn.disabled = true;

        const ok = await updateComment(comment.id, { title: newTitle, description: newDesc });
        if (ok) {
            comment.title = newTitle;
            comment.description = newDesc;
            if (titleSpan) titleSpan.textContent = newTitle;
            if (descDiv) descDiv.textContent = newDesc || 'No description provided';
            commentManager.updateMarkerTitle(comment.id, newTitle);
            showToast('Issue updated', 'success');
            eventBus.emit('COMMENT_UPDATED', comment);
            stopEditing();
        } else {
            showToast('Failed to update issue.', 'error');
        }
        saveEditBtn.textContent = 'Save';
        saveEditBtn.disabled = false;
    };

    if (editBtnInline) editBtnInline.onclick = startEditing;
    if (editBtnAction) editBtnAction.onclick = startEditing;
    if (cancelEditBtn) cancelEditBtn.onclick = stopEditing;
    if (saveEditBtn) saveEditBtn.onclick = saveEditing;

    if (inputTitle) {
        inputTitle.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                inputDesc?.focus();
            } else if (e.key === 'Escape') {
                stopEditing(e);
            }
        });
    }

    if (inputDesc) {
        inputDesc.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                saveEditing(e);
            } else if (e.key === 'Escape') {
                stopEditing(e);
            }
        });
    }

    // Item selection handler (opens dedicated thread column)
    item.addEventListener('click', (e) => {
        const target = e.target as HTMLElement;
        if (target.closest('button') || target.closest('select') || target.closest('input') || target.closest('textarea') || target.closest('.comment-edit-mode')) {
            return;
        }
        callbacks.onSelect(comment);
    });

    return item;
}
