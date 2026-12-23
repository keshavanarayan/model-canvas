import * as THREE from 'three';
import { eventBus } from '../../shared/EventBus';
import { showConfirmModal } from '../../shared/DOMUtils';
import { createEyeSvg, createEyeOffSvg } from '../../shared/Icons';
import type { ModelAlignmentModal } from './ModelAlignmentModal';

const svgEye = createEyeSvg();
const svgEyeOff = createEyeOffSvg();

export interface ModelHeaderOptions {
    object: THREE.Object3D;
    modelKey: string;
    currentModels: Map<string, THREE.Object3D>;
    alignmentModal: ModelAlignmentModal;
    titleSuffix?: string;
    includeToggle?: boolean;
    onToggle?: (visible: boolean) => void;
}

/**
 * Builds the standardized model header row with title, linked badge, zoom, alignment, and unlink actions.
 */
export function buildModelHeader(options: ModelHeaderOptions): HTMLElement {
    const { object, modelKey, currentModels, alignmentModal, titleSuffix = '', includeToggle = false, onToggle } = options;
    const header = document.createElement('div');
    header.className = 'layer-model-header';

    const title = document.createElement('div');
    title.className = 'layer-model-title';

    const titleText = document.createElement('span');
    titleText.textContent = `${object.name || 'Model'}${titleSuffix}`;
    title.appendChild(titleText);


    const isPrimary = !modelKey || (currentModels.size > 0 && currentModels.keys().next().value === modelKey);

    if (currentModels.size > 1 && modelKey && !isPrimary) {
        const badge = document.createElement('span');
        badge.className = 'model-badge-linked';
        badge.textContent = 'LINKED';
        title.appendChild(badge);
    }

    const actionsWrap = document.createElement('div');
    actionsWrap.className = 'layer-model-actions';

    const zoomBtn = document.createElement('button');
    zoomBtn.className = 'model-align-btn';
    zoomBtn.title = `Zoom to ${object.name || 'model'}`;
    zoomBtn.setAttribute('aria-label', 'Zoom to model');
    zoomBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line><line x1="11" y1="8" x2="11" y2="14"></line><line x1="8" y1="11" x2="14" y2="11"></line></svg>`;
    zoomBtn.onclick = (e) => {
        e.stopPropagation();
        const targetMeshes: THREE.Mesh[] = [];
        object.traverse((child: any) => {
            if (child instanceof THREE.Mesh && child.visible) {
                targetMeshes.push(child);
            }
        });
        if (targetMeshes.length > 0) {
            eventBus.emit('SELECT_MESHES', { meshes: targetMeshes, multiSelect: false });
            eventBus.emit('CAMERA_FOCUS_SELECTED');
        }
    };
    actionsWrap.appendChild(zoomBtn);

    if (includeToggle) {
        const modelToggle = document.createElement('div');
        modelToggle.className = 'layer-toggle';
        const isModelVis = object.visible !== false;
        modelToggle.innerHTML = isModelVis ? svgEye : svgEyeOff;
        modelToggle.title = isModelVis ? 'Hide all layers in model' : 'Show all layers in model';
        (object as any).uiToggleElement = modelToggle;

        modelToggle.onclick = (e) => {
            e.stopPropagation();
            const nextVisible = modelToggle.innerHTML.includes('polyline') || modelToggle.innerHTML.includes('line')
                ? true // was off, turning on
                : false; // was on, turning off
            modelToggle.innerHTML = nextVisible ? svgEye : svgEyeOff;
            modelToggle.title = nextVisible ? 'Hide all layers in model' : 'Show all layers in model';
            if (onToggle) {
                onToggle(nextVisible);
            } else {
                object.visible = nextVisible;
            }
        };
        actionsWrap.appendChild(modelToggle);
    }

    // Only secondary linked models can be aligned/moved. The parent model is locked.
    if (currentModels.size > 1 && modelKey && !isPrimary) {
        const alignBtn = document.createElement('button');
        alignBtn.className = 'model-align-btn';
        alignBtn.title = 'Adjust model alignment & transform offsets';
        alignBtn.setAttribute('aria-label', 'Model alignment');
        alignBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 9l-3 3 3 3M9 5l3-3 3 3M15 19l-3 3-3-3M19 9l3 3-3 3M2 12h20M12 2v20"/></svg>`;
        alignBtn.onclick = (e) => {
            e.stopPropagation();
            alignmentModal.open(object, currentModels, modelKey);
        };
        actionsWrap.appendChild(alignBtn);
    }

    // Add Unlink button if this is a linked secondary model
    if (currentModels.size > 1 && modelKey) {
        const unlinkBtn = document.createElement('button');
        unlinkBtn.className = 'model-unlink-btn';
        unlinkBtn.title = `Unlink ${object.name || 'model'}`;
        unlinkBtn.setAttribute('aria-label', `Unlink model`);
        unlinkBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>`;
        unlinkBtn.onclick = async (e) => {
            e.stopPropagation();
            const modelName = object.name || 'model';
            const confirmed = await showConfirmModal({
                title: 'Unlink Model',
                message: `Are you sure you want to unlink and remove "${modelName}" from this project?`,
                confirmText: 'Unlink',
                cancelText: 'Cancel',
                isDestructive: true
            });
            if (confirmed) {
                eventBus.emit('PROJECT_REMOVE_LINK', { modelId: modelKey });
            }
        };
        actionsWrap.appendChild(unlinkBtn);
    }

    header.appendChild(title);
    header.appendChild(actionsWrap);
    return header;
}
