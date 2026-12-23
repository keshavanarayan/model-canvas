export { OWNER_EMAIL } from './Config';
import { formatFileSize } from './Utilities';
export { formatFileSize };

const originalConsole = {
    log: console.log.bind(console),
    info: console.info.bind(console),
    warn: console.warn.bind(console),
    debug: console.debug.bind(console),
    error: console.error.bind(console)
};

export const setConsoleVisibility = (visible: boolean) => {
    if (visible) {
        console.log = originalConsole.log;
        console.info = originalConsole.info;
        console.warn = originalConsole.warn;
        console.debug = originalConsole.debug;
        console.error = originalConsole.error;
    } else {
        const noop = () => { };
        console.log = noop;
        console.info = noop;
        console.warn = noop;
        console.debug = noop;
        console.error = noop;
    }
};

import { mountExportProgressPill } from '../features/viewer-ui/ViewerUIMount';

export {
    setLoadingStage,
    setLoadingSubtext,
    showLoading,
    updateLoadingManual,
    hideLoading,
    showOperationLoading,
    updateOperationLoading,
    hideOperationLoading,
    showSectionLoading,
    hideSectionLoading,
    showParsingState,
    updateLoadingProgress
} from './LoadingOverlayUtils';

/**
 * Generates a stable, high-quality HSL color for a user email.
 */
export const getColorForUser = (email: string): string => {
    if (!email) return '#8b5cf6'; // Default purple
    
    // Hash function
    let hash = 0;
    for (let i = 0; i < email.length; i++) {
        hash = email.charCodeAt(i) + ((hash << 5) - hash);
    }
    
    const h = Math.abs(hash) % 360; // Hue
    const s = 65 + (Math.abs(hash) % 20); // Saturation 65-85% (vibrant but not neon)
    const l = 45 + (Math.abs(hash) % 15); // Lightness 45-60% (readable)
    
    return `hsl(${h}, ${s}%, ${l}%)`;
};
import { escapeHTML } from './Utilities';
import { showToast } from './EventBus';
export { escapeHTML, showToast };


/**
 * Checks if the current browser viewport matches the mobile breakpoint (<= 1024px).
 */
export const isMobileViewport = (maxPx: number = 1024): boolean =>
    typeof window !== 'undefined' && window.innerWidth <= maxPx;

/**
 * Creates a standard key-value property row DOM element.
 */
export const createPropRow = (key: string, value: string, mono = false): HTMLElement => {
    const row = document.createElement('div');
    row.className = 'prop-row';
    row.innerHTML = `<span class="prop-key">${escapeHTML(key)}</span><span class="prop-value${mono ? ' mono' : ''}">${escapeHTML(value) || '—'}</span>`;
    return row;
};

/**
 * Copies text to the system clipboard and optionally triggers a toast notification.
 */
export const copyToClipboard = async (text: string, successMessage?: string): Promise<boolean> => {
    try {
        await navigator.clipboard.writeText(text);
        if (successMessage) {
            showToast(successMessage, 'info');
        }
        return true;
    } catch (err) {
        console.warn('[DOMUtils] Clipboard copy failed:', err);
        return false;
    }
};

/**
 * Traps keyboard Tab focus inside an active modal container.
 * Returns an untrap cleanup function.
 */
export const trapFocus = (container: HTMLElement | null): (() => void) => {
    if (!container) return () => {};

    const focusableSelector = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

    const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key !== 'Tab') return;

        const focusableElements = Array.from(
            container.querySelectorAll<HTMLElement>(focusableSelector)
        ).filter(el => el.offsetParent !== null);

        if (focusableElements.length === 0) {
            e.preventDefault();
            return;
        }

        const firstElement = focusableElements[0];
        const lastElement = focusableElements[focusableElements.length - 1];

        if (e.shiftKey) {
            if (document.activeElement === firstElement || !container.contains(document.activeElement)) {
                e.preventDefault();
                lastElement.focus();
            }
        } else {
            if (document.activeElement === lastElement || !container.contains(document.activeElement)) {
                e.preventDefault();
                firstElement.focus();
            }
        }
    };

    container.addEventListener('keydown', handleKeyDown);

    const firstFocusable = container.querySelector<HTMLElement>(focusableSelector);
    if (firstFocusable) {
        firstFocusable.focus();
    }

    return () => {
        container.removeEventListener('keydown', handleKeyDown);
    };
};

/**
 * Binds backdrop click dismissal and optional close button clicks to a modal dialog.
 * Automatically manages accessible focus trapping and restores previous focus on close.
 * Returns an unbind cleanup function.
 */
export const bindModalBackdrop = (
    modal: HTMLElement | null,
    onClose: () => void,
    closeButtons: (HTMLElement | null | undefined)[] = []
): (() => void) => {
    if (!modal) return () => {};

    let untrapFn: (() => void) | null = null;
    let previousActiveElement: HTMLElement | null = null;

    const wrappedClose = () => {
        if (untrapFn) {
            untrapFn();
            untrapFn = null;
        }
        if (previousActiveElement && typeof previousActiveElement.focus === 'function') {
            previousActiveElement.focus();
            previousActiveElement = null;
        }
        onClose();
    };

    const handleBackdrop = (e: MouseEvent) => {
        if (e.target === modal) wrappedClose();
    };

    modal.addEventListener('click', handleBackdrop);
    for (const btn of closeButtons) {
        btn?.addEventListener('click', wrappedClose);
    }

    let observer: MutationObserver | null = null;
    if (typeof MutationObserver !== 'undefined') {
        observer = new MutationObserver(() => {
            const isVisible = !modal.classList.contains('hidden');
            if (isVisible && !untrapFn) {
                previousActiveElement = document.activeElement as HTMLElement | null;
                const card = modal.querySelector<HTMLElement>('.modal, .center-modal, .card') || modal;
                untrapFn = trapFocus(card);
            } else if (!isVisible && untrapFn) {
                untrapFn();
                untrapFn = null;
            }
        });
        observer.observe(modal, { attributes: true, attributeFilter: ['class', 'style'] });
    }

    if (!modal.classList.contains('hidden')) {
        previousActiveElement = document.activeElement as HTMLElement | null;
        const card = modal.querySelector<HTMLElement>('.modal, .center-modal, .card') || modal;
        untrapFn = trapFocus(card);
    }

    return () => {
        if (observer) observer.disconnect();
        if (untrapFn) {
            untrapFn();
            untrapFn = null;
        }
        modal.removeEventListener('click', handleBackdrop);
        for (const btn of closeButtons) {
            btn?.removeEventListener('click', wrappedClose);
        }
    };
};

/**
 * Calculates normalized device coordinates (-1 to +1) from a pointer or mouse event relative to a container element or rect.
 */
export const getNormalizedPointerCoords = (
    event: { clientX: number; clientY: number },
    container: HTMLElement | { left: number; top: number; width: number; height: number },
    targetVec?: { x: number; y: number }
): { x: number; y: number } => {
    const rect = 'getBoundingClientRect' in container ? container.getBoundingClientRect() : container;
    const x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    const y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    if (targetVec) {
        targetVec.x = x;
        targetVec.y = y;
        return targetVec;
    }
    return { x, y };
};

/**
 * Monitors browser online and offline network status with user toast alerts.
 */
export const initNetworkStatusMonitor = (): (() => void) => {
    if (typeof window === 'undefined') return () => {};

    const handleOffline = () => {
        showToast('Network connection lost. Changes will not sync.', 'warning');
    };

    const handleOnline = () => {
        showToast('Internet connection restored.', 'success');
    };

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);

    return () => {
        window.removeEventListener('offline', handleOffline);
        window.removeEventListener('online', handleOnline);
    };
};

export interface ConfirmModalOptions {
    title?: string;
    message: string;
    subtitle?: string;
    confirmText?: string;
    cancelText?: string;
    isDestructive?: boolean;
}

/**
 * Displays an accessible, frosted glass confirmation dialog following Prevue's design system.
 * Returns a Promise that resolves to true if confirmed, false if cancelled or dismissed.
 */
export const showConfirmModal = (options: ConfirmModalOptions | string): Promise<boolean> => {
    return new Promise((resolve) => {
        const config = typeof options === 'string'
            ? { message: options }
            : options;

        const title = config.title || 'Confirmation';
        const message = config.message;
        const subtitle = config.subtitle || '';
        const confirmText = config.confirmText || 'Confirm';
        const cancelText = config.cancelText || 'Cancel';
        const isDestructive = config.isDestructive ?? true;

        const overlay = document.createElement('div');
        overlay.className = 'overlay confirm-modal-overlay';
        overlay.innerHTML = `
            <div class="modal modal-sm confirm-modal-card" role="dialog" aria-labelledby="confirm-modal-title">
                <div class="modal-header">
                    <div class="modal-header-row">
                        <div class="modal-header-title-group">
                            <div class="modal-icon-badge ${isDestructive ? 'danger' : 'warning'}">
                                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2">
                                    <circle cx="12" cy="12" r="10"></circle>
                                    <line x1="12" y1="8" x2="12" y2="12"></line>
                                    <line x1="12" y1="16" x2="12.01" y2="16"></line>
                                </svg>
                            </div>
                            <div>
                                <h2 id="confirm-modal-title" class="modal-title">${escapeHTML(title)}</h2>
                                ${subtitle ? `<p class="modal-subtitle">${escapeHTML(subtitle)}</p>` : ''}
                            </div>
                        </div>
                        <button class="icon-btn sm btn-close-confirm" title="Close (Escape)" aria-label="Close">
                            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2">
                                <line x1="18" y1="6" x2="6" y2="18"></line>
                                <line x1="6" y1="6" x2="18" y2="18"></line>
                            </svg>
                        </button>
                    </div>
                </div>
                <div class="modal-body">
                    <p class="confirm-modal-text">${escapeHTML(message)}</p>
                </div>
                <div class="modal-footer modal-footer-equal">
                    <button type="button" class="pill-btn secondary btn-cancel-confirm">${escapeHTML(cancelText)}</button>
                    <button type="button" class="pill-btn primary ${isDestructive ? 'btn-danger' : ''} btn-ok-confirm">${escapeHTML(confirmText)}</button>
                </div>
            </div>
        `;

        document.body.appendChild(overlay);

        const btnClose = overlay.querySelector<HTMLButtonElement>('.btn-close-confirm');
        const btnCancel = overlay.querySelector<HTMLButtonElement>('.btn-cancel-confirm');
        const btnOk = overlay.querySelector<HTMLButtonElement>('.btn-ok-confirm');

        let isClosed = false;
        const finish = (result: boolean) => {
            if (isClosed) return;
            isClosed = true;
            unbind();
            overlay.classList.add('fade-out');
            setTimeout(() => {
                overlay.remove();
            }, 150);
            resolve(result);
        };

        const unbind = bindModalBackdrop(overlay, () => finish(false), [btnClose, btnCancel]);

        btnOk?.addEventListener('click', () => finish(true));
        btnCancel?.addEventListener('click', () => finish(false));
    });
};





/**
 * Displays or updates the non-blocking streaming progress pill in the 3D viewport.
 */
export const showStreamingPill = (message: string): void => {
    let pill = document.getElementById('streaming-progress-pill');
    if (!pill) {
        pill = document.createElement('div');
        pill.id = 'streaming-progress-pill';
        pill.className = 'streaming-progress-pill';
        document.body.appendChild(pill);
    }
    pill.textContent = message;
    pill.classList.remove('hidden');
};

/**
 * Hides the non-blocking streaming progress pill.
 */
export const hideStreamingPill = (): void => {
    const pill = document.getElementById('streaming-progress-pill');
    if (pill) {
        pill.classList.add('hidden');
    }
};

/**
 * Displays or updates the non-blocking export progress pill at the top of the viewport.
 */
export const showExportProgress = (message: string, pct?: number): void => {
    const cleanMsg = message.replace(/\s*\(\d+%\)/g, '').replace(/\.{1,3}$/, '').trim();
    const formattedText = pct !== undefined ? `${cleanMsg} (${Math.round(pct)}%)` : cleanMsg;

    let pill = document.getElementById('export-progress-pill');
    if (!pill) {
        mountExportProgressPill();
        const p = document.getElementById('export-progress-pill');
        const lbl = document.getElementById('export-pill-label');
        if (p) p.classList.remove('hidden');
        if (lbl) lbl.textContent = formattedText;
        return;
    }
    const label = document.getElementById('export-pill-label');
    if (label) {
        label.textContent = formattedText;
    }
    pill.classList.remove('hidden');
};

/**
 * Hides the non-blocking export progress pill.
 */
export const hideExportProgress = (): void => {
    const pill = document.getElementById('export-progress-pill');
    if (pill) {
        pill.classList.add('hidden');
    }
};
