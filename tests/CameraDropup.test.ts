import { describe, it, expect, vi, beforeEach } from 'vitest';
import { eventBus } from '../src/shared/EventBus';

describe('Camera Mode Dropup Menu', () => {
    let wrap: HTMLElement;
    let btn: HTMLButtonElement;
    let menu: HTMLElement;
    let label: HTMLElement;

    beforeEach(() => {
        document.body.innerHTML = `
            <div class="camera-dropup-wrap" id="camera-dropup-wrap">
                <button class="tool-btn" id="btn-camera-projection">
                    <span id="label-projection">Persp</span>
                </button>
                <div class="camera-dropup-menu hidden" id="camera-dropup-menu">
                    <button class="camera-dropup-item active" data-mode="Persp">Perspective</button>
                    <button class="camera-dropup-item" data-mode="Ortho">Parallel</button>
                    <button class="camera-dropup-item" data-mode="FPS">First-Person Walk</button>
                </div>
            </div>
            <div class="viewports-dropup-wrap" id="viewports-dropup-wrap">
                <button id="btn-viewport-layout">1 View</button>
                <div class="viewports-dropup-menu hidden" id="viewports-dropup-menu"></div>
            </div>
            <div class="style-dropup-wrap" id="style-dropup-wrap">
                <button id="btn-view-style">Style</button>
                <div class="style-dropup-menu hidden" id="style-dropup-menu"></div>
            </div>
        `;

        wrap = document.getElementById('camera-dropup-wrap')!;
        btn = document.getElementById('btn-camera-projection') as HTMLButtonElement;
        menu = document.getElementById('camera-dropup-menu')!;
        label = document.getElementById('label-projection')!;

        // Attach click handler mirroring LayoutManager logic
        btn.onclick = (e) => {
            e.stopPropagation();
            const willOpen = menu.classList.contains('hidden');
            menu.classList.toggle('hidden');
            wrap.classList.toggle('open', willOpen);
            document.getElementById('style-dropup-menu')?.classList.add('hidden');
            document.getElementById('style-dropup-wrap')?.classList.remove('open');
            document.getElementById('viewports-dropup-menu')?.classList.add('hidden');
            document.getElementById('viewports-dropup-wrap')?.classList.remove('open');
        };

        menu.querySelectorAll('.camera-dropup-item').forEach((item) => {
            item.addEventListener('click', () => {
                const el = item as HTMLElement;
                const mode = el.dataset.mode;
                if (mode) {
                    eventBus.emit('CAMERA_SET_MODE', mode);
                    menu.classList.add('hidden');
                    wrap.classList.remove('open');
                }
            });
        });

        eventBus.on('CAMERA_MODE_CHANGED', (data: { mode: 'Persp' | 'Ortho' | 'FPS' }) => {
            label.textContent = data.mode === 'Ortho' ? 'Parallel' : data.mode === 'FPS' ? 'Walk' : 'Persp';
            menu.querySelectorAll('.camera-dropup-item').forEach((item) => {
                const el = item as HTMLElement;
                el.classList.toggle('active', el.dataset.mode === data.mode);
            });
        });
    });

    it('toggles camera dropup menu on button click', () => {
        expect(menu.classList.contains('hidden')).toBe(true);
        expect(wrap.classList.contains('open')).toBe(false);

        btn.click();
        expect(menu.classList.contains('hidden')).toBe(false);
        expect(wrap.classList.contains('open')).toBe(true);

        btn.click();
        expect(menu.classList.contains('hidden')).toBe(true);
        expect(wrap.classList.contains('open')).toBe(false);
    });

    it('emits CAMERA_SET_MODE and closes menu when an item is selected', () => {
        const emitSpy = vi.spyOn(eventBus, 'emit');
        btn.click(); // open

        const orthoItem = menu.querySelector('[data-mode="Ortho"]') as HTMLButtonElement;
        orthoItem.click();

        expect(emitSpy).toHaveBeenCalledWith('CAMERA_SET_MODE', 'Ortho');
        expect(menu.classList.contains('hidden')).toBe(true);
        expect(wrap.classList.contains('open')).toBe(false);
    });

    it('synchronizes active item highlight and button label when CAMERA_MODE_CHANGED is received', () => {
        eventBus.emit('CAMERA_MODE_CHANGED', { mode: 'Ortho' });

        expect(label.textContent).toBe('Parallel');
        const activeItems = menu.querySelectorAll('.camera-dropup-item.active');
        expect(activeItems.length).toBe(1);
        expect((activeItems[0] as HTMLElement).dataset.mode).toBe('Ortho');
    });
});
