import { describe, it, expect, vi, beforeEach } from 'vitest';
vi.unmock('../../../src/features/comments/CommentManager');
import * as THREE from 'three';
import { CommentManager } from '../../../src/features/comments/CommentManager';
import { MarkupCanvasManager } from '../../../src/features/comments/MarkupCanvasManager';
import { eventBus } from '../../../src/shared/EventBus';
import { type Comment } from '../../../src/shared/Types';

describe('CommentManager & Markup Canvas Pin Interaction', () => {
    let commentManager: CommentManager;
    let markupManager: MarkupCanvasManager;
    let mockWorld: any;
    let container: HTMLElement;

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
            arc: vi.fn(),
            strokeRect: vi.fn(),
            fillText: vi.fn(),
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

        const mockCameraControls = {
            enabled: true,
            setLookAt: vi.fn().mockResolvedValue(undefined),
            getTarget: vi.fn((out: THREE.Vector3) => out.set(0, 0, 0)),
        };

        mockWorld = {
            scene: { three: new THREE.Scene() },
            camera: {
                three: new THREE.PerspectiveCamera(45, 1000 / 800, 0.1, 1000),
                controls: mockCameraControls
            },
            renderer: {
                enabled: true,
                update: vi.fn()
            },
            meshes: new Set()
        };

        commentManager = new CommentManager();
        commentManager.world = mockWorld;
        commentManager.container = container;

        markupManager = new MarkupCanvasManager(container);
    });

    it('triggers onCommentClick and flyToComment when clicking pin element', () => {
        const dummyComment: Comment = {
            id: 'comment-123',
            project_id: 'test-project',
            user_id: 'user-1',
            author_name: 'Architect',
            author_email: 'architect@example.com',
            title: 'Markup Note (21:26)',
            description: 'Check column offset',
            x: 10,
            y: 20,
            z: 0,
            cam_x: 15,
            cam_y: 25,
            cam_z: 10,
            target_x: 10,
            target_y: 20,
            target_z: 0,
            created_at: new Date().toISOString()
        };

        const onClickSpy = vi.fn();
        commentManager.onCommentClick = onClickSpy;

        commentManager.addMarker(dummyComment, '#f59e0b');

        const pinItem = (commentManager as any)._markers.get('comment-123');
        expect(pinItem).toBeDefined();

        const pinDiv = pinItem.marker.element as HTMLElement;
        expect(pinDiv).toBeDefined();

        // Simulate click on pin
        pinDiv.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

        expect(onClickSpy).toHaveBeenCalledTimes(1);
        expect(onClickSpy).toHaveBeenCalledWith(dummyComment);

        // Verify flyToComment initiates camera controls setLookAt
        commentManager.flyToComment(dummyComment);
        expect(mockWorld.camera.controls.setLookAt).toHaveBeenCalledWith(
            15, 25, 10,
            10, 20, 0,
            true
        );
    });

    it('loads markup strokes and makes canvas visible', () => {
        const dummyStrokes = JSON.stringify({
            strokes: [
                { points: [{ x: 10, y: 10 }, { x: 50, y: 50 }], color: '#ef4444', width: 3 }
            ],
            viewportWidth: 500,
            viewportHeight: 800
        });

        markupManager.loadStrokes(dummyStrokes, { x: 15, y: 25, z: 10 }, { x: 10, y: 20, z: 0 }, 'comment-123');

        const canvas = markupManager.getCanvasElement();
        expect(canvas.style.display).toBe('block');
        expect(canvas.style.opacity).toBe('1');
    });

    it('restores canvas visibility when CAMERA_ARRIVED_AT_COMMENT fires', () => {
        const dummyStrokes = JSON.stringify({
            strokes: [
                { points: [{ x: 10, y: 10 }, { x: 50, y: 50 }], color: '#ef4444', width: 3 }
            ]
        });

        markupManager.loadStrokes(dummyStrokes, { x: 15, y: 25, z: 10 }, { x: 10, y: 20, z: 0 }, 'comment-123');

        // Simulate camera flight event
        eventBus.emit('CAMERA_FLYING_TO_COMMENT');
        const canvas = markupManager.getCanvasElement();
        expect(canvas.style.opacity).toBe('0');

        // Simulate camera arrival event
        eventBus.emit('CAMERA_ARRIVED_AT_COMMENT');
        expect(canvas.style.display).toBe('block');
        expect(canvas.style.opacity).toBe('1');
    });
});
