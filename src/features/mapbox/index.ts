import type { Feature, FeatureContext } from '../index';
import { MapboxManager } from './MapboxManager';
import { eventBus } from '../../shared/EventBus';
import styles from './mapbox.module.css';

/**
 * Mapbox Feature
 * Provides geographic context by overlaying the 3D model onto a Mapbox satellite layer.
 */
export const MapboxFeature: Feature = {
    id: 'mapbox',
    
    init: (context: FeatureContext) => {
        const { world, projectManager } = context;
        const mapboxManager = new MapboxManager(world);

        const btnMap = document.getElementById('btn-mapbox');
        const mapContainer = document.getElementById('mapbox-container');

        // Apply scoped styles if container exists
        if (mapContainer) {
            mapContainer.className = styles.mapboxContainer;
        }

        const toggleMap = (visible: boolean) => {
            const models = Array.from(projectManager.loadedModels.values());
            mapboxManager.setVisible(visible, models);
            
            if (btnMap) {
                if (visible) btnMap.classList.add('active');
                else btnMap.classList.remove('active');
            }
        };

        // UI Interactions - Disabled per request
        if (btnMap) {
            btnMap.setAttribute('disabled', 'true');
            btnMap.classList.add('disabled');
            btnMap.onclick = null;
        }

        // Coordination with other tools
        eventBus.on('tool:activated', (toolId: string | null) => {
            if (toolId === 'map') {
                toggleMap(true);
            } else {
                toggleMap(false);
            }
        });

        // Cleanup function
        return () => {
            mapboxManager.setVisible(false, null);
        };
    }
};

