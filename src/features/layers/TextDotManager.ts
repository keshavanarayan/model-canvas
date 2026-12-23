import * as THREE from 'three';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { eventBus } from '../../shared/EventBus';
import type { RhinoTextDot } from '../../shared/Types';
import './text-dots.css';

interface ManagedDot {
    labelObj: CSS2DObject;
    element: HTMLElement;
    dot: RhinoTextDot;
    model: THREE.Object3D;
}

/**
 * TextDotManager mounts and manages 3D text annotation badges (Rhino TextDots)
 * using Three.js CSS2DRenderer. Dots follow model alignment and layer visibility.
 */
export class TextDotManager {
    private managedDots: ManagedDot[] = [];
    private unsubs: (() => void)[] = [];

    constructor() {
        this.initEvents();
    }

    private initEvents(): void {
        const unsubLoaded = eventBus.on('PROJECT_LOADED', (data: { model: THREE.Object3D }) => {
            if (data?.model) {
                this.mountDotsForModel(data.model);
            }
        });

        const unsubUnloaded = eventBus.on('PROJECT_UNLOADED', () => {
            this.clear();
        });

        const unsubHome = eventBus.on('UI_NAVIGATE_HOME', () => {
            this.clear();
        });

        const unsubLayerVis = eventBus.on('LAYER_VISIBILITY_CHANGED', (data: { layer: any; visible: boolean; model?: any }) => {
            this.handleLayerVisibilityChanged(data.layer, data.visible, data.model);
        });

        this.unsubs.push(unsubLoaded, unsubUnloaded, unsubHome, unsubLayerVis);
    }

    public mountDotsForModel(model: THREE.Object3D): void {
        if (!model) return;
        const textDots: RhinoTextDot[] = model.userData?.textDots || [];
        if (!Array.isArray(textDots) || textDots.length === 0) return;

        const rawLayers: any[] = Array.isArray(model.userData?.layers) ? model.userData.layers : [];

        textDots.forEach((dot) => {
            if (!dot.text || !dot.point) return;

            const div = document.createElement('div');
            div.className = 'rhino-text-dot';
            div.textContent = dot.text;

            let matchedLayer: any = undefined;
            if (dot.layerIndex !== undefined) {
                matchedLayer = rawLayers.find((l: any) => l.index === dot.layerIndex || l.originalIndex === dot.layerIndex) || rawLayers[dot.layerIndex];
            }

            const layerName = dot.layerName || matchedLayer?.name || (dot.layerIndex !== undefined ? `Layer ${dot.layerIndex}` : undefined);
            const layerId = matchedLayer?.id ? String(matchedLayer.id) : (dot.layerIndex !== undefined ? `layer-${dot.layerIndex}` : undefined);

            div.title = layerName ? `${dot.text} (Layer: ${layerName})` : dot.text;

            // Apply subtle layer color accent border if available
            if (matchedLayer?.color) {
                const c = matchedLayer.color;
                div.style.borderLeft = `3px solid rgb(${c.r ?? 200}, ${c.g ?? 200}, ${c.b ?? 200})`;
            }

            const labelObj = new CSS2DObject(div);
            labelObj.position.set(dot.point[0], dot.point[1], dot.point[2]);
            (labelObj as any).userData = {
                isRhinoTextDot: true,
                layer: layerName,
                layerIndex: dot.layerIndex,
                layerId: layerId,
                attributes: {
                    name: dot.text,
                    layerIndex: dot.layerIndex,
                    layerName: layerName,
                    layerId: layerId
                },
                text: dot.text
            };

            // Check initial layer visibility
            let isVisible = true;
            if (matchedLayer && matchedLayer.visible === false) {
                isVisible = false;
            } else if (dot.layerIndex !== undefined && rawLayers[dot.layerIndex]?.visible === false) {
                isVisible = false;
            }

            if (!isVisible) {
                div.classList.add('hidden');
                labelObj.visible = false;
            }

            model.add(labelObj);
            this.managedDots.push({
                labelObj,
                element: div,
                dot,
                model
            });
        });
    }

    public handleLayerVisibilityChanged(layer: any, visible: boolean, model?: THREE.Object3D): void {
        if (!layer) return;
        const targetIndex = layer.originalIndex ?? layer.index;
        const targetId = layer.id ? String(layer.id).toLowerCase() : undefined;
        const targetName = layer.name ? String(layer.name).toLowerCase() : undefined;

        this.managedDots.forEach((item) => {
            if (model && item.model !== model) return;
            const dot = item.dot;
            const labelData = (item.labelObj as any).userData || {};
            let matches = false;

            if (dot.layerIndex !== undefined && dot.layerIndex === targetIndex) {
                matches = true;
            } else if (labelData.layerIndex !== undefined && labelData.layerIndex === targetIndex) {
                matches = true;
            } else if (labelData.layerId && targetId && labelData.layerId.toLowerCase() === targetId) {
                matches = true;
            } else if (labelData.layer && targetName && labelData.layer.toLowerCase() === targetName) {
                matches = true;
            } else if (dot.layerName && targetName && dot.layerName.toLowerCase() === targetName) {
                matches = true;
            }

            if (matches) {
                item.labelObj.visible = visible;
                if (visible) {
                    item.element.classList.remove('hidden');
                } else {
                    item.element.classList.add('hidden');
                }
            }
        });
    }

    public clear(): void {
        this.managedDots.forEach((item) => {
            if (item.labelObj.parent) {
                item.labelObj.parent.remove(item.labelObj);
            }
            if (item.element.parentNode) {
                item.element.parentNode.removeChild(item.element);
            }
        });
        this.managedDots = [];
    }

    public dispose(): void {
        this.clear();
        this.unsubs.forEach((unsub) => unsub());
        this.unsubs = [];
    }
}
