import * as THREE from 'three';
import * as OBC from '@thatopen/components';
import minimapHtml from './minimap.html?raw';
import './minimap.css';

/**
 * MinimapController
 * Manages an architectural 2D top-down minimap for first-person walk mode.
 * Uses a secondary ThatOpen world sharing the 3D scene geometry.
 */
export class MinimapController {
    private world: any;
    private components: OBC.Components;
    private miniWorld: any = null;
    private orthoCamera: THREE.OrthographicCamera | null = null;
    private cardEl: HTMLElement | null = null;
    private viewportEl: HTMLElement | null = null;
    private playerMarkerEl: HTMLElement | null = null;
    private elevationEl: HTMLElement | null = null;
    private zoomLabelEl: HTMLElement | null = null;
    private isVisible = false;

    private readonly zoomRadii = [12.5, 25, 50];
    private zoomIndex = 1; // Default: 25 meters

    private readonly tempPos = new THREE.Vector3();
    private readonly tempDir = new THREE.Vector3();

    constructor(world: any, components: OBC.Components) {
        this.world = world;
        this.components = components;

        this.mountCard();
        this.initWorld();
        this.bindControls();
    }

    private mountCard() {
        if (!document.getElementById('minimap-card')) {
            const container = document.createElement('div');
            container.innerHTML = minimapHtml;
            const element = container.firstElementChild as HTMLElement;
            if (element) {
                const parent = document.getElementById('app') || document.body;
                parent.appendChild(element);
                this.cardEl = element;
            }
        } else {
            this.cardEl = document.getElementById('minimap-card');
        }

        if (this.cardEl) {
            this.viewportEl = this.cardEl.querySelector('#minimap-viewport');
            this.playerMarkerEl = this.cardEl.querySelector('#minimap-player-marker');
            this.elevationEl = this.cardEl.querySelector('#minimap-elevation');
            this.zoomLabelEl = this.cardEl.querySelector('#minimap-zoom-label');
        }
    }

    private initWorld() {
        if (!this.viewportEl) return;

        try {
            const worlds = this.components.get(OBC.Worlds);
            this.miniWorld = worlds.create<OBC.SimpleScene, OBC.SimpleCamera, OBC.SimpleRenderer>();

            // Share the 3D scene from the primary world
            this.miniWorld.scene = this.world.scene;

            // Dedicated WebGL renderer inside the minimap card
            this.miniWorld.renderer = new OBC.SimpleRenderer(this.components, this.viewportEl);
            this.miniWorld.renderer.showLogo = false;
            this.miniWorld.renderer.enabled = false; // Inactive until walk mode starts
            this.miniWorld.renderer.three.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
            this.miniWorld.renderer.three.setClearColor(0xf4f4f5, 1.0);

            // Configure orthographic top-down camera
            this.miniWorld.camera = new OBC.SimpleCamera(this.components);
            if (this.miniWorld.camera.controls) {
                this.miniWorld.camera.controls.enabled = false;
            }

            const initialRadius = this.zoomRadii[this.zoomIndex];
            this.orthoCamera = new THREE.OrthographicCamera(
                -initialRadius,
                initialRadius,
                initialRadius,
                -initialRadius,
                0.1,
                2000
            );
            // +Y is North in the AEC Z-Up coordinate convention
            this.orthoCamera.up.set(0, 1, 0);
            this.miniWorld.camera.three = this.orthoCamera;
        } catch (err) {
            console.warn('[MinimapController] Failed to initialize secondary ThatOpen world:', err);
        }
    }

    private bindControls() {
        if (!this.cardEl) return;

        const btnZoomIn = this.cardEl.querySelector('#btn-minimap-zoom-in');
        const btnZoomOut = this.cardEl.querySelector('#btn-minimap-zoom-out');

        btnZoomIn?.addEventListener('click', (e) => {
            e.stopPropagation();
            this.zoomIn();
        });

        btnZoomOut?.addEventListener('click', (e) => {
            e.stopPropagation();
            this.zoomOut();
        });
    }

    public zoomIn() {
        if (this.zoomIndex > 0) {
            this.zoomIndex--;
            this.updateZoom();
        }
    }

    public zoomOut() {
        if (this.zoomIndex < this.zoomRadii.length - 1) {
            this.zoomIndex++;
            this.updateZoom();
        }
    }

    private updateZoom() {
        const radius = this.zoomRadii[this.zoomIndex];
        if (this.zoomLabelEl) {
            this.zoomLabelEl.textContent = `${radius}m`;
        }
        if (this.orthoCamera && this.viewportEl) {
            const aspect = (this.viewportEl.clientWidth || 1) / (this.viewportEl.clientHeight || 1);
            this.orthoCamera.left = -radius * aspect;
            this.orthoCamera.right = radius * aspect;
            this.orthoCamera.top = radius;
            this.orthoCamera.bottom = -radius;
            this.orthoCamera.updateProjectionMatrix();
        }
    }

    public show() {
        if (this.isVisible) return;
        this.isVisible = true;

        if (this.cardEl) {
            this.cardEl.classList.remove('hidden');
        }

        if (this.miniWorld?.renderer) {
            this.miniWorld.renderer.enabled = true;
        }

        this.updateZoom();
        this.update();
    }

    public hide() {
        if (!this.isVisible) return;
        this.isVisible = false;

        if (this.cardEl) {
            this.cardEl.classList.add('hidden');
        }

        if (this.miniWorld?.renderer) {
            this.miniWorld.renderer.enabled = false;
        }
    }

    public update() {
        if (!this.isVisible || !this.orthoCamera || !this.world?.camera?.three) return;

        const mainCam = this.world.camera.three;

        // 1. Synchronize orthographic camera with player position
        mainCam.getWorldPosition(this.tempPos);
        this.orthoCamera.position.set(this.tempPos.x, this.tempPos.y, this.tempPos.z + 100);
        this.orthoCamera.lookAt(this.tempPos.x, this.tempPos.y, this.tempPos.z);
        this.orthoCamera.updateMatrixWorld();

        // 2. Compute camera heading angle (relative to +Y North)
        mainCam.getWorldDirection(this.tempDir);
        const angleRad = Math.atan2(this.tempDir.x, this.tempDir.y);
        const angleDeg = THREE.MathUtils.radToDeg(angleRad);

        if (this.playerMarkerEl) {
            this.playerMarkerEl.style.setProperty('--player-heading', `${angleDeg}deg`);
        }

        // 3. Update floor elevation badge
        if (this.elevationEl) {
            const sign = this.tempPos.z >= 0 ? '+' : '';
            this.elevationEl.textContent = `Z: ${sign}${this.tempPos.z.toFixed(1)}m`;
        }
    }

    public dispose() {
        this.hide();

        if (this.miniWorld) {
            try {
                const worlds = this.components.get(OBC.Worlds);
                worlds.delete(this.miniWorld);
            } catch (err) {
                console.warn('[MinimapController] Error deleting secondary world:', err);
            }
            this.miniWorld = null;
        }

        if (this.cardEl?.parentElement) {
            this.cardEl.parentElement.removeChild(this.cardEl);
            this.cardEl = null;
        }
    }
}
