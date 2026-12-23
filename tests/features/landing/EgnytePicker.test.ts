import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
    initEgnytePicker,
    openEgnytePicker
} from '../../../src/features/landing/egnyte/EgnytePicker';
import {
    setCachedEgnyteDomain,
    setCachedEgnyteToken
} from '../../../src/shared/cloud-auth/EgnyteAuthStorage';

describe('EgnytePicker', () => {
    beforeEach(() => {
        localStorage.clear();
        vi.restoreAllMocks();
        document.body.innerHTML = `
            <div id="modal-egnyte-picker" class="hidden">
                <input id="input-egnyte-domain" />
                <input id="input-egnyte-token" />
                <input id="input-egnyte-url" />
                <input id="input-egnyte-name" />
                <button id="btn-close-egnyte-picker"></button>
                <button id="btn-cancel-egnyte-picker"></button>
                <button id="btn-egnyte-connect"></button>
                <button id="btn-egnyte-logout" class="hidden"></button>
                <button id="btn-submit-egnyte-direct"></button>
                <div id="egnyte-auth-gate"></div>
                <div id="egnyte-browser-content" class="hidden"></div>
                <div id="egnyte-account-status"></div>
                <div id="egnyte-file-list"></div>
                <div id="egnyte-current-path"></div>
            </div>
        `;
    });

    it('populates cached domain and token into inputs on init', () => {
        setCachedEgnyteDomain('acme.egnyte.com');
        setCachedEgnyteToken('token-abc-123');

        initEgnytePicker(vi.fn());

        const inputDomain = document.getElementById('input-egnyte-domain') as HTMLInputElement;
        const inputToken = document.getElementById('input-egnyte-token') as HTMLInputElement;

        expect(inputDomain.value).toBe('acme.egnyte.com');
        expect(inputToken.value).toBe('token-abc-123');
    });

    it('opens modal on openEgnytePicker call', () => {
        const onSelected = vi.fn();
        openEgnytePicker(onSelected);

        const modal = document.getElementById('modal-egnyte-picker');
        expect(modal?.classList.contains('hidden')).toBe(false);
    });

    it('connects with manual domain and token and selects a 3D file from folder', async () => {
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({
                folders: [],
                files: [
                    { entry_id: 'f1', name: 'Model.3dm', path: '/Shared/Projects/Model.3dm', size: 2048 }
                ]
            })
        });
        vi.stubGlobal('fetch', fetchMock);

        const onSelected = vi.fn();
        openEgnytePicker(onSelected);

        const inputDomain = document.getElementById('input-egnyte-domain') as HTMLInputElement;
        const inputToken = document.getElementById('input-egnyte-token') as HTMLInputElement;
        const btnConnect = document.getElementById('btn-egnyte-connect') as HTMLButtonElement;

        inputDomain.value = 'acme.egnyte.com';
        inputToken.value = 'token-abc-123';
        await (btnConnect as any).onclick();

        const fileRow = document.querySelector('#egnyte-file-list .egnyte-item-row') as HTMLElement | null;
        expect(fileRow).toBeTruthy();
        fileRow!.click();

        expect(onSelected).toHaveBeenCalledWith({
            name: 'Model.3dm',
            url: 'https://acme.egnyte.com/pubapi/v1/fs-content/Shared/Projects/Model.3dm',
            token: 'token-abc-123'
        });

        const modal = document.getElementById('modal-egnyte-picker');
        expect(modal?.classList.contains('hidden')).toBe(true);
    });

    it('closes modal when close button is clicked', () => {
        openEgnytePicker(vi.fn());
        const modal = document.getElementById('modal-egnyte-picker');
        expect(modal?.classList.contains('hidden')).toBe(false);

        const btnClose = document.getElementById('btn-close-egnyte-picker') as HTMLButtonElement;
        btnClose.click();

        expect(modal?.classList.contains('hidden')).toBe(true);
    });
});
