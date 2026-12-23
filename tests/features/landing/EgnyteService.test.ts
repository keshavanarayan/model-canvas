import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
    normalizeEgnyteDomain,
    getEgnyteDownloadUrl,
    fetchEgnyteFolder
} from '../../../src/features/landing/egnyte/EgnyteService';
import {
    setCachedEgnyteDomain,
    getCachedEgnyteDomain,
    setCachedEgnyteToken,
    getCachedEgnyteToken
} from '../../../src/shared/cloud-auth/EgnyteAuthStorage';

describe('EgnyteService and EgnyteAuthStorage', () => {
    beforeEach(() => {
        localStorage.clear();
        vi.restoreAllMocks();
    });

    describe('domain and token normalization/storage', () => {
        it('normalizes single name domains to egnyte.com domain', () => {
            expect(normalizeEgnyteDomain('acme')).toBe('acme.egnyte.com');
            expect(normalizeEgnyteDomain('acme.egnyte.com')).toBe('acme.egnyte.com');
            expect(normalizeEgnyteDomain('https://firm.egnyte.com/')).toBe('firm.egnyte.com');
        });

        it('persists and retrieves cached domain', () => {
            setCachedEgnyteDomain('acme.egnyte.com');
            expect(getCachedEgnyteDomain()).toBe('acme.egnyte.com');

            setCachedEgnyteDomain(null);
            expect(getCachedEgnyteDomain()).toBe('');
        });

        it('persists and retrieves cached token', () => {
            setCachedEgnyteToken('test-token-123');
            expect(getCachedEgnyteToken()).toBe('test-token-123');

            setCachedEgnyteToken(null);
            expect(getCachedEgnyteToken()).toBe(null);
        });

        it('generates correct direct download URLs', () => {
            const url = getEgnyteDownloadUrl('acme', '/Shared/Projects/Model.3dm');
            expect(url).toBe('https://acme.egnyte.com/pubapi/v1/fs-content/Shared/Projects/Model.3dm');
        });
    });

    describe('fetchEgnyteFolder', () => {
        it('parses folders and files correctly from API response', async () => {
            const mockResponse = {
                path: '/Shared',
                folders: [
                    { name: 'Projects', path: '/Shared/Projects', folder_id: 'f1' }
                ],
                files: [
                    { name: 'House.3dm', path: '/Shared/House.3dm', entry_id: 'e1', size: 1048576 }
                ]
            };

            globalThis.fetch = vi.fn().mockResolvedValue({
                ok: true,
                json: async () => mockResponse
            } as any);

            const items = await fetchEgnyteFolder('acme', '/Shared', 'token123');
            expect(items.length).toBe(2);
            expect(items[0]).toEqual({
                id: 'f1',
                name: 'Projects',
                path: '/Shared/Projects',
                type: 'folder'
            });
            expect(items[1]).toEqual({
                id: 'e1',
                name: 'House.3dm',
                path: '/Shared/House.3dm',
                type: 'file',
                size: 1048576,
                extension: '3dm'
            });
        });

        it('handles auth error and calls onAuthExpired', async () => {
            globalThis.fetch = vi.fn().mockResolvedValue({
                ok: false,
                status: 401,
                text: async () => 'Unauthorized'
            } as any);

            const onExpired = vi.fn();
            await expect(fetchEgnyteFolder('acme', '/Shared', 'invalid_token', onExpired))
                .rejects.toThrow('Egnyte access token is invalid or expired');
            expect(onExpired).toHaveBeenCalled();
        });
    });
});
