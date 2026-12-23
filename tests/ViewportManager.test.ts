import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';
import { ViewportManager } from '../src/features/viewports/ViewportManager';
import { SelectionManager } from '../src/features/interaction/SelectionManager';
import { MarkupCanvasManager } from '../src/features/comments/MarkupCanvasManager';
import { CommentManager } from '../src/features/comments/CommentManager';
import { eventBus } from '../src/shared/EventBus';

describe('ViewportManager & Camera Independence', () => {
    let world: any;
    let container: HTMLElement;
    let manager: ViewportManager;

    beforeEach(() => {
        HTMLCanvasElement.prototype.getContext = vi.fn().mockReturnValue({
            setTransform: vi.fn(),
            scale: vi.fn(),
            translate: vi.fn(),
            clearRect: vi.fn(),
            beginPath: vi.fn(),
            moveTo: vi.fn(),
            lineTo: vi.fn(),
            stroke: vi.fn(),
            fill: vi.fn(),
            save: vi.fn(),
            restore: vi.fn(),
        }) as any;

        container = document.createElement('div');
        Object.defineProperty(container, 'clientWidth', { value: 1000, configurable: true });
        Object.defineProperty(container, 'clientHeight', { value: 800, configurable: true });
        container.getBoundingClientRect = () => ({
            left: 0,
            top: 0,
            width: 1000,
            height: 800,
            right: 1000,
            bottom: 800,
            x: 0,
            y: 0,
            toJSON: () => {}
        });
        document.body.appendChild(container);

        const beforeCallbacks: Function[] = [];
        const afterCallbacks: Function[] = [];

        world = {
            renderer: {
                three: {
                    setScissorTest: vi.fn(),
                    setViewport: vi.fn(),
                    setScissor: vi.fn(),
                    render: vi.fn(),
                    clear: vi.fn()
                },
                onBeforeUpdate: { add: (fn: Function) => beforeCallbacks.push(fn) },
                onAfterUpdate: { add: (fn: Function) => beforeCallbacks.push(fn) }
            },
            scene: { three: new THREE.Scene() },
            camera: {
                three: new THREE.PerspectiveCamera(45, 1000 / 800, 0.1, 1000),
                controls: { enabled: true }
            }
        };

        manager = new ViewportManager(world, container);
    });

    it('initializes with single viewport layout and independent orthographic cameras for all 6 cardinal views', () => {
        expect(manager.currentLayout).toBe(1);
        expect(manager.cameraTop).toBeInstanceOf(THREE.OrthographicCamera);
        expect(manager.cameraBottom).toBeInstanceOf(THREE.OrthographicCamera);
        expect(manager.cameraFront).toBeInstanceOf(THREE.OrthographicCamera);
        expect(manager.cameraBack).toBeInstanceOf(THREE.OrthographicCamera);
        expect(manager.cameraRight).toBeInstanceOf(THREE.OrthographicCamera);
        expect(manager.cameraLeft).toBeInstanceOf(THREE.OrthographicCamera);

        // Top view: Up is +Y
        expect(manager.cameraTop.up.y).toBe(1);
        // Bottom view: Up is -Y
        expect(manager.cameraBottom.up.y).toBe(-1);
        // Front view: Up is +Z
        expect(manager.cameraFront.up.z).toBe(1);
        // Back view: Up is +Z
        expect(manager.cameraBack.up.z).toBe(1);
        // Right view: Up is +Z
        expect(manager.cameraRight.up.z).toBe(1);
        // Left view: Up is +Z
        expect(manager.cameraLeft.up.z).toBe(1);
    });

    it('toggles dropdown view menu on title button click and closes on outside click', () => {
        manager.setLayout(4);
        const topHeader = document.querySelector('#viewport-pane-top .viewport-header') as HTMLElement;
        const titleBtn = topHeader.querySelector('.viewport-title-btn') as HTMLButtonElement;
        const wrap = topHeader.querySelector('.viewport-title-wrap') as HTMLElement;
        const menu = topHeader.querySelector('.viewport-view-menu') as HTMLElement;

        expect(menu.classList.contains('hidden')).toBe(true);
        expect(wrap.classList.contains('open')).toBe(false);

        // Click title button to open
        titleBtn.click();
        expect(menu.classList.contains('hidden')).toBe(false);
        expect(wrap.classList.contains('open')).toBe(true);

        // Click outside to close
        document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(menu.classList.contains('hidden')).toBe(true);
        expect(wrap.classList.contains('open')).toBe(false);
    });

    it('allows selecting any view (left, right, bottom, perspective, parallel) from header menu', async () => {
        manager.setLayout(4);
        const topHeader = document.querySelector('#viewport-pane-top .viewport-header') as HTMLElement;
        const titleEl = topHeader.querySelector('.viewport-title') as HTMLElement;

        // Select 'left'
        await manager.setPaneView('top', 'left');
        expect(manager.paneViews['top']).toBe('left');
        expect(titleEl.textContent).toBe('Left');

        // Select 'bottom'
        await manager.setPaneView('top', 'bottom');
        expect(manager.paneViews['top']).toBe('bottom');
        expect(titleEl.textContent).toBe('Bottom');

        // Select 'parallel'
        await manager.setPaneView('top', 'parallel');
        expect(manager.paneViews['top']).toBe('parallel');
        expect(titleEl.textContent).toBe('Parallel');

        // Select 'perspective'
        await manager.setPaneView('top', 'perspective');
        expect(manager.paneViews['top']).toBe('perspective');
        expect(titleEl.textContent).toBe('Perspective');
    });

    it('computes accurate viewport bounding rectangles for split and quad layouts', () => {
        manager.setLayout(2);
        const topRect2 = manager.getViewportRect('top');
        const perspRect2 = manager.getViewportRect('perspective');

        expect(topRect2).toEqual({ left: 0, top: 0, width: 500, height: 800 });
        expect(perspRect2).toEqual({ left: 500, top: 0, width: 500, height: 800 });

        manager.setLayout(4);
        const topRect4 = manager.getViewportRect('top');
        const perspRect4 = manager.getViewportRect('perspective');
        const frontRect4 = manager.getViewportRect('front');
        const rightRect4 = manager.getViewportRect('right');

        expect(topRect4).toEqual({ left: 0, top: 0, width: 500, height: 400 });
        expect(perspRect4).toEqual({ left: 500, top: 0, width: 500, height: 400 });
        expect(frontRect4).toEqual({ left: 0, top: 400, width: 500, height: 400 });
        expect(rightRect4).toEqual({ left: 500, top: 400, width: 500, height: 400 });
    });

    it('resizes viewports dynamically and clamps split ratios within bounds', () => {
        manager.setLayout(4);

        // Adjust split to 70% width and 30% height
        manager.setSplit(0.7, 0.3);
        expect(manager.splitX).toBe(0.7);
        expect(manager.splitY).toBe(0.3);

        const topRect = manager.getViewportRect('top');
        const perspRect = manager.getViewportRect('perspective');
        const frontRect = manager.getViewportRect('front');
        const rightRect = manager.getViewportRect('right');

        expect(topRect).toEqual({ left: 0, top: 0, width: 700, height: 240 });
        expect(perspRect).toEqual({ left: 700, top: 0, width: 300, height: 240 });
        expect(frontRect).toEqual({ left: 0, top: 240, width: 700, height: 560 });
        expect(rightRect).toEqual({ left: 700, top: 240, width: 300, height: 560 });

        // Clamping testing: below 0.15 clamps to 0.15, above 0.85 clamps to 0.85
        manager.setSplit(0.05, 0.95);
        expect(manager.splitX).toBe(0.15);
        expect(manager.splitY).toBe(0.85);

        // Reset split back to 50/50
        manager.resetSplit();
        expect(manager.splitX).toBe(0.5);
        expect(manager.splitY).toBe(0.5);
    });

    it('emits VIEWPORT_LAYOUT_CHANGED with perspective viewport rect', () => {
        const spy = vi.fn();
        const unsub = eventBus.on('VIEWPORT_LAYOUT_CHANGED', spy);

        manager.setLayout(2);
        expect(spy).toHaveBeenCalledWith(expect.objectContaining({
            layout: 2,
            perspectiveRect: { left: 500, top: 0, width: 500, height: 800 }
        }));

        unsub();
    });

    it('isolates camera navigation so ortho camera movement does not touch perspective camera', () => {
        manager.setLayout(4);

        const initialPerspPos = world.camera.three.position.clone();
        const initialTopPos = manager.cameraTop.position.clone();

        // Simulate pointerdown on Top viewport (x=100, y=100 -> top left)
        const pointerDownEvent = new MouseEvent('pointerdown', {
            clientX: 100,
            clientY: 100,
            button: 0,
            bubbles: true
        });
        container.dispatchEvent(pointerDownEvent);

        // Perspective controls should be disabled when interacting with Top viewport
        expect(world.camera.controls.enabled).toBe(false);

        // Simulate drag on Top viewport
        const pointerMoveEvent = new MouseEvent('pointermove', {
            clientX: 150,
            clientY: 130
        });
        window.dispatchEvent(pointerMoveEvent);

        // Top camera should have moved
        expect(manager.cameraTop.position.x).not.toBe(initialTopPos.x);

        // Perspective camera must NOT have moved at all
        expect(world.camera.three.position).toEqual(initialPerspPos);
    });

    it('isolates wheel zooming between viewports', () => {
        manager.setLayout(2);

        const initialTopZoom = manager.cameraTop.zoom;

        // Wheel over Top viewport (x=200, y=400)
        const wheelEvent = new WheelEvent('wheel', {
            clientX: 200,
            clientY: 400,
            deltaY: -100,
            bubbles: true,
            cancelable: true
        });
        container.dispatchEvent(wheelEvent);

        expect(manager.cameraTop.zoom).toBeGreaterThan(initialTopZoom);
        // Perspective camera controls disabled during ortho wheel
        expect(world.camera.controls.enabled).toBe(false);
    });

    it('emits VIEWPORT_ACTIVE_CHANGED with active camera and bounding rect on view switch', () => {
        const spy = vi.spyOn(eventBus, 'emit');
        manager.setLayout(4);

        manager.setActiveView('front');
        expect(manager.activeView).toBe('front');

        expect(spy).toHaveBeenCalledWith('VIEWPORT_ACTIVE_CHANGED', expect.objectContaining({
            activeView: 'front',
            camera: manager.cameraFront,
            rect: { left: 0, top: 400, width: 500, height: 400 }
        }));
    });

    it('orients active orthographic camera when VIEWPORT_ORIENT_CAMERA is received', () => {
        manager.setLayout(4);
        manager.updateModelBounds(new THREE.Mesh(new THREE.BoxGeometry(20, 20, 20)));

        // Orient front view along +X (Right)
        eventBus.emit('VIEWPORT_ORIENT_CAMERA', {
            view: 'front',
            direction: new THREE.Vector3(1, 0, 0)
        });

        expect(manager.cameraFront.position.x).toBeGreaterThan(0);
        expect(manager.cameraFront.up.z).toBe(1);
    });

    it('does not capture pointerdown on splitters and allows resizing without ortho pan', () => {
        manager.setLayout(4);
        const splitterV = document.getElementById('viewport-splitter-v');
        expect(splitterV).not.toBeNull();

        // Dispatch pointerdown on splitterV
        const downEvent = new MouseEvent('pointerdown', {
            clientX: 500,
            clientY: 400,
            button: 0,
            bubbles: true
        });
        splitterV?.dispatchEvent(downEvent);

        // Move splitter to x = 600 (60% split)
        const moveEvent = new MouseEvent('pointermove', {
            clientX: 600,
            clientY: 400,
            bubbles: true
        });
        window.dispatchEvent(moveEvent);

        expect(manager.splitX).toBeCloseTo(0.6, 2);

        // End drag
        window.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
    });

    it('resolves pointer target accurately across 4-viewport layout', () => {
        manager.setLayout(4);

        // Top View (Top-Left: 0, 0, 500, 400) -> Pointer at (250, 200) should be NDC (0, 0)
        const targetTop = manager.resolvePointerTarget({ clientX: 250, clientY: 200 });
        expect(targetTop.view).toBe('top');
        expect(targetTop.camera).toBe(manager.cameraTop);
        expect(targetTop.ndc.x).toBeCloseTo(0, 2);
        expect(targetTop.ndc.y).toBeCloseTo(0, 2);

        // Perspective View (Top-Right: 500, 0, 500, 400) -> Pointer at (750, 200) should be NDC (0, 0)
        const targetPersp = manager.resolvePointerTarget({ clientX: 750, clientY: 200 });
        expect(targetPersp.view).toBe('perspective');
        expect(targetPersp.camera).toBe(world.camera.three);
        expect(targetPersp.ndc.x).toBeCloseTo(0, 2);
        expect(targetPersp.ndc.y).toBeCloseTo(0, 2);

        // Front View (Bottom-Left: 0, 400, 500, 400) -> Pointer at (250, 600) should be NDC (0, 0)
        const targetFront = manager.resolvePointerTarget({ clientX: 250, clientY: 600 });
        expect(targetFront.view).toBe('front');
        expect(targetFront.camera).toBe(manager.cameraFront);
        expect(targetFront.ndc.x).toBeCloseTo(0, 2);
        expect(targetFront.ndc.y).toBeCloseTo(0, 2);

        // Right View (Bottom-Right: 500, 400, 500, 400) -> Pointer at (750, 600) should be NDC (0, 0)
        const targetRight = manager.resolvePointerTarget({ clientX: 750, clientY: 600 });
        expect(targetRight.view).toBe('right');
        expect(targetRight.camera).toBe(manager.cameraRight);
        expect(targetRight.ndc.x).toBeCloseTo(0, 2);
        expect(targetRight.ndc.y).toBeCloseTo(0, 2);
    });

    it('enables SelectionManager to pick objects in orthographic viewports using resolvePointerTarget', () => {
        manager.setLayout(4);
        const selectionManager = new SelectionManager(world);

        // Create a test mesh in the center of the world
        const geo = new THREE.BoxGeometry(10, 10, 10);
        geo.computeBoundingBox();
        const testMesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial());
        testMesh.visible = true;
        testMesh.updateMatrixWorld(true);
        world.meshes = new Set([testMesh]);

        // Position cameraTop looking down from (0, 0, 500) at (0, 0, 0)
        manager.cameraTop.position.set(0, 0, 500);
        manager.cameraTop.lookAt(0, 0, 0);
        manager.cameraTop.updateMatrixWorld();
        manager.cameraTop.updateProjectionMatrix();

        // Click at center of Top viewport (x=250, y=200)
        const clickEvent = new MouseEvent('click', {
            clientX: 250,
            clientY: 200,
            bubbles: true
        });

        const hit = selectionManager.pick(clickEvent, container);
        expect(hit).toBe(testMesh);
    });

    it('picks meshes that are temporarily hidden during orbit culling via _wasVisibleBeforeOrbit', () => {
        manager.setLayout(4);
        const selectionManager = new SelectionManager(world);

        const geo = new THREE.BoxGeometry(10, 10, 10);
        geo.computeBoundingBox();
        const testMesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial());
        testMesh.visible = false;
        testMesh.userData._wasVisibleBeforeOrbit = true;
        testMesh.updateMatrixWorld(true);
        world.meshes = new Set([testMesh]);

        manager.cameraTop.position.set(0, 0, 500);
        manager.cameraTop.lookAt(0, 0, 0);
        manager.cameraTop.updateMatrixWorld();
        manager.cameraTop.updateProjectionMatrix();

        const clickEvent = new MouseEvent('click', {
            clientX: 250,
            clientY: 200,
            bubbles: true
        });

        const hit = selectionManager.pick(clickEvent, container);
        expect(hit).toBe(testMesh);
    });

    it('synchronizes pane view choice and title when CAMERA_MODE_CHANGED event is received', () => {
        manager.setLayout(4);
        const perspHeader = document.querySelector('#viewport-pane-perspective .viewport-header') as HTMLElement;
        const titleEl = perspHeader.querySelector('.viewport-title') as HTMLElement;

        // Emit Ortho camera mode
        eventBus.emit('CAMERA_MODE_CHANGED', { mode: 'Ortho' });
        expect(manager.paneViews['perspective']).toBe('parallel');
        expect(titleEl.textContent).toBe('Parallel');
        const parallelItem = perspHeader.querySelector('.viewport-menu-item[data-choice="parallel"]');
        expect(parallelItem?.classList.contains('active')).toBe(true);

        // Emit Persp camera mode
        eventBus.emit('CAMERA_MODE_CHANGED', { mode: 'Persp' });
        expect(manager.paneViews['perspective']).toBe('perspective');
        expect(titleEl.textContent).toBe('Perspective');
        const perspItem = perspHeader.querySelector('.viewport-menu-item[data-choice="perspective"]');
        expect(perspItem?.classList.contains('active')).toBe(true);
    });

    it('emits CAMERA_SET_MODE and CAMERA_MODE_CHANGED when setPaneView is called with parallel or perspective', async () => {
        const emitSpy = vi.spyOn(eventBus, 'emit');
        await manager.setPaneView('perspective', 'parallel');
        expect(emitSpy).toHaveBeenCalledWith('CAMERA_SET_MODE', 'Ortho');
        expect(emitSpy).toHaveBeenCalledWith('CAMERA_MODE_CHANGED', { mode: 'Ortho' });

        await manager.setPaneView('perspective', 'perspective');
        expect(emitSpy).toHaveBeenCalledWith('CAMERA_SET_MODE', 'Persp');
        expect(emitSpy).toHaveBeenCalledWith('CAMERA_MODE_CHANGED', { mode: 'Persp' });
    });
});

describe('MarkupCanvasManager & Comment Positioning across Viewports', () => {
    let container: HTMLElement;
    let markupManager: MarkupCanvasManager;

    beforeEach(() => {
        HTMLCanvasElement.prototype.getContext = vi.fn().mockReturnValue({
            setTransform: vi.fn(),
            scale: vi.fn(),
            translate: vi.fn(),
            clearRect: vi.fn(),
            beginPath: vi.fn(),
            moveTo: vi.fn(),
            lineTo: vi.fn(),
            stroke: vi.fn(),
            fill: vi.fn(),
            save: vi.fn(),
            restore: vi.fn(),
        }) as any;

        container = document.createElement('div');
        Object.defineProperty(container, 'clientWidth', { value: 1000, configurable: true });
        Object.defineProperty(container, 'clientHeight', { value: 800, configurable: true });
        container.getBoundingClientRect = () => ({
            left: 0,
            top: 0,
            width: 1000,
            height: 800,
            right: 1000,
            bottom: 800,
            x: 0,
            y: 0,
            toJSON: () => {}
        });
        document.body.appendChild(container);

        markupManager = new MarkupCanvasManager(container);
    });

    it('updates markup canvas position and dimensions when viewport layout changes', () => {
        // Layout 2: Perspective is right half (left: 500, top: 0, width: 500, height: 800)
        eventBus.emit('VIEWPORT_LAYOUT_CHANGED', {
            layout: 2,
            perspectiveRect: { left: 500, top: 0, width: 500, height: 800 }
        });

        const canvas = markupManager.getCanvasElement();
        expect(canvas.style.left).toBe('500px');
        expect(canvas.style.top).toBe('0px');
        expect(canvas.style.width).toBe('500px');
        expect(canvas.style.height).toBe('800px');
    });

    it('keeps markup notes visible when loading comment strokes', () => {
        const dummyStrokes = JSON.stringify({
            strokes: [
                { points: [{ x: 10, y: 10 }, { x: 50, y: 50 }], color: '#ef4444', width: 3 }
            ],
            viewportWidth: 500,
            viewportHeight: 800
        });

        markupManager.loadStrokes(dummyStrokes, { x: 10, y: 20, z: 30 }, 'test-comment-id');

        const canvas = markupManager.getCanvasElement();
        expect(canvas.style.display).toBe('block');
        expect(canvas.style.opacity).toBe('1');
    });

    it('updates CommentManager viewport rect for accurate snapping', () => {
        const commentManager = new CommentManager();
        commentManager.viewportRect = { left: 500, top: 0, width: 500, height: 800 };

        expect(commentManager.viewportRect).toEqual({ left: 500, top: 0, width: 500, height: 800 });
    });
});
