import { type Feature, type FeatureContext } from '../index';
import { ViewModeManager } from './ViewModeManager';
import { eventBus } from '../../shared/EventBus';

/**
 * ViewModeFeature
 * Manages the visual rendering styles (Arctic, Shaded, X-Ray) and
 * initializes the post-production renderer effects.
 */
export const ViewModeFeature: Feature = {
    id: 'viewmode',

    init: (context: FeatureContext) => {
        const { world } = context;
        const manager = new ViewModeManager(world);

        // 1. Initial Renderer Setup
        manager.initialize();
        eventBus.emit('VIEW_MODE_CHANGED', { name: manager.currentMode.name });
        eventBus.emit('CAMERA_PROJECTION_CHANGED', { projection: manager.currentProjection });
        eventBus.emit('CAMERA_MODE_CHANGED', { mode: manager.currentCameraMode });
        eventBus.emit('SHADOWS_CHANGED', { enabled: manager.isShadowsEnabled });
        eventBus.emit('AO_CHANGED', { enabled: manager.isAOEnabled });
        eventBus.emit('LINES_CHANGED', { enabled: manager.isLinesEnabled });
        eventBus.emit('SKY_CHANGED', { enabled: manager.isSkyEnabled });
        eventBus.emit('GROUND_CHANGED', { enabled: manager.isGroundEnabled });

        // 2. Events: Mode Cycling and Direct Selection
        const unsubCycle = eventBus.on('VIEW_MODE_CYCLE', () => {
            const name = manager.cycleMode();
            eventBus.emit('VIEW_MODE_CHANGED', { name });
        });

        const unsubSet = eventBus.on('VIEW_MODE_SET', (modeName: string) => {
            const name = manager.setModeByName(modeName);
            eventBus.emit('VIEW_MODE_CHANGED', { name });
        });

        const unsubShadows = eventBus.on('SHADOWS_TOGGLE', () => {
            const enabled = manager.toggleShadows();
            eventBus.emit('SHADOWS_CHANGED', { enabled });
        });

        const unsubSetShadows = eventBus.on('SHADOWS_SET', (enabled: boolean) => {
            const result = manager.setShadows(enabled);
            eventBus.emit('SHADOWS_CHANGED', { enabled: result });
        });

        const unsubAO = eventBus.on('AO_TOGGLE', () => {
            const enabled = manager.toggleAO();
            eventBus.emit('AO_CHANGED', { enabled });
        });

        const unsubSetAO = eventBus.on('AO_SET', (enabled: boolean) => {
            const result = manager.setAO(enabled);
            eventBus.emit('AO_CHANGED', { enabled: result });
        });

        const unsubAOIntensity = eventBus.on('AO_INTENSITY_CHANGED', (data: { intensity: number }) => {
            manager.setAOIntensity(data.intensity);
            if (data.intensity <= 0 && manager.isAOEnabled) {
                manager.setAO(false);
                eventBus.emit('AO_CHANGED', { enabled: false });
            } else if (data.intensity > 0 && !manager.isAOEnabled) {
                manager.setAO(true);
                eventBus.emit('AO_CHANGED', { enabled: true });
            }
        });

        const unsubLines = eventBus.on('LINES_TOGGLE', () => {
            const enabled = manager.toggleLines();
            eventBus.emit('LINES_CHANGED', { enabled });
        });

        const unsubSetLines = eventBus.on('LINES_SET', (enabled: boolean) => {
            const result = manager.setLines(enabled);
            eventBus.emit('LINES_CHANGED', { enabled: result });
        });

        const unsubLinesOpacity = eventBus.on('LINES_OPACITY_CHANGED', (data: { opacity: number }) => {
            manager.setLinesOpacity(data.opacity);
            if (data.opacity <= 0 && manager.isLinesEnabled) {
                manager.setLines(false);
                eventBus.emit('LINES_CHANGED', { enabled: false });
            } else if (data.opacity > 0 && !manager.isLinesEnabled) {
                manager.setLines(true);
                eventBus.emit('LINES_CHANGED', { enabled: true });
            }
        });

        const unsubSky = eventBus.on('SKY_TOGGLE', () => {
            const enabled = manager.toggleSky();
            eventBus.emit('SKY_CHANGED', { enabled });
        });

        const unsubGround = eventBus.on('GROUND_TOGGLE', () => {
            const enabled = manager.toggleGround();
            eventBus.emit('GROUND_CHANGED', { enabled });
        });

        const unsubProjection = eventBus.on('CAMERA_PROJECTION_TOGGLE', async () => {
            const mode = await manager.cycleCameraMode();
            eventBus.emit('CAMERA_MODE_CHANGED', { mode });
            eventBus.emit('CAMERA_PROJECTION_CHANGED', { projection: manager.currentProjection });
        });

        const unsubSetCameraMode = eventBus.on('CAMERA_SET_MODE', async (mode: any) => {
            if (mode === 'Persp' || mode === 'Ortho' || mode === 'FPS') {
                const nextMode = await manager.setCameraMode(mode);
                eventBus.emit('CAMERA_MODE_CHANGED', { mode: nextMode });
                eventBus.emit('CAMERA_PROJECTION_CHANGED', { projection: manager.currentProjection });
            }
        });

        const unsubColor = eventBus.on('COLOR_MODE_SET', (mode: any) => {
            manager.setColorMode(mode);
        });

        const _unsubProjChanged = eventBus.on('CAMERA_PROJECTION_CHANGED', () => {
            manager.syncCameraWithPostproduction();
        });

        // 3. Events: Data Sync
        const unsubLoad = eventBus.on('PROJECT_LOADED', () => {
            manager.apply();
            manager.updateCullableMeshes();
            eventBus.emit('CAMERA_PROJECTION_CHANGED', { projection: manager.currentProjection });
            eventBus.emit('CAMERA_MODE_CHANGED', { mode: manager.currentCameraMode });
            eventBus.emit('SHADOWS_CHANGED', { enabled: manager.isShadowsEnabled });
            eventBus.emit('AO_CHANGED', { enabled: manager.isAOEnabled });
            eventBus.emit('LINES_CHANGED', { enabled: manager.isLinesEnabled });
        });

        const unsubUnload = eventBus.on('PROJECT_UNLOADED', () => {
            manager.clearCullableMeshes();
        });

        // 4. Cleanup
        return () => {
            unsubCycle();
            unsubSet();
            unsubShadows();
            unsubSetShadows();
            unsubAO();
            unsubSetAO();
            unsubAOIntensity();
            unsubLines();
            unsubSetLines();
            unsubLinesOpacity();
            unsubSky();
            unsubGround();
            unsubProjection();
            unsubSetCameraMode();
            unsubColor();
            _unsubProjChanged();
            unsubLoad();
            unsubUnload();
        };
    }
};
