import type { Feature } from '../index';
import { MeasurementManager } from './MeasurementManager';
import { eventBus } from '../../shared/EventBus';
import { showToast } from '../../shared/DOMUtils';
import { hasPendingSceneBVH, warmSceneBVH } from '../../shared/BvhUtils';
import './measurement.css';

/**
 * Measurement Feature
 * Provides tools for measuring distances in 3D using magnet snapping.
 */
export const MeasurementFeature: Feature = {
    id: 'measurement',
    
    init: (context) => {
        const { world, container } = context;
        
        // 1. Initialize Management Logic
        const measurementManager = new MeasurementManager();
        measurementManager.world = world;

        // 2. Respond to Tool Activation
        let isPreparingBvh = false;
        const triggerBackgroundBvhWarm = () => {
            if (hasPendingSceneBVH(world) && !isPreparingBvh) {
                isPreparingBvh = true;
                warmSceneBVH(world)
                    .catch((err) => {
                        console.warn('[MeasurementFeature] Error warming scene BVH in background:', err);
                    })
                    .finally(() => {
                        isPreparingBvh = false;
                    });
            }
        };

        const unsubTool = eventBus.on('tool:activated', (toolId: string | null) => {
            const isMe = toolId === 'measurement' || toolId === 'measure';
            const inSheetsMode = typeof document !== 'undefined' && document.body.classList.contains('is-sheets-mode');

            if (isMe && !inSheetsMode) {
                // Enable tool immediately without blocking the UI
                measurementManager.enabled = true;
                showToast('Measurement Tool: ON', 'info');
                triggerBackgroundBvhWarm();
            } else if (measurementManager.enabled) {
                measurementManager.enabled = false;
            }
        });

        const unsubSheetsMode = eventBus.on('SHEETS_MODE_CHANGED', ({ open }: { open: boolean }) => {
            if (open && measurementManager.enabled) {
                measurementManager.enabled = false;
            }
        });

        // Pre-warm BVH during idle time in background so measurement is accelerated ahead of time
        const unsubProjectLoaded = eventBus.on('PROJECT_LOADED', () => {
            const schedule = (window as any).requestIdleCallback || ((cb: () => void) => setTimeout(cb, 800));
            schedule(() => {
                triggerBackgroundBvhWarm();
            });
        });

        // 3. User Interaction Logic
        let pointerStartX = 0;
        let pointerStartY = 0;

        const onPointerDown = (e: PointerEvent) => {
            pointerStartX = e.clientX;
            pointerStartY = e.clientY;
        };

        const onClick = (e: MouseEvent) => {
            if (measurementManager.enabled) {
                const deltaX = Math.abs(e.clientX - pointerStartX);
                const deltaY = Math.abs(e.clientY - pointerStartY);
                if (deltaX > 8 || deltaY > 8) return;
                measurementManager.handleClick(e, container);
            }
        };

        const onMouseMove = (e: MouseEvent) => {
            if (measurementManager.enabled) {
                measurementManager.updatePreview(e, container);
            }
        };

        container.addEventListener('pointerdown', onPointerDown);
        container.addEventListener('click', onClick);
        container.addEventListener('mousemove', onMouseMove);

        const onKeyDown = (e: KeyboardEvent) => {
            if (!measurementManager.enabled) return;
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                measurementManager.cancelCurrent();
            } else if (e.key === 'Enter') {
                e.preventDefault();
                e.stopPropagation();
                if (measurementManager.measureMode === 'volume') {
                    if (measurementManager.isVolumeExtruding()) {
                        measurementManager.commitVolume();
                    } else if (measurementManager.canCloseVolumeFootprint()) {
                        measurementManager.closeVolumeFootprint();
                    }
                } else if (measurementManager.measureMode === 'area') {
                    if (measurementManager.canCloseLoop()) {
                        measurementManager.closeLoop();
                    }
                } else if (measurementManager.measureMode !== 'clearance' && measurementManager.measureMode !== 'elevation') {
                    measurementManager.finishPolyline();
                }
            } else if (e.key === 'c' || e.key === 'C') {
                if (measurementManager.measureMode === 'volume' && measurementManager.canCloseVolumeFootprint()) {
                    e.preventDefault();
                    e.stopPropagation();
                    measurementManager.closeVolumeFootprint();
                } else if (measurementManager.canCloseLoop()) {
                    e.preventDefault();
                    e.stopPropagation();
                    measurementManager.closeLoop();
                }
            }
        };
        window.addEventListener('keydown', onKeyDown);

        const onDblClick = (e: MouseEvent) => {
            if (measurementManager.enabled) {
                e.preventDefault();
                e.stopPropagation();
                if (measurementManager.measureMode === 'volume') {
                    if (measurementManager.canCloseVolumeFootprint()) {
                        measurementManager.closeVolumeFootprint();
                    } else if (measurementManager.isVolumeExtruding()) {
                        measurementManager.commitVolume();
                    }
                } else if (measurementManager.measureMode === 'area') {
                    if (measurementManager.canCloseLoop()) {
                        measurementManager.closeLoop();
                    }
                } else if (measurementManager.measureMode !== 'clearance' && measurementManager.measureMode !== 'elevation') {
                    measurementManager.finishPolyline();
                }
            }
        };
        container.addEventListener('dblclick', onDblClick);

        // 4. Units & Mode Coordination
        const unsubSetMode = eventBus.on('MEASURE_SET_MODE', (data: { mode: any }) => {
            measurementManager.measureMode = data.mode;
            measurementManager.cancelCurrent();
            eventBus.emit('MEASURE_MODE_CHANGED', { mode: data.mode });
        });

        const unsubToggleDeltas = eventBus.on('MEASURE_TOGGLE_DELTAS', (data: { showDeltas: boolean }) => {
            measurementManager.showDeltas = !!data.showDeltas;
            measurementManager.updateLabels();
        });

        const unsubUnits = eventBus.on('PROJECT_UNITS_UPDATED', (data: { units: number }) => {
            measurementManager.modelUnitId = data.units;
            measurementManager.updateLabels();
        });

        const unsubUnitToggle = eventBus.on('TOGGLE_UNIT_MODE', (mode: any) => {
            measurementManager.currentUnitMode = mode;
            measurementManager.updateLabels();
        });

        const unsubDeleteAll = eventBus.on('DELETE_ALL_MEASUREMENTS', () => {
            measurementManager.deleteAll();
            showToast('Measurements cleared.', 'info');
        });

        const handleHomeOrUnload = () => {
            measurementManager.deleteAll();
        };

        const unsubUnload = eventBus.on('PROJECT_UNLOADED', handleHomeOrUnload);
        const unsubHome = eventBus.on('UI_NAVIGATE_HOME', handleHomeOrUnload);

        // Cleanup
        return () => {
            container.removeEventListener('pointerdown', onPointerDown);
            container.removeEventListener('click', onClick);
            container.removeEventListener('mousemove', onMouseMove);
            window.removeEventListener('keydown', onKeyDown);
            container.removeEventListener('dblclick', onDblClick);
            unsubTool();
            unsubSheetsMode();
            unsubProjectLoaded();
            unsubSetMode();
            unsubToggleDeltas();
            unsubUnits();
            unsubUnitToggle();
            unsubDeleteAll();
            unsubUnload();
            unsubHome();
            measurementManager.deleteAll();
        };
    }
};
