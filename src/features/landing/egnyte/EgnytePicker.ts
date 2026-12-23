/**
 * Egnyte Cloud File Loader & Live Browser
 * Manages in-app folder traversal, API authentication, and 3D file selection.
 */

import { eventBus } from '../../../shared/EventBus';
import { bindModalBackdrop, showToast } from '../../../shared/DOMUtils';
import { escapeHTML, isSupportedModelFile, formatFileSize } from '../../../shared/Utilities';
import {
    type EgnyteItem,
    type EgnytePickedFile,
    executeEgnytePopupAuth,
    fetchEgnyteFolder,
    getEgnyteDownloadUrl,
    normalizeEgnyteDomain,
    getCachedEgnyteDomain,
    setCachedEgnyteDomain,
    getCachedEgnyteToken,
    setCachedEgnyteToken
} from './EgnyteService';

export { type EgnytePickedFile };

let callback: ((file: EgnytePickedFile) => void) | null = null;
let currentPath = '/Shared';
let pathStack: string[] = ['/Shared'];

export function initEgnytePicker(onFileSelected: (file: EgnytePickedFile) => void): void {
    callback = onFileSelected;
    const modalCheck = document.getElementById('modal-egnyte-picker');
    if (!modalCheck || modalCheck.dataset.initialized === 'true') return;
    modalCheck.dataset.initialized = 'true';

    const modal = document.getElementById('modal-egnyte-picker');
    const btnClose = document.getElementById('btn-close-egnyte-picker');
    const btnCancel = document.getElementById('btn-cancel-egnyte-picker');
    const btnOAuth = document.getElementById('btn-egnyte-oauth');
    const btnToggleManual = document.getElementById('btn-toggle-egnyte-manual');
    const manualGroup = document.getElementById('egnyte-manual-token-group');
    const btnConnect = document.getElementById('btn-egnyte-connect');
    const btnLogout = document.getElementById('btn-egnyte-logout');

    const inputDomain = document.getElementById('input-egnyte-domain') as HTMLInputElement | null;
    const inputToken = document.getElementById('input-egnyte-token') as HTMLInputElement | null;

    // Restore cached domain and token into inputs
    if (inputDomain) {
        inputDomain.value = getCachedEgnyteDomain();
    }
    if (inputToken) {
        inputToken.value = getCachedEgnyteToken() || '';
    }

    const close = () => {
        modal?.classList.add('hidden');
        eventBus.emit('UI_MODAL_CLOSED');
    };

    bindModalBackdrop(modal, close, [btnClose, btnCancel]);

    // Accordion toggle for manual token input
    if (btnToggleManual && manualGroup) {
        btnToggleManual.onclick = () => {
            const isExpanded = btnToggleManual.getAttribute('aria-expanded') === 'true';
            btnToggleManual.setAttribute('aria-expanded', String(!isExpanded));
            manualGroup.classList.toggle('hidden', isExpanded);
            if (!isExpanded) {
                inputToken?.focus();
            }
        };
    }

    const handleConnectEnter = (e: KeyboardEvent) => {
        if (e.key === 'Enter') {
            if (inputToken?.value.trim() && manualGroup && !manualGroup.classList.contains('hidden')) {
                btnConnect?.click();
            } else {
                btnOAuth?.click();
            }
        }
    };
    inputDomain?.addEventListener('keydown', handleConnectEnter);
    inputToken?.addEventListener('keydown', handleConnectEnter);

    // 1. Sign in via Egnyte OAuth 2.0 popup
    if (btnOAuth) {
        btnOAuth.onclick = async () => {
            const domain = inputDomain?.value.trim() || '';
            if (!domain) {
                showToast('Please enter your Egnyte company domain (e.g. yourcompany.egnyte.com)', 'error');
                inputDomain?.focus();
                return;
            }

            try {
                showToast('Opening Egnyte sign-in window…', 'info');
                const { token, domain: authedDomain } = await executeEgnytePopupAuth(domain);
                if (inputToken) {
                    inputToken.value = token;
                }
                showToast(`Signed in to Egnyte: ${authedDomain}`, 'info');
                currentPath = '/Shared';
                pathStack = ['/Shared'];
                showBrowserView();
                await loadFolder(currentPath);
            } catch (err: any) {
                console.error('[EgnytePicker] OAuth sign-in failed:', err);
                showToast(err.message || 'Egnyte sign-in failed.', 'error');
            }
        };
    }

    // 2. Connect via manual API token (Advanced fallback)
    if (btnConnect) {
        btnConnect.onclick = async () => {
            const domain = inputDomain?.value.trim() || '';
            const token = inputToken?.value.trim() || '';

            if (!domain) {
                showToast('Please enter your Egnyte company domain', 'error');
                inputDomain?.focus();
                return;
            }
            if (!token) {
                showToast('Please enter your Egnyte API access token', 'error');
                inputToken?.focus();
                return;
            }

            setCachedEgnyteDomain(domain);
            setCachedEgnyteToken(token);
            currentPath = '/Shared';
            pathStack = ['/Shared'];
            showBrowserView();
            await loadFolder(currentPath);
        };
    }

    // Disconnect Egnyte
    if (btnLogout) {
        btnLogout.onclick = () => {
            setCachedEgnyteToken(null);
            showAuthGateView();
            showToast('Disconnected from Egnyte.', 'info');
        };
    }
}

export function openEgnytePicker(onFileSelected: (file: EgnytePickedFile) => void): void {
    initEgnytePicker(onFileSelected);
    const modal = document.getElementById('modal-egnyte-picker');
    if (!modal) return;

    modal.classList.remove('hidden');

    const domain = getCachedEgnyteDomain();
    const token = getCachedEgnyteToken();

    if (domain && token) {
        showBrowserView();
        loadFolder(currentPath);
    } else {
        showAuthGateView();
    }
}

function showAuthGateView(): void {
    document.getElementById('egnyte-auth-gate')?.classList.remove('hidden');
    document.getElementById('egnyte-browser-content')?.classList.add('hidden');
    document.getElementById('btn-egnyte-logout')?.classList.add('hidden');
    const statusEl = document.getElementById('egnyte-account-status');
    if (statusEl) statusEl.textContent = 'Not connected';
}

function showBrowserView(): void {
    const domain = getCachedEgnyteDomain();
    document.getElementById('egnyte-auth-gate')?.classList.add('hidden');
    document.getElementById('egnyte-browser-content')?.classList.remove('hidden');
    document.getElementById('btn-egnyte-logout')?.classList.remove('hidden');
    const statusEl = document.getElementById('egnyte-account-status');
    if (statusEl) statusEl.textContent = `Connected: ${normalizeEgnyteDomain(domain)}`;
}

async function loadFolder(folderPath: string): Promise<void> {
    const fileListEl = document.getElementById('egnyte-file-list');
    const pathEl = document.getElementById('egnyte-current-path');
    if (!fileListEl) return;

    fileListEl.innerHTML = '<div class="egnyte-empty-msg">Fetching files from Egnyte…</div>';

    if (pathEl) {
        pathEl.textContent = `📁 ${folderPath} /`;
    }

    const domain = getCachedEgnyteDomain();
    const token = getCachedEgnyteToken();

    if (!domain || !token) {
        showAuthGateView();
        return;
    }

    try {
        const items = await fetchEgnyteFolder(domain, folderPath, token, () => {
            showAuthGateView();
        });
        renderItems(items);
    } catch (err: any) {
        console.error('[EgnytePicker] Error fetching folder:', err);
        fileListEl.innerHTML = `
            <div class="egnyte-empty-msg">
                <p>Could not load folder contents.</p>
                <p>${escapeHTML(err?.message || 'Check network connection or token validity.')}</p>
            </div>
        `;
    }
}

function renderItems(items: EgnyteItem[]): void {
    const fileListEl = document.getElementById('egnyte-file-list');
    if (!fileListEl) return;

    fileListEl.innerHTML = '';

    // 1. Back button if inside a subfolder
    if (pathStack.length > 1) {
        const backRow = document.createElement('div');
        backRow.className = 'egnyte-item-row';

        const info = document.createElement('div');
        info.className = 'egnyte-item-info';
        info.innerHTML = `
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2">
                <polyline points="15 18 9 12 15 6"></polyline>
            </svg>
            <span class="egnyte-item-name">.. (Go Back)</span>
        `;
        backRow.appendChild(info);

        backRow.onclick = () => {
            pathStack.pop();
            currentPath = pathStack[pathStack.length - 1] || '/Shared';
            loadFolder(currentPath);
        };
        fileListEl.appendChild(backRow);
    }

    // 2. Filter items to subfolders and supported 3D models
    const relevantItems = items.filter(item => item.type === 'folder' || isSupportedModelFile(item.name));

    if (relevantItems.length === 0) {
        const emptyNotice = document.createElement('div');
        emptyNotice.className = 'egnyte-empty-msg';
        emptyNotice.textContent = 'No 3D models (.3dm, .skp, .ifc, .rvt, .dxf, .dwg) or subfolders found.';
        fileListEl.appendChild(emptyNotice);
        return;
    }

    relevantItems.forEach(item => {
        const row = document.createElement('div');
        row.className = 'egnyte-item-row';

        const info = document.createElement('div');
        info.className = 'egnyte-item-info';

        const iconSvg = item.type === 'folder'
            ? `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2">
                 <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
               </svg>`
            : `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2">
                 <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"></path>
               </svg>`;

        const nameSpan = document.createElement('span');
        nameSpan.className = 'egnyte-item-name';
        nameSpan.textContent = item.name;

        info.innerHTML = iconSvg;
        info.appendChild(nameSpan);
        row.appendChild(info);

        const metaSpan = document.createElement('span');
        metaSpan.className = 'egnyte-item-meta';
        if (item.type === 'folder') {
            metaSpan.textContent = 'Folder';
        } else {
            const sizeStr = item.size ? formatFileSize(item.size) : '';
            metaSpan.textContent = `${(item.extension || '3D').toUpperCase()} ${sizeStr ? `• ${sizeStr}` : ''}`;
        }
        row.appendChild(metaSpan);

        row.onclick = () => {
            if (item.type === 'folder') {
                currentPath = item.path;
                pathStack.push(item.path);
                loadFolder(currentPath);
            } else {
                // File selected
                const domain = getCachedEgnyteDomain();
                const token = getCachedEgnyteToken() || undefined;
                const downloadUrl = getEgnyteDownloadUrl(domain, item.path);

                const modal = document.getElementById('modal-egnyte-picker');
                modal?.classList.add('hidden');
                eventBus.emit('UI_MODAL_CLOSED');

                if (callback) {
                    callback({
                        url: downloadUrl,
                        name: item.name,
                        token
                    });
                }
            }
        };

        fileListEl.appendChild(row);
    });
}
