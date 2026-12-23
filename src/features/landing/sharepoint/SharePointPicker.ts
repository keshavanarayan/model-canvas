/**
 * SharePoint & OneDrive Cloud File Loader
 * Manages URL parsing, validation, and project loading for Microsoft cloud storage.
 */

import { eventBus } from '../../../shared/EventBus';
import { bindModalBackdrop, showToast } from '../../../shared/DOMUtils';
import { isExplicitlyUnsupportedFile } from '../../../shared/Utilities';

export interface SharePointPickedFile {
    url: string;
    name: string;
}

let callback: ((file: SharePointPickedFile) => void) | null = null;
// initialization tracked on modal.dataset.initialized

export function initSharePointPicker(onFileSelected: (file: SharePointPickedFile) => void): void {
    callback = onFileSelected;
    const modalCheck = document.getElementById('modal-sharepoint-picker');
    if (!modalCheck || modalCheck.dataset.initialized === 'true') return;
    modalCheck.dataset.initialized = 'true';

    const modal = document.getElementById('modal-sharepoint-picker');
    const btnClose = document.getElementById('btn-close-sharepoint-picker');
    const btnCancel = document.getElementById('btn-cancel-sharepoint-picker');
    const btnSubmit = document.getElementById('btn-submit-sharepoint-load');
    const btnGuide = document.getElementById('btn-sharepoint-guide-link');

    const inputUrl = document.getElementById('input-sharepoint-url') as HTMLInputElement | null;
    const inputName = document.getElementById('input-sharepoint-name') as HTMLInputElement | null;

    const close = () => {
        modal?.classList.add('hidden');
        eventBus.emit('UI_MODAL_CLOSED');
    };

    bindModalBackdrop(modal, close, [btnClose, btnCancel]);

    if (btnGuide) {
        btnGuide.onclick = (e) => {
            e.stopPropagation();
            eventBus.emit('SHOW_CLOUD_GUIDE', 'sharepoint');
        };
    }

    const handleSubmit = () => {
        const rawUrl = inputUrl?.value.trim() || '';
        const rawName = inputName?.value.trim() || '';

        if (!rawUrl) {
            showToast('Please enter a SharePoint or OneDrive link', 'error');
            inputUrl?.focus();
            return;
        }

        if (isExplicitlyUnsupportedFile(rawUrl) || (rawName && isExplicitlyUnsupportedFile(rawName))) {
            showToast('Unsupported file format. Prevue supports .3dm, .skp, .ifc, and .rvt files only.', 'error');
            return;
        }

        let derivedName = rawName;
        if (!derivedName) {
            try {
                const parsed = new URL(rawUrl.includes('://') ? rawUrl : `https://${rawUrl}`);
                const pathParts = parsed.pathname.split('/').filter(Boolean);
                derivedName = pathParts[pathParts.length - 1] || 'SharePoint Model';
            } catch {
                derivedName = 'SharePoint Model';
            }
        }

        close();

        if (callback) {
            callback({
                url: rawUrl,
                name: derivedName
            });
        }
    };

    if (btnSubmit) {
        btnSubmit.onclick = handleSubmit;
    }

    if (inputUrl) {
        inputUrl.onkeydown = (e) => {
            if (e.key === 'Enter') handleSubmit();
        };
    }

    if (inputName) {
        inputName.onkeydown = (e) => {
            if (e.key === 'Enter') handleSubmit();
        };
    }

    // initialized
}

export function openSharePointPicker(onFileSelected: (file: SharePointPickedFile) => void): void {
    initSharePointPicker(onFileSelected);

    const modal = document.getElementById('modal-sharepoint-picker');
    if (!modal) return;

    modal.classList.remove('hidden');
    const inputUrl = document.getElementById('input-sharepoint-url') as HTMLInputElement | null;
    inputUrl?.focus();
}
