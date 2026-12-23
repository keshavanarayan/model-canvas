import { eventBus } from '../shared/EventBus';
import { showToast } from '../shared/DOMUtils';

/**
 * PwaManager
 * Manages Service Worker registration, offline state detection,
 * install prompt presentation, and background asset caching for the Prevue PWA.
 */
export class PwaManager {
    private static _initialized = false;
    private static _isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
    private static _deferredPrompt: any = null;

    public static init(): void {
        if (this._initialized || typeof window === 'undefined') return;
        this._initialized = true;

        this.initConnectionListeners();
        this.initInstallPromptListener();
        this.registerServiceWorker();
    }

    public static get isOnline(): boolean {
        return this._isOnline;
    }

    public static get deferredPrompt(): any {
        return this._deferredPrompt;
    }

    public static set deferredPrompt(val: any) {
        this._deferredPrompt = val;
    }

    public static isStandaloneMode(): boolean {
        if (typeof window === 'undefined') return false;
        return (
            (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
            (window.navigator as any).standalone === true
        );
    }

    private static initConnectionListeners(): void {
        window.addEventListener('offline', () => {
            this._isOnline = false;
            console.warn('[PwaManager] Device connection lost. Running in offline mode.');
            eventBus.emit('NETWORK_STATUS_CHANGED', { isOnline: false });
            showToast('Offline mode active. Preloaded models and tools remain accessible.', 'info');
        });

        window.addEventListener('online', () => {
            this._isOnline = true;
            console.info('[PwaManager] Device reconnected to internet.');
            eventBus.emit('NETWORK_STATUS_CHANGED', { isOnline: true });
            showToast('Internet connection restored. Cloud sync active.', 'success');
        });
    }

    private static initInstallPromptListener(): void {
        if (typeof window === 'undefined') return;

        window.addEventListener('beforeinstallprompt', (e: Event) => {
            // Prevent automatic mini-infobar on mobile devices
            e.preventDefault();
            this._deferredPrompt = e;
            this.showInstallButton();
        });

        window.addEventListener('appinstalled', () => {
            this._deferredPrompt = null;
            this.hideInstallButton();
            showToast('Prevue installed successfully as an app.', 'success');
        });

        this.bindInstallButton();
    }

    public static bindInstallButton(element?: Element | HTMLElement | null): void {
        const btn = (element as HTMLElement | null) || (typeof document !== 'undefined' ? document.getElementById('btn-install-app') : null);
        if (!btn) return;

        btn.onclick = (e: MouseEvent) => {
            e.stopPropagation();
            this.promptInstall();
        };

        if (this.isStandaloneMode()) {
            btn.classList.add('hidden');
        } else {
            btn.classList.remove('hidden');
        }
    }

    public static showInstallButton(): void {
        const btn = typeof document !== 'undefined' ? document.getElementById('btn-install-app') : null;
        if (btn && !this.isStandaloneMode()) {
            btn.classList.remove('hidden');
        }
    }

    public static hideInstallButton(): void {
        const btn = typeof document !== 'undefined' ? document.getElementById('btn-install-app') : null;
        if (btn) {
            btn.classList.add('hidden');
        }
    }

    public static async promptInstall(): Promise<void> {
        if (this._deferredPrompt) {
            try {
                this._deferredPrompt.prompt();
                const choice = await this._deferredPrompt.userChoice;
                if (choice?.outcome === 'accepted') {
                    this.hideInstallButton();
                }
                this._deferredPrompt = null;
            } catch (err: any) {
                console.warn('[PwaManager] Install prompt error:', err.message);
            }
        } else {
            showToast('To install Prevue: open your browser menu and select "Install Prevue" or "Add to Home Screen".', 'info');
        }
    }

    private static async registerServiceWorker(): Promise<void> {
        if (!('serviceWorker' in navigator)) {
            console.debug('[PwaManager] Service Worker API not supported in this browser environment.');
            return;
        }

        // Avoid service worker caching during local development to prevent HMR and dev fetch conflicts
        if (import.meta.env.DEV) {
            navigator.serviceWorker.getRegistrations().then((registrations) => {
                for (const registration of registrations) {
                    registration.unregister();
                }
            });
            return;
        }

        try {
            // Register service worker after window load to avoid blocking initial render
            window.addEventListener('load', async () => {
                try {
                    const registration = await navigator.serviceWorker.register('/sw.js', {
                        scope: '/'
                    });
                    console.info('[PwaManager] Service Worker registered successfully with scope:', registration.scope);

                    registration.addEventListener('updatefound', () => {
                        const newWorker = registration.installing;
                        if (!newWorker) return;
                        newWorker.addEventListener('statechange', () => {
                            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
                                console.info('[PwaManager] New application update available.');
                            }
                        });
                    });
                } catch (err: any) {
                    console.warn('[PwaManager] Service Worker registration skipped or failed:', err.message);
                }
            });
        } catch (e: any) {
            console.warn('[PwaManager] Service Worker setup error:', e.message);
        }
    }
}
