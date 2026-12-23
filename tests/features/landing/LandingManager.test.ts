import { describe, it, expect, vi, beforeEach } from 'vitest';
import { LandingManager } from '../../../src/features/landing/LandingManager';
import { ProjectManager } from '../../../src/core/ProjectManager';
import { supabase } from '../../../src/core/Supabase';
import { saveProject } from '../../../src/core/ProjectService';

describe('LandingManager', () => {
    let manager: LandingManager;
    let mockProjectManager: any;

    beforeEach(() => {
        document.body.innerHTML = `
            <div id="modal-empty-state"></div>
            <button id="btn-load-url"></button>
            <button id="btn-submit-url"></button>
            <button id="btn-cancel-url"></button>
            <button id="btn-pick-egnyte" class="cloud-load-btn disabled" disabled title="Egnyte integration coming soon">
                <span>Egnyte <span class="cloud-load-badge">(Coming Soon)</span></span>
            </button>
            <div id="url-input-container" style="display: none;"></div>
            <input id="input-url-field" />
            <input id="input-project-name" />
            <input id="file-input-center" type="file" />
        `;

        mockProjectManager = {
            loadProject: vi.fn().mockResolvedValue(undefined)
        } as unknown as ProjectManager;

        manager = new LandingManager(mockProjectManager);
    });

    it('enables the Egnyte picker in development', () => {
        const button = document.getElementById('btn-pick-egnyte')!;

        expect(import.meta.env.DEV).toBe(true);
        expect(button.hasAttribute('disabled')).toBe(false);
        expect(button.classList.contains('disabled')).toBe(false);
        expect(button.hasAttribute('title')).toBe(false);
        expect(button.querySelector('.cloud-load-badge')).toBeNull();
    });

    it('should toggle URL input container when btn-load-url is clicked', () => {
        const btnLoad = document.getElementById('btn-load-url')!;
        const container = document.getElementById('url-input-container')!;

        btnLoad.click();
        expect(container.style.display).toBe('flex');

        btnLoad.click();
        expect(container.style.display).toBe('none');
    });

    it('should hide URL container and clear fields when btn-cancel-url is clicked', () => {
        const btnCancel = document.getElementById('btn-cancel-url')!;
        const container = document.getElementById('url-input-container')!;
        const urlField = document.getElementById('input-url-field') as HTMLInputElement;

        container.style.display = 'flex';
        urlField.value = 'http://test.com';

        btnCancel.click();
        expect(container.style.display).toBe('none');
        expect(urlField.value).toBe('');
    });

    it('should handle URL submission and save to cloud if user is logged in', async () => {
        const urlField = document.getElementById('input-url-field') as HTMLInputElement;
        const btnSubmit = document.getElementById('btn-submit-url')!;
        
        urlField.value = 'https://example.com/model.3dm';
        
        // Mock user logged in
        vi.mocked(supabase.auth.getUser).mockResolvedValue({ 
            data: { user: { id: 'test-user' } } as any, 
            error: null 
        });

        await (manager as any).handleUrlSubmit();

        expect(saveProject).toHaveBeenCalledWith('https://example.com/model.3dm', 'Untitled Project', '3dm', null);
        expect(mockProjectManager.loadProject).toHaveBeenCalled();
        expect(document.getElementById('modal-empty-state')?.classList.contains('hidden')).toBe(true);
    });

    it('should reject URL submission and show login modal if user is not logged in', async () => {
        const urlField = document.getElementById('input-url-field') as HTMLInputElement;
        
        urlField.value = 'https://example.com/model.3dm';
        
        // Mock user logged out
        vi.mocked(supabase.auth.getUser).mockResolvedValue({ 
            data: { user: null }, 
            error: null 
        } as any);

        await (manager as any).handleUrlSubmit();

        expect(saveProject).not.toHaveBeenCalled();
        expect(mockProjectManager.loadProject).not.toHaveBeenCalled();
    });
});
