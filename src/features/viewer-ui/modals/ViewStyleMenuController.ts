import { eventBus } from '../../../shared/EventBus';

export interface ViewStyleMenuOptions {
    onOpenSunSettings?: () => void;
}

/**
 * ViewStyleMenuController
 * Manages the View Style dropup menu, shading mode selectors,
 * lines/shadows/sky/ground toggles, and transparency sliders.
 */
export class ViewStyleMenuController {
    private static isInitialized = false;

    public static init(options?: ViewStyleMenuOptions): void {
        if (this.isInitialized) return;
        this.isInitialized = true;

        this.initEventBusListeners();
        this.initDOMBindings(options);
    }

    public static close(): void {
        document.getElementById('style-dropup-menu')?.classList.add('hidden');
        document.getElementById('style-dropup-wrap')?.classList.remove('open');
    }

    private static initEventBusListeners(): void {
        eventBus.on('VIEW_MODE_CHANGED', (data: { name: string }) => {
            const btn = document.getElementById('btn-view-style');
            if (btn) {
                const label = btn.querySelector('span');
                if (label) label.textContent = data.name;
            }
            const menuItems = document.querySelectorAll('.style-dropup-item');
            menuItems.forEach((item) => {
                const el = item as HTMLElement;
                if (el.dataset.mode === data.name) {
                    el.classList.add('active');
                } else {
                    el.classList.remove('active');
                }
            });
        });

        eventBus.on('SHADOWS_CHANGED', (data: { enabled: boolean }) => {
            const indicator = document.getElementById('shadows-switch-indicator');
            if (indicator) {
                indicator.textContent = data.enabled ? 'On' : 'Off';
                indicator.classList.toggle('active', data.enabled);
            }
            document.getElementById('flyout-row-shadows')?.classList.toggle('is-disabled', !data.enabled);
        });

        eventBus.on('AO_CHANGED', (data: { enabled: boolean }) => {
            const indicator = document.getElementById('ao-switch-indicator');
            if (indicator) {
                indicator.textContent = data.enabled ? 'On' : 'Off';
                indicator.classList.toggle('active', data.enabled);
            }
            document.getElementById('flyout-row-ao')?.classList.toggle('is-disabled', !data.enabled);
        });

        eventBus.on('LINES_CHANGED', (data: { enabled: boolean }) => {
            const indicator = document.getElementById('lines-switch-indicator');
            if (indicator) {
                indicator.textContent = data.enabled ? 'On' : 'Off';
                indicator.classList.toggle('active', data.enabled);
            }
            document.getElementById('flyout-row-lines')?.classList.toggle('is-disabled', !data.enabled);
        });

        eventBus.on('SKY_CHANGED', (data: { enabled: boolean }) => {
            const indicator = document.getElementById('sky-switch-indicator');
            if (indicator) {
                indicator.textContent = data.enabled ? 'On' : 'Off';
                indicator.classList.toggle('active', data.enabled);
            }
            document.getElementById('flyout-row-sky')?.classList.toggle('is-disabled', !data.enabled);
        });

        eventBus.on('GROUND_CHANGED', (data: { enabled: boolean }) => {
            const indicator = document.getElementById('ground-switch-indicator');
            if (indicator) {
                indicator.textContent = data.enabled ? 'On' : 'Off';
                indicator.classList.toggle('active', data.enabled);
            }
            document.getElementById('flyout-row-ground')?.classList.toggle('is-disabled', !data.enabled);
        });
    }

    private static initDOMBindings(options?: ViewStyleMenuOptions): void {
        const viewStyleBtn = document.getElementById('btn-view-style');
        const viewStyleMenu = document.getElementById('style-dropup-menu');
        if (!viewStyleBtn || !viewStyleMenu) return;

        viewStyleBtn.onclick = (e) => {
            e.stopPropagation();
            const willOpen = viewStyleMenu.classList.contains('hidden');
            viewStyleMenu.classList.toggle('hidden');
            document.getElementById('style-dropup-wrap')?.classList.toggle('open', willOpen);
            document.getElementById('camera-dropup-menu')?.classList.add('hidden');
            document.getElementById('camera-dropup-wrap')?.classList.remove('open');
            document.getElementById('viewports-dropup-menu')?.classList.add('hidden');
            document.getElementById('viewports-dropup-wrap')?.classList.remove('open');
        };

        // Close when clicking outside
        document.addEventListener('click', (e) => {
            if (!viewStyleMenu.classList.contains('hidden') && !viewStyleBtn.contains(e.target as Node) && !viewStyleMenu.contains(e.target as Node)) {
                viewStyleMenu.classList.add('hidden');
                document.getElementById('style-dropup-wrap')?.classList.remove('open');
            }
        });

        // Mode selection from dropup items
        viewStyleMenu.querySelectorAll('.style-dropup-item').forEach((item) => {
            item.addEventListener('click', (e) => {
                e.stopPropagation();
                const mode = (item as HTMLElement).dataset.mode;
                if (mode) {
                    eventBus.emit('VIEW_MODE_SET', mode);
                    eventBus.emit('UPDATE_USAGE_GUIDE', `View Style: ${mode}`);
                }
                viewStyleMenu.classList.add('hidden');
            });
        });

        // Toggle buttons inside dropup
        const linesBtn = document.getElementById('btn-toggle-lines');
        linesBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            eventBus.emit('LINES_TOGGLE');
            eventBus.emit('UPDATE_USAGE_GUIDE', 'Lines');
        });

        const shadowsBtn = document.getElementById('btn-toggle-shadows');
        shadowsBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            eventBus.emit('SHADOWS_TOGGLE');
            eventBus.emit('UPDATE_USAGE_GUIDE', 'Shadows');
        });

        const aoBtn = document.getElementById('btn-toggle-ao');
        aoBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            eventBus.emit('AO_TOGGLE');
            eventBus.emit('UPDATE_USAGE_GUIDE', 'Ambient Occlusion');
        });

        const skyBtn = document.getElementById('btn-toggle-sky');
        skyBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            eventBus.emit('SKY_TOGGLE');
            eventBus.emit('UPDATE_USAGE_GUIDE', 'Sky Backdrop');
        });

        const groundBtn = document.getElementById('btn-toggle-ground');
        groundBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            eventBus.emit('GROUND_TOGGLE');
            eventBus.emit('UPDATE_USAGE_GUIDE', 'Ground Backdrop');
        });

        // Sun settings button
        const sunSettingsBtn = document.getElementById('btn-open-sun-controls');
        sunSettingsBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            viewStyleMenu.classList.add('hidden');
            options?.onOpenSunSettings?.();
        });

        // Transparency sliders in flyout
        this.bindSlider('slider-lines-opacity', 'val-lines-opacity', (val) => {
            const indicator = document.getElementById('lines-switch-indicator');
            if (indicator && !indicator.classList.contains('active') && val > 0) {
                eventBus.emit('LINES_TOGGLE');
            }
            eventBus.emit('LINES_OPACITY_CHANGED', { opacity: val });
        });

        this.bindSlider('slider-shadows-opacity', 'val-shadows-opacity', (val) => {
            const indicator = document.getElementById('shadows-switch-indicator');
            if (indicator && !indicator.classList.contains('active') && val > 0) {
                eventBus.emit('SHADOWS_TOGGLE');
            }
            eventBus.emit('SHADOWS_OPACITY_CHANGED', { opacity: val });
        });

        this.bindSlider('slider-ao-intensity', 'val-ao-intensity', (val) => {
            const indicator = document.getElementById('ao-switch-indicator');
            if (indicator && !indicator.classList.contains('active') && val > 0) {
                eventBus.emit('AO_TOGGLE');
            }
            eventBus.emit('AO_INTENSITY_CHANGED', { intensity: val });
        });

        this.bindSlider('slider-sky-opacity', 'val-sky-opacity', (val) => {
            const container = document.getElementById('viewer-container');
            if (container) container.style.setProperty('--sky-alpha', String(val / 100));
            const indicator = document.getElementById('sky-switch-indicator');
            if (indicator && !indicator.classList.contains('active') && val > 0) {
                eventBus.emit('SKY_TOGGLE');
            }
            eventBus.emit('SKY_OPACITY_CHANGED', { opacity: val });
        });

        this.bindSlider('slider-ground-opacity', 'val-ground-opacity', (val) => {
            const container = document.getElementById('viewer-container');
            if (container) container.style.setProperty('--ground-alpha', String(val / 100));
            const indicator = document.getElementById('ground-switch-indicator');
            if (indicator && !indicator.classList.contains('active') && val > 0) {
                eventBus.emit('GROUND_TOGGLE');
            }
            eventBus.emit('GROUND_OPACITY_CHANGED', { opacity: val });
        });
    }

    private static bindSlider(sliderId: string, labelId: string, onChange: (val: number) => void): void {
        const slider = document.getElementById(sliderId) as HTMLInputElement | null;
        const label = document.getElementById(labelId);
        if (!slider) return;

        slider.addEventListener('input', (e) => {
            e.stopPropagation();
            const val = Number(slider.value);
            if (label) label.textContent = `${val}%`;
            onChange(val);
        });
    }
}
