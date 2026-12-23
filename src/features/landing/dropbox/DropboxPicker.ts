/**
 * Dropbox Cloud File Loader & Chooser Manager
 * Supports both native Dropbox Chooser and shared link loading.
 */

import { eventBus } from '../../../shared/EventBus';
import { bindModalBackdrop, showToast } from '../../../shared/DOMUtils';
import { isExplicitlyUnsupportedFile } from '../../../shared/Utilities';

export interface DropboxPickedFile {
    url: string;
    name: string;
}

const STORAGE_KEYS = {
    APP_KEY: 'prevue_dropbox_app_key'
} as const;

export function getDropboxAppKey(): string {
    const envKey = (import.meta.env.VITE_DROPBOX_APP_KEY as string) || '';
    if (envKey) return envKey.trim();
    return (localStorage.getItem(STORAGE_KEYS.APP_KEY) || '').trim();
}

export function setDropboxAppKey(key: string | null): void {
    if (key) {
        localStorage.setItem(STORAGE_KEYS.APP_KEY, key.trim());
    } else {
        localStorage.removeItem(STORAGE_KEYS.APP_KEY);
    }
}

let callback: ((file: DropboxPickedFile) => void) | null = null;
let initialized = false;

function loadDropboxScript(appKey: string): Promise<void> {
    return new Promise((resolve, reject) => {
        const win = window as any;
        if (win.Dropbox && win.Dropbox.choose) {
            return resolve();
        }

        const existing = document.getElementById('dropboxjs') as HTMLScriptElement | null;
        if (existing) {
            existing.remove();
        }

        const script = document.createElement('script');
        script.id = 'dropboxjs';
        script.type = 'text/javascript';
        script.src = 'https://www.dropbox.com/static/api/2/dropins.js';
        script.setAttribute('data-app-key', appKey);
        script.onload = () => resolve();
        script.onerror = (err) => reject(err);
        document.head.appendChild(script);
    });
}

export async function launchDropboxChooser(
    onFileSelected: (file: DropboxPickedFile) => void,
    appKey?: string
): Promise<void> {
    const activeKey = appKey || getDropboxAppKey();
    if (!activeKey) {
        openDropboxPicker(onFileSelected, true);
        return;
    }

    try {
        await loadDropboxScript(activeKey);
        const win = window as any;
        if (!win.Dropbox || !win.Dropbox.choose) {
            throw new Error('Dropbox Chooser library failed to initialize.');
        }

        win.Dropbox.choose({
            success: (files: Array<{ name: string; link: string }>) => {
                if (files && files.length > 0) {
                    const file = files[0];
                    onFileSelected({
                        url: file.link,
                        name: file.name
                    });
                }
            },
            cancel: () => {},
            linkType: 'direct',
            multiselect: false,
            extensions: ['.3dm', '.skp', '.ifc']
        });
    } catch (err: any) {
        console.error('[DropboxPicker] Chooser launch failed:', err);
        showToast(err.message || 'Could not launch Dropbox Chooser.', 'error');
        openDropboxPicker(onFileSelected, true);
    }
}

export function initDropboxPicker(onFileSelected: (file: DropboxPickedFile) => void): void {
    callback = onFileSelected;
    if (initialized) return;

    const modal = document.getElementById('modal-dropbox-picker');
    const btnClose = document.getElementById('btn-close-dropbox-picker');
    const btnCancel = document.getElementById('btn-cancel-dropbox-picker');
    const btnLaunchChooser = document.getElementById('btn-launch-dropbox-chooser');
    const btnSubmit = document.getElementById('btn-submit-dropbox-load');

    const inputAppKey = document.getElementById('input-dropbox-app-key') as HTMLInputElement | null;
    const inputUrl = document.getElementById('input-dropbox-url') as HTMLInputElement | null;
    const inputName = document.getElementById('input-dropbox-name') as HTMLInputElement | null;

    if (inputAppKey) {
        inputAppKey.value = getDropboxAppKey();
    }

    const close = () => {
        modal?.classList.add('hidden');
        eventBus.emit('UI_MODAL_CLOSED');
    };

    bindModalBackdrop(modal, close, [btnClose, btnCancel]);

    if (btnLaunchChooser) {
        btnLaunchChooser.onclick = async () => {
            const enteredKey = inputAppKey?.value.trim() || '';
            if (!enteredKey) {
                showToast('Please enter your Dropbox App Key to launch Chooser', 'error');
                inputAppKey?.focus();
                return;
            }
            setDropboxAppKey(enteredKey);
            close();
            if (callback) {
                await launchDropboxChooser(callback, enteredKey);
            }
        };
    }

    const handleSubmit = () => {
        const rawUrl = inputUrl?.value.trim() || '';
        const rawName = inputName?.value.trim() || '';

        if (!rawUrl) {
            showToast('Please enter a Dropbox share link', 'error');
            inputUrl?.focus();
            return;
        }

        if (isExplicitlyUnsupportedFile(rawUrl) || (rawName && isExplicitlyUnsupportedFile(rawName))) {
            showToast('Unsupported file format. Prevue supports .3dm, .skp, and .ifc files only.', 'error');
            return;
        }

        let derivedName = rawName;
        if (!derivedName) {
            try {
                const parsed = new URL(rawUrl);
                const pathParts = parsed.pathname.split('/').filter(Boolean);
                derivedName = pathParts[pathParts.length - 1] || 'Dropbox Model';
            } catch {
                derivedName = 'Dropbox Model';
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

    initialized = true;
}

export function openDropboxPicker(
    onFileSelected: (file: DropboxPickedFile) => void,
    forceModal: boolean = false
): void {
    initDropboxPicker(onFileSelected);

    const appKey = getDropboxAppKey();
    if (appKey && !forceModal) {
        launchDropboxChooser(onFileSelected, appKey);
        return;
    }

    const modal = document.getElementById('modal-dropbox-picker');
    if (!modal) return;

    modal.classList.remove('hidden');
    const inputAppKey = document.getElementById('input-dropbox-app-key') as HTMLInputElement | null;
    if (inputAppKey) {
        inputAppKey.value = getDropboxAppKey();
    }
}
