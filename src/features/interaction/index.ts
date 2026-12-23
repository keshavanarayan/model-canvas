import * as THREE from 'three';
import { type Feature, type FeatureContext } from '..';
import { SelectionManager } from './SelectionManager';
import { MarqueeSelectionController } from './MarqueeSelectionController';
import { PropertiesPanel } from './PropertiesPanel';
import { type RoomTagMetadata } from '../../shared/Types';
import { eventBus } from '../../shared/EventBus';
import './interaction.css';

/**
 * InteractionFeature
 * Manages 3D object selection, highlighting, metadata display,
 * and related keyboard shortcuts (F for Focus, Esc for Deselect).
 */
export const InteractionFeature: Feature = {
    id: 'interaction',

    init: (context: FeatureContext) => {
        const { world, container } = context;

        // 1. Core Logic
        const selectionManager = new SelectionManager(world);
        const marqueeController = new MarqueeSelectionController(world, container, selectionManager);
        
        let loadedModel: THREE.Object3D | null = null;
        let isSelectionEnabled = true;

        // 2. UI View
        const propertiesPanel = new PropertiesPanel(selectionManager, null, {
            getLoadedModel: () => loadedModel,
            onZoomRequest: () => {
                eventBus.emit('CAMERA_FOCUS_SELECTED');
            }
        });

        // --- Event Coordination ---

        // Track the main model for property lookup
        eventBus.on('PROJECT_LOADED', (params: { model: THREE.Object3D }) => {
            loadedModel = params.model;
        });

        eventBus.on('PROJECT_UNLOADED', () => {
            loadedModel = null;
            selectionManager.clear();
            propertiesPanel.hide();
        });

        // Sync with tool state (Only allow picking if no other specialized tool is active)
        eventBus.on('tool:activated', (toolId: string | null) => {
            // If toolId is 'highlight', we DEFINITELY want selection.
            // If toolId is null, we usually want selection as an idle state.
            // If toolId is 'measure' or 'clipper', we might want to disable it to avoid click conflicts.
            isSelectionEnabled = (toolId === null || toolId === 'highlight');
            
            if (toolId === null) {
                selectionManager.clear();
                propertiesPanel.hide();
            }
        });

        // --- Interaction Logic ---
        let pointerStartX = 0;
        let pointerStartY = 0;

        const handlePointerDown = (e: PointerEvent) => {
            pointerStartX = e.clientX;
            pointerStartY = e.clientY;
        };

        const setOrbitPivotToMeshes = (meshes: any[]) => {
            if (!meshes || meshes.length === 0) return;
            const controls = world.camera?.controls as any;
            if (!controls || typeof controls.setOrbitPoint !== 'function') return;

            const box = new THREE.Box3();
            const scratch = new THREE.Box3();
            for (const mesh of meshes) {
                if (!mesh || !(mesh instanceof THREE.Object3D)) continue;
                mesh.updateWorldMatrix(true, false);
                const geo = (mesh as any).geometry;
                if (geo) {
                    if (!geo.boundingBox) geo.computeBoundingBox();
                    if (geo.boundingBox) {
                        if (mesh instanceof THREE.InstancedMesh && mesh.userData._selectedInstanceMatrix) {
                            scratch.copy(geo.boundingBox).applyMatrix4(mesh.userData._selectedInstanceMatrix);
                        } else {
                            scratch.copy(geo.boundingBox).applyMatrix4(mesh.matrixWorld);
                        }
                        if (!scratch.isEmpty() && Number.isFinite(scratch.min.x)) {
                            box.union(scratch);
                        }
                    }
                }
            }

            if (box.isEmpty() || !Number.isFinite(box.min.x)) return;
            const center = new THREE.Vector3();
            box.getCenter(center);

            if (!Number.isFinite(center.x) || !Number.isFinite(center.y) || !Number.isFinite(center.z)) return;
            controls.setOrbitPoint(center.x, center.y, center.z);
        };

        const handleContainerClick = (e: MouseEvent) => {
            if (!isSelectionEnabled) return;
            if ((e.target as HTMLElement | null)?.closest('.room-tag-pill')) return;

            // Discard clicks caused by dragging or orbiting on touchscreens
            const deltaX = Math.abs(e.clientX - pointerStartX);
            const deltaY = Math.abs(e.clientY - pointerStartY);
            if (deltaX > 8 || deltaY > 8) return;
            
            const isMulti = e.shiftKey || e.ctrlKey || e.metaKey;
            const picked = selectionManager.pick(e, container);
            if (picked) {
                selectionManager.select(picked, isMulti);
                const selectedList = Array.from(selectionManager.selectedMeshes);
                propertiesPanel.showSelection(selectedList);
                setOrbitPivotToMeshes(selectedList);
            } else {
                if (!isMulti) {
                    selectionManager.clear();
                    propertiesPanel.hide();
                    // Orbit pivot remains unchanged at the previously selected object center
                }
            }
        };

        container.addEventListener('pointerdown', handlePointerDown);
        container.addEventListener('click', handleContainerClick);

        // --- Centralized Event Listeners ---
        const unsubDeselect = eventBus.on('DESELECT_GEOMETRY', () => {
            selectionManager.clear();
            propertiesPanel.hide();
        });

        const unsubSelectMeshes = eventBus.on('SELECT_MESHES', (data: { meshes: any[]; multiSelect?: boolean; centerCamera?: boolean; isAlreadySelected?: boolean }) => {
            const meshes = (data.meshes || []).filter(m => m && (m instanceof THREE.Object3D));
            if (meshes.length === 0) {
                if (!data.multiSelect) {
                    selectionManager.clear();
                    propertiesPanel.hide();
                }
                return;
            }
            if (!data.isAlreadySelected) {
                if (data.multiSelect) {
                    selectionManager.selectBatch(meshes, true);
                } else {
                    selectionManager.selectBatch(meshes, false);
                }
            }
            const selectedList = Array.from(selectionManager.selectedMeshes);
            propertiesPanel.showSelection(selectedList);
            if (data.centerCamera !== false) {
                setOrbitPivotToMeshes(selectedList);
            }
        });

        const unsubHover = eventBus.on('HOVER_MESHES', (data: { meshes: any[] }) => {
            const meshes = (data.meshes || []).filter(m => m && (m instanceof THREE.Object3D));
            selectionManager.setHover(meshes);
        });

        const unsubClearHover = eventBus.on('CLEAR_HOVER', () => {
            selectionManager.clearHover();
        });

        const unsubRoomSelected = eventBus.on('ROOM_TAG_SELECTED', (tag: RoomTagMetadata) => {
            if (!tag) return;
            selectionManager.clear();
            propertiesPanel.showRoomMetadata(tag);
        });

        const unsubFocus = eventBus.on('CAMERA_FOCUS_SELECTED', (data?: { meshes?: any[]; box?: any }) => {
            let meshes: any[] = [];
            if (data?.meshes && Array.isArray(data.meshes) && data.meshes.length > 0) {
                meshes = data.meshes.filter(m => m && (m instanceof THREE.Object3D));
            } else {
                meshes = Array.from(selectionManager.selectedMeshes);
            }

            if (meshes.length === 0 && !data?.box) return;
            if (!world.camera?.controls) return;

            let box: THREE.Box3;
            if (data?.box && data.box instanceof THREE.Box3) {
                box = data.box;
            } else {
                box = new THREE.Box3();
                const scratch = new THREE.Box3();
                meshes.forEach(m => {
                    m.updateWorldMatrix(true, false);
                    const geo = (m as any).geometry;
                    if (geo) {
                        if (!geo.boundingBox) geo.computeBoundingBox();
                        if (geo.boundingBox) {
                            if (m instanceof THREE.InstancedMesh && m.userData._selectedInstanceMatrix) {
                                scratch.copy(geo.boundingBox).applyMatrix4(m.userData._selectedInstanceMatrix);
                            } else {
                                scratch.copy(geo.boundingBox).applyMatrix4(m.matrixWorld);
                            }
                            if (!scratch.isEmpty() && Number.isFinite(scratch.min.x)) {
                                box.union(scratch);
                            }
                        }
                    }
                });
            }

            if (!box.isEmpty()) {
                const size = box.getSize(new THREE.Vector3());
                const maxDim = Math.max(size.x, size.y, size.z, 0.1);

                const threeCamera = world.camera.three as THREE.PerspectiveCamera;
                if (threeCamera && threeCamera.isPerspectiveCamera) {
                    threeCamera.near = Math.max(0.01, maxDim / 5000);
                    threeCamera.far = Math.max(2000, maxDim * 50);
                    threeCamera.updateProjectionMatrix();
                }

                (world.camera.controls as any).fitToBox(box, true, {
                    paddingTop: maxDim * 0.15,
                    paddingBottom: maxDim * 0.15,
                    paddingLeft: maxDim * 0.15,
                    paddingRight: maxDim * 0.15,
                });
            }
        });

        // --- Cleanup ---

        return () => {
            unsubDeselect();
            unsubSelectMeshes();
            unsubHover();
            unsubClearHover();
            unsubRoomSelected();
            unsubFocus();
            container.removeEventListener('pointerdown', handlePointerDown);
            container.removeEventListener('click', handleContainerClick);
            marqueeController.dispose();
            selectionManager.clear();
            propertiesPanel.hide();
        };
    }
};
