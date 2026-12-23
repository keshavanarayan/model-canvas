import { eventBus } from '../../../shared/EventBus';
import googlePickerBannerHtml from './google-picker-banner.html?raw';
import { bindModalBackdrop } from '../../../shared/DOMUtils';
import { setCachedGoogleToken } from '../../../shared/cloud-auth/GoogleAuthStorage';
import { track } from '../../../shared/Analytics';

/**
 * Closes the Google Drive Sign-In Modal.
 */
export function closeGoogleConnectModal(): void {
  const modal = document.getElementById('modal-gdrive-connect');
  if (modal) {
    modal.classList.add('hidden');
    eventBus.emit('UI_MODAL_CLOSED');
  }
}

/**
 * Renders the clean branded Prevue Google Drive Sign-In modal when not signed in.
 */
export function showGoogleConnectOverlay(onConfirm: () => void): void {
  console.info('[GooglePicker] Showing Google Drive Connect modal...');
  const modal = document.getElementById('modal-gdrive-connect');
  if (!modal) {
    console.warn('[GooglePicker] modal-gdrive-connect element not found in DOM! Proceeding to auth directly.');
    onConfirm();
    return;
  }

  const btnClose = document.getElementById('btn-close-gdrive-connect');
  const btnCancel = document.getElementById('btn-cancel-gdrive-connect');
  const btnConfirm = document.getElementById('btn-gdrive-confirm-signin');

  const close = () => {
    closeGoogleConnectModal();
  };

  bindModalBackdrop(modal, close, [btnClose, btnCancel]);

  if (btnConfirm) {
    btnConfirm.onclick = () => {
      track('gdrive_connect_confirm');
      onConfirm();
    };
  }

  track('gdrive_connect_shown');
  modal.classList.remove('hidden');
}

/**
 * Opens account management modal for Google Drive (allows browsing, switching account, or disconnecting).
 */
export function showGoogleDriveAccountModal(
  onFileSelected: (file: { id: string; name: string; token: string }) => void,
  handlers: {
    onOpenPicker: (cb: (file: { id: string; name: string; token: string }) => void, forcePrompt: boolean) => void;
    onSignOut: () => void;
  }
): void {
  const modal = document.getElementById('modal-gdrive-account');
  if (!modal) {
    handlers.onOpenPicker(onFileSelected, false);
    return;
  }

  const btnClose = document.getElementById('btn-close-gdrive-account');
  const btnCancel = document.getElementById('btn-cancel-gdrive-account');
  const btnBrowse = document.getElementById('btn-gdrive-open-picker');
  const btnSwitch = document.getElementById('btn-gdrive-switch-account');
  const btnDisconnect = document.getElementById('btn-gdrive-disconnect');

  const close = () => {
    modal.classList.add('hidden');
    eventBus.emit('UI_MODAL_CLOSED');
  };
  bindModalBackdrop(modal, close, [btnClose, btnCancel]);

  if (btnBrowse) {
    btnBrowse.onclick = () => {
      close();
      handlers.onOpenPicker(onFileSelected, false);
    };
  }
  if (btnSwitch) {
    btnSwitch.onclick = () => {
      close();
      setCachedGoogleToken(null);
      handlers.onOpenPicker(onFileSelected, true);
    };
  }

  if (btnDisconnect) {
    btnDisconnect.onclick = () => {
      track('gdrive_disconnect');
      handlers.onSignOut();
      close();
    };
  }

  modal.classList.remove('hidden');
}

export async function fetchGoogleUserEmail(token: string): Promise<string | null> {
  if (!token) return null;
  try {
    const tokenInfoRes = await fetch(`https://www.googleapis.com/oauth2/v3/tokeninfo?access_token=${encodeURIComponent(token)}`);
    if (tokenInfoRes.ok) {
      const data = await tokenInfoRes.json();
      if (data.email) return data.email;
    }
  } catch { }

  try {
    const res = await fetch('https://www.googleapis.com/drive/v3/about?fields=user', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      const json = await res.json();
      return json.user?.emailAddress || json.user?.displayName || null;
    }
  } catch { }
  return null;
}

export function attachPickerAccountBanner(
  email: string | null,
  onSwitchAccount: () => void,
  onClose?: () => void
): () => void {
  // Remove existing banner if any
  document.getElementById('picker-account-banner')?.remove();

  const banner = document.createElement('div');
  banner.id = 'picker-account-banner';
  banner.innerHTML = googlePickerBannerHtml;

  const emailSpan = banner.querySelector('#picker-account-email');
  if (emailSpan) {
    emailSpan.textContent = email || 'Google Drive';
  }

  document.body.appendChild(banner);

  // Position banner inside the top-right header area of the Google Picker dialog
  banner.style.visibility = 'hidden';

  const updatePosition = () => {
    // 1. Find modal dialog containers, filtering out full-screen backdrop overlays (.picker-dialog-bg)
    const candidates = Array.from(
      document.querySelectorAll<HTMLElement>(
        '.picker.modal-dialog, .picker-dialog, [role="dialog"], iframe'
      )
    ).filter(el => {
      const cls = (el.className || '').toString().toLowerCase();
      if (cls.includes('-bg') || cls.includes('backdrop') || cls.includes('overlay')) {
        return false;
      }
      const rect = el.getBoundingClientRect();
      // Must have valid modal dimensions and not occupy the entire viewport
      return (
        rect.width >= 250 &&
        rect.height >= 200 &&
        (rect.width < window.innerWidth - 10 || rect.height < window.innerHeight - 10)
      );
    });

    const pickerDialog = candidates[0] || null;

    if (pickerDialog) {
      const rect = pickerDialog.getBoundingClientRect();
      banner.style.visibility = 'visible';
      banner.style.top = `${Math.round(rect.top + 8)}px`;
      banner.style.right = 'auto';
      banner.style.left = `${Math.round(rect.left + rect.width - banner.offsetWidth - 16)}px`;
    }
  };

  updatePosition();
  const pollInterval = window.setInterval(updatePosition, 100);
  window.addEventListener('resize', updatePosition);

  const btnSwitch = banner.querySelector('#btn-picker-switch-account') as HTMLButtonElement | null;
  if (btnSwitch) {
    btnSwitch.onclick = (e) => {
      e.stopPropagation();
      clearInterval(pollInterval);
      window.removeEventListener('resize', updatePosition);
      banner.remove();
      onSwitchAccount();
    };
  }

  const btnClose = banner.querySelector('#btn-picker-close') as HTMLButtonElement | null;
  if (btnClose) {
    btnClose.onclick = (e) => {
      e.stopPropagation();
      clearInterval(pollInterval);
      window.removeEventListener('resize', updatePosition);
      banner.remove();
      if (onClose) onClose();
    };
  }

  return () => {
    clearInterval(pollInterval);
    window.removeEventListener('resize', updatePosition);
    banner.remove();
  };
}
