import * as THREE from 'three';
import * as OBC from '@thatopen/components';
import { CommentManager } from './CommentManager';
import { 
    fetchComments, 
    saveComment,
    fetchProjectCollaborators,
    bulkUpdateComments,
    bulkDeleteComments
} from './CommentService';
import { getCurrentUser } from '../../core/AuthService';
import { type Comment, type Project } from '../../shared/Types';
import { getColorForUser, showToast, showSectionLoading, hideSectionLoading, showConfirmModal } from '../../shared/DOMUtils';
import { isLocalProjectId } from '../../shared/Utilities';
import { eventBus } from '../../shared/EventBus';
import { exportReviewReport, exportIssuesToPdf, exportIssuesToCsv, exportIssuesToXlsx, exportIssuesToBcf } from './reports/ReportExporter';
import { parseBcfFile, parseBcfArchive } from './reports/BcfImporter';
import { createCommentItemElement } from './CommentItemView';
import { CommentThreadController } from './CommentThreadController';
import { MentionAutocomplete, type CollaboratorInfo, type IssueMentionInfo } from '../../shared/mentions/MentionAutocomplete';
import { buildCollaboratorInfo } from '../../shared/ProjectCollaborators';
import { getEyeInnerHtml, getEyeOffInnerHtml } from '../../shared/Icons';
import { captureAllCommentViewports } from './reports/CommentViewportCapture';
import commentsCardHtml from './comments-card.html?raw';

/**
 * Mounts the comments sidebar card, fullscreen backdrop, and 3D pin input popup into the DOM.
 */
export function mountCommentsUI(parent: HTMLElement | null = document.getElementById('app') || document.body): void {
    if (!parent) {
        console.warn('[CommentsPanel] UI mount skipped: No parent element found.');
        return;
    }

    if (!document.getElementById('comments-card')) {
        let stack = parent.querySelector('.right-sidebar-stack');
        if (!stack) {
            stack = document.createElement('div');
            stack.className = 'right-sidebar-stack';
            parent.appendChild(stack);
        }
        const temp = document.createElement('div');
        temp.innerHTML = commentsCardHtml;
        const card = temp.firstElementChild as HTMLElement | null;
        if (card) {
            card.classList.add('collapsed');
            stack.insertBefore(card, stack.firstChild);
        }
    }

    if (!document.getElementById('comments-fullscreen-backdrop')) {
        const backdrop = document.createElement('div');
        backdrop.id = 'comments-fullscreen-backdrop';
        backdrop.className = 'comments-fullscreen-backdrop hidden';
        document.body.appendChild(backdrop);
    }
}

/**
 * CommentsPanel manages the UI for project comments, including the list,
 * search/filters, and the 3D placement popup.
 */
export class CommentsPanel {
    private card: HTMLElement;
    private list: HTMLElement;
    private popup: HTMLElement;
    private titleInput: HTMLInputElement;
    private descInput: HTMLTextAreaElement;
    private btnSave: HTMLElement;
    private btnCancel: HTMLElement;
    
    private searchInput: HTMLInputElement;
    private btnVisibility: HTMLElement;
    private btnFilterCompleted: HTMLElement | null = null;
    private btnClearFilters: HTMLElement;

    private commentManager: CommentManager;
    private world: OBC.World;
    private container: HTMLElement;

    private projectId: string | null = null;
    private projectCollaborators: string[] = [];
    private currentUser: any = null;
    private filterMode: 'all' | 'open' | 'resolved' = 'all';
    private priorityFilter: 'all' | 'critical' | 'high' | 'medium' | 'low' = 'all';
    private authorFilter: string = 'all';
    private assigneeFilter: string = 'all';
    private dateFilter: string = 'all';
    private hideCompleted = false;
    private searchQuery = '';
    private markersVisible = true;
    private loadedModel: any = null;
    private activeProjectName: string | null = null;
    private isReadOnly: boolean = false;
    private isTransitioningFullscreen: boolean = false;
    private cardAnchor: Node | null = null;
    public readonly selectedCommentIds: Set<string> = new Set<string>();

    private filterPrioritySelect: HTMLSelectElement | null = null;
    private filterAuthorSelect: HTMLSelectElement | null = null;
    private filterAssigneeSelect: HTMLSelectElement | null = null;
    private filterDateSelect: HTMLSelectElement | null = null;
    private selectAllCheckbox: HTMLInputElement | null = null;
    private bulkBar: HTMLElement | null = null;
    private threadController: CommentThreadController;
    private pinMentionAutocomplete?: MentionAutocomplete;

    public onUIUpdate?: () => void;

    constructor(
        world: OBC.World,
        commentManager: CommentManager,
        container: HTMLElement
    ) {
        mountCommentsUI();
        this.world = world;
        this.commentManager = commentManager;
        this.container = container;

        this.card = document.getElementById('comments-card')!;
        this.list = document.getElementById('comments-list')!;
        this.popup = document.getElementById('comment-input-popup')!;
        this.titleInput = document.getElementById('comment-title-input') as HTMLInputElement;
        this.descInput = document.getElementById('comment-desc-input') as HTMLTextAreaElement;
        this.btnSave = document.getElementById('btn-save-comment')!;
        this.btnCancel = document.getElementById('btn-cancel-comment')!;

        this.searchInput = document.getElementById('comment-search') as HTMLInputElement;
        this.btnVisibility = document.getElementById('btn-comments-visibility')!;
        this.btnFilterCompleted = document.getElementById('btn-comments-filter-completed');
        this.btnClearFilters = document.getElementById('btn-comments-clear-filter')!;

        this.filterPrioritySelect = (document.getElementById('filter-comment-priority') || document.getElementById('filter-comments-priority')) as HTMLSelectElement | null;
        this.filterAuthorSelect = document.getElementById('filter-comment-author') as HTMLSelectElement | null;
        this.filterAssigneeSelect = document.getElementById('filter-comment-assignee') as HTMLSelectElement | null;
        this.filterDateSelect = document.getElementById('filter-comment-date') as HTMLSelectElement | null;
        this.selectAllCheckbox = document.getElementById('comments-select-all') as HTMLInputElement | null;
        this.bulkBar = document.getElementById('comments-bulk-actions-bar');

        this.threadController = new CommentThreadController(this.card, this.world, this.commentManager);
        if (this.descInput) {
            this.pinMentionAutocomplete = new MentionAutocomplete(this.descInput, this.popup);
        }
        this.threadController.onStatusChange = (comment) => {
            const item = this.list.querySelector(`.comment-item[data-id="${comment.id}"]`) as HTMLElement | null;
            if (item) {
                item.classList.toggle('completed', Boolean(comment.is_completed));
                const btn = item.querySelector('.comment-resolve-btn');
                if (btn) {
                    btn.classList.toggle('resolved', Boolean(comment.is_completed));
                    btn.textContent = comment.is_completed ? 'Resolved' : 'Resolve';
                }
            }
            this.applyFilters();
        };

        this.threadController.onReplyAdded = (commentId, count) => {
            const item = this.list.querySelector(`.comment-item[data-id="${commentId}"]`);
            if (item) {
                const countNum = item.querySelector('.reply-count-number');
                if (countNum) countNum.textContent = String(count);
                const badge = countNum?.closest('.comment-reply-count-badge');
                if (badge) badge.classList.toggle('has-replies', count > 0);
            }
        };

        this.initEventListeners();
        this.updateToolbarIcons();
    }

    private initEventListeners() {
        if (this.btnCancel) {
            this.btnCancel.onclick = () => this.cancel();
        }

        if (this.btnVisibility) {
            this.btnVisibility.onclick = (e) => {
                e.stopPropagation();
                this.markersVisible = !this.markersVisible;
                if (typeof this.commentManager?.setMarkersVisible === 'function') {
                    this.commentManager.setMarkersVisible(this.markersVisible);
                }
                this.applyFilters();
                this.updateToolbarIcons();
            };
        }

        if (this.btnFilterCompleted) {
            this.btnFilterCompleted.onclick = (e) => {
                e.stopPropagation();
                this.hideCompleted = !this.hideCompleted;
                this.applyFilters();
                this.updateToolbarIcons();
            };
        }

        this.searchInput.oninput = () => {
            this.searchQuery = this.searchInput.value.toLowerCase();
            this.applyFilters();
        };

        if (this.filterPrioritySelect) {
            this.filterPrioritySelect.onchange = () => {
                this.priorityFilter = (this.filterPrioritySelect!.value as any) || 'all';
                this.updateSelectActiveState(this.filterPrioritySelect!);
                this.applyFilters();
            };
        }

        if (this.filterAuthorSelect) {
            this.filterAuthorSelect.onchange = () => {
                this.authorFilter = this.filterAuthorSelect!.value;
                this.updateSelectActiveState(this.filterAuthorSelect!);
                this.applyFilters();
            };
        }

        if (this.filterAssigneeSelect) {
            this.filterAssigneeSelect.onchange = () => {
                this.assigneeFilter = this.filterAssigneeSelect!.value;
                this.updateSelectActiveState(this.filterAssigneeSelect!);
                this.applyFilters();
            };
        }

        if (this.filterDateSelect) {
            this.filterDateSelect.onchange = () => {
                this.dateFilter = this.filterDateSelect!.value;
                this.updateSelectActiveState(this.filterDateSelect!);
                this.applyFilters();
            };
        }

        if (this.selectAllCheckbox) {
            this.selectAllCheckbox.onchange = () => {
                const checked = this.selectAllCheckbox!.checked;
                const visibleItems = Array.from(this.list.querySelectorAll('.comment-item:not(.hidden)'));
                visibleItems.forEach((item: any) => {
                    const id = item.dataset.id;
                    const cb = item.querySelector('.comment-row-checkbox') as HTMLInputElement | null;
                    if (cb) cb.checked = checked;
                    if (checked && id) {
                        this.selectedCommentIds.add(id);
                    } else if (!checked && id) {
                        this.selectedCommentIds.delete(id);
                    }
                });
                this.updateBulkActionsBar();
            };
        }

        // Bulk action buttons
        const btnBulkResolve = document.getElementById('btn-bulk-resolve');
        if (btnBulkResolve) {
            btnBulkResolve.onclick = (e) => {
                e.stopPropagation();
                this.bulkResolve(true);
            };
        }

        const btnBulkOpen = document.getElementById('btn-bulk-open');
        if (btnBulkOpen) {
            btnBulkOpen.onclick = (e) => {
                e.stopPropagation();
                this.bulkResolve(false);
            };
        }

        const bulkPrioritySelect = document.getElementById('bulk-priority-select') as HTMLSelectElement | null;
        if (bulkPrioritySelect) {
            bulkPrioritySelect.onchange = () => {
                const val = bulkPrioritySelect.value;
                if (val) {
                    this.bulkUpdatePriority(val);
                    bulkPrioritySelect.value = '';
                }
            };
        }

        const btnBulkDelete = document.getElementById('btn-bulk-delete');
        if (btnBulkDelete) {
            btnBulkDelete.onclick = (e) => {
                e.stopPropagation();
                this.bulkDelete();
            };
        }

        const btnBulkClear = document.getElementById('btn-bulk-clear');
        if (btnBulkClear) {
            btnBulkClear.onclick = (e) => {
                e.stopPropagation();
                this.clearSelection();
            };
        }

        const btnFilterAll = document.getElementById('filter-btn-all');
        const btnFilterOpen = document.getElementById('filter-btn-open');
        const btnFilterResolved = document.getElementById('filter-btn-resolved');

        const setActiveFilterPill = (mode: 'all' | 'open' | 'resolved') => {
            this.filterMode = mode;
            if (btnFilterAll) btnFilterAll.className = `pill-btn ${mode === 'all' ? 'primary' : 'secondary'} filter-pill`;
            if (btnFilterOpen) btnFilterOpen.className = `pill-btn ${mode === 'open' ? 'primary' : 'secondary'} filter-pill`;
            if (btnFilterResolved) btnFilterResolved.className = `pill-btn ${mode === 'resolved' ? 'primary' : 'secondary'} filter-pill`;
            this.applyFilters();
        };

        if (btnFilterAll) btnFilterAll.onclick = () => setActiveFilterPill('all');
        if (btnFilterOpen) btnFilterOpen.onclick = () => setActiveFilterPill('open');
        if (btnFilterResolved) btnFilterResolved.onclick = () => setActiveFilterPill('resolved');

        const priorityPills = document.querySelectorAll('#comments-priority-pills .priority-pill');
        const setActivePriorityPill = (priority: 'all' | 'critical' | 'high' | 'medium' | 'low') => {
            this.priorityFilter = priority;
            if (this.filterPrioritySelect) {
                this.filterPrioritySelect.value = priority;
                this.updateSelectActiveState(this.filterPrioritySelect);
            }
            priorityPills.forEach(p => {
                const el = p as HTMLElement;
                const matches = el.dataset.priority === priority;
                el.classList.toggle('active', matches);
            });
            this.applyFilters();
        };

        priorityPills.forEach(p => {
            const el = p as HTMLElement;
            el.onclick = (e) => {
                e.stopPropagation();
                const prio = (el.dataset.priority as any) || 'all';
                setActivePriorityPill(prio);
            };
        });

        this.btnClearFilters.onclick = (e) => {
            e.stopPropagation();
            this.searchInput.value = '';
            this.searchQuery = '';
            this.hideCompleted = false;
            this.authorFilter = 'all';
            this.assigneeFilter = 'all';
            this.dateFilter = 'all';
            if (this.filterPrioritySelect) {
                this.filterPrioritySelect.value = 'all';
                this.updateSelectActiveState(this.filterPrioritySelect);
            }
            if (this.filterAuthorSelect) {
                this.filterAuthorSelect.value = 'all';
                this.updateSelectActiveState(this.filterAuthorSelect);
            }
            if (this.filterAssigneeSelect) {
                this.filterAssigneeSelect.value = 'all';
                this.updateSelectActiveState(this.filterAssigneeSelect);
            }
            if (this.filterDateSelect) {
                this.filterDateSelect.value = 'all';
                this.updateSelectActiveState(this.filterDateSelect);
            }
            setActivePriorityPill('all');
            setActiveFilterPill('all');
            this.updateToolbarIcons();
        };

        const btnFullscreen = document.getElementById('btn-comments-fullscreen');
        if (btnFullscreen) {
            btnFullscreen.onclick = (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.toggleFullscreen();
            };
        }

        const header = document.getElementById('comments-toggle-header');
        if (header) {
            header.addEventListener('dblclick', (e) => {
                e.stopPropagation();
                this.toggleFullscreen();
            });
        }

        // Export dropdown menu and items
        const exportMenuBtn = document.getElementById('btn-comments-export-menu');
        const exportDropdown = document.getElementById('comments-export-dropdown');
        const exportDropdownWrap = exportMenuBtn?.closest('.comments-export-dropdown-wrap');

        const closeExportDropdown = () => {
            if (exportDropdown && !exportDropdown.classList.contains('hidden')) {
                exportDropdown.classList.add('hidden');
                exportDropdownWrap?.classList.remove('is-open');
            }
        };

        if (exportMenuBtn && exportDropdown) {
            exportMenuBtn.onclick = (e) => {
                e.stopPropagation();
                const willOpen = exportDropdown.classList.contains('hidden');
                if (willOpen) {
                    exportDropdown.classList.remove('hidden');
                    exportDropdownWrap?.classList.add('is-open');
                } else {
                    closeExportDropdown();
                }
            };

            document.addEventListener('click', (e) => {
                if (exportDropdownWrap && !exportDropdownWrap.contains(e.target as Node)) {
                    closeExportDropdown();
                }
            });

            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape') {
                    closeExportDropdown();
                }
            });
        }

        const btnExport = document.getElementById('btn-comments-export');
        if (btnExport) {
            btnExport.onclick = (e) => {
                e.stopPropagation();
                closeExportDropdown();
                const comments = this.commentManager.comments;
                if (!comments || comments.length === 0) {
                    showToast('No comments to export.', 'info');
                    return;
                }
                exportReviewReport(this.activeProjectName || 'Project', comments);
                showToast('Review Report exported (Markdown)', 'success');
            };
        }

        const btnExportCsv = document.getElementById('btn-comments-export-csv');
        if (btnExportCsv) {
            btnExportCsv.onclick = (e) => {
                e.stopPropagation();
                closeExportDropdown();
                const comments = this.commentManager.comments;
                if (!comments || comments.length === 0) {
                    showToast('No comments to export.', 'info');
                    return;
                }
                exportIssuesToCsv(this.activeProjectName || 'Project', comments);
                showToast('Issues exported to CSV', 'success');
            };
        }

        const btnExportXlsx = document.getElementById('btn-comments-export-xlsx');
        if (btnExportXlsx) {
            btnExportXlsx.onclick = async (e) => {
                e.stopPropagation();
                closeExportDropdown();
                const comments = this.commentManager.comments;
                if (!comments || comments.length === 0) {
                    showToast('No comments to export.', 'info');
                    return;
                }
                try {
                    showToast('Generating Excel spreadsheet...', 'info');
                    await exportIssuesToXlsx(this.activeProjectName || 'Project', comments);
                    showToast('Issues exported to Excel (.xlsx)', 'success');
                } catch (err: any) {
                    console.error('[CommentsPanel] Excel export failed:', err);
                    showToast('Failed to generate Excel file: ' + (err.message || 'Error'), 'error');
                }
            };
        }

        const btnExportPdf = document.getElementById('btn-comments-export-pdf');
        if (btnExportPdf) {
            btnExportPdf.onclick = async (e) => {
                e.stopPropagation();
                closeExportDropdown();
                const comments = this.commentManager.comments;
                if (!comments || comments.length === 0) {
                    showToast('No comments to export.', 'info');
                    return;
                }

                // Capture fresh viewport screenshots for all comments that have saved camera data
                const screenshots = await captureAllCommentViewports(this.world, comments, this.loadedModel);
                exportIssuesToPdf(this.activeProjectName || 'Project', comments, screenshots);
                showToast('PDF Issues Report opened for printing', 'success');
            };
        }

        const btnExportBcf = document.getElementById('btn-comments-export-bcf');
        if (btnExportBcf) {
            btnExportBcf.onclick = async (e) => {
                e.stopPropagation();
                closeExportDropdown();
                const comments = this.commentManager.comments;
                if (!comments || comments.length === 0) {
                    showToast('No comments to export.', 'info');
                    return;
                }

                showSectionLoading('Generating BCF 2.1 package...');
                try {
                    const screenshots = await captureAllCommentViewports(this.world, comments, this.loadedModel);
                    await exportIssuesToBcf(this.activeProjectName || 'Project', comments, screenshots);
                    showToast('BCF 2.1 package exported successfully', 'success');
                } catch (err: any) {
                    console.error('[CommentsPanel] BCF export failed:', err);
                    showToast('Failed to export BCF package: ' + (err.message || 'Error'), 'error');
                } finally {
                    hideSectionLoading();
                }
            };
        }
        
        // BCF Import
        const btnImportBcf = document.getElementById('btn-comments-import-bcf');
        const inputBcfFile = document.getElementById('input-bcf-file') as HTMLInputElement | null;

        if (btnImportBcf && inputBcfFile) {
            btnImportBcf.onclick = (e) => {
                e.stopPropagation();
                inputBcfFile.value = '';
                inputBcfFile.click();
            };

            inputBcfFile.onchange = async () => {
                const file = inputBcfFile.files?.[0];
                if (!file) return;

                showSectionLoading('Importing BCF issues...');
                try {
                    const importedComments = await parseBcfFile(file, this.projectId || 'imported-bcf');
                    if (importedComments.length === 0) {
                        showToast('No valid BCF topics found in archive.', 'info');
                        return;
                    }

                    let addedCount = 0;
                    for (const comment of importedComments) {
                        const existing = this.commentManager.comments.find(c => c.id === comment.id);
                        if (!existing) {
                            this.commentManager.addMarker(comment, getColorForUser(comment.author_email), this.loadedModel || undefined);
                            this.addToList(comment, this.activeProjectName || undefined);
                            addedCount++;
                        }
                    }

                    const emptyNotice = this.list.querySelector('.comments-empty-state, .comments-disabled-notice, .comments-loading-state');
                    if (emptyNotice) {
                        emptyNotice.remove();
                    }

                    this.updateAuthorOptions();
            this.updateAssigneeOptions();
                    this.applyFilters();
                    showToast(`Imported ${addedCount} BCF ${addedCount === 1 ? 'issue' : 'issues'}`, 'success');
                } catch (err: any) {
                    console.error('[CommentsPanel] BCF import failed:', err);
                    showToast('Failed to import BCF archive: ' + (err.message || 'Error'), 'error');
                } finally {
                    hideSectionLoading();
                    inputBcfFile.value = '';
                }
            };
        }

        this.commentManager.onCommentClick = (c) => {
            this.markersVisible = false;
            this.commentManager.setMarkersVisible(false);
            this.updateToolbarIcons();
            this.setVisible(true);
            eventBus.emit('UI_COLLAPSE_HIERARCHY');
            eventBus.emit('COMMENT_SELECTED', c);
            this.commentManager.flyToComment(c);
            this.highlightInList(c.id);
            this.threadController.openThread(c);
        };

        // Open chat discussion from bottom toolbar or external event
        eventBus.on('UI_OPEN_CHAT_DISCUSSION', () => {
            this.openChatDiscussion();
        });

        // Close thread if comments panel is collapsed
        eventBus.on('UI_COLLAPSE_COMMENTS', () => {
            this.threadController.closeThread();
        });

        // Navigate to issue from @ mention tag in chat stream
        eventBus.on('NAVIGATE_TO_ISSUE', (data: { id?: string; index?: number }) => {
            const comments = this.commentManager.comments;
            let target = data.id ? comments.find(c => c.id === data.id) : undefined;
            if (!target && data.index !== undefined) {
                target = comments[data.index - 1];
            }
            if (target) {
                this.markersVisible = false;
                this.commentManager.setMarkersVisible(false);
                this.updateToolbarIcons();
                this.setVisible(true);
                eventBus.emit('UI_COLLAPSE_HIERARCHY');
                eventBus.emit('COMMENT_SELECTED', target);
                this.commentManager.flyToComment(target);
                this.highlightInList(target.id);
                this.threadController.openThread(target);
                showToast(`Navigated to Issue #${data.index || ''}: ${target.title}`, 'info');
            } else {
                showToast('Referenced issue not found.', 'warning');
            }
        });

        // Listen for externally created comments (e.g. from Markup toolbar Save button)
        eventBus.on('COMMENT_SAVED', (comment: Comment) => {
            if (!comment) return;
            const existingMarker = this.commentManager.comments.find(c => c.id === comment.id);
            if (!existingMarker) {
                this.commentManager.addMarker(comment, getColorForUser(comment.author_email), this.loadedModel || undefined);
            }
            const existingInList = this.list.querySelector(`.comment-item[data-id="${comment.id}"]`);
            if (!existingInList) {
                this.addToList(comment, this.activeProjectName || undefined);
            }
            const emptyNotice = this.list.querySelector('.comments-empty-state, .comments-disabled-notice, .comments-loading-state');
            if (emptyNotice) {
                emptyNotice.remove();
            }
            this.updateIssuesForMentions();
            this.applyFilters();
            this.setVisible(true);
            this.highlightInList(comment.id);
        });

        // External / MCP triggered PDF export
        eventBus.on('TRIGGER_PDF_EXPORT', async (options?: { callback?: (result: any) => void }) => {
            const comments = this.commentManager.comments;
            if (!comments || comments.length === 0) {
                showToast('No comments to export to PDF.', 'info');
                if (options?.callback) {
                    options.callback({ success: false, reason: 'No comments found in project' });
                }
                return;
            }

            showSectionLoading('Generating PDF Issues Report...');
            try {
                await new Promise((resolve) => setTimeout(resolve, 40));
                const screenshots = await captureAllCommentViewports(this.world, comments, this.loadedModel);
                exportIssuesToPdf(this.activeProjectName || 'Project', comments, screenshots);
                showToast('PDF Issues Report opened for printing', 'success');
                if (options?.callback) {
                    options.callback({
                        success: true,
                        totalIssues: comments.length,
                        projectName: this.activeProjectName || 'Project',
                    });
                }
            } catch (err: any) {
                console.error('[CommentsPanel] PDF export failed:', err);
                if (options?.callback) {
                    options.callback({ success: false, error: err?.message || 'Export error' });
                }
            } finally {
                hideSectionLoading();
            }
        });

        // External / MCP triggered CSV export
        eventBus.on('TRIGGER_CSV_EXPORT', (options?: { callback?: (result: any) => void }) => {
            const comments = this.commentManager.comments;
            if (!comments || comments.length === 0) {
                showToast('No comments to export to CSV.', 'info');
                options?.callback?.({ success: false, reason: 'No comments found in project' });
                return;
            }
            try {
                exportIssuesToCsv(this.activeProjectName || 'Project', comments);
                showToast('Issues exported to CSV', 'success');
                options?.callback?.({ success: true, totalIssues: comments.length });
            } catch (err: any) {
                options?.callback?.({ success: false, error: err.message });
            }
        });

        // External / MCP triggered Excel export
        eventBus.on('TRIGGER_XLSX_EXPORT', async (options?: { callback?: (result: any) => void }) => {
            const comments = this.commentManager.comments;
            if (!comments || comments.length === 0) {
                showToast('No comments to export to Excel.', 'info');
                options?.callback?.({ success: false, reason: 'No comments found in project' });
                return;
            }
            try {
                await exportIssuesToXlsx(this.activeProjectName || 'Project', comments);
                showToast('Issues exported to Excel (.xlsx)', 'success');
                options?.callback?.({ success: true, totalIssues: comments.length });
            } catch (err: any) {
                options?.callback?.({ success: false, error: err.message });
            }
        });

        // External / MCP triggered BCF export
        eventBus.on('TRIGGER_BCF_EXPORT', async (options?: { callback?: (result: any) => void }) => {
            const comments = this.commentManager.comments;
            if (!comments || comments.length === 0) {
                showToast('No comments to export to BCF.', 'info');
                options?.callback?.({ success: false, reason: 'No comments found in project' });
                return;
            }

            showSectionLoading('Generating BCF package...');
            try {
                const screenshots = await captureAllCommentViewports(this.world, comments, this.loadedModel);
                await exportIssuesToBcf(this.activeProjectName || 'Project', comments, screenshots);
                showToast('BCF package exported', 'success');
                options?.callback?.({
                    success: true,
                    totalIssues: comments.length,
                    projectName: this.activeProjectName || 'Project'
                });
            } catch (err: any) {
                console.error('[CommentsPanel] BCF export failed:', err);
                options?.callback?.({ success: false, error: err?.message || 'Export error' });
            } finally {
                hideSectionLoading();
            }
        });

        // External / MCP triggered BCF import
        eventBus.on('TRIGGER_BCF_IMPORT', async (options?: { file?: File; bytes?: Uint8Array; callback?: (result: any) => void }) => {
            try {
                let comments: Comment[] = [];
                if (options?.file) {
                    comments = await parseBcfFile(options.file, this.projectId || 'imported-bcf');
                } else if (options?.bytes) {
                    comments = parseBcfArchive(options.bytes, this.projectId || 'imported-bcf');
                }
                if (comments.length === 0) {
                    options?.callback?.({ success: false, reason: 'No topics found' });
                    return;
                }
                let addedCount = 0;
                for (const comment of comments) {
                    const existing = this.commentManager.comments.find(c => c.id === comment.id);
                    if (!existing) {
                        this.commentManager.addMarker(comment, getColorForUser(comment.author_email), this.loadedModel || undefined);
                        this.addToList(comment, this.activeProjectName || undefined);
                        addedCount++;
                    }
                }
                const emptyNotice = this.list.querySelector('.comments-empty-state, .comments-disabled-notice, .comments-loading-state');
                if (emptyNotice) {
                    emptyNotice.remove();
                }
                this.updateAuthorOptions();
                this.updateAssigneeOptions();
                this.applyFilters();
                options?.callback?.({ success: true, count: addedCount, comments });
            } catch (err: any) {
                options?.callback?.({ success: false, error: err.message });
            }
        });

        const backdrop = document.getElementById('comments-fullscreen-backdrop');
        if (backdrop) {
            backdrop.onclick = (e) => {
                e.stopPropagation();
                this.toggleFullscreen(false);
            };
        }

        eventBus.on('COMMENTS_EXIT_FULLSCREEN', () => {
            this.toggleFullscreen(false);
        });
    }

    public getCurrentProjectId(): string | null {
        return this.projectId;
    }

    public async setProject(project: Project | null, incremental = false) {
        this.projectId = project?.id || null;
        this.activeProjectName = project?.name || null;
        this.isReadOnly = Boolean(project?.is_read_only);
        
        if (!incremental) {
            this.commentManager.clear();
            this.list.innerHTML = '';
            this.threadController.closeThread();
        }
        
        if (!project) {
            if (this.card.classList.contains('is-fullscreen')) {
                this.toggleFullscreen(false);
            }
            this.card.classList.add('hidden');
            this.commentManager.cancel();
            this.cancel(); 
            return;
        }

        const projectId = project.id;
        const projectName = project.name;

        // Render progress state in comments panel while background query runs
        if (this.list) {
            this.list.innerHTML = `
                <div class="comments-loading-state">
                    <div class="comments-loading-spinner"></div>
                    <span class="comments-loading-text">Loading review comments...</span>
                </div>
            `;
        }

        this.card.classList.add('hidden');

        try {
            this.currentUser = await getCurrentUser();

            fetchProjectCollaborators(projectId)
                .then(cols => {
                    this.projectCollaborators = cols;
                    this.updateAssigneeOptions();
                    this.updateCollaboratorsForMentions();
                })
                .catch(e => console.warn('[CommentsPanel] Collaborator fetch failed:', e));
            
            this.card.classList.remove('hidden');
            this.card.classList.add('collapsed');
            
            const comments = await fetchComments(projectId);
            eventBus.emit('COMMENTS_LOADED', comments || []);
            
            // Preserve any active in-memory session comments (such as Markup notes)
            const activeSessionComments = Array.isArray(this.commentManager?.comments) ? this.commentManager.comments.slice() : [];

            this.list.innerHTML = '';

            // Merge cloud comments with active in-memory comments
            const mergedComments: Comment[] = [...(comments || [])];
            for (const sc of activeSessionComments) {
                if (!mergedComments.some(c => c.id === sc.id)) {
                    mergedComments.push(sc);
                }
            }

            if (mergedComments.length > 0) {
                mergedComments.forEach(c => {
                    const hasMarker = Array.isArray(this.commentManager?.comments) && this.commentManager.comments.some(m => m.id === c.id);
                    if (!hasMarker && typeof this.commentManager?.addMarker === 'function') {
                        this.commentManager.addMarker(c, getColorForUser(c.author_email), this.loadedModel || undefined);
                    }
                    this.addToList(c, projectName);
                });
                this.updateAuthorOptions();
                this.updateAssigneeOptions();
                this.updateCollaboratorsForMentions();
                this.applyFilters();
            } else {
                this.updateAuthorOptions();
                this.updateAssigneeOptions();
                this.updateCollaboratorsForMentions();
                if (!incremental) {
                    if (isLocalProjectId(projectId)) {
                        this.list.innerHTML = `
                            <div class="comments-disabled-notice">
                                <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2">
                                    <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path>
                                    <line x1="12" y1="9" x2="12" y2="13"></line>
                                    <line x1="12" y1="17" x2="12.01" y2="17"></line>
                                </svg>
                                <h3>Comments Disabled</h3>
                                <p>Local models are not stored in the cloud. Save to Cloud to use collaboration and commenting features.</p>
                            </div>
                        `;
                    } else {
                        this.updateEmptyState(0, 0);
                    }
                }
            }
        } catch (e: any) {
            console.error('[CommentsPanel] Error initializing project comments:', e);
        } finally {
            eventBus.emit('COMMENTS_PARSED');
        }
    }

    public setLoadedModel(model: any) {
        this.loadedModel = model;
    }

    public cancel() {
        this.pinMentionAutocomplete?.close();
        this.popup.classList.add('hidden');
    }

    public handlePlacement(event: MouseEvent) {
        if (!this.projectId) return;

        if (this.isReadOnly) {
            showToast('Comments are disabled in public view mode.', 'info');
            return;
        }

        if (isLocalProjectId(this.projectId)) {
            showToast('Comments are disabled for local models. Save to cloud to begin collaborating.', 'info');
            return;
        }

        const point = (this.commentManager as any).getSnappedPoint(event, this.container);
        if (!point) return;

        // Snapshot camera position and target immediately at pin placement time
        const camPos = this.world.camera.three.position.clone();
        const target = (this.world.camera.controls as any).getTarget(new THREE.Vector3());

        this.updateCollaboratorsForMentions();
        this.popup.style.left = `${event.clientX + 15}px`;
        this.popup.style.top = `${event.clientY - 20}px`;
        this.popup.classList.remove('hidden');
        
        this.titleInput.value = '';
        this.descInput.value = '';
        const prioritySelect = document.getElementById('comment-priority-select') as HTMLSelectElement | null;
        if (prioritySelect) prioritySelect.value = 'medium';
        this.titleInput.focus();

        this.btnSave.onclick = async () => {
            const title = this.titleInput.value.trim();
            const desc = this.descInput.value.trim();
            const priority = (prioritySelect?.value as any) || 'medium';
            
            const originalText = this.btnSave.textContent;
            this.btnSave.textContent = 'Saving...';
            this.btnSave.classList.add('disabled');
            if (!point || !this.projectId || !this.loadedModel) return;

            const localPoint = this.loadedModel.worldToLocal(point.clone());

            try {
                let currentMarkupData: string | undefined = undefined;
                eventBus.emit('REQUEST_ACTIVE_MARKUP_DATA', (data: string) => {
                    currentMarkupData = data;
                });

                if (!this.currentUser) {
                    this.currentUser = await getCurrentUser();
                }

                const saved = await saveComment(
                    this.projectId, 
                    title, 
                    desc, 
                    localPoint,
                    camPos, 
                    target,
                    this.currentUser,
                    currentMarkupData,
                    priority
                );
                if (saved) {
                    this.commentManager.addMarker(saved, getColorForUser(saved.author_email), this.loadedModel || undefined);
                    this.addToList(saved, this.activeProjectName || undefined);
                    this.cancel();
                    eventBus.emit('COMMENT_SAVED', saved);
                }
            } finally {
                this.btnSave.textContent = originalText;
                this.btnSave.classList.remove('disabled');
            }
        };
    }

    public syncMarkersToList() {
        const markers = this.commentManager.comments;
        if (!markers || markers.length === 0) return;
        
        let addedAny = false;
        markers.forEach(c => {
            const inList = this.list.querySelector(`.comment-item[data-id="${c.id}"]`);
            if (!inList) {
                this.addToList(c, this.activeProjectName || undefined);
                addedAny = true;
            }
        });

        if (addedAny) {
            const emptyNotice = this.list.querySelector('.comments-empty-state, .comments-disabled-notice, .comments-loading-state');
            if (emptyNotice) emptyNotice.remove();
        }
    }

    public togglePanel() {
        this.card.classList.remove('hidden');
        const isCollapsed = this.card.classList.contains('collapsed');
        if (isCollapsed) {
            this.card.classList.remove('collapsed');
            eventBus.emit('UI_EXPAND_COMMENTS');
            this.syncMarkersToList();
            this.applyFilters();
        } else {
            this.card.classList.add('collapsed');
            this.threadController.closeThread();
            eventBus.emit('UI_COLLAPSE_COMMENTS');
        }
        this.onUIUpdate?.();
    }

    public setVisible(show: boolean) {
        if (show) {
            this.card.classList.remove('hidden', 'collapsed');
            eventBus.emit('UI_EXPAND_COMMENTS');
            this.syncMarkersToList();
            this.applyFilters();
        } else {
            this.card.classList.add('collapsed');
            this.threadController.closeThread();
            eventBus.emit('UI_COLLAPSE_COMMENTS');
        }
    }

    public isPanelVisible(): boolean {
        return !this.card.classList.contains('hidden');
    }

    private addToList(comment: Comment, sourceName?: string) {
        const emptyState = this.list.querySelector('.comments-empty-state, .comments-disabled-notice, .comments-loading-state');
        if (emptyState) {
            emptyState.remove();
        }

        const isSelected = this.selectedCommentIds.has(comment.id);
        const item = createCommentItemElement(
            comment,
            this.projectCollaborators,
            this.commentManager,
            {
                onSelect: (c) => {
                    this.markersVisible = false;
                    this.commentManager.setMarkersVisible(false);
                    this.updateToolbarIcons();
                    eventBus.emit('UI_COLLAPSE_HIERARCHY');
                    eventBus.emit('COMMENT_SELECTED', c);
                    this.commentManager.flyToComment(c);
                    this.highlightInList(c.id);
                    this.updateCollaboratorsForMentions();
                    this.threadController.openThread(c);
                },
                onStatusChange: () => this.applyFilters(),
                onCheckboxToggle: (id, checked) => {
                    if (checked) {
                        this.selectedCommentIds.add(id);
                    } else {
                        this.selectedCommentIds.delete(id);
                    }
                    this.updateBulkActionsBar();
                }
            },
            sourceName
        );

        if (isSelected) {
            const cb = item.querySelector('.comment-row-checkbox') as HTMLInputElement | null;
            if (cb) cb.checked = true;
        }

        this.list.appendChild(item);
    }

    private updateEmptyState(visibleCount: number, totalCount: number) {
        if (this.projectId && isLocalProjectId(this.projectId)) {
            return;
        }

        let emptyState = this.list.querySelector('.comments-empty-state') as HTMLElement | null;

        if (visibleCount > 0) {
            if (emptyState) {
                emptyState.remove();
            }
            return;
        }

        if (!emptyState) {
            emptyState = document.createElement('div');
            emptyState.className = 'comments-empty-state';
            this.list.appendChild(emptyState);
        }

        if (totalCount === 0) {
            emptyState.innerHTML = `
                <div class="comments-empty-icon-wrap">
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75">
                        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
                    </svg>
                </div>
                <p class="comments-empty-title">No comments yet</p>
                <p class="comments-empty-subtitle">Click anywhere in the 3D model or press <b>K</b> to add a review pin.</p>
            `;
        } else {
            emptyState.innerHTML = `
                <div class="comments-empty-icon-wrap">
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75">
                        <circle cx="11" cy="11" r="8"></circle>
                        <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
                    </svg>
                </div>
                <p class="comments-empty-title">No matching comments</p>
                <p class="comments-empty-subtitle">Try adjusting your search query or active filter pills.</p>
            `;
        }
    }

    private applyFilters() {
        this.syncMarkersToList();
        const items = this.list.querySelectorAll('.comment-item');
        let totalCount = 0;
        let openCount = 0;
        let resolvedCount = 0;
        let visibleCount = 0;

        const now = Date.now();
        const startOfToday = new Date();
        startOfToday.setHours(0, 0, 0, 0);
        const startOfTodayMs = startOfToday.getTime();
        const sevenDaysAgoMs = now - 7 * 86400000;
        const thirtyDaysAgoMs = now - 30 * 86400000;

        items.forEach((item: any) => {
            const isCompleted = item.classList.contains('completed');
            totalCount++;
            if (isCompleted) resolvedCount++;
            else openCount++;

            const title = item.querySelector('.comment-item-title')?.textContent?.toLowerCase() || '';
            const desc = item.querySelector('.comment-item-desc')?.textContent?.toLowerCase() || '';
            
            const matchesSearch = title.includes(this.searchQuery) || desc.includes(this.searchQuery);
            let matchesStatus = true;
            if (this.filterMode === 'open') {
                matchesStatus = !isCompleted;
            } else if (this.filterMode === 'resolved') {
                matchesStatus = isCompleted;
            } else if (this.hideCompleted) {
                matchesStatus = !isCompleted;
            }

            const itemPriority = (item.dataset.priority || 'medium').toLowerCase();
            const matchesPriority = this.priorityFilter === 'all' || itemPriority === this.priorityFilter;

            const itemAuthor = (item.dataset.author || '').toLowerCase();
            const matchesAuthor = this.authorFilter === 'all' || itemAuthor.includes(this.authorFilter.toLowerCase());

            const itemAssignee = (item.dataset.assignee || '').toLowerCase();
            let matchesAssignee = true;
            if (this.assigneeFilter === 'assigned') {
                matchesAssignee = Boolean(itemAssignee);
            } else if (this.assigneeFilter === 'unassigned') {
                matchesAssignee = !itemAssignee;
            } else if (this.assigneeFilter !== 'all') {
                matchesAssignee = itemAssignee === this.assigneeFilter.toLowerCase();
            }

            let matchesDate = true;
            if (this.dateFilter !== 'all' && item.dataset.createdAt) {
                const itemTime = new Date(item.dataset.createdAt).getTime();
                if (!isNaN(itemTime)) {
                    if (this.dateFilter === 'today') {
                        matchesDate = itemTime >= startOfTodayMs;
                    } else if (this.dateFilter === '7days') {
                        matchesDate = itemTime >= sevenDaysAgoMs;
                    } else if (this.dateFilter === '30days') {
                        matchesDate = itemTime >= thirtyDaysAgoMs;
                    }
                }
            }
            
            const visible = matchesSearch && matchesStatus && matchesPriority && matchesAuthor && matchesAssignee && matchesDate;
            if (visible) visibleCount++;
            item.classList.toggle('hidden', !visible);
            
            const commentId = item.dataset.id;
            if (commentId) {
                this.commentManager.updateMarkerVisibility(commentId, visible && this.markersVisible);
            }
        });

        // Update badge counts
        const badgeAll = document.getElementById('badge-comments-all');
        const badgeOpen = document.getElementById('badge-comments-open');
        const badgeResolved = document.getElementById('badge-comments-resolved');

        if (badgeAll) badgeAll.textContent = String(totalCount);
        if (badgeOpen) badgeOpen.textContent = String(openCount);
        if (badgeResolved) badgeResolved.textContent = String(resolvedCount);

        if (this.btnClearFilters) {
            const hasActiveFilters = this.searchQuery !== '' || this.hideCompleted || this.filterMode !== 'all' || this.priorityFilter !== 'all' || this.authorFilter !== 'all' || this.assigneeFilter !== 'all' || this.dateFilter !== 'all';
            this.btnClearFilters.classList.toggle('hidden', !hasActiveFilters);
        }

        this.updateEmptyState(visibleCount, totalCount);
        this.updateBulkActionsBar();
    }

    public updateAuthorOptions(): void {
        const select = document.getElementById('filter-comment-author') as HTMLSelectElement | null;
        if (!select) return;

        const currentVal = select.value;
        const authors = new Set<string>();
        const comments = Array.isArray(this.commentManager?.comments) ? this.commentManager.comments : [];
        comments.forEach(c => {
            const author = (c.author_name || c.author_email || '').trim();
            if (author) authors.add(author);
        });

        const sorted = Array.from(authors).sort((a, b) => a.localeCompare(b));
        select.innerHTML = '<option value="all">All Authors</option>';
        sorted.forEach(a => {
            const opt = document.createElement('option');
            opt.value = a.toLowerCase();
            opt.textContent = a;
            if (a.toLowerCase() === currentVal.toLowerCase()) {
                opt.selected = true;
            }
            select.appendChild(opt);
        });
    }

    public updateAssigneeOptions(): void {
        const select = (this.filterAssigneeSelect || document.getElementById('filter-comment-assignee')) as HTMLSelectElement | null;
        if (!select) return;

        const currentVal = select.value;
        const assignees = new Set<string>();
        if (Array.isArray(this.projectCollaborators)) {
            this.projectCollaborators.forEach(c => {
                if (c && c.trim()) assignees.add(c.trim());
            });
        }
        const comments = Array.isArray(this.commentManager?.comments) ? this.commentManager.comments : [];
        comments.forEach(c => {
            const a = (c.assignee_email || '').trim();
            if (a) assignees.add(a);
        });

        const sorted = Array.from(assignees).sort((a, b) => a.localeCompare(b));
        select.innerHTML = `
            <option value="all">All Assignees</option>
            <option value="assigned">Assigned</option>
            <option value="unassigned">Unassigned</option>
        `;
        sorted.forEach(a => {
            const opt = document.createElement('option');
            opt.value = a.toLowerCase();
            opt.textContent = a;
            if (a.toLowerCase() === currentVal.toLowerCase()) {
                opt.selected = true;
            }
            select.appendChild(opt);
        });
    }

    public getCollaboratorInfoList(): CollaboratorInfo[] {
        const comments = Array.isArray(this.commentManager?.comments) ? this.commentManager.comments : [];
        return buildCollaboratorInfo(this.projectCollaborators, comments, this.currentUser);
    }

    public updateCollaboratorsForMentions(): void {
        const list = this.getCollaboratorInfoList();
        this.threadController.setCollaborators(list);
        this.pinMentionAutocomplete?.setCollaborators(list);
        this.updateIssuesForMentions();
    }

    public updateIssuesForMentions(): void {
        const comments = Array.isArray(this.commentManager?.comments) ? this.commentManager.comments : [];
        const issueList: IssueMentionInfo[] = comments.map((c, idx) => ({
            id: c.id,
            index: idx + 1,
            title: c.title || 'Untitled Issue',
            priority: c.priority || 'medium',
            author: c.author_name || c.author_email || 'Member'
        }));
        this.threadController.setIssues(issueList);
        this.pinMentionAutocomplete?.setIssues(issueList);
    }

    public openChatDiscussion(): void {
        this.setVisible(true);
        eventBus.emit('UI_COLLAPSE_HIERARCHY');
        const comments = this.commentManager.comments;
        const activeId = this.threadController.getActiveCommentId();
        if (activeId) {
            const composer = document.getElementById('thread-composer-input') as HTMLTextAreaElement | null;
            composer?.focus();
            return;
        }

        if (comments && comments.length > 0) {
            const latest = comments[comments.length - 1];
            this.threadController.openThread(latest);
            this.commentManager.flyToComment(latest);
            this.highlightInList(latest.id);
        } else {
            showToast('Click anywhere on the 3D model to create an issue with chat discussion.', 'info');
        }
    }

    public updateBulkActionsBar(): void {
        this.bulkBar = this.bulkBar || document.getElementById('comments-bulk-actions-bar');
        const countSpan = document.getElementById('bulk-selection-count');
        const selectAll = document.getElementById('comments-select-all') as HTMLInputElement | null;

        const count = this.selectedCommentIds.size;
        if (countSpan) countSpan.textContent = String(count);

        if (this.bulkBar) {
            this.bulkBar.classList.toggle('hidden', count === 0);
        }

        const visibleItems = Array.from(this.list.querySelectorAll('.comment-item:not(.hidden)'));
        if (selectAll) {
            if (visibleItems.length === 0 || count === 0) {
                selectAll.checked = false;
                selectAll.indeterminate = false;
            } else {
                const visibleSelected = visibleItems.filter((el: any) => this.selectedCommentIds.has(el.dataset.id)).length;
                if (visibleSelected === visibleItems.length) {
                    selectAll.checked = true;
                    selectAll.indeterminate = false;
                } else if (visibleSelected > 0) {
                    selectAll.checked = false;
                    selectAll.indeterminate = true;
                } else {
                    selectAll.checked = false;
                    selectAll.indeterminate = false;
                }
            }
        }
    }

    public clearSelection(): void {
        this.selectedCommentIds.clear();
        this.list.querySelectorAll('.comment-row-checkbox').forEach((el: any) => {
            el.checked = false;
        });
        if (this.selectAllCheckbox) {
            this.selectAllCheckbox.checked = false;
            this.selectAllCheckbox.indeterminate = false;
        }
        this.updateBulkActionsBar();
    }

    private async bulkResolve(completed: boolean): Promise<void> {
        const ids = Array.from(this.selectedCommentIds);
        if (ids.length === 0) return;

        showToast(`Updating ${ids.length} issue(s)...`, 'info');
        const ok = await bulkUpdateComments(ids, { is_completed: completed });
        if (ok) {
            ids.forEach(id => {
                const comment = this.commentManager.comments.find(c => c.id === id);
                if (comment) {
                    comment.is_completed = completed;
                }
                const item = this.list.querySelector(`.comment-item[data-id="${id}"]`);
                if (item) {
                    item.classList.toggle('completed', completed);
                    const btn = item.querySelector('.comment-resolve-btn');
                    if (btn) {
                        btn.className = `comment-resolve-btn ${completed ? 'resolved' : ''}`;
                        btn.textContent = completed ? 'Resolved' : 'Resolve';
                        btn.setAttribute('title', completed ? 'Mark as Open' : 'Mark as Resolved');
                    }
                }
            });
            this.clearSelection();
            this.applyFilters();
            showToast(`Marked ${ids.length} issue(s) as ${completed ? 'Resolved' : 'Open'}.`, 'success');
        } else {
            showToast('Failed to update issues.', 'error');
        }
    }

    private async bulkUpdatePriority(priority: string): Promise<void> {
        const ids = Array.from(this.selectedCommentIds);
        if (ids.length === 0 || !priority) return;

        showToast(`Updating priority for ${ids.length} issue(s)...`, 'info');
        const ok = await bulkUpdateComments(ids, { priority: priority as any });
        if (ok) {
            ids.forEach(id => {
                const comment = this.commentManager.comments.find(c => c.id === id);
                if (comment) {
                    comment.priority = priority as any;
                }
                const item = this.list.querySelector(`.comment-item[data-id="${id}"]`) as HTMLElement | null;
                if (item) {
                    item.dataset.priority = priority.toLowerCase();
                    const badge = item.querySelector('.comment-priority-badge');
                    if (badge) {
                        badge.className = `comment-priority-badge ${priority.toLowerCase()}`;
                        badge.textContent = priority;
                    }
                }
            });
            this.clearSelection();
            this.applyFilters();
            showToast(`Updated ${ids.length} issue(s) to ${priority} priority.`, 'success');
        } else {
            showToast('Failed to update priority.', 'error');
        }
    }

    private async bulkDelete(): Promise<void> {
        const ids = Array.from(this.selectedCommentIds);
        if (ids.length === 0) return;

        const confirmed = await showConfirmModal({
            title: 'Delete Selected Comments',
            message: `Are you sure you want to delete ${ids.length} review comment${ids.length > 1 ? 's' : ''}? This action cannot be undone.`,
            confirmText: 'Delete',
            cancelText: 'Cancel',
            isDestructive: true
        });

        if (!confirmed) return;

        showToast(`Deleting ${ids.length} comment(s)...`, 'info');
        const ok = await bulkDeleteComments(ids);
        if (ok) {
            ids.forEach(id => {
                const item = this.list.querySelector(`.comment-item[data-id="${id}"]`);
                if (item) item.remove();
                this.commentManager.removeMarker(id);
                const cIdx = this.commentManager.comments.findIndex(c => c.id === id);
                if (cIdx !== -1) this.commentManager.comments.splice(cIdx, 1);
            });
            this.clearSelection();
            this.applyFilters();
            this.updateAuthorOptions();
            this.updateAssigneeOptions();
            this.updateIssuesForMentions();
            showToast(`Deleted ${ids.length} comment(s).`, 'success');
        } else {
            showToast('Failed to delete comments.', 'error');
        }
    }

    private highlightInList(id: string) {
        this.list.querySelectorAll('.comment-item').forEach(el => {
            const item = el as HTMLElement;
            if ((item as any).dataset.id === id) {
                item.classList.add('active');
                item.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            } else {
                item.classList.remove('active');
            }
        });
    }

    public updateToolbarIcons() {
        const visibilityIcon = document.getElementById('comment-visibility-icon');
        if (visibilityIcon) {
            if (this.markersVisible) {
                visibilityIcon.innerHTML = getEyeInnerHtml();
            } else {
                visibilityIcon.innerHTML = getEyeOffInnerHtml();
            }
        }
        if (this.btnVisibility) {
            this.btnVisibility.classList.toggle('active', this.markersVisible);
            this.btnVisibility.title = this.markersVisible ? 'Hide all 3D pins' : 'Show all 3D pins';
            const label = this.btnVisibility.querySelector('.comments-btn-label');
            if (label) {
                label.textContent = this.markersVisible ? '3D Pins' : 'Pins Off';
            }
        }

        if (this.btnFilterCompleted) {
            this.btnFilterCompleted.classList.toggle('active', this.hideCompleted);
            this.btnFilterCompleted.title = this.hideCompleted ? 'Show resolved' : 'Hide resolved';
        }

        this.onUIUpdate?.();
    }

    public toggleFullscreen(force?: boolean): void {
        const isCurrentlyFullscreen = this.card.classList.contains('is-fullscreen');
        const nextState = typeof force === 'boolean' ? force : !isCurrentlyFullscreen;

        if (this.isTransitioningFullscreen) return;

        const backdrop = document.getElementById('comments-fullscreen-backdrop');
        const exportDropdown = document.getElementById('comments-export-dropdown');
        exportDropdown?.classList.add('hidden');
        exportDropdown?.closest('.comments-export-dropdown-wrap')?.classList.remove('is-open');

        const btnFullscreen = document.getElementById('btn-comments-fullscreen');
        const iconExpand = btnFullscreen?.querySelector('.icon-expand');
        const iconCollapse = btnFullscreen?.querySelector('.icon-collapse');
        const labelText = btnFullscreen?.querySelector('.btn-comments-fullscreen-label');

        if (nextState) {
            // Reparent card to document.body so it sits in front of the backdrop (z-index 1200 > 1150)
            if (!this.cardAnchor && this.card.parentNode && this.card.parentNode !== document.body) {
                const anchor = document.createComment('comments-card-anchor');
                this.cardAnchor = anchor;
                this.card.parentNode.insertBefore(anchor, this.card);
                document.body.appendChild(this.card);
            }
            this.card.classList.remove('collapsed');
            this.card.classList.remove('is-minimizing');
            this.card.classList.add('is-fullscreen');
            if (iconExpand) iconExpand.classList.add('hidden');
            if (iconCollapse) iconCollapse.classList.remove('hidden');
            if (labelText) labelText.textContent = 'Exit full screen';
            if (btnFullscreen) btnFullscreen.title = 'Exit full screen';

            if (backdrop) {
                backdrop.classList.remove('hidden');
                // Force layout reflow so transition smoothly triggers
                void backdrop.offsetWidth;
                backdrop.classList.add('active');
            }
        } else if (isCurrentlyFullscreen) {
            this.isTransitioningFullscreen = true;
            this.card.classList.add('is-minimizing');
            if (iconExpand) iconExpand.classList.remove('hidden');
            if (iconCollapse) iconCollapse.classList.add('hidden');
            if (labelText) labelText.textContent = 'View in full screen';
            if (btnFullscreen) btnFullscreen.title = 'View in full screen (or double-click header)';

            if (backdrop) {
                backdrop.classList.remove('active');
            }
            setTimeout(() => {
                this.card.classList.remove('is-fullscreen');
                this.card.classList.remove('is-minimizing');
                if (backdrop) {
                    backdrop.classList.add('hidden');
                }
                // Return card back to its slot in right-sidebar-stack
                if (this.cardAnchor && this.cardAnchor.parentNode) {
                    this.cardAnchor.parentNode.insertBefore(this.card, this.cardAnchor);
                    this.cardAnchor.parentNode.removeChild(this.cardAnchor);
                    this.cardAnchor = null;
                }
                this.isTransitioningFullscreen = false;
            }, 180);
        } else {
            this.card.classList.remove('is-fullscreen');
            this.card.classList.remove('is-minimizing');
            if (iconExpand) iconExpand.classList.remove('hidden');
            if (iconCollapse) iconCollapse.classList.add('hidden');
            if (labelText) labelText.textContent = 'View in full screen';
            if (btnFullscreen) btnFullscreen.title = 'View in full screen (or double-click header)';

            if (backdrop) {
                backdrop.classList.remove('active');
                backdrop.classList.add('hidden');
            }
            if (this.cardAnchor && this.cardAnchor.parentNode) {
                this.cardAnchor.parentNode.insertBefore(this.card, this.cardAnchor);
                this.cardAnchor.parentNode.removeChild(this.cardAnchor);
                this.cardAnchor = null;
            }
        }
    }

    private updateSelectActiveState(select: HTMLSelectElement): void {
        const wrap = select.closest('.comment-select-wrap');
        if (wrap) {
            wrap.classList.toggle('has-filter', Boolean(select.value && select.value !== 'all'));
        }
    }
}
