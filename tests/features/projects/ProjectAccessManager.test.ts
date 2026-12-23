import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ProjectAccessManager } from '../../../src/features/projects/ProjectAccessManager';
import { eventBus } from '../../../src/shared/EventBus';

describe('ProjectAccessManager', () => {
    let manager: ProjectAccessManager;

    beforeEach(() => {
        // Setup DOM
        document.body.innerHTML = `
            <div id="modal-project-access" class="hidden">
                <div id="access-modal-title"></div>
                <div id="access-modal-subtitle"></div>
                <div id="share-invite-section"></div>
                <textarea id="share-emails-input"></textarea>
                <div id="access-list"></div>
                <button id="btn-submit-share"></button>
                <button id="btn-close-access"></button>
            </div>
            <div id="modal-delete-project" class="hidden">
                <div id="delete-project-title"></div>
                <button id="btn-submit-delete-project"></button>
                <button id="btn-cancel-delete-project"></button>
            </div>
            <div id="modal-edit-url" class="hidden">
                <input id="edit-project-name-input" />
                <div id="group-edit-source-url">
                    <input id="edit-project-url-input" />
                </div>
                <button id="btn-submit-edit-url"></button>
                <button id="btn-cancel-edit-url"></button>
            </div>
            <button id="btn-open-edit-url"></button>
        `;

        manager = new ProjectAccessManager();
    });

    it('should show share modal on PROJECT_SHARE_REQUESTED event', async () => {
        const project = { id: '1', name: 'Test Project', user_id: 'test-user-id' };
        
        eventBus.emit('PROJECT_SHARE_REQUESTED', project);

        const modal = document.getElementById('modal-project-access');
        expect(modal?.classList.contains('hidden')).toBe(false);
        
        await vi.waitFor(() => {
            const title = document.getElementById('access-modal-title');
            if (title?.textContent !== 'Share Project') throw new Error('Title not updated');
        });

        expect(document.getElementById('access-modal-title')?.textContent).toBe('Share Project');
    });

    it('should show view-only mode if current user is not owner', async () => {
        // The mock in setup.ts returns 'test-user-id'
        const project = { id: '1', name: 'Test Project', user_id: 'other-user-id' };
        
        eventBus.emit('PROJECT_SHARE_REQUESTED', project);

        // Wait for async auth check in showShareModal
        await vi.waitFor(() => {
            const title = document.getElementById('access-modal-title');
            return title?.textContent === 'Project Members';
        });

        expect(document.getElementById('access-modal-title')?.textContent).toBe('Project Members');
        expect(document.getElementById('share-invite-section')?.classList.contains('hidden')).toBe(true);
    });

    it('should show source URL for project owners and hide for non-owners', async () => {
        // 1. Owner test ('test-user-id')
        const ownerProject = { id: '1', name: 'Owner Project', user_id: 'test-user-id', file_url: 'https://workdrive.zoho.com/123' };
        eventBus.emit('PROJECT_EDIT_URL_REQUESTED', ownerProject);

        await vi.waitFor(() => {
            const group = document.getElementById('group-edit-source-url');
            return group && !group.classList.contains('hidden');
        });

        const urlInput = document.getElementById('edit-project-url-input') as HTMLInputElement;
        expect(urlInput.value).toBe('https://workdrive.zoho.com/123');

        // 2. Non-owner test ('different-user-id')
        const nonOwnerProject = { id: '2', name: 'Guest Project', user_id: 'different-user-id', file_url: 'https://secret-source-url.com' };
        eventBus.emit('PROJECT_EDIT_URL_REQUESTED', nonOwnerProject);

        await vi.waitFor(() => {
            const group = document.getElementById('group-edit-source-url');
            return group && group.classList.contains('hidden');
        });

        expect(urlInput.value).toBe('');
    });

    it('should hide share modal when close button is clicked', () => {
        const modal = document.getElementById('modal-project-access')!;
        modal.classList.remove('hidden');

        const btnClose = document.getElementById('btn-close-access')!;
        btnClose.click();

        expect(modal.classList.contains('hidden')).toBe(true);
    });

    it('should show delete modal on PROJECT_DELETE_REQUESTED event', () => {
        const project = { id: '1', name: 'Test Project' };
        
        eventBus.emit('PROJECT_DELETE_REQUESTED', project);

        const modal = document.getElementById('modal-delete-project');
        expect(modal?.classList.contains('hidden')).toBe(false);
        
        const title = document.getElementById('delete-project-title');
        expect(title?.textContent).toBe('Delete "Test Project"?');
    });

    it('should only update project name and leave source file url immutable on submit', async () => {
        const { updateProject } = await import('../../../src/core/ProjectService');
        const project = { id: 'proj-123', name: 'Original Name', user_id: 'test-user-id', file_url: 'https://immutable-url.com' };
        
        eventBus.emit('PROJECT_EDIT_URL_REQUESTED', project);

        const nameInput = document.getElementById('edit-project-name-input') as HTMLInputElement;
        nameInput.value = 'Updated Project Name';

        const btnSubmit = document.getElementById('btn-submit-edit-url') as HTMLButtonElement;
        btnSubmit.click();

        await vi.waitFor(() => {
            expect(updateProject).toHaveBeenCalledWith('proj-123', { name: 'Updated Project Name' });
        });
    });
});
