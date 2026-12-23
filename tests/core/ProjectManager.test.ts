import { describe, expect, it, vi } from 'vitest';
import { eventBus } from '../../src/shared/EventBus';

describe('ProjectManager zoom bounds', () => {
    it('invalidates cached bounds when a project loads', async () => {
        vi.doUnmock('../../src/core/ProjectManager');
        const { ProjectManager } = await import('../../src/core/ProjectManager');
        const manager = new ProjectManager({ world: {} } as any, {} as any);
        (manager as any).cachedCombinedBounds = {};

        eventBus.emit('PROJECT_LOADED', { project: {} });

        expect((manager as any).cachedCombinedBounds).toBeNull();
    });
});
