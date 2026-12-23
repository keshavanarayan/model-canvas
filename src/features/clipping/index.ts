import { type Feature, type FeatureContext } from '../index';
import { eventBus } from '../../shared/EventBus';
import { ClippedEdgesManager } from './ClippedEdgesManager';
import { SectionBoxController } from './SectionBoxController';

/**
 * ClippingFeature
 * Enables 6-sided 3D Section Box clipping with real-time BVH cut edges and solid hatch fills.
 * Controlled via interactive 3D draggable face handles and range sliders.
 */
export const ClippingFeature: Feature = {
    id: 'clipping',

    init: (context: FeatureContext) => {
        const { world, container } = context;

        // Prevue BVH Cut Edges: Real-time section outlines across Rhino, SketchUp, and IFC models
        const clippedEdgesManager = new ClippedEdgesManager(world);

        // Prevue 3D Section Box Controller
        const sectionBoxController = new SectionBoxController(world, container, clippedEdgesManager);

        // --- State Coordination ---

        const unsubTool = eventBus.on('tool:activated', (toolId) => {
            const isMe = toolId === 'clipper';
            sectionBoxController.setActive(isMe);
        });

        const btnClear = document.getElementById('btn-clipper-clear');
        if (btnClear) {
            btnClear.onclick = (e) => {
                e.stopPropagation();
                sectionBoxController.remove();
            };
        }

        const btnToggle = document.getElementById('btn-clipper-toggle');
        if (btnToggle) {
            btnToggle.onclick = (e) => {
                e.stopPropagation();
                sectionBoxController.toggleSlicing();
            };
        }

        const unsubExportDxf = eventBus.on('SECTION_EXPORT_DXF', (data?: { projectName?: string }) => {
            const titleEl = document.getElementById('header-project-title');
            const name = data?.projectName || titleEl?.textContent?.trim() || 'Prevue';
            sectionBoxController.exportCutVectors('dxf', name);
        });

        // Programmatic clearing & remove (triggered by Delete / Backspace key or events)
        const unsubClear = eventBus.on('CLEAR_CLIPPING_PLANES', () => {
            sectionBoxController.remove();
        });

        const unsubReset = eventBus.on('RESET_SECTION_BOX', () => {
            sectionBoxController.reset();
        });

        const unsubFlip = eventBus.on('FLIP_CLIPPING_PLANES', () => {
            sectionBoxController.toggleInvertAxis('z');
        });

        // Programmatic Fit Selection
        const unsubFitSelection = eventBus.on('SECTION_BOX_FIT_SELECTION', (data?: { meshes?: any[] }) => {
            eventBus.emit('tool:activated', 'clipper');
            sectionBoxController.setActive(true);
            sectionBoxController.fitSelection(data?.meshes);
        });

        // Sync model extents whenever a new project is loaded
        const unsubProject = eventBus.on('PROJECT_LOADED', () => {
            clippedEdgesManager.clear();
            sectionBoxController.updateModelBoundsFromScene();
        });

        // Programmatic Storey Elevation Slicing
        const unsubSlice = eventBus.on('SLICE_STOREY_ELEVATION', ({ elevation, name, flip, offset }: { elevation: number; name: string; flip?: boolean; offset?: number }) => {
            if (typeof elevation !== 'number') return;
            eventBus.emit('tool:activated', 'clipper');
            sectionBoxController.setActive(true);
            const cutOffset = typeof offset === 'number' ? offset : 1.4;
            sectionBoxController.sliceStorey(elevation, name || 'Storey', Boolean(flip), cutOffset);
        });

        // State query for markup and viewpoint persistence
        const unsubGetState = eventBus.on('GET_SECTION_BOX_STATE', (callback?: (state: any) => void) => {
            if (typeof callback === 'function') {
                callback(sectionBoxController.getSectionBoxState());
            }
        });

        // State restoration when comment or markup note is selected
        const unsubRestoreState = eventBus.on('RESTORE_SECTION_BOX_STATE', (state: any) => {
            if (state) {
                eventBus.emit('tool:activated', 'clipper');
                sectionBoxController.restoreSectionBoxState(state);
            }
        });

        const handleHomeOrUnload = () => {
            sectionBoxController.setActive(false);
            sectionBoxController.setSlicingEnabled(false);
            sectionBoxController.reset();
        };

        const unsubUnload = eventBus.on('PROJECT_UNLOADED', handleHomeOrUnload);
        const unsubHome = eventBus.on('UI_NAVIGATE_HOME', handleHomeOrUnload);

        // --- Cleanup ---
        return () => {
            unsubTool();
            unsubSlice();
            unsubGetState();
            unsubRestoreState();
            unsubExportDxf();
            unsubClear();
            unsubReset();
            unsubFlip();
            unsubFitSelection();
            unsubProject();
            unsubUnload();
            unsubHome();
            sectionBoxController.dispose();
            clippedEdgesManager.dispose();
        };
    }
};

export { SectionBoxController };
