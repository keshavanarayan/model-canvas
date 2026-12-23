import { type Feature, type FeatureContext } from '../index';
import { ChatPanel, mountChatUI } from './ChatPanel';

export { ChatPanel, mountChatUI };

/**
 * ChatFeature
 * Registers the dedicated Project Chat feature for general team discussions.
 */
export const ChatFeature: Feature = {
    id: 'chat',

    init: (context: FeatureContext) => {
        new ChatPanel(context.world, context.container);
        console.info('[ChatFeature] Initialized.');
    }
};
