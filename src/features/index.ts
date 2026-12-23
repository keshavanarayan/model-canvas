import * as OBC from '@thatopen/components';
import { ProjectManager } from '../core/ProjectManager';
import { AssetManager } from '../core/AssetManager';

/**
 * Shared context provided to every feature during initialization.
 * Decouples features from the main application orchestration.
 */
export interface FeatureContext {
    world: OBC.World;
    components: OBC.Components;
    container: HTMLElement;
    projectManager: ProjectManager;
    assetManager: AssetManager;
}

/**
 * Base interface for all application features.
 */
export interface Feature {
    id: string;
    init: (context: FeatureContext) => void | (() => void) | Promise<void>;
    dispose?: () => void;
}

/**
 * Manages the lifecycle and registration of application features.
 */
export class FeatureBootstrapper {
    private features: Map<string, Feature> = new Map();

    /**
     * Registers a new feature to the system.
     */
    public register(feature: Feature) {
        if (this.features.has(feature.id)) {
            console.warn(`[Features] Feature with id "${feature.id}" is already registered.`);
            return;
        }
        this.features.set(feature.id, feature);
        console.info(`[Features] Registered: ${feature.id}`);
    }

    /**
     * Initializes all registered features in parallel.
     */
    public async initAll(context: FeatureContext) {
        console.group('[RhinoCloudSync] Initializing Features');
        
        const initPromises = Array.from(this.features.values()).map(async (feature) => {
            try {
                await feature.init(context);
                console.info(`✅ ${feature.id} initialized.`);
            } catch (error) {
                console.error(`❌ ${feature.id} failed to initialize:`, error);
            }
        });

        await Promise.all(initPromises);
        console.groupEnd();
    }

    /**
     * Disposes all features that implement the dispose method.
     */
    public disposeAll() {
        for (const feature of this.features.values()) {
            if (feature.dispose) {
                try {
                    feature.dispose();
                } catch (e) {
                    console.error(`[Features] Error disposing ${feature.id}:`, e);
                }
            }
        }
        this.features.clear();
    }
}

// Global singleton instance
export const features = new FeatureBootstrapper();
