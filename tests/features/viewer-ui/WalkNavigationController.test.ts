import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as THREE from 'three';
import { eventBus } from '../../../src/shared/EventBus';
import { WalkNavigationController } from '../../../src/features/viewer-ui/navigation/WalkNavigationController';

describe('WalkNavigationController', () => {
    let controller: WalkNavigationController;
    let mockWorld: any;
    let mockControls: any;

    beforeEach(() => {
        document.body.innerHTML = '<div id="app"></div>';

        mockControls = {
            forward: vi.fn(),
            truck: vi.fn(),
            elevate: vi.fn(),
            distance: 1,
            truckSpeed: 50
        };

        const scene = new THREE.Scene();
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 10));
        scene.add(mesh);

        mockWorld = {
            scene: { three: scene },
            camera: {
                controls: mockControls,
                three: new THREE.PerspectiveCamera()
            }
        };

        controller = new WalkNavigationController(mockWorld);
    });

    afterEach(() => {
        controller.dispose();
    });

    it('mounts the HUD hint pill into the DOM', () => {
        const pill = document.getElementById('fps-hint-pill');
        expect(pill).not.toBeNull();
        expect(pill?.classList.contains('hidden')).toBe(true);
    });

    it('activates and shows HUD pill on CAMERA_MODE_CHANGED to FPS', () => {
        eventBus.emit('CAMERA_MODE_CHANGED', { mode: 'FPS' });
        expect(controller.isFpsActive()).toBe(true);

        const pill = document.getElementById('fps-hint-pill');
        expect(pill?.classList.contains('hidden')).toBe(false);
    });

    it('deactivates and hides HUD pill on CAMERA_MODE_CHANGED to Persp', () => {
        eventBus.emit('CAMERA_MODE_CHANGED', { mode: 'FPS' });
        expect(controller.isFpsActive()).toBe(true);

        eventBus.emit('CAMERA_MODE_CHANGED', { mode: 'Persp' });
        expect(controller.isFpsActive()).toBe(false);

        const pill = document.getElementById('fps-hint-pill');
        expect(pill?.classList.contains('hidden')).toBe(true);
    });

    it('dispatches CAMERA_SET_MODE on exitFps()', () => {
        const listener = vi.fn();
        eventBus.on('CAMERA_SET_MODE', listener);

        controller.exitFps();
        expect(listener).toHaveBeenCalledWith('Persp');
    });

    it('elevates up on KeyQ and down on KeyE', () => {
        controller.start();

        // Simulate Q keydown
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyQ' }));
        (controller as any).update(100);
        (controller as any).update(200);
        expect(mockControls.elevate).toHaveBeenCalled();
        const firstCallArg = mockControls.elevate.mock.calls[0][0];
        expect(firstCallArg).toBeGreaterThan(0); // Up is positive

        mockControls.elevate.mockClear();

        // Simulate E keydown
        window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyQ' }));
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE' }));
        (controller as any).update(300);
        expect(mockControls.elevate).toHaveBeenCalled();
        const secondCallArg = mockControls.elevate.mock.calls[0][0];
        expect(secondCallArg).toBeLessThan(0); // Down is negative
    });

    it('deactivates and hides HUD pill on UI_NAVIGATE_HOME', () => {
        eventBus.emit('CAMERA_MODE_CHANGED', { mode: 'FPS' });
        expect(controller.isFpsActive()).toBe(true);

        const pill = document.getElementById('fps-hint-pill');
        expect(pill?.classList.contains('hidden')).toBe(false);

        eventBus.emit('UI_NAVIGATE_HOME');
        expect(controller.isFpsActive()).toBe(false);
        expect(pill?.classList.contains('hidden')).toBe(true);
    });
});
