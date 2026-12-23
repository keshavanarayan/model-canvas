import * as THREE from 'three';
import type * as OBC from '@thatopen/components';
import { eventBus, showToast } from '../../shared/EventBus';
import { bindModalBackdrop, escapeHTML } from '../../shared/DOMUtils';
import { ClashDetectionService } from './ClashDetectionService';

import statusHtml from './clash-status-modal.html?raw';

/**
 * ClashStatusModal
 * Manages the floating, non-intrusive status modal for geometric clash detection.
 * Provides live progress feedback and displays zero-clash or clash-count results
 * without interrupting 3D scene interaction.
 */
export class ClashStatusModal {
  private static mounted = false;
  private static dismissTimeout: any = null;

  public static mount() {
    if (this.mounted || document.getElementById('clash-status-modal')) {
      this.mounted = true;
      return;
    }
    const temp = document.createElement('div');
    temp.innerHTML = statusHtml;
    const el = temp.firstElementChild as HTMLElement;
    if (el) {
      document.body.appendChild(el);
      const btnClose = el.querySelector('#btn-close-clash-status') as HTMLButtonElement | null;
      if (btnClose) {
        btnClose.onclick = () => this.hide();
      }
    }
    this.mounted = true;
  }

  public static showProcessing(message: string = 'Clash Detection Processing...', subtext?: string) {
    this.mount();
    if (this.dismissTimeout) {
      clearTimeout(this.dismissTimeout);
      this.dismissTimeout = null;
    }

    const modal = document.getElementById('clash-status-modal');
    const iconWrap = document.getElementById('clash-status-icon-wrap');
    const spinner = document.getElementById('clash-status-spinner');
    const zeroBadge = document.getElementById('clash-status-zero-badge');
    const title = document.getElementById('clash-status-title');
    const sub = document.getElementById('clash-status-subtext');

    if (!modal) return;

    if (iconWrap) {
      iconWrap.className = 'clash-status-icon-wrap is-processing';
    }
    if (spinner) spinner.classList.remove('hidden');
    if (zeroBadge) zeroBadge.classList.add('hidden');

    if (title) title.textContent = message;
    if (sub) {
      sub.textContent = subtext || 'Checking geometric intersections...';
      sub.classList.remove('hidden');
    }

    modal.classList.remove('hidden');
  }

  public static showZero(subtext: string = 'No collisions found between selected layers.') {
    this.mount();
    if (this.dismissTimeout) {
      clearTimeout(this.dismissTimeout);
    }

    const modal = document.getElementById('clash-status-modal');
    const iconWrap = document.getElementById('clash-status-icon-wrap');
    const spinner = document.getElementById('clash-status-spinner');
    const zeroBadge = document.getElementById('clash-status-zero-badge');
    const title = document.getElementById('clash-status-title');
    const sub = document.getElementById('clash-status-subtext');

    if (!modal) return;

    if (iconWrap) {
      iconWrap.className = 'clash-status-icon-wrap is-zero';
    }
    if (spinner) spinner.classList.add('hidden');
    if (zeroBadge) {
      zeroBadge.textContent = '0';
      zeroBadge.classList.remove('hidden');
    }

    if (title) title.textContent = 'Zero Clashes Detected';
    if (sub) {
      sub.textContent = subtext;
      sub.classList.remove('hidden');
    }

    modal.classList.remove('hidden');

    // Auto-dismiss non-intrusively after 4.5 seconds
    this.dismissTimeout = setTimeout(() => {
      this.hide();
    }, 4500);
  }

  public static showResult(totalClashes: number, summary?: string) {
    if (totalClashes === 0) {
      this.showZero(summary || 'Zero collisions detected.');
      return;
    }

    this.mount();
    if (this.dismissTimeout) {
      clearTimeout(this.dismissTimeout);
    }

    const modal = document.getElementById('clash-status-modal');
    const iconWrap = document.getElementById('clash-status-icon-wrap');
    const spinner = document.getElementById('clash-status-spinner');
    const zeroBadge = document.getElementById('clash-status-zero-badge');
    const title = document.getElementById('clash-status-title');
    const sub = document.getElementById('clash-status-subtext');

    if (!modal) return;

    if (iconWrap) {
      iconWrap.className = 'clash-status-icon-wrap is-clash';
    }
    if (spinner) spinner.classList.add('hidden');
    if (zeroBadge) {
      zeroBadge.textContent = String(totalClashes);
      zeroBadge.classList.remove('hidden');
    }

    if (title) title.textContent = `${totalClashes} Clash${totalClashes === 1 ? '' : 'es'} Detected`;
    if (sub) {
      sub.textContent = summary || 'Visible collisions highlighted in the 3D view.';
      sub.classList.remove('hidden');
    }

    modal.classList.remove('hidden');

    this.dismissTimeout = setTimeout(() => {
      this.hide();
    }, 5000);
  }

  public static hide() {
    if (this.dismissTimeout) {
      clearTimeout(this.dismissTimeout);
      this.dismissTimeout = null;
    }
    const modal = document.getElementById('clash-status-modal');
    modal?.classList.add('hidden');
  }
}

import clashModalHtml from './clash-modal.html?raw';

/**
 * ClashModalController
 * Manages geometric clash detection modal setup, layer selection, and tolerance inputs.
 */
export class ClashModalController {
  private static world: OBC.World | null = null;
  private static getLoadedModel: (() => THREE.Object3D | null) | null = null;

  public static init(world: OBC.World, getLoadedModel: () => THREE.Object3D | null) {
    this.world = world;
    this.getLoadedModel = getLoadedModel;

    if (!document.getElementById('modal-clash-detect')) {
      const wrap = document.createElement('div');
      wrap.innerHTML = clashModalHtml;
      if (wrap.firstElementChild) {
        document.body.appendChild(wrap.firstElementChild);
      }
    }

    const modal = document.getElementById('modal-clash-detect');
    const btnCloseCorner = document.getElementById('btn-close-clash-modal');
    const btnCancel = document.getElementById('btn-clash-modal-cancel');
    const btnRun = document.getElementById('btn-clash-modal-run');
    const selectA = document.getElementById('clash-layer-a-select') as HTMLSelectElement | null;
    const selectB = document.getElementById('clash-layer-b-select') as HTMLSelectElement | null;
    const errorMsg = document.getElementById('clash-modal-error');
    const inputModalTolerance = document.getElementById('clash-tolerance-slider') as HTMLInputElement | null;
    const spanModalToleranceVal = document.getElementById('clash-tolerance-val');

    if (inputModalTolerance && spanModalToleranceVal) {
      inputModalTolerance.oninput = () => {
        const val = parseFloat(inputModalTolerance.value) || 0;
        spanModalToleranceVal.textContent = `${val.toFixed(3)} m`;
      };
    }

    const closeClashModal = () => {
      modal?.classList.add('hidden');
      if (errorMsg) errorMsg.classList.add('hidden');
      eventBus.emit('UI_MODAL_CLOSED');
    };

    bindModalBackdrop(modal, closeClashModal, [btnCloseCorner, btnCancel]);
    eventBus.on('UI_NAVIGATE_HOME', closeClashModal);
    eventBus.on('PROJECT_UNLOADED', closeClashModal);

    if (btnRun && selectA && selectB) {
      btnRun.onclick = () => {
        const layerA = selectA.value;
        const layerB = selectB.value;
        const tolerance = inputModalTolerance ? parseFloat(inputModalTolerance.value) || 0 : 0;

        if (!layerA || !layerB) {
          if (errorMsg) {
            errorMsg.textContent = 'Please select both layers.';
            errorMsg.classList.remove('hidden');
          }
          return;
        }

        if (layerA === layerB) {
          if (errorMsg) {
            errorMsg.textContent = 'Please select two different layers.';
            errorMsg.classList.remove('hidden');
          }
          return;
        }

        if (errorMsg) errorMsg.classList.add('hidden');
        closeClashModal();

        eventBus.emit('UI_RUN_CLASH_DETECTION', { layerA, layerB, tolerance });
      };
    }
  }

  public static getAvailableLayerNames(): string[] {
    const layerNames = new Set<string>();
    const loadedModel = this.getLoadedModel ? this.getLoadedModel() : null;

    const rawLayers = (loadedModel?.userData?.layers as any[]) || [];
    rawLayers.forEach((l) => {
      if (l?.name && typeof l.name === 'string' && l.name.trim()) {
        layerNames.add(l.name.trim());
      }
    });

    if (this.world?.meshes) {
      this.world.meshes.forEach((m: THREE.Mesh) => {
        const directLayer = ClashDetectionService.getMeshLayerName(m, rawLayers);
        if (directLayer && directLayer.trim() && directLayer !== 'Default') {
          layerNames.add(directLayer.trim());
        }
      });
    }

    return Array.from(layerNames).sort((a, b) => a.localeCompare(b));
  }

  public static openClashModal() {
    const modal = document.getElementById('modal-clash-detect');
    const selectA = document.getElementById('clash-layer-a-select') as HTMLSelectElement | null;
    const selectB = document.getElementById('clash-layer-b-select') as HTMLSelectElement | null;
    const errorMsg = document.getElementById('clash-modal-error');

    if (!modal || !selectA || !selectB) return;

    const layers = this.getAvailableLayerNames();
    if (layers.length < 2) {
      showToast('At least two layers are required to check for clashes.', 'warning');
      return;
    }

    if (errorMsg) errorMsg.classList.add('hidden');

    const buildOptions = (selectedIdx: number) => {
      return `<option value="" disabled>Select a layer...</option>` +
        layers.map((layer, idx) => `<option value="${escapeHTML(layer)}"${idx === selectedIdx ? ' selected' : ''}>${escapeHTML(layer)}</option>`).join('');
    };

    selectA.innerHTML = buildOptions(0);
    selectB.innerHTML = buildOptions(1);

    modal.classList.remove('hidden');
  }
}
