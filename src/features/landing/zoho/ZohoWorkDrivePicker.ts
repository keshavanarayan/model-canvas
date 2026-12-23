/**
 * Zoho WorkDrive In-App File Browser & Picker
 * Manages UI dialogs, user actions, and folder hierarchy navigation.
 */

import { eventBus } from '../../../shared/EventBus';
import { escapeHTML, isSupportedModelFile } from '../../../shared/Utilities';
import { bindModalBackdrop, showToast } from '../../../shared/DOMUtils';
import {
  type ZohoItem,
  type ZohoPickedFile,
  executeZohoPopupAuth,
  requestZohoToken,
  fetchPrivateSpace,
  fetchTeamFolders,
  fetchFolderContents,
  getCachedZohoToken,
  setCachedZohoToken,
  getZohoRegion,
  setZohoRegion,
  getZohoHost
} from './ZohoWorkDriveService';

export {
  type ZohoPickedFile,
  executeZohoPopupAuth,
  requestZohoToken,
  getCachedZohoToken,
  setCachedZohoToken,
  getZohoRegion,
  setZohoRegion,
  getZohoHost
};

let accessToken: string | null = getCachedZohoToken();
let currentFolderId: string | null = null;
let folderStack: { id: string | null; name: string; folderKind?: 'private' | 'team' }[] = [{ id: null, name: 'Root' }];

function is3DFile(filename: string): boolean {
  return isSupportedModelFile(filename);
}

export function initZohoPicker(onFileSelected: (file: ZohoPickedFile) => void): void {
  const modal = document.getElementById('modal-zoho-picker');
  const btnClose = document.getElementById('btn-close-zoho-picker');
  const btnCancel = document.getElementById('btn-cancel-zoho-picker');
  const btnLogin = document.getElementById('btn-zoho-login');
  const select = document.getElementById('select-zoho-region') as HTMLSelectElement | null;

  if (select) {
    select.value = getZohoRegion();
    select.onchange = () => {
      setZohoRegion(select.value);
    };
  }

  const close = () => {
    modal?.classList.add('hidden');
    eventBus.emit('UI_MODAL_CLOSED');
  };

  bindModalBackdrop(modal, close, [btnClose, btnCancel]);

  if (btnLogin) {
    btnLogin.onclick = () => launchZohoAuth(onFileSelected);
  }

  const btnLogout = document.getElementById('btn-zoho-logout');
  if (btnLogout) {
    btnLogout.onclick = () => {
      setCachedZohoToken(null);
      accessToken = null;
      sessionStorage.removeItem('prevue_zoho_region');
      folderStack = [{ id: null, name: 'Root' }];
      currentFolderId = null;
      showAuthGate();
      showToast('Disconnected from Zoho WorkDrive', 'info');
    };
  }

  // Restore cached session token if available
  const savedToken = getCachedZohoToken();
  if (savedToken) {
    accessToken = savedToken;
  }
}

export function openZohoWorkDrivePicker(onFileSelected: (file: ZohoPickedFile) => void): void {
  initZohoPicker(onFileSelected);
  const modal = document.getElementById('modal-zoho-picker');
  if (!modal) return;

  modal.classList.remove('hidden');

  accessToken = getCachedZohoToken();
  if (accessToken) {
    showBrowser(onFileSelected);
  } else {
    showAuthGate();
  }
}

function showAuthGate(): void {
  const select = document.getElementById('select-zoho-region') as HTMLSelectElement | null;
  const currentRegion = getZohoRegion();
  console.log(`[ZohoPicker] Showing Auth Gate. Current selected region in localStorage: '${currentRegion}'`);
  if (select) {
    select.value = currentRegion;
  }
  document.getElementById('zoho-auth-gate')?.classList.remove('hidden');
  document.getElementById('zoho-browser-content')?.classList.add('hidden');
  document.getElementById('btn-zoho-logout')?.classList.add('hidden');
  const statusEl = document.getElementById('zoho-account-status');
  if (statusEl) statusEl.textContent = 'Not connected';
}

function showBrowser(onFileSelected: (file: ZohoPickedFile) => void): void {
  document.getElementById('zoho-auth-gate')?.classList.add('hidden');
  document.getElementById('zoho-browser-content')?.classList.remove('hidden');
  document.getElementById('btn-zoho-logout')?.classList.remove('hidden');
  const statusEl = document.getElementById('zoho-account-status');
  if (statusEl) statusEl.textContent = 'Connected to WorkDrive';

  loadFolderContents(currentFolderId, onFileSelected);
}

async function launchZohoAuth(onFileSelected: (file: ZohoPickedFile) => void): Promise<void> {
  const select = document.getElementById('select-zoho-region') as HTMLSelectElement | null;
  const region = select?.value || getZohoRegion();
  console.log(`[ZohoPicker] User launched Zoho authentication with region: '${region}'`);
  setZohoRegion(region);

  try {
    const token = await executeZohoPopupAuth(region);
    accessToken = token;
    setCachedZohoToken(token);
    showBrowser(onFileSelected);
  } catch (err: any) {
    showToast(err.message || 'Zoho sign-in failed', 'error');
  }
}

async function loadFolderContents(folderId: string | null, onFileSelected: (file: ZohoPickedFile) => void): Promise<void> {
  const fileListEl = document.getElementById('zoho-file-list');
  const pathEl = document.getElementById('zoho-current-path');
  if (!fileListEl) return;

  fileListEl.innerHTML = '<div class="zoho-empty-msg">Fetching files from WorkDrive…</div>';

  if (pathEl) {
    pathEl.textContent = `📁 ${folderStack.map(f => f.name).join(' / ')}`;
  }

  const region = getZohoRegion();
  const workdriveHost = region === 'com' ? 'workdrive.zoho.com' : `workdrive.zoho.${region}`;

  const onAuthExpired = () => {
    accessToken = null;
    showAuthGate();
  };

  try {
    // ── ROOT LEVEL: Show Private Space root + all Team Folders ──────────────
    if (!folderId) {
      const items: ZohoItem[] = [];

      // A. Fetch private space
      const privateRoot = await fetchPrivateSpace(workdriveHost, onAuthExpired);
      if (privateRoot) {
        items.push(privateRoot);
      }

      // B. Fetch all team folders (shared workspaces)
      const teamFolders = await fetchTeamFolders(workdriveHost, onAuthExpired);
      items.push(...teamFolders);

      if (items.length === 0) {
        fileListEl.innerHTML = `
          <div class="zoho-empty-msg">
            <p>No folders found. Check that WorkDrive API access is enabled for your account.</p>
          </div>
        `;
        return;
      }

      renderItems(items, onFileSelected);
      return;
    }

    // ── SUBFOLDER LEVEL: list children of the selected folder ───────────────
    const items = await fetchFolderContents(workdriveHost, folderId, onAuthExpired);
    renderItems(items, onFileSelected);

  } catch (err: any) {
    console.error('[ZohoPicker] Failed to fetch WorkDrive files:', err);
    fileListEl.innerHTML = `
      <div class="zoho-empty-msg">
        <p class="zoho-empty-sub">Could not list folder contents automatically.</p>
        <p class="zoho-empty-detail">${escapeHTML(err?.message || 'Check browser console for error details.')}</p>
        <p class="zoho-empty-hint">Ensure your Zoho user has WorkDrive API access enabled, or use <b>Load URL</b>.</p>
      </div>
    `;
  }
}

function renderItems(items: ZohoItem[], onFileSelected: (file: ZohoPickedFile) => void): void {
  const fileListEl = document.getElementById('zoho-file-list');
  if (!fileListEl) return;

  fileListEl.innerHTML = '';

  // 1. Back button if inside a folder
  if (folderStack.length > 1) {
    const backRow = document.createElement('div');
    backRow.className = 'zoho-item-row';
    backRow.innerHTML = `
      <div class="zoho-item-info">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2">
          <polyline points="15 18 9 12 15 6"></polyline>
        </svg>
        <span class="zoho-item-name">.. (Go Back)</span>
      </div>
    `;
    backRow.onclick = () => {
      folderStack.pop();
      currentFolderId = folderStack[folderStack.length - 1].id;
      loadFolderContents(currentFolderId, onFileSelected);
    };
    fileListEl.appendChild(backRow);
  }

  // 2. Filter 3D files or folders
  const relevantItems = items.filter(item => item.type === 'folder' || is3DFile(item.name));

  if (relevantItems.length === 0) {
    fileListEl.innerHTML += '<div class="zoho-empty-msg">No 3D models (.3dm, .skp, .ifc, .rvt) found in this folder.</div>';
    return;
  }

  relevantItems.forEach(item => {
    const row = document.createElement('div');
    row.className = 'zoho-item-row';

    let metaBadge = item.type === 'folder' ? 'Folder' : (item.extension || '3D Model');
    let badgeClass = '';
    let iconClass = '';

    if (item.folderKind === 'team') {
      metaBadge = '👥 Team Folder (Sharable)';
      badgeClass = 'badge-team';
      iconClass = 'zoho-folder-icon-team';
    } else if (item.folderKind === 'private') {
      metaBadge = '🔒 Private Space (Solo)';
      badgeClass = 'badge-private';
      iconClass = 'zoho-folder-icon-private';
    }

    const icon = item.type === 'folder'
      ? `<svg class="${iconClass}" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>`
      : `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><polygon points="12 2 2 7 12 12 22 7 12 2"></polygon><polyline points="2 17 12 22 22 17"></polyline><polyline points="2 12 12 17 22 12"></polyline></svg>`;

    row.innerHTML = `
      <div class="zoho-item-info">
        ${icon}
        <span class="zoho-item-name" title="${escapeHTML(item.name)}">${escapeHTML(item.name)}</span>
      </div>
      <span class="zoho-item-meta ${badgeClass}">${escapeHTML(metaBadge)}</span>
    `;

    row.onclick = () => {
      if (item.type === 'folder') {
        const parentKind = folderStack[folderStack.length - 1]?.folderKind;
        const resolvedKind = item.folderKind || parentKind;
        folderStack.push({ id: item.id, name: item.name, folderKind: resolvedKind });
        currentFolderId = item.id;
        loadFolderContents(item.id, onFileSelected);
      } else {
        // Picked 3D File!
        if (!isSupportedModelFile(item.name)) {
          showToast(`Unsupported file format: "${item.name}". Prevue supports .3dm, .skp, and .ifc files only.`, 'error');
          return;
        }
        const modal = document.getElementById('modal-zoho-picker');
        modal?.classList.add('hidden');
        const region = getZohoRegion();
        const workdriveHost = region === 'com' ? 'workdrive.zoho.com' : `workdrive.zoho.${region}`;
        const downloadUrl = `https://${workdriveHost}/api/v1/download/${item.id}`;
        const currentKind = folderStack[folderStack.length - 1]?.folderKind;
        const isPrivate = currentKind === 'private';
        onFileSelected({
          id: item.id,
          name: item.name,
          downloadUrl,
          token: accessToken || undefined,
          isPrivate
        });
      }
    };

    fileListEl.appendChild(row);
  });
}
