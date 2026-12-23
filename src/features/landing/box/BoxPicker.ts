/**
 * Box Cloud File Loader
 * Manages URL parsing, validation, and project loading for Box cloud storage.
 */

import { eventBus } from '../../../shared/EventBus';
import { bindModalBackdrop, showToast } from '../../../shared/DOMUtils';
import { isExplicitlyUnsupportedFile } from '../../../shared/Utilities';
import { isBoxUrl } from '../../../shared/CloudUrlResolver';

export interface BoxPickedFile {
    url: string;
    name: string;
}

let callback: ((file: BoxPickedFile) => void) | null = null;

export function initBoxPicker(onFileSelected: (file: BoxPickedFile) => void): void {
    callback = onFileSelected;
    const modalCheck = document.getElementById('modal-box-picker');
    if (!modalCheck || modalCheck.dataset.initialized === 'true') return;
    modalCheck.dataset.initialized = 'true';

    const modal = document.getElementById('modal-box-picker');
    const btnClose = document.getElementById('btn-close-box-picker');
    const btnCancel = document.getElementById('btn-cancel-box-picker');
    const btnSubmit = document.getElementById('btn-submit-box-load');

    const inputUrl = document.getElementById('input-box-url') as HTMLInputElement | null;
    const inputName = document.getElementById('input-box-name') as HTMLInputElement | null;

    const close = () => {
        modal?.classList.add('hidden');
        eventBus.emit('UI_MODAL_CLOSED');
    };

    bindModalBackdrop(modal, close, [btnClose, btnCancel]);

    const handleSubmit = () => {
        const rawUrl = inputUrl?.value.trim() || '';
        const rawName = inputName?.value.trim() || '';

        if (!rawUrl) {
            showToast('Please enter a Box link', 'error');
            inputUrl?.focus();
            return;
        }

        if (!isBoxUrl(rawUrl)) {
            showToast('Please enter a valid Box URL (box.com or boxcloud.com)', 'error');
            inputUrl?.focus();
            return;
        }

        if (isExplicitlyUnsupportedFile(rawUrl) || (rawName && isExplicitlyUnsupportedFile(rawName))) {
            showToast('Unsupported file format. Prevue supports .3dm, .skp, .ifc, and .rvt files only.', 'error');
            return;
        }

        let name = rawName;
        if (!name) {
            try {
                const parsed = new URL(rawUrl.includes('://') ? rawUrl : `https://${rawUrl}`);
                const segments = parsed.pathname.split('/').filter(Boolean);
                const last = segments[segments.length - 1];
                if (last && last.includes('.')) {
                    name = decodeURIComponent(last);
                }
            } catch {
                // fallback below
            }
        }
        if (!name) name = 'Box Model.3dm';

        close();
        if (callback) {
            callback({ url: rawUrl, name });
        }
    };

    if (btnSubmit) {
        btnSubmit.onclick = handleSubmit;
    }

    inputUrl?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') handleSubmit();
    });

    inputName?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') handleSubmit();
    });
}

export function openBoxPicker(onFileSelected: (file: BoxPickedFile) => void): void {
    initBoxPicker(onFileSelected);
    const modal = document.getElementById('modal-box-picker');
    if (modal) {
        modal.classList.remove('hidden');
        const inputUrl = document.getElementById('input-box-url') as HTMLInputElement | null;
        if (inputUrl) {
            inputUrl.value = '';
            inputUrl.focus();
        }
        const inputName = document.getElementById('input-box-name') as HTMLInputElement | null;
        if (inputName) inputName.value = '';
    }
}
