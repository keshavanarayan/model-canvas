// OAuth popup callbacks are handled synchronously by /oauth-callback.js in index.html.
import * as THREE from 'three';
import { computeBoundsTree, disposeBoundsTree, acceleratedRaycast } from 'three-mesh-bvh';

// Install three-mesh-bvh accelerated raycasting globally into Three.js
(THREE.BufferGeometry.prototype as any).computeBoundsTree = computeBoundsTree;
(THREE.BufferGeometry.prototype as any).disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

// Core Engine & Managers
if (import.meta.env.DEV) {
    console.log('🚀 [RhinoCloudSync] System Entry Initialized. Bundle Loaded at:', new Date().toLocaleTimeString());
}
import { ViewerCore } from './core/ViewerCore';
import { AssetManager } from './core/AssetManager';
import { ProjectManager } from './core/ProjectManager';
import { eventBus } from './shared/EventBus';
import { initAnalytics } from './shared/Analytics';
import { PwaManager } from './core/PwaManager';
import { 
    hideLoading,
    updateLoadingManual,
    setLoadingStage
} from './shared/DOMUtils';

// Logic Managers
import { SheetsFeature } from './features/sheets';

// UI Features
import { features } from './features';
import { MapboxFeature } from './features/mapbox';
import { AuthFeature } from './features/auth';
import { GuideFeature } from './features/guide';
import { ProjectFeature } from './features/projects';
import { MeasurementFeature } from './features/measurement';
import { CommentFeature } from './features/comments';
// import { ChatFeature } from './features/chat';
import { ClippingFeature } from './features/clipping';
import { InteractionFeature } from './features/interaction';
import { ViewerUIFeature } from './features/viewer-ui';
import { LayerFeature } from './features/layers';
import { ViewModeFeature } from './features/viewmode';
import { LandingFeature } from './features/landing';
import { ToastFeature } from './features/toast';
import { MCPBridgeFeature } from './features/mcp-bridge';
import { ClashFeature } from './features/clash';
import { SunFeature } from './features/sun';
import { ViewportFeature } from './features/viewports';
import { ContextMenuFeature } from './features/context-menu';
import { Level3DFeature } from './features/levels';
import { RoomTagsFeature } from './features/rooms';
import { QTOFeature } from './features/qto';
import { AuditFeature } from './features/audit';
import { NotificationFeature } from './features/notifications';
import { CollaborateFeature } from './features/collaborate';

import './style.css';

/**
 * RhinoCloudSync Main Entry Point
 * Handles application bootstrapping and manager orchestration.
 */

// 0. Analytics & PWA Service Worker (before features)
initAnalytics();
PwaManager.init();

// 1. Initialize Core
const container = document.getElementById('viewer-container') as HTMLElement;
const core = new ViewerCore(container);
const assetManager = new AssetManager();
const projectManager = new ProjectManager(core, assetManager);

// Attach to window for diagnostics, automation and headless testing
if (typeof window !== 'undefined') {
    (window as any).THREE = THREE;
    (window as any).__viewerCore = core;
    (window as any).__projectManager = projectManager;
}

// 2. Initialize Logic Features

// 2.1 Register & Initialize Features
features.register(ViewerUIFeature);
features.register(MapboxFeature);
features.register(AuthFeature);
features.register(ProjectFeature);
features.register(MeasurementFeature);
features.register(CommentFeature);
// features.register(ChatFeature); // Disabled in favor of unified issue discussion
features.register(ClippingFeature);
features.register(InteractionFeature);
features.register(LayerFeature);
features.register(ViewModeFeature);
features.register(ToastFeature);
features.register(GuideFeature);
features.register(LandingFeature);
features.register(MCPBridgeFeature);
features.register(ClashFeature);
features.register(SunFeature);
features.register(ViewportFeature);
features.register(ContextMenuFeature);
features.register(Level3DFeature);
features.register(RoomTagsFeature);
features.register(SheetsFeature);
features.register(QTOFeature);
features.register(AuditFeature);
features.register(NotificationFeature);
features.register(CollaborateFeature);

features.initAll({
    world: core.world,
    components: core.components,
    container,
    projectManager,
    assetManager
});

// 3. Coordination & App States
eventBus.on('UI_NAVIGATE_HOME', () => {
    if (import.meta.env.DEV) {
        console.info('[Main] Returning home. Unloading project and clearing UI state.');
    }
    document.getElementById('model-alignment-overlay')?.classList.add('hidden');
    document.getElementById('fps-hint-pill')?.classList.add('hidden');
    document.getElementById('minimap-card')?.classList.add('hidden');
    document.getElementById('modal-clash-detect')?.classList.add('hidden');
    document.getElementById('clash-status-modal')?.classList.add('hidden');
    document.getElementById('modal-sun-controls')?.classList.add('hidden');
    document.getElementById('modal-shortcuts')?.classList.add('hidden');
    document.getElementById('modal-mcp-config')?.classList.add('hidden');
    document.getElementById('modal-changelog')?.classList.add('hidden');
    document.getElementById('modal-legal')?.classList.add('hidden');
    document.getElementById('style-dropup-menu')?.classList.add('hidden');
    document.getElementById('camera-dropup-menu')?.classList.add('hidden');
    document.getElementById('viewports-dropup-menu')?.classList.add('hidden');
    document.getElementById('export-dropup-menu')?.classList.add('hidden');
    document.getElementById('modal-ifc-export-overlay')?.classList.add('hidden');
    document.getElementById('app-context-menu')?.classList.add('hidden');
    document.getElementById('usage-guide')?.classList.add('hidden');
    document.getElementById('modal-guide-overlay')?.classList.add('hidden');
    projectManager.unloadAllModels();
    document.getElementById('modal-empty-state')?.classList.remove('hidden');
    document.body.classList.add('is-landing');
    document.getElementById('toolbar')?.classList.remove('visible');
    if (typeof window !== 'undefined' && window.history) {
        window.history.replaceState({}, document.title, window.location.pathname);
    }
});

eventBus.on('UI_ZOOM_EXTENTS', () => {
    if (document.body.classList.contains('is-sheets-mode')) return;
    projectManager.zoomExtents();
});

eventBus.on('PROJECT_LOADED', async (data: any) => {
    // Sync model units for accurate measurements
    eventBus.emit('PROJECT_UNITS_UPDATED', { units: data.units });
    
    setLoadingStage('render');
    updateLoadingManual('Ready!', 100);
    
    eventBus.emit('SHOW_TOAST', { message: `Project Loaded: ${data.project.name}`, type: 'success' });
    document.getElementById('modal-empty-state')?.classList.add('hidden');
    document.body.classList.remove('is-landing');

    // Dismiss loading overlay immediately so 3D model is visible without cloud comments delay
    hideLoading();

    // Ensure camera frames the model as soon as landing screen is dismissed
    requestAnimationFrame(() => {
        projectManager.zoomExtents(false, true);
    });
});

eventBus.on('COMMENTS_PARSED', () => {
    // Comments load in the background; ensure overlay is hidden if still present
    hideLoading();
});

eventBus.on('PROJECT_UNLOADED', () => {
    if (import.meta.env.DEV) {
        console.info('[Main] Project Unloaded.');
    }
    if (typeof window !== 'undefined' && window.history) {
        window.history.replaceState({}, document.title, window.location.pathname);
    }
});

// EventBus listeners for project events are now handled in ProjectFeature

// 5. Handle Window Resize and Orientation Change
const handleResize = () => {
    core.world.renderer?.resize();
    core.world.camera.updateAspect();
    core.labelRenderer.setSize(container.clientWidth, container.clientHeight);
};

window.addEventListener('resize', handleResize);

// Orientation change on mobile fires before dimensions settle — delay slightly
window.addEventListener('orientationchange', () => {
    setTimeout(handleResize, 150);
});

// 6. App Start
(async () => {
    try {
        if (import.meta.env.DEV) {
            console.info('[Main] Bootstrapping Application...');
        }
        eventBus.emit('SHOW_TOAST', { message: 'System Active: Tools Ready', type: 'success' });
        // Features are initialized automatically by the loop above

        // Warm up WebGL shaders in background idle time so the first loaded frame renders without stutter
        const scheduleShaderWarmup = (window as any).requestIdleCallback || ((cb: () => void) => setTimeout(cb, 600));
        scheduleShaderWarmup(() => {
            try {
                const threeRenderer = core.world.renderer?.three as THREE.WebGLRenderer | undefined;
                if (threeRenderer && core.world.camera?.three) {
                    const dummyScene = new THREE.Scene();
                    const dummyGeo = new THREE.BoxGeometry(0.1, 0.1, 0.1);
                    const dummyMat = new THREE.MeshStandardMaterial({
                        color: 0xcccccc,
                        roughness: 0.5,
                        metalness: 0.1,
                        side: THREE.DoubleSide
                    });
                    const dummyMesh = new THREE.Mesh(dummyGeo, dummyMat);
                    dummyMesh.castShadow = true;
                    dummyMesh.receiveShadow = true;
                    dummyScene.add(dummyMesh);

                    const light = new THREE.DirectionalLight(0xffffff, 1.0);
                    light.castShadow = true;
                    dummyScene.add(light);

                    threeRenderer.compile(dummyScene, core.world.camera.three);

                    dummyGeo.dispose();
                    dummyMat.dispose();
                }
            } catch { }
        });
    } catch (e) {
        console.error('[Main] Initialization failed:', e);
    } finally {
        hideLoading();
        // Dismiss instant boot preloader
        const preloader = document.getElementById('app-preloader');
        if (preloader) {
            preloader.classList.add('fade-out');
            setTimeout(() => preloader.remove(), 400);
        }
    }
})();
