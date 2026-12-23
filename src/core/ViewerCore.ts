import * as THREE from 'three';
import * as OBC from '@thatopen/components';
import * as OBF from "@thatopen/components-front";
import { CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { eventBus } from '../shared/EventBus';

/**
 * Higher-level wrapper around ThatOpenComponents to provide a cleaner API
 * and centralize world/renderer configuration.
 */
export class ViewerCore {
    public components: OBC.Components;
    // Removed generics from World as per build error TS2315: Type 'World' is not generic.
    public world: any; 
    public labelRenderer: CSS2DRenderer;

    constructor(container: HTMLElement) {
        // Initialization
        THREE.Object3D.DEFAULT_UP.set(0, 0, 1);
        
        this.components = new OBC.Components();
        const worlds = this.components.get(OBC.Worlds);
        this.world = worlds.create<OBC.SimpleScene, OBC.OrthoPerspectiveCamera, OBF.PostproductionRenderer>();

        this.world.scene = new OBC.SimpleScene(this.components);
        this.world.renderer = new OBF.PostproductionRenderer(this.components, container);
        this.world.camera = new OBC.OrthoPerspectiveCamera(this.components);

        this.components.init();

        const defaultPixelRatio = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 1.5) : 1;
        this.world.renderer.three.localClippingEnabled = true;
        this.world.renderer.three.setPixelRatio(defaultPixelRatio);
        this.world.renderer.three.shadowMap.enabled = true;
        this.world.renderer.three.shadowMap.type = THREE.PCFShadowMap;

        // Architectural Ground-Truth Ambient Occlusion (GTAO) calibration
        // Matches BimGo contact shadows: 0.75m physical radius, deep corner and skirting occlusions
        const pp = this.world.renderer.postproduction as any;
        if (pp) {
            pp.defaultAoParameters = {
                radius: 0.75,
                distanceExponent: 1.5,
                thickness: 2.0,
                scale: 2.0,
                samples: 16,
                distanceFallOff: 1.0,
                screenSpaceRadius: false
            };
            try {
                if (pp._aoPass && typeof pp._aoPass.updateGtaoMaterial === 'function') {
                    pp._aoPass.updateGtaoMaterial(pp.defaultAoParameters);
                }
            } catch {
                // AO pass is optional and may not be initialized at constructor time
            }
        }

        this.world.scene.setup();
        this.world.camera.three.up.set(0, 0, 1);
        this.world.camera.three.near = 0.1;
        this.world.camera.three.far = 10000;
        this.world.camera.three.updateProjectionMatrix();
        this.world.camera.controls.setLookAt(50, -50, 50, 0, 0, 0);
        if (this.world.camera.controls) {
            this.world.camera.controls.smoothTime = 0.15;
            this.world.camera.controls.draggingSmoothTime = 0; // Immediate 1:1 mouse tracking without lag
        }

        // CSS2D Labels
        this.labelRenderer = new CSS2DRenderer();
        this.labelRenderer.setSize(container.clientWidth, container.clientHeight);
        this.labelRenderer.domElement.className = 'css2d-label-canvas';
        container.appendChild(this.labelRenderer.domElement);

        const applyLabelRect = (rect?: { left: number; top: number; width: number; height: number }) => {
            const left = rect ? rect.left : 0;
            const top = rect ? rect.top : 0;
            const width = rect ? rect.width : container.clientWidth;
            const height = rect ? rect.height : container.clientHeight;
            const style = this.labelRenderer.domElement.style;
            style.position = 'absolute';
            style.left = `${left}px`;
            style.top = `${top}px`;
            style.width = `${width}px`;
            style.height = `${height}px`;
            this.labelRenderer.setSize(width, height);
        };

        // Align label renderer with perspective viewport in multi-viewport layouts
        const unsubLayout = eventBus.on('VIEWPORT_LAYOUT_CHANGED', (data: { layout: number; activeView?: string; perspectiveRect?: any }) => {
            applyLabelRect(data?.perspectiveRect);
        });
        const resetLabelRenderer = () => applyLabelRect();
        const unsubHome = eventBus.on('UI_NAVIGATE_HOME', resetLabelRenderer);
        const unsubUnload = eventBus.on('PROJECT_UNLOADED', resetLabelRenderer);
        this.cleanupFns.push(unsubLayout, unsubHome, unsubUnload);

        // Performance Optimization: Dynamic Resolution & Shadow Map Throttling
        const threeRenderer = this.world.renderer.three;
        const cameraControls = this.world.camera.controls;
        let isCameraActive = false;

        if (cameraControls && cameraControls.addEventListener) {
            const onInteractionStart = () => {
                isCameraActive = true;
                // Dynamic Resolution: scale to 1.0 during active drag for buttery 60 FPS orbit
                if (defaultPixelRatio > 1.0 && threeRenderer.getPixelRatio() !== 1.0) {
                    threeRenderer.setPixelRatio(1.0);
                }
                if (threeRenderer.shadowMap) {
                    threeRenderer.shadowMap.autoUpdate = false;
                }
            };

            const onInteractionEnd = () => {
                isCameraActive = false;
                // Restore crisp high-DPI resolution and re-enable shadow updates on rest
                if (threeRenderer.getPixelRatio() !== defaultPixelRatio) {
                    threeRenderer.setPixelRatio(defaultPixelRatio);
                }
                if (threeRenderer.shadowMap) {
                    threeRenderer.shadowMap.autoUpdate = true;
                    threeRenderer.shadowMap.needsUpdate = true;
                }
            };

            cameraControls.addEventListener('controlstart', onInteractionStart);
            cameraControls.addEventListener('wake', onInteractionStart);
            cameraControls.addEventListener('sleep', onInteractionEnd);
            cameraControls.addEventListener('rest', onInteractionEnd);
            this.cleanupFns.push(() => {
                cameraControls.removeEventListener?.('controlstart', onInteractionStart);
                cameraControls.removeEventListener?.('wake', onInteractionStart);
                cameraControls.removeEventListener?.('sleep', onInteractionEnd);
                cameraControls.removeEventListener?.('rest', onInteractionEnd);
            });
        }

        const syncPostproductionCameras = (pp: any, activeCam: THREE.Camera) => {
            if (pp._basePass && pp._basePass.camera !== activeCam) pp._basePass.camera = activeCam;
            if (pp._aoPass && pp._aoPass.camera !== activeCam) pp._aoPass.camera = activeCam;
            if (pp._simpleOutlinePass && pp._simpleOutlinePass.camera !== activeCam) pp._simpleOutlinePass.camera = activeCam;
            if (pp._edgeDetectionPass && pp._edgeDetectionPass.camera !== activeCam) pp._edgeDetectionPass.camera = activeCam;
            if (pp._glossPass && pp._glossPass.renderCamera !== activeCam) pp._glossPass.renderCamera = activeCam;
        };

        this.world.renderer.onBeforeUpdate.add(() => {
            if (!isCameraActive) return;
            const pp = this.world.renderer.postproduction as any;
            const activeCam = this.world.camera?.three;
            if (pp && activeCam) {
                syncPostproductionCameras(pp, activeCam);
            }
        });

        this.world.renderer.onAfterUpdate.add(() => {
            this.labelRenderer.render(this.world.scene.three, this.world.camera.three);
        });
    }

    private cleanupFns: Array<() => void> = [];

    public dispose(): void {
        for (const fn of this.cleanupFns) {
            fn();
        }
        this.cleanupFns = [];
    }

    public get clipper(): OBC.Clipper {
        return this.components.get(OBC.Clipper);
    }

    public get fragments(): OBC.FragmentsManager {
        return this.components.get(OBC.FragmentsManager);
    }

    public get clipStyler(): OBF.ClipStyler {
        return this.components.get(OBF.ClipStyler);
    }
}

