import { describe, it, expect, vi, beforeEach } from 'vitest';
import { CommentsPanel } from '../../../src/features/comments/CommentsPanel';
import { CommentManager } from '../../../src/features/comments/CommentManager';
import * as OBC from '@thatopen/components';
import { fetchComments } from '../../../src/features/comments/CommentService';

vi.mock('../../../src/features/comments/CommentService', () => ({
    fetchComments: vi.fn(),
    saveComment: vi.fn(),
    deleteComment: vi.fn(),
    updateComment: vi.fn(),
    fetchCommentReplies: vi.fn().mockResolvedValue([]),
    fetchProjectCollaborators: vi.fn().mockResolvedValue([])
}));

describe('CommentsPanel', () => {
    let panel: CommentsPanel;
    let mockWorld: any;
    let mockCommentManager: any;
    let container: HTMLElement;

    beforeEach(() => {
        document.body.innerHTML = `
            <div id="comments-card" class="hidden">
                <div id="comments-list"></div>
                <div id="comment-input-popup" class="hidden">
                     <input id="comment-title-input" />
                     <textarea id="comment-desc-input"></textarea>
                     <button id="btn-save-comment"></button>
                     <button id="btn-cancel-comment"></button>
                </div>
                <input id="comment-search" />
                <button id="btn-comments-visibility">
                    <svg id="comment-visibility-icon"></svg>
                </button>
                <button id="btn-comments-filter-completed"></button>
                <button id="btn-comments-clear-filter"></button>
                <select id="filter-comments-priority">
                    <option value="all">All</option>
                    <option value="critical">Critical</option>
                    <option value="low">Low</option>
                </select>
                <select id="filter-comment-assignee">
                    <option value="all">All Assignees</option>
                    <option value="assigned">Assigned</option>
                    <option value="unassigned">Unassigned</option>
                </select>
                <div id="comments-thread-column" class="hidden">
                    <span id="thread-issue-title"></span>
                    <span id="thread-priority-badge"></span>
                    <button id="btn-thread-resolve"></button>
                    <button id="btn-thread-close"></button>
                    <button id="btn-thread-back"></button>
                    <div id="thread-vp-author"></div>
                    <div id="thread-vp-meta"></div>
                    <button id="btn-thread-fly-view"></button>
                    <div id="thread-note-desc"></div>
                    <div id="thread-note-date"></div>
                    <div id="thread-note-clash"></div>
                    <div id="thread-messages-stream"></div>
                    <div id="thread-replies-list"></div>
                    <div id="thread-empty-replies"></div>
                    <div class="thread-composer-input-row">
                        <textarea id="thread-composer-input"></textarea>
                    </div>
                    <button id="btn-thread-send"></button>
                    <button id="btn-thread-attach"></button>
                    <input id="input-thread-file" />
                    <button id="btn-thread-camera"></button>
                </div>
            </div>
        `;

        const components = new OBC.Components();
        const worlds = components.get(OBC.Worlds);
        mockWorld = worlds.create();
        mockCommentManager = new CommentManager();
        container = document.createElement('div');
        panel = new CommentsPanel(mockWorld, mockCommentManager, container);
    });

    it('should toggle markers visibility when visibility button is clicked', () => {
        const btn = document.getElementById('btn-comments-visibility')!;
        
        // Initial state is true
        btn.click();
        expect((panel as any).markersVisible).toBe(false);

        btn.click();
        expect((panel as any).markersVisible).toBe(true);
    });

    it('should loading comments and render them to the list', async () => {
        const project = { id: 'proj-1', name: 'Test Project', file_url: '...' };
        const mockComments = [
            { id: 'c1', title: 'Comment 1', description: 'Desc 1', author_email: 'a@b.com', created_at: new Date().toISOString() },
            { id: 'c2', title: 'Comment 2', description: 'Desc 2', author_email: 'x@y.com', created_at: new Date().toISOString(), is_completed: true }
        ];

        vi.mocked(fetchComments).mockResolvedValue(mockComments as any);

        await panel.setProject(project as any);

        const list = document.getElementById('comments-list')!;
        const items = list.querySelectorAll('.comment-item');
        expect(items.length).toBe(2);
        expect(items[0].querySelector('.comment-item-title')?.textContent).toBe('Comment 1');
    });

    it('should filter comments by search query', async () => {
        const project = { id: 'proj-1', name: 'Test Project', file_url: '...' };
        const mockComments = [
            { id: 'c1', title: 'Wall Issue', description: 'Fix this', author_email: 'a@b.com', created_at: new Date().toISOString() },
            { id: 'c2', title: 'Floor Fix', description: 'Leaking', author_email: 'x@y.com', created_at: new Date().toISOString() }
        ];

        vi.mocked(fetchComments).mockResolvedValue(mockComments as any);
        await panel.setProject(project as any);

        const searchInput = document.getElementById('comment-search') as HTMLInputElement;
        searchInput.value = 'Wall';
        searchInput.dispatchEvent(new Event('input'));

        const items = document.querySelectorAll('.comment-item:not(.hidden)');
        expect(items.length).toBe(1);
        expect(items[0].querySelector('.comment-item-title')?.textContent).toBe('Wall Issue');
    });

    it('should hide resolved comments when filter is enabled', async () => {
        const project = { id: 'proj-1', name: 'Test Project', file_url: '...' };
        const mockComments = [
            { id: 'c1', title: 'Open', is_completed: false, author_email: 'a@b.com', created_at: new Date().toISOString() },
            { id: 'c2', title: 'Fixed', is_completed: true, author_email: 'a@b.com', created_at: new Date().toISOString() }
        ];

        vi.mocked(fetchComments).mockResolvedValue(mockComments as any);
        await panel.setProject(project as any);

        const btnFilter = document.getElementById('btn-comments-filter-completed')!;
        btnFilter.click(); // toggle hideCompleted to true (hiding resolved)

        const openItem = document.querySelector('[data-id="c1"]')!;
        const fixedItem = document.querySelector('[data-id="c2"]')!;
        
        expect(openItem.classList.contains('hidden')).toBe(false);
        expect(fixedItem.classList.contains('hidden')).toBe(true);
    });

    it('should filter comments by priority dropdown', async () => {
        const project = { id: 'proj-1', name: 'Test Project', file_url: '...' };
        const mockComments = [
            { id: 'c1', title: 'Critical Issue', priority: 'critical', author_email: 'a@b.com', created_at: new Date().toISOString() },
            { id: 'c2', title: 'Low Issue', priority: 'low', author_email: 'b@c.com', created_at: new Date().toISOString() }
        ];

        vi.mocked(fetchComments).mockResolvedValue(mockComments as any);
        await panel.setProject(project as any);

        const select = document.getElementById('filter-comments-priority') as HTMLSelectElement;
        select.value = 'critical';
        select.onchange?.(new Event('change') as any);

        const visibleItems = document.querySelectorAll('.comment-item:not(.hidden)');
        expect(visibleItems.length).toBe(1);
        expect(visibleItems[0].querySelector('.comment-item-title')?.textContent).toBe('Critical Issue');
    });

    it('should filter comments by assignee status and email', async () => {
        const project = { id: 'proj-1', name: 'Test Project', file_url: '...' };
        const mockComments = [
            { id: 'c1', title: 'Task 1', assignee_email: 'alice@domain.com', author_email: 'a@b.com', created_at: new Date().toISOString() },
            { id: 'c2', title: 'Task 2', assignee_email: undefined, author_email: 'b@c.com', created_at: new Date().toISOString() }
        ];

        vi.mocked(fetchComments).mockResolvedValue(mockComments as any);
        await panel.setProject(project as any);

        const select = document.getElementById('filter-comment-assignee') as HTMLSelectElement;
        
        select.value = 'assigned';
        select.onchange?.(new Event('change') as any);
        let visibleItems = document.querySelectorAll('.comment-item:not(.hidden)');
        expect(visibleItems.length).toBe(1);
        expect(visibleItems[0].querySelector('.comment-item-title')?.textContent).toBe('Task 1');

        select.value = 'unassigned';
        select.onchange?.(new Event('change') as any);
        visibleItems = document.querySelectorAll('.comment-item:not(.hidden)');
        expect(visibleItems.length).toBe(1);
        expect(visibleItems[0].querySelector('.comment-item-title')?.textContent).toBe('Task 2');
    });

    it('should handle TRIGGER_BCF_EXPORT when no comments exist', async () => {
        const { eventBus } = await import('../../../src/shared/EventBus');
        let callbackResult: any = null;
        eventBus.emit('TRIGGER_BCF_EXPORT', {
            callback: (res: any) => {
                callbackResult = res;
            }
        });
        expect(callbackResult).toEqual({ success: false, reason: 'No comments found in project' });
    });
});

