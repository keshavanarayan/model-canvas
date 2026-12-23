import authOverlayHtml from './auth-overlay.html?raw';
import accountSettingsModalHtml from './account-settings-modal.html?raw';

/**
 * Injects the Authentication Overlay and Account Settings markup into the DOM if not present.
 */
export function mountAuthOverlay(parent: HTMLElement = document.getElementById('app') || document.body): void {
    if (!document.getElementById('login-overlay')) {
        const overlay = document.createElement('div');
        overlay.id = 'login-overlay';
        overlay.className = 'auth-overlay';
        overlay.innerHTML = authOverlayHtml;
        parent.appendChild(overlay);
    }

    if (!document.getElementById('modal-account-settings')) {
        const wrapper = document.createElement('div');
        wrapper.id = 'account-settings-container';
        wrapper.innerHTML = accountSettingsModalHtml;
        parent.appendChild(wrapper);
    }
}
