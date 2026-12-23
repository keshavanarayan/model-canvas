import { type Feature, type FeatureContext } from '../index';
import { LayoutManager } from './LayoutManager';
import './viewer-ui.css';
import './embed-turntable.css';
import './walk-navigation.css';
import './modals/shortcuts-modal.css';

/**
 * ViewerUIFeature
 * Orchestrates the primary viewer interface, toolbar, and layouts.
 */
export const ViewerUIFeature: Feature = {
    id: 'viewer-ui',

    init: (context: FeatureContext) => {
        // Initialize the LayoutManager
        new LayoutManager(context.world, context.container, context.components);
        
        console.info('[ViewerUIFeature] Layout initialized.');
    }
};
