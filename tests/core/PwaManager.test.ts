import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PwaManager } from '../../src/core/PwaManager';
import { eventBus } from '../../src/shared/EventBus';

describe('PwaManager', () => {
    let btnInstall: HTMLButtonElement;

    beforeEach(() => {
        vi.restoreAllMocks();
        (PwaManager as any)._initialized = false;
        (PwaManager as any)._deferredPrompt = null;

        document.body.innerHTML = `
            <header class="top-header">
                <button type="button" class="support-btn hidden" id="btn-install-app">
                    <span class="btn-label">Install App</span>
                </button>
            </header>
        `;

        btnInstall = document.getElementById('btn-install-app') as HTMLButtonElement;
    });

    it('binds click handler and shows install button when not in standalone mode', () => {
        vi.spyOn(PwaManager, 'isStandaloneMode').mockReturnValue(false);

        PwaManager.bindInstallButton(btnInstall);

        expect(btnInstall.classList.contains('hidden')).toBe(false);
    });

    it('hides install button when running in standalone mode', () => {
        vi.spyOn(PwaManager, 'isStandaloneMode').mockReturnValue(true);

        PwaManager.bindInstallButton(btnInstall);

        expect(btnInstall.classList.contains('hidden')).toBe(true);
    });

    it('handles beforeinstallprompt event by saving deferred prompt and showing button', () => {
        vi.spyOn(PwaManager, 'isStandaloneMode').mockReturnValue(false);
        PwaManager.init();

        const fakeEvent = new Event('beforeinstallprompt');
        (fakeEvent as any).prompt = vi.fn();
        (fakeEvent as any).userChoice = Promise.resolve({ outcome: 'accepted' });

        window.dispatchEvent(fakeEvent);

        expect(PwaManager.deferredPrompt).toBe(fakeEvent);
        expect(btnInstall.classList.contains('hidden')).toBe(false);
    });

    it('prompts user and hides button when prompt is accepted', async () => {
        const fakePrompt = {
            prompt: vi.fn(),
            userChoice: Promise.resolve({ outcome: 'accepted' })
        };
        PwaManager.deferredPrompt = fakePrompt;
        btnInstall.classList.remove('hidden');

        await PwaManager.promptInstall();

        expect(fakePrompt.prompt).toHaveBeenCalled();
        expect(btnInstall.classList.contains('hidden')).toBe(true);
        expect(PwaManager.deferredPrompt).toBe(null);
    });

    it('handles appinstalled event by resetting deferred prompt and hiding button', () => {
        PwaManager.init();
        PwaManager.deferredPrompt = { prompt: vi.fn() };
        btnInstall.classList.remove('hidden');

        window.dispatchEvent(new Event('appinstalled'));

        expect(PwaManager.deferredPrompt).toBe(null);
        expect(btnInstall.classList.contains('hidden')).toBe(true);
    });

    it('emits NETWORK_STATUS_CHANGED on offline and online window events', () => {
        const emitSpy = vi.spyOn(eventBus, 'emit');
        PwaManager.init();

        window.dispatchEvent(new Event('offline'));
        expect(emitSpy).toHaveBeenCalledWith('NETWORK_STATUS_CHANGED', { isOnline: false });

        window.dispatchEvent(new Event('online'));
        expect(emitSpy).toHaveBeenCalledWith('NETWORK_STATUS_CHANGED', { isOnline: true });
    });
});
