import * as THREE from 'three';
import { eventBus } from '../../shared/EventBus';
import overlayHtml from './viewports-overlay.html?raw';
import './viewports.css';

export type ViewportLayout = 1 | 2 | 4;
export type ViewportName = 'perspective' | 'top' | 'front' | 'right' | 'bottom' | 'back' | 'left' | 'parallel';
export type StandardViewChoice = 'top' | 'bottom' | 'front' | 'back' | 'right' | 'left' | 'perspective' | 'parallel';

/**
 * ViewportManager
 * Manages multiple viewport layouts (Single, 2 Split, 4 Quad).
 * Renders standard AEC projections (Top, Bottom, Front, Back, Right, Left)
 * as well as Perspective and Parallel 3D projections.
 * Supports dynamic view switching from each viewport header pill.
 */
export class ViewportManager {
    private static instance: ViewportManager | null = null;

    public static getInstance(): ViewportManager | null {
        return ViewportManager.instance;
    }

    private world: any;
    private container: HTMLElement;
    private overlayElement: HTMLElement | null = null;

    public currentLayout: ViewportLayout = 1;
    public activeView: ViewportName = 'perspective';
    private previousMultiLayout: ViewportLayout = 4;
    private maximizedView: ViewportName | null = null;

    // Dedicated Orthographic Cameras for all 6 cardinal AEC views
    public cameraTop: THREE.OrthographicCamera;
    public cameraBottom: THREE.OrthographicCamera;
    public cameraFront: THREE.OrthographicCamera;
    public cameraBack: THREE.OrthographicCamera;
    public cameraRight: THREE.OrthographicCamera;
    public cameraLeft: THREE.OrthographicCamera;

    // View choices mapped to each pane slot
    public paneViews: Record<string, StandardViewChoice> = {
        top: 'top',
        perspective: 'perspective',
        front: 'front',
        right: 'right'
    };

    // Viewport Resizing & Split Ratios
    public splitX = 0.5;
    public splitY = 0.5;
    private isDraggingSplitter: 'x' | 'y' | 'both' | null = null;

    private modelCenter = new THREE.Vector3(0, 0, 0);
    private baseFrustumSize = 60;

    // Interaction State for Orthographic Viewports
    private isPanningOrtho = false;
    private panStartX = 0;
    private panStartY = 0;
    private panCamStartPos = new THREE.Vector3();
    private activeOrthoCamera: THREE.OrthographicCamera | null = null;

    constructor(world: any, container: HTMLElement) {
        this.world = world;
        this.container = container;

        const aspect = 1;
        const halfSize = this.baseFrustumSize / 2;

        // Top View (Plan View: Looking down -Z, +Y is Up)
        this.cameraTop = new THREE.OrthographicCamera(
            -halfSize * aspect, halfSize * aspect, halfSize, -halfSize, 0.1, 50000
        );
        this.cameraTop.up.set(0, 1, 0);
        this.cameraTop.position.set(0, 0, 500);
        this.cameraTop.lookAt(0, 0, 0);

        // Bottom View (Under View: Looking up +Z, -Y is Up)
        this.cameraBottom = new THREE.OrthographicCamera(
            -halfSize * aspect, halfSize * aspect, halfSize, -halfSize, 0.1, 50000
        );
        this.cameraBottom.up.set(0, -1, 0);
        this.cameraBottom.position.set(0, 0, -500);
        this.cameraBottom.lookAt(0, 0, 0);

        // Front View (Front Elevation: Looking along +Y, +Z is Up)
        this.cameraFront = new THREE.OrthographicCamera(
            -halfSize * aspect, halfSize * aspect, halfSize, -halfSize, 0.1, 50000
        );
        this.cameraFront.up.set(0, 0, 1);
        this.cameraFront.position.set(0, -500, 0);
        this.cameraFront.lookAt(0, 0, 0);

        // Back View (Rear Elevation: Looking along -Y, +Z is Up)
        this.cameraBack = new THREE.OrthographicCamera(
            -halfSize * aspect, halfSize * aspect, halfSize, -halfSize, 0.1, 50000
        );
        this.cameraBack.up.set(0, 0, 1);
        this.cameraBack.position.set(0, 500, 0);
        this.cameraBack.lookAt(0, 0, 0);

        // Right View (Right Elevation: Looking along -X, +Z is Up)
        this.cameraRight = new THREE.OrthographicCamera(
            -halfSize * aspect, halfSize * aspect, halfSize, -halfSize, 0.1, 50000
        );
        this.cameraRight.up.set(0, 0, 1);
        this.cameraRight.position.set(500, 0, 0);
        this.cameraRight.lookAt(0, 0, 0);

        // Left View (Left Elevation: Looking along +X, +Z is Up)
        this.cameraLeft = new THREE.OrthographicCamera(
            -halfSize * aspect, halfSize * aspect, halfSize, -halfSize, 0.1, 50000
        );
        this.cameraLeft.up.set(0, 0, 1);
        this.cameraLeft.position.set(-500, 0, 0);
        this.cameraLeft.lookAt(0, 0, 0);

        this.mountOverlay();
        this.setupRenderHooks();
        this.setupEventListeners();
        this.setupOrthoInteractions();
        ViewportManager.instance = this;
    }

    private mountOverlay(): void {
        const existing = document.getElementById('viewport-grid-overlay');
        if (existing) {
            this.overlayElement = existing;
            this.ensureSplittersExist(existing);
            this.updateSplitStyles();
            this.setupSplitterInteractions();
            return;
        }

        const wrap = document.createElement('div');
        wrap.innerHTML = overlayHtml;
        this.overlayElement = wrap.firstElementChild as HTMLElement;
        this.container.appendChild(this.overlayElement);
        this.ensureSplittersExist(this.overlayElement);
        this.updateSplitStyles();
        this.setupSplitterInteractions();
    }

    private ensureSplittersExist(overlay: HTMLElement): void {
        if (!overlay.querySelector('#viewport-splitter-v')) {
            const v = document.createElement('div');
            v.className = 'viewport-splitter-v';
            v.id = 'viewport-splitter-v';
            v.title = 'Drag to resize horizontally (Double click to reset)';
            overlay.appendChild(v);
        }
        if (!overlay.querySelector('#viewport-splitter-h')) {
            const h = document.createElement('div');
            h.className = 'viewport-splitter-h';
            h.id = 'viewport-splitter-h';
            h.title = 'Drag to resize vertically (Double click to reset)';
            overlay.appendChild(h);
        }
        if (!overlay.querySelector('#viewport-splitter-intersection')) {
            const inter = document.createElement('div');
            inter.className = 'viewport-splitter-intersection';
            inter.id = 'viewport-splitter-intersection';
            inter.title = 'Drag to resize both axes (Double click to reset)';
            overlay.appendChild(inter);
        }
    }

    public is3DView(choice: StandardViewChoice | string): boolean {
        return choice === 'perspective' || choice === 'parallel';
    }

    public getViewDisplayLabel(choice: StandardViewChoice): string {
        switch (choice) {
            case 'top': return 'Top';
            case 'bottom': return 'Bottom';
            case 'front': return 'Front';
            case 'back': return 'Back';
            case 'right': return 'Right';
            case 'left': return 'Left';
            case 'perspective': return 'Perspective';
            case 'parallel': return 'Parallel';
            default: return choice;
        }
    }

    public getOrthoCameraForChoice(choice: StandardViewChoice | ViewportName): THREE.OrthographicCamera | null {
        switch (choice) {
            case 'top': return this.cameraTop;
            case 'bottom': return this.cameraBottom;
            case 'front': return this.cameraFront;
            case 'back': return this.cameraBack;
            case 'right': return this.cameraRight;
            case 'left': return this.cameraLeft;
            default: return null;
        }
    }

    public getOrthoCameraForView(view: ViewportName | StandardViewChoice): THREE.OrthographicCamera | null {
        return this.getOrthoCameraForChoice(view);
    }

    public getCameraForView(view: ViewportName | StandardViewChoice): THREE.Camera {
        if (this.is3DView(view)) {
            return this.world.camera?.three;
        }
        return this.getOrthoCameraForChoice(view) || this.world.camera?.three;
    }

    public async setPaneView(paneId: string, choice: StandardViewChoice): Promise<void> {
        this.paneViews[paneId] = choice;

        const paneEl = this.overlayElement?.querySelector(`#viewport-pane-${paneId}`);
        if (paneEl) {
            paneEl.setAttribute('data-view', choice);
            const titleEl = paneEl.querySelector('.viewport-title');
            if (titleEl) {
                titleEl.textContent = this.getViewDisplayLabel(choice);
            }
            paneEl.querySelectorAll('.viewport-menu-item').forEach((item) => {
                const btn = item as HTMLElement;
                btn.classList.toggle('active', btn.dataset.choice === choice);
            });
        }

        if (choice === 'perspective') {
            if (this.world.camera?.projection?.set) {
                await this.world.camera.projection.set('Perspective');
            }
            eventBus.emit('CAMERA_SET_MODE', 'Persp');
            eventBus.emit('CAMERA_MODE_CHANGED', { mode: 'Persp' });
        } else if (choice === 'parallel') {
            if (this.world.camera?.projection?.set) {
                await this.world.camera.projection.set('Orthographic');
            }
            eventBus.emit('CAMERA_SET_MODE', 'Ortho');
            eventBus.emit('CAMERA_MODE_CHANGED', { mode: 'Ortho' });
        }

        if (this.currentLayout === 1) {
            if (this.is3DView(choice)) {
                this.maximizedView = null;
            } else {
                this.maximizedView = choice;
            }
        }

        this.setActiveView(choice as ViewportName, true);

        if (this.world.renderer) {
            this.world.renderer.needsUpdate = true;
            if (typeof this.world.renderer.update === 'function') {
                this.world.renderer.update();
            }
        }
    }

    private setupRenderHooks(): void {
        if (!this.world.renderer) return;

        // 1. Before Update: Clip the main 3D camera render to its pane or quadrant
        this.world.renderer.onBeforeUpdate.add(() => {
            if (this.currentLayout === 1) {
                if (this.maximizedView && this.getOrthoCameraForChoice(this.maximizedView)) {
                    // Main 3D canvas is covered by maximized ortho render in onAfterUpdate
                    return;
                }
                const renderer = this.world.renderer.three as THREE.WebGLRenderer;
                renderer.setScissorTest(false);
                return;
            }

            const renderer = this.world.renderer.three as THREE.WebGLRenderer;
            const w = this.container.clientWidth;
            const h = this.container.clientHeight;
            const wLeft = Math.floor(w * this.splitX);
            const wRight = w - wLeft;
            const hTop = Math.floor(h * this.splitY);
            const hBottom = h - hTop;

            renderer.setScissorTest(true);

            if (this.currentLayout === 2) {
                const isLeft3D = this.is3DView(this.paneViews['top']);

                if (isLeft3D) {
                    renderer.setViewport(0, 0, wLeft, h);
                    renderer.setScissor(0, 0, wLeft, h);
                    if (this.world.camera?.three) {
                        this.world.camera.three.aspect = wLeft / Math.max(1, h);
                        this.world.camera.three.updateProjectionMatrix();
                    }
                } else {
                    renderer.setViewport(wLeft, 0, wRight, h);
                    renderer.setScissor(wLeft, 0, wRight, h);
                    if (this.world.camera?.three) {
                        this.world.camera.three.aspect = wRight / Math.max(1, h);
                        this.world.camera.three.updateProjectionMatrix();
                    }
                }
            } else if (this.currentLayout === 4) {
                let rect3D = { x: wLeft, y: hBottom, w: wRight, h: hTop }; // default top-right
                if (this.is3DView(this.paneViews['top'])) {
                    rect3D = { x: 0, y: hBottom, w: wLeft, h: hTop };
                } else if (this.is3DView(this.paneViews['front'])) {
                    rect3D = { x: 0, y: 0, w: wLeft, h: hBottom };
                } else if (this.is3DView(this.paneViews['right'])) {
                    rect3D = { x: wLeft, y: 0, w: wRight, h: hBottom };
                }

                renderer.setViewport(rect3D.x, rect3D.y, rect3D.w, rect3D.h);
                renderer.setScissor(rect3D.x, rect3D.y, rect3D.w, rect3D.h);
                if (this.world.camera?.three) {
                    this.world.camera.three.aspect = rect3D.w / Math.max(1, rect3D.h);
                    this.world.camera.three.updateProjectionMatrix();
                }
            }
        });

        // 2. After Update: Render the Orthographic viewports
        this.world.renderer.onAfterUpdate.add(() => {
            const renderer = this.world.renderer.three as THREE.WebGLRenderer;
            const scene = this.world.scene.three as THREE.Scene;
            const w = this.container.clientWidth;
            const h = this.container.clientHeight;
            const wLeft = Math.floor(w * this.splitX);
            const wRight = w - wLeft;
            const hTop = Math.floor(h * this.splitY);
            const hBottom = h - hTop;

            if (this.currentLayout === 1) {
                if (this.maximizedView && !this.is3DView(this.maximizedView)) {
                    const orthoCam = this.getOrthoCameraForChoice(this.maximizedView);
                    if (orthoCam) {
                        renderer.setScissorTest(false);
                        renderer.setViewport(0, 0, w, h);
                        this.updateOrthoAspect(orthoCam, w, h);
                        renderer.clear();
                        renderer.render(scene, orthoCam);
                    }
                }
                return;
            }

            renderer.setScissorTest(true);

            if (this.currentLayout === 2) {
                const viewLeft = this.paneViews['top'];
                if (!this.is3DView(viewLeft)) {
                    const cam = this.getOrthoCameraForChoice(viewLeft);
                    if (cam) {
                        this.updateOrthoAspect(cam, wLeft, h);
                        renderer.setViewport(0, 0, wLeft, h);
                        renderer.setScissor(0, 0, wLeft, h);
                        renderer.render(scene, cam);
                    }
                }

                const viewRight = this.paneViews['perspective'];
                if (!this.is3DView(viewRight)) {
                    const cam = this.getOrthoCameraForChoice(viewRight);
                    if (cam) {
                        this.updateOrthoAspect(cam, wRight, h);
                        renderer.setViewport(wLeft, 0, wRight, h);
                        renderer.setScissor(wLeft, 0, wRight, h);
                        renderer.render(scene, cam);
                    }
                }
            } else if (this.currentLayout === 4) {
                // Quadrant 0: Top-Left
                const vTL = this.paneViews['top'];
                if (!this.is3DView(vTL)) {
                    const cam = this.getOrthoCameraForChoice(vTL);
                    if (cam) {
                        this.updateOrthoAspect(cam, wLeft, hTop);
                        renderer.setViewport(0, hBottom, wLeft, hTop);
                        renderer.setScissor(0, hBottom, wLeft, hTop);
                        renderer.render(scene, cam);
                    }
                }

                // Quadrant 1: Top-Right
                const vTR = this.paneViews['perspective'];
                if (!this.is3DView(vTR)) {
                    const cam = this.getOrthoCameraForChoice(vTR);
                    if (cam) {
                        this.updateOrthoAspect(cam, wRight, hTop);
                        renderer.setViewport(wLeft, hBottom, wRight, hTop);
                        renderer.setScissor(wLeft, hBottom, wRight, hTop);
                        renderer.render(scene, cam);
                    }
                }

                // Quadrant 2: Bottom-Left
                const vBL = this.paneViews['front'];
                if (!this.is3DView(vBL)) {
                    const cam = this.getOrthoCameraForChoice(vBL);
                    if (cam) {
                        this.updateOrthoAspect(cam, wLeft, hBottom);
                        renderer.setViewport(0, 0, wLeft, hBottom);
                        renderer.setScissor(0, 0, wLeft, hBottom);
                        renderer.render(scene, cam);
                    }
                }

                // Quadrant 3: Bottom-Right
                const vBR = this.paneViews['right'];
                if (!this.is3DView(vBR)) {
                    const cam = this.getOrthoCameraForChoice(vBR);
                    if (cam) {
                        this.updateOrthoAspect(cam, wRight, hBottom);
                        renderer.setViewport(wLeft, 0, wRight, hBottom);
                        renderer.setScissor(wLeft, 0, wRight, hBottom);
                        renderer.render(scene, cam);
                    }
                }
            }

            // Reset scissor and viewport to default full canvas
            renderer.setScissorTest(false);
            renderer.setViewport(0, 0, w, h);
        });
    }

    public getViewportRect(viewName: ViewportName = this.activeView): { left: number; top: number; width: number; height: number } {
        const w = this.container.clientWidth;
        const h = this.container.clientHeight;
        const wLeft = Math.floor(w * this.splitX);
        const wRight = w - wLeft;
        const hTop = Math.floor(h * this.splitY);
        const hBottom = h - hTop;

        if (this.currentLayout === 1) {
            return { left: 0, top: 0, width: w, height: h };
        }

        if (this.currentLayout === 2) {
            if (viewName === 'top' || viewName === this.paneViews['top']) {
                return { left: 0, top: 0, width: wLeft, height: h };
            }
            return { left: wLeft, top: 0, width: wRight, height: h };
        }

        // Layout 4
        switch (viewName) {
            case 'top':
            case this.paneViews['top'] as any:
                return { left: 0, top: 0, width: wLeft, height: hTop };
            case 'perspective':
            case this.paneViews['perspective'] as any:
                return { left: wLeft, top: 0, width: wRight, height: hTop };
            case 'front':
            case this.paneViews['front'] as any:
                return { left: 0, top: hTop, width: wLeft, height: hBottom };
            case 'right':
            case this.paneViews['right'] as any:
            default:
                return { left: wLeft, top: hTop, width: wRight, height: hBottom };
        }
    }

    public resolvePointerTarget(event: { clientX: number; clientY: number }): {
        view: ViewportName | StandardViewChoice;
        paneKey: string;
        camera: THREE.Camera;
        rect: { left: number; top: number; width: number; height: number };
        ndc: THREE.Vector2;
    } {
        const containerRect = this.container.getBoundingClientRect();
        const cW = Math.max(1, containerRect.width);
        const cH = Math.max(1, containerRect.height);
        const relX = event.clientX - containerRect.left;
        const relY = event.clientY - containerRect.top;

        if (this.currentLayout === 1) {
            const view = (this.maximizedView || this.activeView) as ViewportName;
            const camera = this.getCameraForView(view);
            const ndc = new THREE.Vector2(
                (relX / cW) * 2 - 1,
                -(relY / cH) * 2 + 1
            );
            return {
                view,
                paneKey: 'top',
                camera,
                rect: { left: containerRect.left, top: containerRect.top, width: cW, height: cH },
                ndc
            };
        }

        const paneKey = this.getViewUnderPointer(relX, relY, cW, cH);
        const viewChoice = this.paneViews[paneKey] || paneKey;
        const camera = this.getCameraForView(viewChoice);
        const localRect = this.getViewportRect(paneKey as ViewportName);

        const screenRect = {
            left: containerRect.left + localRect.left,
            top: containerRect.top + localRect.top,
            width: Math.max(1, localRect.width),
            height: Math.max(1, localRect.height)
        };

        const px = event.clientX - screenRect.left;
        const py = event.clientY - screenRect.top;

        const ndc = new THREE.Vector2(
            (px / screenRect.width) * 2 - 1,
            -(py / screenRect.height) * 2 + 1
        );

        return {
            view: viewChoice,
            paneKey,
            camera,
            rect: screenRect,
            ndc
        };
    }

    private updateOrthoAspect(cam: THREE.OrthographicCamera, width: number, height: number): void {
        const aspect = width / Math.max(1, height);
        const half = this.baseFrustumSize / 2;
        if (aspect >= 1) {
            cam.left = -half * aspect;
            cam.right = half * aspect;
            cam.top = half;
            cam.bottom = -half;
        } else {
            cam.left = -half;
            cam.right = half;
            cam.top = half / aspect;
            cam.bottom = -half / aspect;
        }
        cam.updateProjectionMatrix();
    }

    public setLayout(layout: ViewportLayout): void {
        // Multi-viewport layouts are disabled on mobile phones (< 768px), retained on tablets (>= 768px)
        if (typeof window !== 'undefined' && window.innerWidth < 768 && layout > 1) {
            console.info('[ViewportManager] Multi-viewport layout is disabled on mobile devices. Retaining single viewport.');
            layout = 1;
        }
        this.currentLayout = layout;
        if (layout > 1) {
            this.previousMultiLayout = layout;
            this.maximizedView = null;
            if (this.overlayElement) {
                this.overlayElement.classList.remove('is-maximized');
                this.overlayElement.querySelectorAll('.viewport-pane').forEach((p) => {
                    p.classList.remove('maximized');
                    p.querySelector('.icon-maximize')?.classList.remove('hidden');
                    p.querySelector('.icon-restore')?.classList.add('hidden');
                    const maxBtn = p.querySelector('.btn-viewport-maximize') as HTMLElement;
                    if (maxBtn) maxBtn.title = 'Maximize Viewport';
                });
            }
        }

        if (this.overlayElement) {
            const hasMax = this.overlayElement.classList.contains('is-maximized');
            this.overlayElement.className = `viewport-grid-overlay layout-${layout}${hasMax ? ' is-maximized' : ''}`;
            this.updateSplitStyles();
        }

        if (layout === 1 && this.world.camera?.three) {
            const w = this.container.clientWidth;
            const h = this.container.clientHeight;
            this.world.camera.three.aspect = w / Math.max(1, h);
            this.world.camera.three.updateProjectionMatrix();

            const renderer = this.world.renderer.three as THREE.WebGLRenderer;
            renderer.setScissorTest(false);
            renderer.setViewport(0, 0, w, h);
        }

        this.updateActivePaneHighlight();
        this.setActiveView(this.activeView, true);
        const perspectiveRect = this.getViewportRect('perspective');
        eventBus.emit('VIEWPORT_LAYOUT_CHANGED', {
            layout,
            activeView: this.activeView,
            perspectiveRect,
            rect: perspectiveRect
        });
    }

    public setSplit(x: number, y: number): void {
        this.splitX = Math.max(0.15, Math.min(0.85, x));
        this.splitY = Math.max(0.15, Math.min(0.85, y));
        this.updateSplitStyles();

        if (this.world.renderer) {
            if (this.world.renderer.postproduction) {
                this.world.renderer.postproduction.needsUpdate = true;
            }
            this.world.renderer.needsUpdate = true;
            if (typeof this.world.renderer.update === 'function') {
                this.world.renderer.update();
            }
        }

        const perspectiveRect = this.getViewportRect('perspective');
        eventBus.emit('VIEWPORT_LAYOUT_CHANGED', {
            layout: this.currentLayout,
            activeView: this.activeView,
            perspectiveRect,
            rect: perspectiveRect
        });
    }

    public setActiveView(view: ViewportName, forceEmit: boolean = false): void {
        const changed = this.activeView !== view;
        this.activeView = view;
        this.updateActivePaneHighlight();

        if (changed || forceEmit) {
            const rect = this.getViewportRect(view);
            const camera = this.getCameraForView(view);
            eventBus.emit('VIEWPORT_ACTIVE_CHANGED', {
                activeView: view,
                camera,
                rect,
                layout: this.currentLayout
            });
        }
    }

    public orientOrthoCamera(view: ViewportName, dir: THREE.Vector3): void {
        const cam = this.getOrthoCameraForView(view);
        if (!cam) return;

        const dist = this.baseFrustumSize * 2.5;
        const safeDir = dir.clone().normalize();
        const newPos = this.modelCenter.clone().add(safeDir.multiplyScalar(dist));
        cam.position.copy(newPos);

        if (Math.abs(safeDir.x) < 1e-3 && Math.abs(safeDir.y) < 1e-3) {
            cam.up.set(0, safeDir.z > 0 ? 1 : -1, 0);
        } else {
            cam.up.set(0, 0, 1);
        }

        cam.lookAt(this.modelCenter);
        cam.updateProjectionMatrix();

        if (this.world.renderer) {
            this.world.renderer.needsUpdate = true;
        }

        let label = view.toUpperCase();
        if (safeDir.z > 0.85) label = 'Top';
        else if (safeDir.z < -0.85) label = 'Bottom';
        else if (safeDir.y < -0.85) label = 'Front';
        else if (safeDir.y > 0.85) label = 'Back';
        else if (safeDir.x > 0.85) label = 'Right';
        else if (safeDir.x < -0.85) label = 'Left';
        else label = 'Isometric';

        const titleEl = document.querySelector(`#viewport-pane-${view} .viewport-title`);
        if (titleEl && !this.is3DView(view)) {
            titleEl.textContent = label;
        }

        const rect = this.getViewportRect(view);
        eventBus.emit('VIEWPORT_ACTIVE_CHANGED', {
            activeView: view,
            camera: cam,
            rect,
            layout: this.currentLayout
        });
    }

    public updateSplitStyles(): void {
        if (!this.overlayElement) return;
        this.overlayElement.style.setProperty('--viewport-split-x', `${(this.splitX * 100).toFixed(2)}%`);
        this.overlayElement.style.setProperty('--viewport-split-y', `${(this.splitY * 100).toFixed(2)}%`);
    }

    public resetSplit(): void {
        this.setSplit(0.5, 0.5);
    }

    public get isMaximized(): boolean {
        return this.maximizedView !== null;
    }

    public toggleMaximize(view: ViewportName | string): void {
        const paneKey = view in this.paneViews ? view : 'top';
        const targetView = this.paneViews[paneKey] || (view as StandardViewChoice);

        if (this.currentLayout > 1 || !this.maximizedView) {
            this.previousMultiLayout = this.currentLayout > 1 ? this.currentLayout : 4;
            this.maximizedView = targetView as ViewportName;
            this.activeView = targetView as ViewportName;
            this.setLayout(1);
            if (this.overlayElement) {
                this.overlayElement.classList.add('is-maximized');
                const targetPane = this.overlayElement.querySelector(`#viewport-pane-${paneKey}`);
                if (targetPane) {
                    targetPane.classList.add('maximized');
                    targetPane.querySelector('.icon-maximize')?.classList.add('hidden');
                    targetPane.querySelector('.icon-restore')?.classList.remove('hidden');
                    const maxBtn = targetPane.querySelector('.btn-viewport-maximize') as HTMLElement;
                    if (maxBtn) maxBtn.title = 'Restore Viewport';
                }
            }
        } else {
            const targetLayout = this.previousMultiLayout || 4;
            this.maximizedView = null;
            if (this.overlayElement) {
                this.overlayElement.classList.remove('is-maximized');
                this.overlayElement.querySelectorAll('.viewport-pane').forEach((p) => {
                    p.classList.remove('maximized');
                    p.querySelector('.icon-maximize')?.classList.remove('hidden');
                    p.querySelector('.icon-restore')?.classList.add('hidden');
                    const maxBtn = p.querySelector('.btn-viewport-maximize') as HTMLElement;
                    if (maxBtn) maxBtn.title = 'Maximize Viewport';
                });
            }
            this.setLayout(targetLayout);
        }
    }

    public updateModelBounds(model: THREE.Object3D): void {
        if (!model) return;
        const box = new THREE.Box3().setFromObject(model);
        if (box.isEmpty() || !Number.isFinite(box.min.x)) return;

        box.getCenter(this.modelCenter);
        const size = box.getSize(new THREE.Vector3());
        const maxDim = Math.max(size.x, size.y, size.z, 10);
        this.baseFrustumSize = maxDim * 1.3;
        const dist = maxDim * 2.5;

        const cx = this.modelCenter.x;
        const cy = this.modelCenter.y;
        const cz = this.modelCenter.z;

        // Position Top Camera (looking down -Z)
        this.cameraTop.position.set(cx, cy, cz + dist);
        this.cameraTop.lookAt(this.modelCenter);
        this.cameraTop.zoom = 1;

        // Position Bottom Camera (looking up +Z)
        this.cameraBottom.position.set(cx, cy, cz - dist);
        this.cameraBottom.lookAt(this.modelCenter);
        this.cameraBottom.zoom = 1;

        // Position Front Camera (looking along +Y)
        this.cameraFront.position.set(cx, cy - dist, cz);
        this.cameraFront.lookAt(this.modelCenter);
        this.cameraFront.zoom = 1;

        // Position Back Camera (looking along -Y)
        this.cameraBack.position.set(cx, cy + dist, cz);
        this.cameraBack.lookAt(this.modelCenter);
        this.cameraBack.zoom = 1;

        // Position Right Camera (looking along -X)
        this.cameraRight.position.set(cx + dist, cy, cz);
        this.cameraRight.lookAt(this.modelCenter);
        this.cameraRight.zoom = 1;

        // Position Left Camera (looking along +X)
        this.cameraLeft.position.set(cx - dist, cy, cz);
        this.cameraLeft.lookAt(this.modelCenter);
        this.cameraLeft.zoom = 1;
    }

    public closeAllMenus(): void {
        if (!this.overlayElement) return;
        this.overlayElement.querySelectorAll('.viewport-title-wrap.open').forEach((w) => {
            w.classList.remove('open');
        });
        this.overlayElement.querySelectorAll('.viewport-view-menu:not(.hidden)').forEach((m) => {
            m.classList.add('hidden');
        });
    }

    private setupEventListeners(): void {
        eventBus.on('CAMERA_MODE_CHANGED', (data: { mode: 'Persp' | 'Ortho' | 'FPS' }) => {
            if (data.mode === 'FPS') return;
            const choice: StandardViewChoice = data.mode === 'Ortho' ? 'parallel' : 'perspective';
            for (const [paneKey, val] of Object.entries(this.paneViews)) {
                if (val === 'perspective' || val === 'parallel') {
                    this.paneViews[paneKey] = choice;
                    const paneEl = this.overlayElement?.querySelector(`#viewport-pane-${paneKey}`);
                    if (paneEl) {
                        paneEl.setAttribute('data-view', choice);
                        const titleEl = paneEl.querySelector('.viewport-title');
                        if (titleEl) {
                            titleEl.textContent = this.getViewDisplayLabel(choice);
                        }
                        paneEl.querySelectorAll('.viewport-menu-item').forEach((item) => {
                            const btn = item as HTMLElement;
                            btn.classList.toggle('active', btn.dataset.choice === choice);
                        });
                    }
                }
            }
            if (this.activeView === 'perspective' || this.activeView === 'parallel') {
                this.activeView = choice;
            }
            if (this.maximizedView === 'perspective' || this.maximizedView === 'parallel') {
                this.maximizedView = choice;
            }
        });

        eventBus.on('VIEWPORT_LAYOUT_SET', (layout: ViewportLayout) => {
            this.setLayout(layout);
        });

        // Enforce single viewport when resizing down to mobile phone widths (< 768px)
        window.addEventListener('resize', () => {
            if (window.innerWidth < 768 && this.currentLayout > 1) {
                this.setLayout(1);
            }
        });

        eventBus.on('PROJECT_LOADED', (data: { model: THREE.Object3D }) => {
            if (data?.model) {
                this.updateModelBounds(data.model);
            }
        });

        eventBus.on('UI_ZOOM_EXTENTS', () => {
            this.cameraTop.zoom = 1;
            this.cameraBottom.zoom = 1;
            this.cameraFront.zoom = 1;
            this.cameraBack.zoom = 1;
            this.cameraRight.zoom = 1;
            this.cameraLeft.zoom = 1;
        });

        eventBus.on('VIEWPORT_ORIENT_CAMERA', (data: { view: ViewportName; direction: THREE.Vector3 }) => {
            if (data?.view && data?.direction) {
                this.orientOrthoCamera(data.view, data.direction);
            }
        });

        const resetLayout = () => {
            this.setLayout(1);
            this.maximizedView = null;
            this.resetSplit();
            this.closeAllMenus();
        };

        eventBus.on('UI_NAVIGATE_HOME', resetLayout);
        eventBus.on('PROJECT_UNLOADED', resetLayout);

        if (this.overlayElement) {
            this.overlayElement.addEventListener('dblclick', (e) => {
                const header = (e.target as HTMLElement).closest('.viewport-header') as HTMLElement;
                if (header && header.dataset.view) {
                    e.stopPropagation();
                    this.toggleMaximize(header.dataset.view as ViewportName);
                }
            });

            this.overlayElement.addEventListener('click', (e) => {
                const target = e.target as HTMLElement;

                // 1. Maximize/Restore button
                const btn = target.closest('.btn-viewport-maximize') as HTMLElement;
                if (btn && btn.dataset.view) {
                    e.stopPropagation();
                    this.closeAllMenus();
                    this.toggleMaximize(btn.dataset.view as ViewportName);
                    return;
                }

                // 2. Dropdown menu item choice
                const menuItem = target.closest('.viewport-menu-item') as HTMLElement;
                if (menuItem && menuItem.dataset.choice) {
                    e.stopPropagation();
                    const header = menuItem.closest('.viewport-header') as HTMLElement;
                    const paneKey = header?.dataset.view || 'top';
                    const choice = menuItem.dataset.choice as StandardViewChoice;
                    this.setPaneView(paneKey, choice);
                    this.closeAllMenus();
                    return;
                }

                // 3. Title button click (toggle dropdown menu)
                const titleBtn = target.closest('.viewport-title-btn') as HTMLElement;
                if (titleBtn) {
                    e.stopPropagation();
                    const wrap = titleBtn.closest('.viewport-title-wrap') as HTMLElement;
                    const menu = wrap?.querySelector('.viewport-view-menu') as HTMLElement;
                    const wasOpen = wrap?.classList.contains('open');

                    this.closeAllMenus();

                    if (!wasOpen && wrap && menu) {
                        wrap.classList.add('open');
                        menu.classList.remove('hidden');
                    }
                    if (titleBtn.dataset.view) {
                        this.setActiveView(titleBtn.dataset.view as ViewportName);
                    }
                    return;
                }

                // 4. Header click sets active view
                const header = target.closest('.viewport-header') as HTMLElement;
                if (header && header.dataset.view) {
                    this.closeAllMenus();
                    const paneKey = header.dataset.view;
                    const viewChoice = this.paneViews[paneKey] || (paneKey as ViewportName);
                    this.setActiveView(viewChoice as ViewportName);
                }
            });

            // Close dropdowns on outside click
            window.addEventListener('click', (e) => {
                const target = e.target as HTMLElement | null;
                if (!target || typeof target.closest !== 'function' || !target.closest('.viewport-title-wrap')) {
                    this.closeAllMenus();
                }
            });
        }
    }

    private setupOrthoInteractions(): void {
        const overlay = this.overlayElement;
        if (!overlay) return;

        const updatePointerView = (clientX: number, clientY: number) => {
            if (this.isPanningOrtho || this.isDraggingSplitter) return;

            const elUnderPointer = typeof document.elementFromPoint === 'function' ? document.elementFromPoint(clientX, clientY) : null;
            if (elUnderPointer?.closest('#viewcube-container, .viewport-splitter-v, .viewport-splitter-h, .viewport-splitter-intersection, .viewport-header')) return;

            const rect = this.container.getBoundingClientRect();
            const relX = clientX - rect.left;
            const relY = clientY - rect.top;
            const w = rect.width;
            const h = rect.height;

            const paneKey = this.getViewUnderPointer(relX, relY, w, h);
            const viewChoice = this.paneViews[paneKey] || paneKey;

            if (this.world.camera?.controls) {
                if (this.currentLayout === 1) {
                    this.world.camera.controls.enabled = !this.maximizedView || this.is3DView(this.maximizedView);
                } else {
                    this.world.camera.controls.enabled = this.is3DView(viewChoice);
                }
            }
        };

        overlay.addEventListener('pointermove', (e) => {
            updatePointerView(e.clientX, e.clientY);
        });

        this.container.addEventListener('pointermove', (e) => {
            updatePointerView(e.clientX, e.clientY);
        });

        // Wheel Zoom for Viewports: strictly isolated to the camera under cursor
        this.container.addEventListener('wheel', (e) => {
            const target = e.target as HTMLElement | null;
            if (target && target.closest('.viewport-splitter-v, .viewport-splitter-h, .viewport-splitter-intersection, #viewcube-container, .viewport-header')) {
                return;
            }

            const rect = this.container.getBoundingClientRect();
            const relX = e.clientX - rect.left;
            const relY = e.clientY - rect.top;
            const paneKey = this.getViewUnderPointer(relX, relY, rect.width, rect.height);
            const viewChoice = this.paneViews[paneKey] || paneKey;

            const isMaximizedOrtho = this.currentLayout === 1 && this.maximizedView && !this.is3DView(this.maximizedView);
            const cam = isMaximizedOrtho
                ? this.getOrthoCameraForChoice(this.maximizedView!)
                : this.getOrthoCameraForChoice(viewChoice);

            if (!cam) {
                if (this.world.camera?.controls) {
                    this.world.camera.controls.enabled = true;
                }
                return;
            }

            e.preventDefault();
            e.stopPropagation();
            if (this.world.camera?.controls) {
                this.world.camera.controls.enabled = false;
            }

            const zoomDelta = e.deltaY < 0 ? 1.15 : 0.87;
            cam.zoom = Math.max(0.05, Math.min(50, cam.zoom * zoomDelta));
            cam.updateProjectionMatrix();
        }, { passive: false, capture: true });

        // Pan for Orthographic Viewports: strictly isolated to the clicked ortho camera
        this.container.addEventListener('pointerdown', (e) => {
            if (e.button !== 0 && e.button !== 1 && e.button !== 2) return;

            const target = e.target as HTMLElement | null;
            if (target && target.closest('.viewport-splitter-v, .viewport-splitter-h, .viewport-splitter-intersection, .viewport-header, .viewport-btn, #viewcube-container, button')) {
                return;
            }
            if (this.isDraggingSplitter) return;

            const rect = this.container.getBoundingClientRect();
            const relX = e.clientX - rect.left;
            const relY = e.clientY - rect.top;
            const paneKey = this.getViewUnderPointer(relX, relY, rect.width, rect.height);
            const viewChoice = this.paneViews[paneKey] || paneKey;
            this.setActiveView(viewChoice as ViewportName);

            const isMaximizedOrtho = this.currentLayout === 1 && this.maximizedView && !this.is3DView(this.maximizedView);
            const cam = isMaximizedOrtho
                ? this.getOrthoCameraForChoice(this.maximizedView!)
                : this.getOrthoCameraForChoice(viewChoice);

            if (!cam) {
                if (this.world.camera?.controls) {
                    this.world.camera.controls.enabled = true;
                }
                return;
            }

            if (this.world.camera?.controls) {
                this.world.camera.controls.enabled = false;
            }

            // Do not start pan on marquee selection drag (Shift / Ctrl / Meta)
            if (e.button === 0 && (e.shiftKey || e.ctrlKey || e.metaKey)) {
                return;
            }

            this.isPanningOrtho = true;
            this.panStartX = e.clientX;
            this.panStartY = e.clientY;
            this.panCamStartPos.copy(cam.position);
            this.activeOrthoCamera = cam;
        }, { capture: true });

        window.addEventListener('pointermove', (e) => {
            if (!this.isPanningOrtho || !this.activeOrthoCamera) return;

            const dx = e.clientX - this.panStartX;
            const dy = e.clientY - this.panStartY;

            const cam = this.activeOrthoCamera;
            const factor = (this.baseFrustumSize / cam.zoom) / Math.max(1, this.container.clientHeight);

            if (cam === this.cameraTop) {
                // Top View: Screen X is +X, Screen Y is +Y
                cam.position.x = this.panCamStartPos.x - dx * factor;
                cam.position.y = this.panCamStartPos.y + dy * factor;
            } else if (cam === this.cameraBottom) {
                // Bottom View: Screen X is +X, Screen Y is -Y
                cam.position.x = this.panCamStartPos.x - dx * factor;
                cam.position.y = this.panCamStartPos.y - dy * factor;
            } else if (cam === this.cameraFront) {
                // Front View: Screen X is +X, Screen Y is +Z
                cam.position.x = this.panCamStartPos.x - dx * factor;
                cam.position.z = this.panCamStartPos.z + dy * factor;
            } else if (cam === this.cameraBack) {
                // Back View: Screen X is -X, Screen Y is +Z
                cam.position.x = this.panCamStartPos.x + dx * factor;
                cam.position.z = this.panCamStartPos.z + dy * factor;
            } else if (cam === this.cameraRight) {
                // Right View: Screen X is -Y, Screen Y is +Z
                cam.position.y = this.panCamStartPos.y + dx * factor;
                cam.position.z = this.panCamStartPos.z + dy * factor;
            } else if (cam === this.cameraLeft) {
                // Left View: Screen X is +Y, Screen Y is +Z
                cam.position.y = this.panCamStartPos.y - dx * factor;
                cam.position.z = this.panCamStartPos.z + dy * factor;
            }

            if (this.world.renderer) {
                this.world.renderer.needsUpdate = true;
                if (typeof this.world.renderer.update === 'function') {
                    this.world.renderer.update();
                }
            }
        });

        const stopOrthoPan = (e?: PointerEvent) => {
            if (this.isPanningOrtho) {
                this.isPanningOrtho = false;
                this.activeOrthoCamera = null;
                if (e) {
                    updatePointerView(e.clientX, e.clientY);
                }
            }
        };

        window.addEventListener('pointerup', stopOrthoPan);
        window.addEventListener('pointercancel', stopOrthoPan);
    }

    private getViewUnderPointer(x: number, y: number, w: number, h: number): ViewportName {
        if (this.currentLayout === 1) return this.activeView;

        const splitXpx = w * this.splitX;
        const splitYpx = h * this.splitY;

        if (this.currentLayout === 2) {
            return x < splitXpx ? 'top' : 'perspective';
        }

        // Layout 4
        if (x < splitXpx && y < splitYpx) return 'top';
        if (x >= splitXpx && y < splitYpx) return 'perspective';
        if (x < splitXpx && y >= splitYpx) return 'front';
        return 'right';
    }

    private setupSplitterInteractions(): void {
        const overlay = this.overlayElement;
        if (!overlay) return;

        const splitterV = overlay.querySelector('#viewport-splitter-v') as HTMLElement | null;
        const splitterH = overlay.querySelector('#viewport-splitter-h') as HTMLElement | null;
        const splitterIntersection = overlay.querySelector('#viewport-splitter-intersection') as HTMLElement | null;

        const startDragging = (type: 'x' | 'y' | 'both', e: PointerEvent | MouseEvent) => {
            if (this.currentLayout === 1) return;
            e.preventDefault();
            e.stopPropagation();
            this.isDraggingSplitter = type;
            document.body.classList.add('is-resizing-viewport');
            if (type === 'x') document.body.classList.add('is-resizing-viewport-x');
            if (type === 'y') document.body.classList.add('is-resizing-viewport-y');
            if (type === 'both') document.body.classList.add('is-resizing-viewport-both');

            if (type === 'x' && splitterV) splitterV.classList.add('dragging');
            if (type === 'y' && splitterH) splitterH.classList.add('dragging');
            if (type === 'both' && splitterIntersection) splitterIntersection.classList.add('dragging');

            if (this.world.camera?.controls) {
                this.world.camera.controls.enabled = false;
            }
        };

        splitterV?.addEventListener('pointerdown', (e) => startDragging('x', e));
        splitterH?.addEventListener('pointerdown', (e) => startDragging('y', e));
        splitterIntersection?.addEventListener('pointerdown', (e) => startDragging('both', e));

        const handleDblClickReset = (e: MouseEvent) => {
            e.stopPropagation();
            this.resetSplit();
        };
        splitterV?.addEventListener('dblclick', handleDblClickReset);
        splitterH?.addEventListener('dblclick', handleDblClickReset);
        splitterIntersection?.addEventListener('dblclick', handleDblClickReset);

        const onMove = (e: PointerEvent | MouseEvent) => {
            if (!this.isDraggingSplitter) return;
            e.preventDefault();
            e.stopPropagation();

            const rect = this.container.getBoundingClientRect();
            if (rect.width <= 0 || rect.height <= 0) return;

            let newX = this.splitX;
            let newY = this.splitY;

            if (this.isDraggingSplitter === 'x' || this.isDraggingSplitter === 'both') {
                const rawX = (e.clientX - rect.left) / rect.width;
                newX = Math.max(0.15, Math.min(0.85, rawX));
            }

            if ((this.isDraggingSplitter === 'y' || this.isDraggingSplitter === 'both') && this.currentLayout === 4) {
                const rawY = (e.clientY - rect.top) / rect.height;
                newY = Math.max(0.15, Math.min(0.85, rawY));
            }

            this.setSplit(newX, newY);
        };

        const stopDragging = () => {
            if (!this.isDraggingSplitter) return;
            this.isDraggingSplitter = null;
            document.body.classList.remove(
                'is-resizing-viewport',
                'is-resizing-viewport-x',
                'is-resizing-viewport-y',
                'is-resizing-viewport-both'
            );
            splitterV?.classList.remove('dragging');
            splitterH?.classList.remove('dragging');
            splitterIntersection?.classList.remove('dragging');

            if (this.world.camera?.controls) {
                this.world.camera.controls.enabled = (this.activeView === 'perspective');
            }
        };

        window.addEventListener('pointermove', onMove, { capture: true, passive: false });
        window.addEventListener('pointerup', stopDragging, { capture: true });
        window.addEventListener('pointercancel', stopDragging, { capture: true });
    }

    private updateActivePaneHighlight(): void {
        if (!this.overlayElement) return;
        const panes = this.overlayElement.querySelectorAll('.viewport-pane');
        panes.forEach((pane) => {
            const p = pane as HTMLElement;
            const paneKey = p.id.replace('viewport-pane-', '');
            const currentChoice = this.paneViews[paneKey] || p.dataset.view;
            if (currentChoice === this.activeView || p.dataset.view === this.activeView) {
                p.classList.add('active');
            } else {
                p.classList.remove('active');
            }
        });
    }

    public dispose(): void {
        document.body.classList.remove(
            'is-resizing-viewport',
            'is-resizing-viewport-x',
            'is-resizing-viewport-y',
            'is-resizing-viewport-both'
        );
        this.overlayElement?.remove();
        this.overlayElement = null;
        if (ViewportManager.instance === this) {
            ViewportManager.instance = null;
        }
    }
}
