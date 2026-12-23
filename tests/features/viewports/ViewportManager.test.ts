import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { ViewportManager } from '../../../src/features/viewports/ViewportManager';
import { eventBus } from '../../../src/shared/EventBus';

describe('ViewportManager', () => {
    let manager: ViewportManager;
    let mockWorld: any;
    let container: HTMLElement;

    beforeEach(() => {
        document.body.innerHTML = '';
        container = document.createElement('div');
        container.style.width = '1000px';
        container.style.height = '800px';
        document.body.appendChild(container);

        mockWorld = {
            renderer: {
                three: {
                    setScissorTest: () => {},
                    setViewport: () => {},
                    setScissor: () => {},
                    render: () => {},
                },
                onBeforeUpdate: { add: () => {} },
                onAfterUpdate: { add: () => {} },
            },
            scene: {
                three: new THREE.Scene(),
            },
            camera: {
                three: new THREE.PerspectiveCamera(45, 1, 0.1, 1000),
            },
        };

        manager = new ViewportManager(mockWorld, container);
    });

    it('initializes with Single Viewport layout (1)', () => {
        expect(manager.currentLayout).toBe(1);
        expect(manager.activeView).toBe('perspective');
        const overlay = document.getElementById('viewport-grid-overlay');
        expect(overlay).not.toBeNull();
        expect(overlay?.classList.contains('layout-1')).toBe(true);
    });

    it('updates layout to 2 and 4 on setLayout', () => {
        let emittedLayout: number | null = null;
        const unsub = eventBus.on('VIEWPORT_LAYOUT_CHANGED', (data: { layout: any }) => {
            emittedLayout = data.layout;
        });

        manager.setLayout(2);
        expect(manager.currentLayout).toBe(2);
        expect(emittedLayout).toBe(2);

        manager.setLayout(4);
        expect(manager.currentLayout).toBe(4);
        expect(emittedLayout).toBe(4);

        unsub();
    });

    it('toggles maximize and restores previous multi-viewport layout', () => {
        manager.setLayout(4);
        expect(manager.currentLayout).toBe(4);

        // Maximize top view
        manager.toggleMaximize('top');
        expect(manager.currentLayout).toBe(1);
        expect(manager.isMaximized).toBe(true);
        expect(manager.activeView).toBe('top');

        // Restore layout
        manager.toggleMaximize('top');
        expect(manager.currentLayout).toBe(4);
        expect(manager.isMaximized).toBe(false);
    });

    it('resets layout to 1 on UI_NAVIGATE_HOME and PROJECT_UNLOADED', () => {
        manager.setLayout(4);
        expect(manager.currentLayout).toBe(4);

        eventBus.emit('UI_NAVIGATE_HOME');
        expect(manager.currentLayout).toBe(1);

        manager.setLayout(2);
        expect(manager.currentLayout).toBe(2);

        eventBus.emit('PROJECT_UNLOADED');
        expect(manager.currentLayout).toBe(1);
    });

    it('updates orthographic cameras on updateModelBounds', () => {
        const mesh = new THREE.Mesh(
            new THREE.BoxGeometry(100, 100, 100),
            new THREE.MeshBasicMaterial()
        );
        manager.updateModelBounds(mesh);

        // Top camera should look down Z
        expect(manager.cameraTop.position.z).toBeGreaterThan(0);
        // Front camera should be positioned in -Y
        expect(manager.cameraFront.position.y).toBeLessThan(0);
        // Right camera should be positioned in +X
        expect(manager.cameraRight.position.x).toBeGreaterThan(0);
    });
});
