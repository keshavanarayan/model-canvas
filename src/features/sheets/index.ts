import { type Feature, type FeatureContext } from '../index';
import { eventBus } from '../../shared/EventBus';
import type { RvtSheet } from '../../shared/Types';
import { SheetsPanel } from './SheetsPanel';
import './sheets.css';

export { SheetsPanel };

/**
 * SheetsFeature
 * Standalone 2D Revit Sheets viewer supporting Markup, Scale-Aware Measurement,
 * SVG Export, Zoom Extents, and Viewport Open-in-3D workflows.
 */
export const SheetsFeature: Feature = {
    id: 'rvt-sheets',

    init: (context: FeatureContext) => {
        const panel = new SheetsPanel(context.world, context.container, context.assetManager);
        let currentModel: any = null;
        let currentIsRevit = false;

        const unsubLoaded = eventBus.on('PROJECT_LOADED', (data: any) => {
            if (data?.incremental) return;
            currentModel = data?.model || null;
            const sheets = Array.isArray(data?.model?.userData?.sheets)
                ? (data.model.userData.sheets as RvtSheet[])
                : [];
            const fmt = String(data?.project?.format || data?.model?.userData?.format || '').trim().toLowerCase();
            const nameOrUrl = String(data?.project?.name || data?.project?.file_url || data?.model?.name || '').toLowerCase();
            const isRevit = fmt === 'rvt' || fmt === 'revit' || nameOrUrl.includes('.rvt') || (!fmt && sheets.length > 0);
            currentIsRevit = isRevit;
            panel.setModelAndSheets(data?.model || null, sheets, isRevit);
        });

        const unsubMetadata = eventBus.on('PROJECT_METADATA_UPDATED', (data: any) => {
            if (data?.model !== currentModel || data?.section !== 'sheets') return;
            panel.setModelAndSheets(currentModel, currentModel?.userData?.sheets, currentIsRevit);
        });

        const unsubToggle = eventBus.on('TOGGLE_RVT_SHEETS', () => {
            panel.toggle();
        });

        const unsubSelectSheet = eventBus.on('SHEET_SELECT', (sheetIndex: number) => {
            const sheets = Array.isArray(currentModel?.userData?.sheets)
                ? (currentModel.userData.sheets as RvtSheet[])
                : [];
            const target = sheets[sheetIndex];
            if (target && typeof target.id === 'number') {
                if (!panel.isSheetsOpen()) panel.open();
                void panel.navigateToSheetView(target.id);
            }
        });

        const unsubTool = eventBus.on('tool:activated', (toolId: string | null) => {
            const isMeasure = toolId === 'measure' || toolId === 'measurement';
            panel.setMeasurementEnabled(isMeasure && panel.isSheetsOpen());
        });

        const unsubSheetsMode = eventBus.on('SHEETS_MODE_CHANGED', ({ open }: { open: boolean }) => {
            if (!open) {
                panel.setMeasurementEnabled(false);
            } else if (document.getElementById('btn-measurement')?.classList.contains('active')) {
                panel.setMeasurementEnabled(true);
            }
        });

        const unsubZoom = eventBus.on('UI_ZOOM_EXTENTS', () => {
            if (panel.isSheetsOpen()) {
                panel.fitToActiveSheet();
            }
        });

        const unsubGetSheetCtx = eventBus.on('GET_ACTIVE_SHEET_CONTEXT', (callback: (ctx: any) => void) => {
            if (typeof callback === 'function') {
                callback(panel.getActiveSheetContext());
            }
        });

        const unsubNavigateSheet = eventBus.on('NAVIGATE_TO_SHEET_MARKUP', async (payload: {
            sheetId: number;
            viewBox?: { x: number; y: number; w: number; h: number } | null;
            onReady?: () => void;
        }) => {
            if (!payload || typeof payload.sheetId !== 'number') return;
            await panel.navigateToSheetView(payload.sheetId, payload.viewBox);
            payload.onReady?.();
        });

        const unsubCloseSheets = eventBus.on('CLOSE_RVT_SHEETS', () => {
            if (panel.isSheetsOpen()) {
                panel.close();
            }
        });

        const clearSheets = () => {
            currentModel = null;
            currentIsRevit = false;
            panel.clear();
        };

        const unsubUnloaded = eventBus.on('PROJECT_UNLOADED', clearSheets);
        const unsubHome = eventBus.on('UI_NAVIGATE_HOME', clearSheets);

        return () => {
            unsubLoaded();
            unsubMetadata();
            unsubToggle();
            unsubSelectSheet();
            unsubTool();
            unsubSheetsMode();
            unsubZoom();
            unsubGetSheetCtx();
            unsubNavigateSheet();
            unsubCloseSheets();
            unsubUnloaded();
            unsubHome();
            panel.dispose();
        };
    }
};
