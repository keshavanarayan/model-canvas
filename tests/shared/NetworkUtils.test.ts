import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import {
    fetchWithCache,
    clearCachedProcessedModel,
    RHINO_MODEL_CACHE,
    PROCESSED_MODEL_CACHE
} from '../../src/shared/NetworkUtils';

describe('NetworkUtils Google Drive Caching and Invalidation', () => {
    let mockCache: Record<string, Response> = {};
    let mockProcessedCache: Record<string, Response> = {};

    beforeEach(() => {
        localStorage.clear();
        mockCache = {};
        mockProcessedCache = {};

        const cachesMock = {
            keys: vi.fn(async () => [PROCESSED_MODEL_CACHE, RHINO_MODEL_CACHE]),
            open: vi.fn(async (cacheName: string) => {
                if (cacheName === PROCESSED_MODEL_CACHE) {
                    return {
                        match: vi.fn(async (url: string) => mockProcessedCache[url] || null),
                        put: vi.fn(async (url: string, res: Response) => {
                            mockProcessedCache[url] = res;
                        }),
                        delete: vi.fn(async (req: any) => {
                            const url = typeof req === 'string' ? req : req.url;
                            delete mockProcessedCache[url];
                            return true;
                        }),
                        keys: vi.fn(async () => Object.keys(mockProcessedCache).map((url) => ({ url })))
                    };
                }

                return {
                    match: vi.fn(async (url: string) => mockCache[url] || null),
                    put: vi.fn(async (url: string, res: Response) => {
                        mockCache[url] = res;
                    }),
                    delete: vi.fn(async (url: string) => {
                        delete mockCache[url];
                        return true;
                    }),
                    keys: vi.fn(async () => Object.keys(mockCache).map((url) => ({ url })))
                };
            })
        };

        vi.stubGlobal('caches', cachesMock);
    });

    afterEach(() => {
        vi.restoreAllMocks();
        localStorage.clear();
    });

    it('bypasses 15-minute blind cache for Google Drive and performs HEAD check', async () => {
        const testUrl = 'https://proxy.prevue.info/gdrive?id=test-file-123';
        const cachedHeaders = new Headers({
            'Last-Modified': 'Fri, 02 Oct 2026 10:00:00 GMT',
            'Content-Length': '1024',
            'ETag': '"etag-v1"'
        });
        const cachedRes = new Response('cached data', { headers: cachedHeaders });
        mockCache[testUrl] = cachedRes;
        localStorage.setItem(`cache_time_${testUrl}`, Date.now().toString()); // Set recently
        localStorage.setItem(`cache_lastmod_${testUrl}`, 'Fri, 02 Oct 2026 10:00:00 GMT');

        // Mock HEAD fetch returning 304 Not Modified
        const fetchMock = vi.fn(async (_url: string, options?: RequestInit) => {
            if (options?.method === 'HEAD') {
                return new Response(null, { status: 304 });
            }
            return new Response('fresh data');
        });
        vi.stubGlobal('fetch', fetchMock);

        const result = await fetchWithCache(testUrl);
        expect(fetchMock).toHaveBeenCalledWith(testUrl, expect.objectContaining({ method: 'HEAD' }));
        const text = await result.text();
        expect(text).toBe('cached data');
    });

    it('invalidates cache when Google Drive Last-Modified header is newer', async () => {
        const testUrl = 'https://proxy.prevue.info/gdrive?id=test-file-123';
        const cachedHeaders = new Headers({
            'Last-Modified': 'Fri, 02 Oct 2026 10:00:00 GMT',
            'Content-Length': '1024'
        });
        const cachedRes = new Response('cached data', { headers: cachedHeaders });
        mockCache[testUrl] = cachedRes;
        localStorage.setItem(`cache_time_${testUrl}`, (Date.now() - 3600000).toString());
        localStorage.setItem(`cache_lastmod_${testUrl}`, 'Fri, 02 Oct 2026 10:00:00 GMT');
        localStorage.setItem(`rhino_meta_${testUrl}`, JSON.stringify({ unitId: 2 }));

        // Mock HEAD fetch returning 200 OK with newer Last-Modified date
        const newerDate = 'Sat, 03 Oct 2026 08:00:00 GMT';
        const fetchMock = vi.fn(async (_url: string, options?: RequestInit) => {
            if (options?.method === 'HEAD') {
                return new Response(null, {
                    status: 200,
                    headers: { 'Last-Modified': newerDate, 'Content-Length': '2048' }
                });
            }
            return new Response('updated model from drive', {
                status: 200,
                headers: { 'Last-Modified': newerDate, 'Content-Length': '2048' }
            });
        });
        vi.stubGlobal('fetch', fetchMock);

        const result = await fetchWithCache(testUrl);
        expect(fetchMock).toHaveBeenCalledWith(testUrl, expect.objectContaining({ method: 'HEAD' }));
        const text = await result.text();
        expect(text).toBe('updated model from drive');
        expect(localStorage.getItem(`cache_lastmod_${testUrl}`)).toBe(newerDate);
        expect(localStorage.getItem(`rhino_meta_${testUrl}`)).toBeNull();
    });

    it('clears matching processed model cache entries with clearCachedProcessedModel', async () => {
        const reqUrl = `https://cache.prevue.local/processed/${encodeURIComponent('model-123.3dm_1024')}`;
        mockProcessedCache[reqUrl] = new Response('binary-geometry');

        await clearCachedProcessedModel('model-123.3dm');
        expect(mockProcessedCache[reqUrl]).toBeUndefined();
    });
});
