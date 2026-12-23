import { describe, it, expect, vi } from 'vitest';
import { escapeHTML, resolveProxyUrl } from '../../src/shared/Utilities';

describe('Utilities', () => {
    describe('escapeHTML', () => {
        it('should escape biological characters', () => {
            expect(escapeHTML('<div>')).toBe('&lt;div&gt;');
            expect(escapeHTML('a & b')).toBe('a &amp; b');
            expect(escapeHTML('"quote"')).toBe('&quot;quote&quot;');
            expect(escapeHTML("'single'")).toBe('&#039;single&#039;');
        });

        it('should handle empty strings', () => {
            expect(escapeHTML('')).toBe('');
        });
    });

    describe('resolveProxyUrl', () => {
        it('should return the target URL if it is a blob or data URI', () => {
            expect(resolveProxyUrl('blob:123')).toBe('blob:123');
            expect(resolveProxyUrl('data:123')).toBe('data:123');
        });

        it('should resolve Google Drive file IDs correctly', () => {
            const driveUrl = 'https://drive.google.com/file/d/1abc-123/view';
            const resolved = resolveProxyUrl(driveUrl);
            expect(resolved).toContain('gdrive?id=1abc-123');
        });

        it('should resolve standard URLs with proxy prefix', () => {
            const url = 'https://example.com/model.3dm';
            const resolved = resolveProxyUrl(url);
            expect(resolved).toContain('?url=https%3A%2F%2Fexample.com%2Fmodel.3dm');
        });

        it('should resolve Egnyte URLs with proxy prefix', () => {
            const egnyteUrl = 'https://acme.egnyte.com/fl/test12345';
            const resolved = resolveProxyUrl(egnyteUrl);
            expect(resolved).toContain('?url=https%3A%2F%2Facme.egnyte.com%2Ffl%2Ftest12345');
        });

        it('should resolve Dropbox URLs with dl=1 and proxy prefix', () => {
            const dropboxUrl = 'https://www.dropbox.com/s/sample123/model.3dm?dl=0';
            const resolved = resolveProxyUrl(dropboxUrl);
            expect(resolved).toContain('dl%3D1');
            expect(resolved).toContain('dropbox.com');
        });
    });

    describe('Egnyte helpers', () => {
        it('should correctly identify Egnyte URLs', async () => {
            const { isEgnyteUrl } = await import('../../src/shared/Utilities');
            expect(isEgnyteUrl('https://mycompany.egnyte.com/fl/abc12345')).toBe(true);
            expect(isEgnyteUrl('https://mycompany.egnyte.com/dl/xyz987')).toBe(true);
            expect(isEgnyteUrl('https://drive.google.com/file/d/123')).toBe(false);
            expect(isEgnyteUrl('')).toBe(false);
        });

        it('should extract Egnyte file ID from share URLs', async () => {
            const { extractEgnyteFileId } = await import('../../src/shared/Utilities');
            expect(extractEgnyteFileId('https://firm.egnyte.com/fl/model123#tab')).toBe('model123');
            expect(extractEgnyteFileId('https://firm.egnyte.com/dl/share456?download=1')).toBe('share456');
            expect(extractEgnyteFileId('https://google.com')).toBe(null);
        });
    });

    describe('Dropbox helpers', () => {
        it('should correctly identify Dropbox URLs', async () => {
            const { isDropboxUrl } = await import('../../src/shared/Utilities');
            expect(isDropboxUrl('https://www.dropbox.com/s/xyz123/house.3dm')).toBe(true);
            expect(isDropboxUrl('https://dl.dropboxusercontent.com/s/xyz123/house.3dm')).toBe(true);
            expect(isDropboxUrl('https://example.com/file.3dm')).toBe(false);
        });

        it('should extract Dropbox file ID from share URLs', async () => {
            const { extractDropboxFileId } = await import('../../src/shared/Utilities');
            expect(extractDropboxFileId('https://www.dropbox.com/s/file12345/model.skp?dl=0')).toBe('file12345');
            expect(extractDropboxFileId('https://www.dropbox.com/scl/fi/shared999/model.ifc?rlkey=xyz')).toBe('shared999');
            expect(extractDropboxFileId('https://google.com')).toBe(null);
        });
    });

    describe('detectModelFormat', () => {
        it('should detect 3dm format from filenames and URLs', async () => {
            const { detectModelFormat } = await import('../../src/shared/Utilities');
            expect(detectModelFormat('tower.3dm')).toBe('3dm');
            expect(detectModelFormat('https://example.com/project.3dm?dl=1')).toBe('3dm');
            expect(detectModelFormat('MY_FILE.3DM')).toBe('3dm');
        });

        it('should detect skp format from filenames and URLs', async () => {
            const { detectModelFormat } = await import('../../src/shared/Utilities');
            expect(detectModelFormat('villa.skp')).toBe('skp');
            expect(detectModelFormat('https://example.com/assets/villa.skp')).toBe('skp');
        });

        it('should detect ifc format from filenames and URLs', async () => {
            const { detectModelFormat } = await import('../../src/shared/Utilities');
            expect(detectModelFormat('hospital.ifc')).toBe('ifc');
            expect(detectModelFormat('https://example.com/models/arch.ifc')).toBe('ifc');
        });

        it('should detect pdf format from filenames and URLs', async () => {
            const { detectModelFormat } = await import('../../src/shared/Utilities');
            expect(detectModelFormat('plan.pdf')).toBe('pdf');
        });

        it('should return null for unsupported or empty inputs', async () => {
            const { detectModelFormat } = await import('../../src/shared/Utilities');
            expect(detectModelFormat(null)).toBe(null);
            expect(detectModelFormat(undefined)).toBe(null);
            expect(detectModelFormat('')).toBe(null);
            expect(detectModelFormat('document.txt')).toBe(null);
        });
    });
});

