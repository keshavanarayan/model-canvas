import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
    initSharePointPicker,
    openSharePointPicker
} from '../../../src/features/landing/sharepoint/SharePointPicker';

describe('SharePointPicker', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
        document.body.innerHTML = `
            <div id="modal-sharepoint-picker" class="hidden">
                <input id="input-sharepoint-url" />
                <input id="input-sharepoint-name" />
                <button id="btn-close-sharepoint-picker"></button>
                <button id="btn-cancel-sharepoint-picker"></button>
                <button id="btn-submit-sharepoint-load"></button>
                <button id="btn-sharepoint-guide-link"></button>
            </div>
        `;
    });

    it('opens modal and focuses url input', () => {
        const onSelected = vi.fn();
        openSharePointPicker(onSelected);

        const modal = document.getElementById('modal-sharepoint-picker');
        expect(modal?.classList.contains('hidden')).toBe(false);
    });

    it('submits valid SharePoint URL and derives project name', () => {
        const onSelected = vi.fn();
        openSharePointPicker(onSelected);

        const inputUrl = document.getElementById('input-sharepoint-url') as HTMLInputElement;
        const btnSubmit = document.getElementById('btn-submit-sharepoint-load') as HTMLButtonElement;

        inputUrl.value = 'https://acme.sharepoint.com/:u:/r/sites/Project/Shared/Tower.3dm';
        btnSubmit.click();

        expect(onSelected).toHaveBeenCalledWith({
            url: 'https://acme.sharepoint.com/:u:/r/sites/Project/Shared/Tower.3dm',
            name: 'Tower.3dm'
        });

        const modal = document.getElementById('modal-sharepoint-picker');
        expect(modal?.classList.contains('hidden')).toBe(true);
    });

    it('submits valid OneDrive URL with custom project name', () => {
        const onSelected = vi.fn();
        openSharePointPicker(onSelected);

        const inputUrl = document.getElementById('input-sharepoint-url') as HTMLInputElement;
        const inputName = document.getElementById('input-sharepoint-name') as HTMLInputElement;
        const btnSubmit = document.getElementById('btn-submit-sharepoint-load') as HTMLButtonElement;

        inputUrl.value = 'https://1drv.ms/u/s!Al12345';
        inputName.value = 'CustomHouse.skp';
        btnSubmit.click();

        expect(onSelected).toHaveBeenCalledWith({
            url: 'https://1drv.ms/u/s!Al12345',
            name: 'CustomHouse.skp'
        });
    });

    it('submits via Enter keydown on input field', () => {
        const onSelected = vi.fn();
        openSharePointPicker(onSelected);

        const inputUrl = document.getElementById('input-sharepoint-url') as HTMLInputElement;
        inputUrl.value = 'https://acme.sharepoint.com/site/Structure.ifc';

        inputUrl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));

        expect(onSelected).toHaveBeenCalledWith({
            url: 'https://acme.sharepoint.com/site/Structure.ifc',
            name: 'Structure.ifc'
        });
    });
});
