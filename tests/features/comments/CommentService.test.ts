import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';
import { saveComment, syncOfflineComments } from '../../../src/features/comments/CommentService';

describe('CommentService', () => {
    beforeEach(() => {
        localStorage.clear();
        vi.clearAllMocks();
    });

    it('rejects saving comment when offline without queuing in localStorage', async () => {
        // Simulate offline
        const originalOnLine = navigator.onLine;
        Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });

        const pos = new THREE.Vector3(1, 2, 3);
        const cam = new THREE.Vector3(4, 5, 6);
        const target = new THREE.Vector3(0, 0, 0);
        const user = { id: 'usr-1', email: 'test@example.com', full_name: 'Tester' };

        const comment = await saveComment(
            '123e4567-e89b-12d3-a456-426614174000',
            'Offline Issue',
            'Testing offline rejection',
            pos,
            cam,
            target,
            user,
            undefined,
            'critical'
        );

        expect(comment).toBeNull();
        expect(localStorage.getItem('prevue_offline_comments_queue')).toBeNull();

        // Restore navigator.onLine
        Object.defineProperty(navigator, 'onLine', { value: originalOnLine, configurable: true });
    });

    it('syncOfflineComments returns 0 when offline comments are disabled', async () => {
        Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
        const synced = await syncOfflineComments();
        expect(synced).toBe(0);
    });
});
