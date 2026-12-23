import * as THREE from 'three';
import * as OBC from '@thatopen/components';
import { eventBus } from '../../../shared/EventBus';
import fpsHintHtml from './fps-hint-pill.html?raw';
import { MinimapController } from './MinimapController';

/**
 * WalkNavigationController
 * Controls first-person WASD walking navigation loop and HUD guidance.
 */
export class WalkNavigationController {
    private world: any;
    private isActive = false;
    private keysDown = new Set<string>();
    private animationFrameId: number | null = null;
    private lastTime = 0;
    private pillEl: HTMLElement | null = null;
    private minimap: MinimapController | null = null;
    private unsubModeChange: (() => void) | null = null;
    private unsubHome: (() => void) | null = null;
    private unsubHomeConfirmed: (() => void) | null = null;
    private unsubUnload: (() => void) | null = null;

    private readonly onKeyDownBound: (e: KeyboardEvent) => void;
    private readonly onKeyUpBound: (e: KeyboardEvent) => void;
    private readonly onBlurBound: () => void;

    constructor(world: any, components?: OBC.Components) {
        this.world = world;
        if (components) {
            this.minimap = new MinimapController(world, components);
        }
        this.onKeyDownBound = this.handleKeyDown.bind(this);
        this.onKeyUpBound = this.handleKeyUp.bind(this);
        this.onBlurBound = this.handleBlur.bind(this);

        this.mountPill();
        this.initListeners();
    }

    private mountPill() {
        if (!document.getElementById('fps-hint-pill')) {
            const container = document.createElement('div');
            container.innerHTML = fpsHintHtml;
            const element = container.firstElementChild as HTMLElement;
            if (element) {
                const parent = document.getElementById('app') || document.body;
                parent.appendChild(element);
                this.pillEl = element;
            }
        } else {
            this.pillEl = document.getElementById('fps-hint-pill');
        }
    }

    private initListeners() {
        this.unsubModeChange = eventBus.on('CAMERA_MODE_CHANGED', (data: { mode: 'Persp' | 'Ortho' | 'FPS' }) => {
            if (data.mode === 'FPS') {
                this.start();
            } else {
                this.stop();
            }
        });

        const handleHomeOrUnload = () => {
            this.stop();
            if (this.isActive) {
                this.exitFps();
            }
        };

        this.unsubHome = eventBus.on('UI_NAVIGATE_HOME', handleHomeOrUnload);
        this.unsubHomeConfirmed = eventBus.on('UI_NAVIGATE_HOME_CONFIRMED', handleHomeOrUnload);
        this.unsubUnload = eventBus.on('PROJECT_UNLOADED', handleHomeOrUnload);

        window.addEventListener('keydown', this.onKeyDownBound);
        window.addEventListener('keyup', this.onKeyUpBound);
        window.addEventListener('blur', this.onBlurBound);
    }

    public isFpsActive(): boolean {
        return this.isActive;
    }

    public exitFps(): void {
        eventBus.emit('CAMERA_SET_MODE', 'Persp');
    }

    public start(): void {
        if (this.isActive) return;
        this.isActive = true;
        this.keysDown.clear();
        this.lastTime = 0;

        if (this.pillEl) {
            this.pillEl.classList.remove('hidden');
        }

        this.minimap?.show();

        this.animationFrameId = requestAnimationFrame((t) => this.update(t));
    }

    public stop(): void {
        this.isActive = false;
        this.keysDown.clear();
        this.lastTime = 0;

        if (this.animationFrameId !== null) {
            cancelAnimationFrame(this.animationFrameId);
            this.animationFrameId = null;
        }

        if (this.pillEl) {
            this.pillEl.classList.add('hidden');
        }

        this.minimap?.hide();
    }

    private handleKeyDown(e: KeyboardEvent) {
        if (!this.isActive) return;

        const target = e.target as HTMLElement;
        if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
            return;
        }

        const code = e.code;
        const key = e.key.toLowerCase();

        // Prevent space bar page scrolling while in FPS walk mode
        if (code === 'Space') {
            e.preventDefault();
        }

        if (
            code === 'KeyW' || key === 'w' ||
            code === 'KeyA' || key === 'a' ||
            code === 'KeyS' || key === 's' ||
            code === 'KeyD' || key === 'd' ||
            code === 'KeyQ' || key === 'q' ||
            code === 'KeyE' || key === 'e' ||
            code === 'Space' ||
            code === 'ArrowUp' || code === 'ArrowDown' ||
            code === 'ArrowLeft' || code === 'ArrowRight' ||
            code === 'ShiftLeft' || code === 'ShiftRight' || e.shiftKey
        ) {
            this.keysDown.add(code || key);
        }
    }

    private handleKeyUp(e: KeyboardEvent) {
        if (!this.isActive) return;
        const code = e.code;
        const key = e.key.toLowerCase();
        this.keysDown.delete(code);
        this.keysDown.delete(key);
        if (!e.shiftKey) {
            this.keysDown.delete('ShiftLeft');
            this.keysDown.delete('ShiftRight');
        }
    }

    private handleBlur() {
        this.keysDown.clear();
    }

    private getBaseSpeed(): number {
        let maxDim = 30;
        try {
            const scene = this.world?.scene?.three;
            if (scene) {
                const box = new THREE.Box3().setFromObject(scene);
                if (!box.isEmpty() && !isNaN(box.min.x)) {
                    const size = box.getSize(new THREE.Vector3());
                    maxDim = Math.max(size.x, size.y, size.z);
                }
            }
        } catch {
            // Keep default fallback
        }
        return Math.max(1.5, maxDim / 25);
    }

    private update(timestamp: number) {
        if (!this.isActive) return;

        if (this.lastTime === 0) {
            this.lastTime = timestamp;
        }
        const delta = Math.min((timestamp - this.lastTime) / 1000, 0.1);
        this.lastTime = timestamp;

        const controls = this.world?.camera?.controls;
        if (controls && this.keysDown.size > 0 && delta > 0) {
            const baseSpeed = this.getBaseSpeed();
            const isSprint = this.keysDown.has('ShiftLeft') || this.keysDown.has('ShiftRight');
            const speed = baseSpeed * (isSprint ? 2.5 : 1.0);

            let moveForward = 0;
            let moveTruck = 0;
            let moveElevate = 0;

            if (this.keysDown.has('KeyW') || this.keysDown.has('w') || this.keysDown.has('ArrowUp')) {
                moveForward += 1;
            }
            if (this.keysDown.has('KeyS') || this.keysDown.has('s') || this.keysDown.has('ArrowDown')) {
                moveForward -= 1;
            }
            if (this.keysDown.has('KeyD') || this.keysDown.has('d') || this.keysDown.has('ArrowRight')) {
                moveTruck += 1;
            }
            if (this.keysDown.has('KeyA') || this.keysDown.has('a') || this.keysDown.has('ArrowLeft')) {
                moveTruck -= 1;
            }
            if (this.keysDown.has('KeyQ') || this.keysDown.has('q') || this.keysDown.has('Space')) {
                moveElevate += 1;
            }
            if (this.keysDown.has('KeyE') || this.keysDown.has('e')) {
                moveElevate -= 1;
            }

            if (moveForward !== 0) {
                controls.forward(moveForward * speed * delta, false);
            }
            if (moveTruck !== 0) {
                controls.truck(moveTruck * speed * delta, 0, false);
            }
            if (moveElevate !== 0) {
                controls.elevate(moveElevate * speed * delta, false);
            }
        }

        this.minimap?.update();

        this.animationFrameId = requestAnimationFrame((t) => this.update(t));
    }

    public dispose() {
        this.stop();
        if (this.minimap) {
            this.minimap.dispose();
            this.minimap = null;
        }
        if (this.unsubModeChange) {
            this.unsubModeChange();
            this.unsubModeChange = null;
        }
        if (this.unsubHome) {
            this.unsubHome();
            this.unsubHome = null;
        }
        if (this.unsubHomeConfirmed) {
            this.unsubHomeConfirmed();
            this.unsubHomeConfirmed = null;
        }
        if (this.unsubUnload) {
            this.unsubUnload();
            this.unsubUnload = null;
        }
        window.removeEventListener('keydown', this.onKeyDownBound);
        window.removeEventListener('keyup', this.onKeyUpBound);
        window.removeEventListener('blur', this.onBlurBound);

        if (this.pillEl && this.pillEl.parentElement) {
            this.pillEl.parentElement.removeChild(this.pillEl);
            this.pillEl = null;
        }
    }
}
