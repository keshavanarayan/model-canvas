import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as THREE from 'three';
import { eventBus } from '../../../src/shared/EventBus';
import { SunController } from '../../../src/features/sun/SunController';

describe('SunController', () => {
    let controller: SunController;
    let mockWorld: any;
    let scene: THREE.Scene;
    let mockRenderer: any;

    beforeEach(() => {
        scene = new THREE.Scene();
        mockRenderer = {
            three: {
                shadowMap: {
                    enabled: true,
                    type: THREE.PCFShadowMap,
                    needsUpdate: false
                }
            }
        };

        mockWorld = {
            scene: { three: scene },
            renderer: mockRenderer
        };

        controller = new SunController(mockWorld);
    });

    afterEach(() => {
        controller.dispose();
    });

    it('creates sun directional light, hemisphere light, and ambient light in the scene', () => {
        const sun = scene.getObjectByName('Prevue-SunLight');
        const ambient = scene.getObjectByName('Prevue-SunAmbient');
        const hemi = scene.getObjectByName('Prevue-SunHemi');

        expect(sun).toBeDefined();
        expect(sun instanceof THREE.DirectionalLight).toBe(true);
        expect(ambient).toBeDefined();
        expect(ambient instanceof THREE.AmbientLight).toBe(true);
        expect(hemi).toBeDefined();
        expect(hemi instanceof THREE.HemisphereLight).toBe(true);
    });

    it('updates solar angle and altitude based on time of day', () => {
        controller.setTimeOfDay(12.0); // Noon
        const state = controller.getState();

        expect(state.timeOfDay).toBe(12.0);
        expect(state.azimuth).toBe(180.0); // South
        expect(state.altitude).toBeGreaterThan(60.0); // High overhead
    });

    it('calculates 3D sun position following AEC Z-up convention', () => {
        // At azimuth 0 (North), +Y should be positive, +X should be near 0
        controller.setAzimuth(0);
        controller.setAltitude(45);

        const sun = scene.getObjectByName('Prevue-SunLight') as THREE.DirectionalLight;
        expect(sun.position.z).toBeGreaterThan(0); // Up
        expect(sun.position.y).toBeGreaterThan(0); // North
        expect(Math.abs(sun.position.x)).toBeLessThan(0.001); // East-West center
    });

    it('switches between sharp and soft shadows', () => {
        controller.setSharpShadows(true);
        expect(controller.getState().isSharp).toBe(true);
        expect(mockRenderer.three.shadowMap.type).toBe(THREE.PCFShadowMap);

        controller.setSharpShadows(false);
        expect(controller.getState().isSharp).toBe(false);
        expect(mockRenderer.three.shadowMap.type).toBe(THREE.PCFSoftShadowMap);
    });

    it('dispatches SUN_SETTINGS_CHANGED event on adjustments', () => {
        const listener = vi.fn();
        eventBus.on('SUN_SETTINGS_CHANGED', listener);

        controller.setTimeOfDay(9.0);
        expect(listener).toHaveBeenCalled();
        const lastCall = listener.mock.calls[listener.mock.calls.length - 1][0];
        expect(lastCall.timeOfDay).toBe(9.0);
    });

    it('creates a ground shadow receiver plane matching model bounds', () => {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(20, 20, 10));
        scene.add(mesh);

        controller.updateSceneBounds();
        const ground = scene.getObjectByName('Prevue-GroundShadowReceiver');
        expect(ground).toBeDefined();
        expect(ground?.receiveShadow).toBe(true);
    });

    it('mutes and hides default and nested unshadowed scene lights when shadows are enabled and restores them when disabled', () => {
        const defaultDir = new THREE.DirectionalLight(0xffffff, 1.5);
        const defaultAmb = new THREE.AmbientLight(0xffffff, 1.0);
        const nestedGroup = new THREE.Group();
        const nestedLight = new THREE.PointLight(0xffffff, 2.0);
        nestedGroup.add(nestedLight);
        scene.add(defaultDir);
        scene.add(defaultAmb);
        scene.add(nestedGroup);

        controller.setShadowsEnabled(true);
        expect(defaultDir.intensity).toBe(0);
        expect(defaultDir.visible).toBe(false);
        expect(defaultAmb.intensity).toBe(0);
        expect(defaultAmb.visible).toBe(false);
        expect(nestedLight.intensity).toBe(0);
        expect(nestedLight.visible).toBe(false);

        const sun = scene.getObjectByName('Prevue-SunLight') as THREE.DirectionalLight;
        expect(sun.intensity).toBe(2.8);

        controller.setShadowsEnabled(false);
        expect(defaultDir.intensity).toBe(1.5);
        expect(defaultDir.visible).toBe(true);
        expect(defaultAmb.intensity).toBe(1.0);
        expect(defaultAmb.visible).toBe(true);
        expect(nestedLight.intensity).toBe(2.0);
        expect(nestedLight.visible).toBe(true);
        expect(sun.intensity).toBe(1.6);
    });

    it('tags opaque meshes to cast and receive shadows with DoubleSide shadowSide', () => {
        const opaqueMat = new THREE.MeshStandardMaterial({ color: 0xcccccc });
        const opaqueMesh = new THREE.Mesh(new THREE.BoxGeometry(5, 5, 5), opaqueMat);
        const glassMat = new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.4 });
        const glassMesh = new THREE.Mesh(new THREE.BoxGeometry(5, 5, 5), glassMat);
        scene.add(opaqueMesh);
        scene.add(glassMesh);

        controller.tagMeshesWithShadows();

        expect(opaqueMesh.receiveShadow).toBe(true);
        expect(opaqueMesh.castShadow).toBe(true);
        expect(opaqueMat.shadowSide).toBe(THREE.DoubleSide);

        expect(glassMesh.receiveShadow).toBe(true);
        expect(glassMesh.castShadow).toBe(false);
        expect(glassMat.shadowSide).toBe(THREE.DoubleSide);
    });

    it('computes missing vertex normals and sanitizes degenerate normals so flat-shaded GLB meshes receive shadows', () => {
        // Mesh without normal attribute (as exported by rvt-wasm GLB)
        const noNormalGeo = new THREE.BufferGeometry();
        noNormalGeo.setAttribute(
            'position',
            new THREE.BufferAttribute(new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0]), 3)
        );
        const noNormalMat = new THREE.MeshStandardMaterial({ color: 0x84a98c, flatShading: true });
        const terrainMesh = new THREE.Mesh(noNormalGeo, noNormalMat);

        // Mesh with zero-length degenerate normal
        const zeroNormalGeo = new THREE.BufferGeometry();
        zeroNormalGeo.setAttribute(
            'position',
            new THREE.BufferAttribute(new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0]), 3)
        );
        zeroNormalGeo.setAttribute(
            'normal',
            new THREE.BufferAttribute(new Float32Array([0, 0, 0, NaN, 0, 0, 0, 0, 0]), 3)
        );
        const degenerateMesh = new THREE.Mesh(zeroNormalGeo, new THREE.MeshStandardMaterial());

        // Grid bubble helper should not cast or receive shadows
        const gridBubble = new THREE.Mesh(new THREE.RingGeometry(0.3, 0.4, 8), new THREE.MeshBasicMaterial());
        gridBubble.userData = { isGridBubble: true };

        scene.add(terrainMesh, degenerateMesh, gridBubble);
        controller.tagMeshesWithShadows();

        const computedNormals = terrainMesh.geometry.getAttribute('normal');
        expect(computedNormals).toBeDefined();
        expect(computedNormals.count).toBe(3);
        expect(computedNormals.getZ(0)).toBeCloseTo(1, 5);
        expect(noNormalMat.flatShading).toBe(true);

        const fixedNormals = degenerateMesh.geometry.getAttribute('normal');
        for (let i = 0; i < fixedNormals.count; i++) {
            const lenSq =
                fixedNormals.getX(i) ** 2 +
                fixedNormals.getY(i) ** 2 +
                fixedNormals.getZ(i) ** 2;
            expect(Number.isFinite(lenSq)).toBe(true);
            expect(lenSq).toBeGreaterThan(0.99);
        }

        expect(gridBubble.castShadow).toBe(false);
        expect(gridBubble.receiveShadow).toBe(false);
    });
});
