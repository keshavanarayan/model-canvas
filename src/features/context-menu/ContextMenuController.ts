import * as THREE from 'three';
import { eventBus } from '../../shared/EventBus';
import contextMenuHtml from './context-menu.html?raw';
import './context-menu.css';

/**
 * ContextMenuController
 * Replaces default browser context menu with an AEC custom context menu.
 * Ignores right-click drag camera navigation and opens on right-click releases.
 */
export class ContextMenuController {
    private menuElement: HTMLElement | null = null;
    private isOpen = false;

    // Pointer Drag Tracking
    private rightDownX = 0;
    private rightDownY = 0;
    private isRightDragging = false;

    // State Tracking
    private hasSelectedMeshes = false;
    private currentLayout: 1 | 2 | 4 = 1;
    private currentCameraMode: 'Persp' | 'Ortho' | 'FPS' = 'Persp';
    private hiddenMeshes: Set<THREE.Mesh> = new Set();
    private world: any;

    constructor(world?: any) {
        this.world = world;
        this.mount();
        this.setupPointerListeners();
        this.setupEventBusListeners();
        this.setupActionHandlers();
    }

    private mount(): void {
        const existing = document.getElementById('app-context-menu');
        if (existing) {
            this.menuElement = existing;
            return;
        }

        const parent = document.getElementById('app') || document.body;
        const wrap = document.createElement('div');
        wrap.innerHTML = contextMenuHtml;
        this.menuElement = wrap.firstElementChild as HTMLElement;
        parent.appendChild(this.menuElement);
    }

    private setupPointerListeners(): void {
        window.addEventListener('pointerdown', (e: PointerEvent) => {
            if (e.button === 2) {
                this.rightDownX = e.clientX;
                this.rightDownY = e.clientY;
                this.isRightDragging = false;
            } else if (this.isOpen && this.menuElement && !this.menuElement.contains(e.target as Node)) {
                this.close();
            }
        });

        window.addEventListener('pointermove', (e: PointerEvent) => {
            if (e.buttons === 2 || (e.buttons & 2)) {
                const dx = Math.abs(e.clientX - this.rightDownX);
                const dy = Math.abs(e.clientY - this.rightDownY);
                if (dx > 6 || dy > 6) {
                    this.isRightDragging = true;
                }
            }
        });

        document.addEventListener('contextmenu', (e: MouseEvent) => {
            e.preventDefault();

            // Ignore right-click drags (orbit / pan)
            if (this.isRightDragging) {
                this.isRightDragging = false;
                return;
            }

            // Do not open if user is on landing screen
            if (document.body.classList.contains('is-landing')) {
                return;
            }

            this.openAt(e.clientX, e.clientY);
        });

        window.addEventListener('keydown', (e: KeyboardEvent) => {
            if (e.key === 'Escape' && this.isOpen) {
                this.close();
            }
        });

        window.addEventListener('resize', () => {
            if (this.isOpen) this.close();
        });
    }

    public openAt(clientX: number, clientY: number): void {
        if (!this.menuElement) return;

        this.updateContextState();

        const menuWidth = 230;
        const menuHeight = 360;
        let x = clientX;
        let y = clientY;

        if (x + menuWidth > window.innerWidth) {
            x = Math.max(8, window.innerWidth - menuWidth - 8);
        }
        if (y + menuHeight > window.innerHeight) {
            y = Math.max(8, window.innerHeight - menuHeight - 8);
        }

        this.menuElement.style.setProperty('--menu-x', `${x}px`);
        this.menuElement.style.setProperty('--menu-y', `${y}px`);
        this.menuElement.classList.remove('hidden');
        this.isOpen = true;
    }

    public close(): void {
        if (!this.menuElement || !this.isOpen) return;
        this.menuElement.classList.add('hidden');
        this.isOpen = false;
    }

    private updateContextState(): void {
        if (!this.menuElement) return;

        // Selection actions
        const focusBtn = document.getElementById('ctx-action-focus');
        const isolateBtn = document.getElementById('ctx-action-isolate');
        const hideBtn = document.getElementById('ctx-action-hide');

        if (focusBtn) focusBtn.classList.toggle('is-disabled', !this.hasSelectedMeshes);
        if (isolateBtn) isolateBtn.classList.toggle('is-disabled', !this.hasSelectedMeshes);
        if (hideBtn) hideBtn.classList.toggle('is-disabled', !this.hasSelectedMeshes);

        const ifcLabel = document.getElementById('ctx-label-export-ifc');
        if (ifcLabel) {
            ifcLabel.textContent = this.hasSelectedMeshes ? 'Export Selected to IFC4 (.ifc)' : 'Export Model to IFC4 (.ifc)';
        }

        // Layout checkmarks
        document.getElementById('ctx-check-layout-1')?.classList.toggle('hidden', this.currentLayout !== 1);
        document.getElementById('ctx-check-layout-2')?.classList.toggle('hidden', this.currentLayout !== 2);
        document.getElementById('ctx-check-layout-4')?.classList.toggle('hidden', this.currentLayout !== 4);

        // Camera mode indicators
        const perspItem = this.menuElement.querySelector('[data-action="camera-persp"]');
        const orthoItem = this.menuElement.querySelector('[data-action="camera-ortho"]');
        const fpsItem = this.menuElement.querySelector('[data-action="camera-fps"]');
        perspItem?.classList.toggle('active', this.currentCameraMode === 'Persp');
        orthoItem?.classList.toggle('active', this.currentCameraMode === 'Ortho');
        fpsItem?.classList.toggle('active', this.currentCameraMode === 'FPS');
    }

    private setupEventBusListeners(): void {
        eventBus.on('SELECT_MESHES', (data: { meshes: any[] }) => {
            this.hasSelectedMeshes = Boolean(data?.meshes && data.meshes.length > 0);
        });

        eventBus.on('DESELECT_GEOMETRY', () => {
            this.hasSelectedMeshes = false;
        });

        eventBus.on('VIEWPORT_LAYOUT_CHANGED', (data: { layout: 1 | 2 | 4 }) => {
            this.currentLayout = data.layout;
        });

        eventBus.on('CAMERA_MODE_CHANGED', (data: { mode: 'Persp' | 'Ortho' | 'FPS' }) => {
            this.currentCameraMode = data.mode;
        });

        eventBus.on('UI_NAVIGATE_HOME', () => {
            this.close();
            this.hiddenMeshes.clear();
        });

        eventBus.on('PROJECT_UNLOADED', () => {
            this.close();
            this.hiddenMeshes.clear();
        });
    }

    private setupActionHandlers(): void {
        if (!this.menuElement) return;

        this.menuElement.addEventListener('click', (e) => {
            const item = (e.target as HTMLElement).closest('.context-menu-item') as HTMLElement;
            if (!item || !item.dataset.action) return;

            const action = item.dataset.action;
            this.handleAction(action);
            this.close();
        });
    }

    private handleAction(action: string): void {
        switch (action) {
            case 'zoom-extents':
                eventBus.emit('UI_ZOOM_EXTENTS');
                break;
            case 'focus-selected':
                eventBus.emit('CAMERA_FOCUS_SELECTED');
                break;
            case 'layout-1':
                eventBus.emit('VIEWPORT_LAYOUT_SET', 1);
                break;
            case 'layout-2':
                eventBus.emit('VIEWPORT_LAYOUT_SET', 2);
                break;
            case 'layout-4':
                eventBus.emit('VIEWPORT_LAYOUT_SET', 4);
                break;
            case 'camera-persp':
                eventBus.emit('CAMERA_SET_MODE', 'Persp');
                break;
            case 'camera-ortho':
                eventBus.emit('CAMERA_SET_MODE', 'Ortho');
                break;
            case 'camera-fps':
                eventBus.emit('CAMERA_SET_MODE', 'FPS');
                break;
            case 'mode-textured':
                eventBus.emit('VIEW_MODE_SET', 'Textured');
                break;
            case 'mode-colors':
                eventBus.emit('VIEW_MODE_SET', 'Colors Only');
                break;
            case 'mode-arctic':
                eventBus.emit('VIEW_MODE_SET', 'Arctic');
                break;
            case 'mode-xray':
                eventBus.emit('VIEW_MODE_SET', 'X-Ray');
                break;
            case 'isolate-selected':
                this.isolateSelected();
                break;
            case 'hide-selected':
                this.hideSelected();
                break;
            case 'show-all':
                this.showAll();
                break;
            case 'deselect-all':
                eventBus.emit('DESELECT_GEOMETRY');
                break;
            case 'export-ifc':
                eventBus.emit('TRIGGER_IFC_EXPORT', { forceSelectedOnly: this.hasSelectedMeshes });
                break;
            case 'toggle-section':
                eventBus.emit('tool:activated', 'clipper');
                break;
            case 'toggle-measure':
                eventBus.emit('tool:activated', 'measurement');
                break;
            case 'open-sun':
                eventBus.emit('SUN_PANEL_TOGGLE');
                break;
            default:
                break;
        }
    }

    private hideSelected(): void {
        const selected = this.getSelectedMeshes();
        selected.forEach((mesh) => {
            mesh.visible = false;
            this.hiddenMeshes.add(mesh);
        });
        eventBus.emit('DESELECT_GEOMETRY');
    }

    private isolateSelected(): void {
        const selectedSet = new Set(this.getSelectedMeshes());
        if (selectedSet.size === 0 || !this.world?.scene?.three) return;

        this.world.scene.three.traverse((obj: THREE.Object3D) => {
            if (obj instanceof THREE.Mesh) {
                if (!selectedSet.has(obj)) {
                    obj.visible = false;
                    this.hiddenMeshes.add(obj);
                }
            }
        });
    }

    private showAll(): void {
        if (!this.world?.scene?.three) return;
        this.world.scene.three.traverse((obj: THREE.Object3D) => {
            if (obj instanceof THREE.Mesh) {
                obj.visible = true;
            }
        });
        this.hiddenMeshes.clear();
    }

    private getSelectedMeshes(): THREE.Mesh[] {
        // Query active highlighted meshes
        const meshes: THREE.Mesh[] = [];
        if (!this.world?.scene?.three) return meshes;

        this.world.scene.three.traverse((obj: THREE.Object3D) => {
            if (obj instanceof THREE.Mesh && obj.layers.isEnabled(1) && obj.visible) {
                meshes.push(obj);
            }
        });
        return meshes;
    }

    public dispose(): void {
        this.menuElement?.remove();
        this.menuElement = null;
    }
}
