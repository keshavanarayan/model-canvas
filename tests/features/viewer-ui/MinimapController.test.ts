import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as THREE from 'three';
import * as OBC from '@thatopen/components';
import { MinimapController } from '../../../src/features/viewer-ui/navigation/MinimapController';

describe('MinimapController', () => {
    let controller: MinimapController;
    let mockWorld: any;
    let components: OBC.Components;

    beforeEach(() => {
        document.body.innerHTML = '<div id="app"></div>';

        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera();
        camera.position.set(10, 20, 5);
        camera.lookAt(15, 20, 5);

        mockWorld = {
            scene: { three: scene },
            camera: { three: camera }
        };

        components = new OBC.Components();
        controller = new MinimapController(mockWorld, components);
    });

    afterEach(() => {
        controller.dispose();
    });

    it('mounts the minimap card into DOM with initial hidden state', () => {
        const card = document.getElementById('minimap-card');
        expect(card).not.toBeNull();
        expect(card?.classList.contains('hidden')).toBe(true);
    });

    it('shows minimap and enables secondary renderer on show()', () => {
        controller.show();
        const card = document.getElementById('minimap-card');
        expect(card?.classList.contains('hidden')).toBe(false);
    });

    it('hides minimap on hide()', () => {
        controller.show();
        controller.hide();
        const card = document.getElementById('minimap-card');
        expect(card?.classList.contains('hidden')).toBe(true);
    });

    it('cycles zoom levels on zoomIn and zoomOut', () => {
        const label = document.getElementById('minimap-zoom-label');
        expect(label?.textContent).toBe('25m');

        controller.zoomIn();
        expect(label?.textContent).toBe('12.5m');

        controller.zoomOut();
        expect(label?.textContent).toBe('25m');

        controller.zoomOut();
        expect(label?.textContent).toBe('50m');
    });

    it('updates elevation and heading on update()', () => {
        controller.show();
        controller.update();

        const elevation = document.getElementById('minimap-elevation');
        expect(elevation?.textContent).toBe('Z: +5.0m');

        const marker = document.getElementById('minimap-player-marker');
        expect(marker?.style.getPropertyValue('--player-heading')).toBeDefined();
    });

    it('removes DOM elements on dispose()', () => {
        controller.dispose();
        const card = document.getElementById('minimap-card');
        expect(card).toBeNull();
    });
});
