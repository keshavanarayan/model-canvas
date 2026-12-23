import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { ContextMenuController } from '../../../src/features/context-menu/ContextMenuController';
import { eventBus } from '../../../src/shared/EventBus';

describe('ContextMenuController', () => {
    let controller: ContextMenuController;
    let mockWorld: any;

    beforeEach(() => {
        document.body.className = '';
        document.body.innerHTML = '<div id="app"></div>';

        mockWorld = {
            scene: {
                three: new THREE.Scene(),
            },
        };

        controller = new ContextMenuController(mockWorld);
    });

    it('mounts the context menu into the DOM hidden', () => {
        const menu = document.getElementById('app-context-menu');
        expect(menu).not.toBeNull();
        expect(menu?.classList.contains('hidden')).toBe(true);
    });

    it('opens at specific coordinates with openAt', () => {
        controller.openAt(150, 200);
        const menu = document.getElementById('app-context-menu');
        expect(menu?.classList.contains('hidden')).toBe(false);
        expect(menu?.style.getPropertyValue('--menu-x')).toBe('150px');
        expect(menu?.style.getPropertyValue('--menu-y')).toBe('200px');
    });

    it('closes the menu on close() or Escape key', () => {
        controller.openAt(100, 100);
        const menu = document.getElementById('app-context-menu');
        expect(menu?.classList.contains('hidden')).toBe(false);

        controller.close();
        expect(menu?.classList.contains('hidden')).toBe(true);

        controller.openAt(100, 100);
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        expect(menu?.classList.contains('hidden')).toBe(true);
    });

    it('emits UI_ZOOM_EXTENTS on zoom extents action', () => {
        let zoomEmitted = false;
        const unsub = eventBus.on('UI_ZOOM_EXTENTS', () => {
            zoomEmitted = true;
        });

        controller.openAt(100, 100);
        const btn = document.querySelector('[data-action="zoom-extents"]') as HTMLElement;
        btn?.click();

        expect(zoomEmitted).toBe(true);
        unsub();
    });

    it('emits VIEWPORT_LAYOUT_SET on layout selection', () => {
        let selectedLayout: number | null = null;
        const unsub = eventBus.on('VIEWPORT_LAYOUT_SET', (layout: any) => {
            selectedLayout = layout;
        });

        controller.openAt(100, 100);
        const btn = document.querySelector('[data-action="layout-4"]') as HTMLElement;
        btn?.click();

        expect(selectedLayout).toBe(4);
        unsub();
    });

    it('closes on UI_NAVIGATE_HOME', () => {
        controller.openAt(100, 100);
        const menu = document.getElementById('app-context-menu');
        expect(menu?.classList.contains('hidden')).toBe(false);

        eventBus.emit('UI_NAVIGATE_HOME');
        expect(menu?.classList.contains('hidden')).toBe(true);
    });
});
