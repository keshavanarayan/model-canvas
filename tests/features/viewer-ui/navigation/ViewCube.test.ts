import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as THREE from 'three';
import { ViewCube } from '../../../../src/features/viewer-ui/navigation/ViewCube';

vi.mock('three', async (importOriginal) => {
    const actual = await importOriginal<typeof import('three')>();
    class MockWebGLRenderer {
        domElement = document.createElement('canvas');
        setClearColor = vi.fn();
        setSize = vi.fn();
        setPixelRatio = vi.fn();
        render = vi.fn();
        dispose = vi.fn();
    }
    return {
        ...actual,
        WebGLRenderer: MockWebGLRenderer
    };
});

describe('ViewCube', () => {
    let mockWorld: any;
    let parentContainer: HTMLElement;
    let viewCube: ViewCube;

    beforeEach(() => {
        // Mock 2D canvas context for jsdom
        vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
            fillRect: vi.fn(),
            strokeRect: vi.fn(),
            fillText: vi.fn(),
            fillStyle: '',
            strokeStyle: '',
            lineWidth: 0,
            font: '',
            textAlign: '',
            textBaseline: '',
        } as any);

        parentContainer = document.createElement('div');
        parentContainer.id = 'viewer-container';
        document.body.appendChild(parentContainer);

        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);

        mockWorld = {
            scene: { three: scene },
            camera: {
                three: camera,
                controls: {
                    addEventListener: vi.fn(),
                    getTarget: vi.fn(),
                    getPosition: vi.fn(),
                    setFocalOffset: vi.fn(),
                    setLookAt: vi.fn()
                }
            },
            renderer: {
                onAfterUpdate: {
                    add: vi.fn(),
                    remove: vi.fn()
                }
            },
            meshes: new Set()
        };

        viewCube = new ViewCube(mockWorld, parentContainer);
    });

    afterEach(() => {
        viewCube?.dispose();
        document.body.innerHTML = '';
        vi.restoreAllMocks();
    });

    it('should create viewcube-container element inside parent', () => {
        const container = document.getElementById('viewcube-container');
        expect(container).not.toBeNull();
        expect(container?.classList.contains('viewcube-container')).toBe(true);
    });

    it('should toggle visibility using setVisible', () => {
        const container = document.getElementById('viewcube-container')!;

        viewCube.setVisible(false);
        expect(container.classList.contains('hidden')).toBe(true);

        viewCube.setVisible(true);
        expect(container.classList.contains('hidden')).toBe(false);
    });

    it('should clean up DOM and listeners on dispose', () => {
        viewCube.dispose();
        const container = document.getElementById('viewcube-container');
        expect(container).toBeNull();
    });

    it('should configure children wireframe line and corner meshes to not intercept raycasting', () => {
        const cube = (viewCube as any).cube as THREE.Mesh;
        expect(cube).toBeTruthy();
        
        // Find line child
        const line = cube.children.find((c) => (c as any).isLineSegments);
        expect(line).toBeTruthy();
        // raycast should be a no-op function
        const mockRaycaster = new THREE.Raycaster();
        const intersects: any[] = [];
        line?.raycast(mockRaycaster, intersects);
        expect(intersects.length).toBe(0);

        // Corner meshes should also be non-intercepting
        const cornerMeshes = (viewCube as any).cornerMeshes as THREE.Mesh[];
        expect(cornerMeshes.length).toBe(8);
        cornerMeshes[0].raycast(mockRaycaster, intersects);
        expect(intersects.length).toBe(0);
    });

    it('should orient camera to cardinal faces on request', () => {
        const controls = mockWorld.camera.controls;
        controls.getTarget.mockImplementation((v: THREE.Vector3) => v.set(0, 0, 0));
        controls.getPosition.mockImplementation((v: THREE.Vector3) => v.set(10, 10, 10));

        // Call orientCameraToFace for TOP (face index 4)
        (viewCube as any).orientCameraToFace(4);

        expect(controls.setLookAt).toHaveBeenCalled();
        const callArgs = controls.setLookAt.mock.calls[0];
        // LookAt should point towards target (0,0,0) with Z up
        expect(callArgs[3]).toBe(0); // targetX
        expect(callArgs[4]).toBe(0); // targetY
        expect(callArgs[5]).toBe(0); // targetZ
        expect(callArgs[6]).toBe(true); // smooth transition
    });
});
