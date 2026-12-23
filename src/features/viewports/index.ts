import { type Feature, type FeatureContext } from '../index';
import { ViewportManager } from './ViewportManager';

export * from './ViewportManager';

/**
 * ViewportFeature
 * Exposes multi-viewport management (Single, 2 Split, 4 Quad)
 * with dedicated Top, Perspective, Front, and Right views.
 */
export const ViewportFeature: Feature = {
    id: 'viewports',

    init: (context: FeatureContext) => {
        const { world, container } = context;
        const manager = new ViewportManager(world, container);

        return () => {
            manager.dispose();
        };
    }
};
