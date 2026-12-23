import { beforeEach, describe, expect, it, vi } from 'vitest';
import { supabase } from '../../src/core/Supabase';
vi.unmock('../../src/core/ProjectService');
import {
    setRemoteLinkedModelsColumnAvailable,
    updateProjectCustomLevels,
    updateProjectLinks
} from '../../src/core/ProjectService';

const projectId = '550e8400-e29b-41d4-a716-446655440000';

describe('ProjectService shared metadata updates', () => {
    beforeEach(() => {
        setRemoteLinkedModelsColumnAvailable(true);
    });

    it('saves linked models through the restricted metadata RPC', async () => {
        const links = [{ id: 'linked-id', name: 'Model', url: 'https://example.com/model.ifc' }];

        await expect(updateProjectLinks(projectId, links)).resolves.toBe(true);
        expect(supabase.rpc).toHaveBeenCalledWith('update_shared_project_metadata', {
            p_project_id: projectId,
            p_column: 'linked_models',
            p_value: links
        });
    });

    it('uses the restricted metadata RPC for custom levels and respects denied updates', async () => {
        vi.mocked(supabase.rpc).mockResolvedValueOnce({ data: false, error: null } as never);
        const levels = [{ id: 'level-1', name: 'Level 1', elevation: 0 }];

        await expect(updateProjectCustomLevels(projectId, levels)).resolves.toBe(false);
        expect(supabase.rpc).toHaveBeenCalledWith('update_shared_project_metadata', {
            p_project_id: projectId,
            p_column: 'custom_levels',
            p_value: levels
        });
    });
});
