import { type Feature, type FeatureContext } from '../index';
import { ContextMenuController } from './ContextMenuController';

export * from './ContextMenuController';

/**
 * ContextMenuFeature
 * Provides a dedicated AEC custom right-click context menu,
 * replacing the default browser menu and ignoring right-click camera drags.
 */
export const ContextMenuFeature: Feature = {
    id: 'context-menu',

    init: (context: FeatureContext) => {
        const controller = new ContextMenuController(context.world);

        return () => {
            controller.dispose();
        };
    }
};
