import * as THREE from 'three';
import { type Feature, type FeatureContext } from '../index';
import { LayersPanel } from './LayersPanel';
import { TextDotManager } from './TextDotManager';
import { eventBus } from '../../shared/EventBus';
export { showLayerFilterModal, type LayerFilterModalOptions, type LayerInfo } from './LayerFilterModal';

/**
 * Layers Feature
 * Extends the viewer with a hierarchical layer tree, visibility toggles,
 * and hover-based object highlighting.
 */
export const LayerFeature: Feature = {
    id: 'layers',
    init: (context: FeatureContext) => {
        const panel = new LayersPanel(context);
        const textDotManager = new TextDotManager();
        
        // Maintain a cumulative state of all federated models
        const models = new Map<string, THREE.Object3D>();

        // 1. Sync with Project Events
        const unsubLoad = eventBus.on('PROJECT_LOADED', (data) => {
            if (data.project && data.model) {
                // Clear previous models when loading a primary project
                if (!data.incremental) {
                    models.clear();
                    panel.resetState();
                }
                // Add new model to state
                models.set(data.project.id, data.model);
                // Re-render entire list of models
                panel.render(models);
            }
        });

        const unsubUnload = eventBus.on('PROJECT_UNLOADED', () => {
            models.clear();
            panel.resetState();
            panel.render(models);
        });

        const unsubError = eventBus.on('PROJECT_LOAD_ERROR', () => {
            // Error usually refers to the main project load failing, 
            // but we might want to keep existing links? 
            // For now, consistent behavior with unload.
            models.clear();
            panel.resetState();
            panel.render(models);
        });

        const unsubProjectRemoved = eventBus.on('PROJECT_REMOVED', (projectId: string) => {
             if (models.has(projectId)) {
                 models.delete(projectId);
                 panel.render(models);
             }
        });

        const unsubMetadata = eventBus.on('PROJECT_METADATA_UPDATED', () => {
            panel.render(models);
        });

        const unsubHierarchy = eventBus.on('HIERARCHY_READY', () => {
            panel.render(models);
        });

        // 2. Cleanup
        return () => {
            textDotManager.dispose();
            unsubLoad();
            unsubUnload();
            unsubError();
            unsubProjectRemoved();
            unsubMetadata();
            unsubHierarchy();
            models.clear();
            panel.render(models);
        };
    }
};
