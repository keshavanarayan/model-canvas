import { describe, it, expect, vi } from 'vitest';
vi.unmock('../../src/shared/DOMUtils');
import { initNetworkStatusMonitor, trapFocus, updateLoadingManual, showLoading, hideLoading } from '../../src/shared/DOMUtils';

describe('DOMUtils accessibility & network monitors', () => {
    describe('updateLoadingManual', () => {
        it('animates the progress indicator during indeterminate parsing, then returns to percent progress', () => {
            document.body.innerHTML = `
                <div id="loading-overlay">
                    <div id="loading-progress"></div>
                    <div id="loading-text"></div>
                    <div id="stage-download"></div>
                    <div id="stage-parse"></div>
                    <div id="stage-render"></div>
                </div>
            `;

            const fill = document.getElementById('loading-progress')!;
            updateLoadingManual('Indexing Revit records...', -1);

            expect(fill.classList.contains('indeterminate')).toBe(true);
            expect(fill.style.width).toBe('');
            expect(document.getElementById('stage-parse')?.classList.contains('active')).toBe(true);

            updateLoadingManual('Generating Revit geometry...', 50);

            expect(fill.classList.contains('indeterminate')).toBe(false);
            expect(fill.style.width).toBe('50%');
            expect(document.getElementById('loading-text')?.textContent).toBe('Generating Revit geometry...');
        });

        it('sets muted/loop properties and retries video playback on canplay and progress updates', () => {
            document.body.innerHTML = '<div id="app"></div>';
            showLoading('Downloading model...');

            const overlay = document.getElementById('loading-overlay')!;
            const video = overlay.querySelector('video') as HTMLVideoElement;
            expect(video).toBeTruthy();
            expect(video.muted).toBe(true);
            expect(video.defaultMuted).toBe(true);
            expect(video.loop).toBe(true);
            expect(video.playsInline).toBe(true);

            const playSpy = vi.spyOn(video, 'play').mockResolvedValue(undefined);
            video.dispatchEvent(new Event('canplay'));
            expect(playSpy).toHaveBeenCalledTimes(1);

            updateLoadingManual('Downloading model (104.0 MB)...', 25);
            expect(playSpy).toHaveBeenCalledTimes(2);

            const pauseSpy = vi.spyOn(video, 'pause').mockImplementation(() => {});
            hideLoading();
            expect(pauseSpy).toHaveBeenCalled();

            playSpy.mockRestore();
            pauseSpy.mockRestore();
        });
    });

    describe('initNetworkStatusMonitor', () => {
        it('registers and unregisters window event listeners', () => {
            const addSpy = vi.spyOn(window, 'addEventListener');
            const removeSpy = vi.spyOn(window, 'removeEventListener');

            const cleanup = initNetworkStatusMonitor();
            expect(addSpy).toHaveBeenCalledWith('offline', expect.any(Function));
            expect(addSpy).toHaveBeenCalledWith('online', expect.any(Function));

            cleanup();
            expect(removeSpy).toHaveBeenCalledWith('offline', expect.any(Function));
            expect(removeSpy).toHaveBeenCalledWith('online', expect.any(Function));

            addSpy.mockRestore();
            removeSpy.mockRestore();
        });
    });

    describe('trapFocus', () => {
        it('cycles Tab key focus within container', () => {
            const container = document.createElement('div');
            const btn1 = document.createElement('button');
            const btn2 = document.createElement('button');
            container.appendChild(btn1);
            container.appendChild(btn2);
            document.body.appendChild(container);

            const untrap = trapFocus(container);

            // Tab forward from btn2 wraps to btn1
            btn2.focus();
            const tabEvent = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
            const prevented = !container.dispatchEvent(tabEvent);
            expect(prevented).toBe(true);

            untrap();
            document.body.removeChild(container);
        });
    });

    describe('bindModalBackdrop', () => {
        it('closes modal on backdrop click and manages focus', async () => {
            const { bindModalBackdrop } = await import('../../src/shared/DOMUtils');
            const modal = document.createElement('div');
            modal.className = 'overlay';
            const closeBtn = document.createElement('button');
            modal.appendChild(closeBtn);
            document.body.appendChild(modal);

            const onClose = vi.fn();
            const unbind = bindModalBackdrop(modal, onClose, [closeBtn]);

            // Click backdrop
            modal.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            expect(onClose).toHaveBeenCalledTimes(1);

            // Click close button
            closeBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            expect(onClose).toHaveBeenCalledTimes(2);

            unbind();
            document.body.removeChild(modal);
        });
    });
});
