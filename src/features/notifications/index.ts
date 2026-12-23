import type { Feature } from '../index';
import { accessNotificationManager } from './AccessNotificationManager';

export const NotificationFeature: Feature = {
    id: 'notifications',
    init: () => {
        accessNotificationManager.refreshRequests();
    }
};

export { accessNotificationManager };
