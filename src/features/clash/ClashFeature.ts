import * as THREE from 'three';
import type { Feature, FeatureContext } from '../index';
import { eventBus, showToast } from '../../shared/EventBus';
import { SceneClashVisualizer } from './SceneClashVisualizer';
import { ClashStatusModal, ClashModalController } from './ClashModalController';
import { ClashInspectorView } from './ClashInspectorView';

/**
 * ClashFeature
 * Dedicated lifecycle controller and event subscriber for geometric clash detection in Prevue.
 * Runs completely independent of MCP remote bridge state.
 */
export const ClashFeature: Feature = {
  id: 'clash',

  init: (context: FeatureContext) => {
    const { world } = context;
    const clashVisualizer = new SceneClashVisualizer(world);
    const clashInspectorView = new ClashInspectorView();
    let activeModelData: { project?: any; model?: THREE.Object3D; units?: any; docStrings?: any[] } | null = null;

    ClashModalController.init(world, () => activeModelData?.model || null);

    const unsubOpenClashModal = eventBus.on('UI_OPEN_CLASH_MODAL', () => {
      ClashModalController.openClashModal();
    });

    const unsubProject = eventBus.on('PROJECT_LOADED', (data: any) => {
      activeModelData = data;
      clashInspectorView.setProject(data?.project || null);
    });

    const unsubUnload = eventBus.on('PROJECT_UNLOADED', () => {
      activeModelData = null;
      clashVisualizer.clearAll();
      clashInspectorView.reset();
      clashInspectorView.setProject(null);
      ClashStatusModal.hide();
    });

    const unsubHome = eventBus.on('UI_NAVIGATE_HOME', () => {
      clashVisualizer.clearAll();
      clashInspectorView.reset();
      clashInspectorView.setProject(null);
      ClashStatusModal.hide();
    });

    const unsubRunClash = eventBus.on('UI_RUN_CLASH_DETECTION', (payload?: {
      layerA?: string;
      layerB?: string;
      betweenModelsOnly?: boolean;
      tolerance?: number;
    }) => {
      const meshes = Array.from(world.meshes || []) as THREE.Mesh[];
      if (meshes.length < 2) {
        showToast('At least two meshes are required for clash detection.', 'warning');
        return;
      }

      const betweenModelsOnly = !!payload?.betweenModelsOnly;
      const layerA = payload?.layerA;
      const layerB = payload?.layerB;
      const tolerance = typeof payload?.tolerance === 'number' ? payload.tolerance : 0;
      const escapeRegExp = (str: string) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const srcPattern = layerA ? `^${escapeRegExp(layerA)}$` : undefined;
      const tgtPattern = layerB ? `^${escapeRegExp(layerB)}$` : undefined;

      const tolSuffix = tolerance !== 0 ? ` (Tolerance: ${tolerance > 0 ? '+' : ''}${tolerance.toFixed(3)}m)` : '';
      const targetSubtext = layerA && layerB
        ? `Testing '${layerA}' against '${layerB}'${tolSuffix}`
        : betweenModelsOnly
          ? `Testing between federated models${tolSuffix}`
          : `Testing visible layers${tolSuffix}`;

      // Show non-intrusive floating status modal
      ClashStatusModal.showProcessing('Clash Detection Processing...', targetSubtext);

      (async () => {
        try {
          const clashes = await clashVisualizer.computeLiveMeshClashesAsync(
            activeModelData,
            srcPattern,
            tgtPattern,
            Infinity,
            betweenModelsOnly,
            tolerance,
            (pct) => {
              ClashStatusModal.showProcessing(`Clash Detection (${pct}%)`, targetSubtext);
            }
          );

          const targetSummary = clashes.length > 0
            ? (layerA && layerB
                ? `Detected ${clashes.length} collision(s) between '${layerA}' and '${layerB}'${tolSuffix}.`
                : `Detected ${clashes.length} collision(s) ${betweenModelsOnly ? 'between models' : 'between layers'}${tolSuffix}.`)
            : (layerA && layerB
                ? `Zero collisions found between '${layerA}' and '${layerB}'${tolSuffix}.`
                : `Zero collisions found ${betweenModelsOnly ? 'between models' : 'between active layers'}${tolSuffix}.`);

          clashVisualizer.highlightClashes(activeModelData, {
            totalClashes: clashes.length,
            clashes,
            summary: targetSummary,
          });

          if (clashes.length === 0) {
            ClashStatusModal.showZero(targetSummary);
          } else {
            ClashStatusModal.showResult(clashes.length, targetSummary);
          }
        } catch (err) {
          console.error('[ClashFeature] Error computing clashes in worker:', err);
          ClashStatusModal.hide();
          showToast('Failed to complete clash detection.', 'warning');
        }
      })();
    });

    const unsubFocusClash = eventBus.on('FOCUS_CLASH_POINT', ({ point }: { point: [number, number, number] }) => {
      if (!Array.isArray(point) || point.length < 3 || !Number.isFinite(point[0]) || !Number.isFinite(point[1]) || !Number.isFinite(point[2]) || !world.camera?.controls) return;
      const targetPos = new THREE.Vector3(point[0], point[1], point[2]);
      const camPos = targetPos.clone().add(new THREE.Vector3(4, 4, 4));
      (world.camera.controls as any).setLookAt(camPos.x, camPos.y, camPos.z, targetPos.x, targetPos.y, targetPos.z, true);
    });

    const unsubToggleClashGhost = eventBus.on('UI_TOGGLE_CLASH_GHOST', ({ enabled }: { enabled: boolean }) =>
      clashVisualizer.toggleGhost(enabled)
    );
    const unsubIsolateClash = eventBus.on('UI_ISOLATE_CLASH', ({ clash }: { clash: any }) =>
      clashVisualizer.isolateClash(clash)
    );
    const unsubIsolateAllClashes = eventBus.on('UI_ISOLATE_ALL_CLASHES', ({ clashes }: { clashes: any[] }) =>
      clashVisualizer.isolateAllClashes(clashes)
    );
    const unsubRestoreClashes = eventBus.on('UI_RESTORE_CLASH_VISIBILITY', () =>
      clashVisualizer.restoreClashMaterialsAndVisibility()
    );
    const unsubClearClashes = eventBus.on('UI_CLEAR_CLASHES', () => clashVisualizer.clearAll());

    return () => {
      unsubOpenClashModal();
      unsubProject();
      unsubUnload();
      unsubHome();
      unsubRunClash();
      unsubFocusClash();
      unsubIsolateClash();
      unsubIsolateAllClashes();
      unsubRestoreClashes();
      unsubClearClashes();
      unsubToggleClashGhost();
      clashVisualizer.dispose();
      ClashStatusModal.hide();
    };
  },
};
