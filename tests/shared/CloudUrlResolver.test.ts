import { describe, it, expect } from 'vitest';
import {
    extractGoogleDriveFileId,
    extractZohoFileId,
    isZohoDriveUrl,
    isEgnyteUrl,
    extractEgnyteFileId,
    isDropboxUrl,
    extractDropboxFileId,
    isSharePointUrl,
    resolveProxyUrl
} from '../../src/shared/CloudUrlResolver';

describe('CloudUrlResolver', () => {
    describe('Google Drive Extractors', () => {
        it('extracts file ID from standard /file/d/ URL', () => {
            expect(extractGoogleDriveFileId('https://drive.google.com/file/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OIvE2e10Q/view')).toBe('1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OIvE2e10Q');
        });

        it('extracts file ID from /d/ URL', () => {
            expect(extractGoogleDriveFileId('https://drive.google.com/d/abc-XYZ_123')).toBe('abc-XYZ_123');
        });

        it('extracts file ID from query param', () => {
            expect(extractGoogleDriveFileId('https://drive.google.com/open?id=my_file_id_99')).toBe('my_file_id_99');
        });

        it('returns null for non-drive URLs', () => {
            expect(extractGoogleDriveFileId('https://example.com/file.3dm')).toBeNull();
        });
    });

    describe('Zoho WorkDrive Extractors', () => {
        it('extracts file ID from /file/ path', () => {
            expect(extractZohoFileId('https://workdrive.zoho.com/file/123456789abcdef')).toBe('123456789abcdef');
        });

        it('extracts file ID from /download/ path', () => {
            expect(extractZohoFileId('https://workdrive.zohoexternal.in/download/dl_key_456')).toBe('dl_key_456');
        });

        it('extracts file ID from /open/ path', () => {
            expect(extractZohoFileId('https://workdrive.zoho.eu/open/open_token_789')).toBe('open_token_789');
        });

        it('identifies Zoho Drive URLs', () => {
            expect(isZohoDriveUrl('https://workdrive.zoho.com/file/123')).toBe(true);
            expect(isZohoDriveUrl('https://zohodl.com/download/xyz')).toBe(true);
            expect(isZohoDriveUrl('https://google.com')).toBe(false);
        });
    });

    describe('Egnyte & Dropbox Extractors', () => {
        it('identifies Egnyte URLs and extracts file IDs', () => {
            expect(isEgnyteUrl('https://test.egnyte.com/fl/egnyte_id_1')).toBe(true);
            expect(extractEgnyteFileId('https://test.egnyte.com/fl/egnyte_id_1')).toBe('egnyte_id_1');
        });

        it('identifies Dropbox URLs and extracts file IDs', () => {
            expect(isDropboxUrl('https://www.dropbox.com/s/sample_token_22/model.skp')).toBe(true);
            expect(extractDropboxFileId('https://www.dropbox.com/s/sample_token_22/model.skp')).toBe('sample_token_22');
        });

        it('identifies SharePoint and OneDrive URLs', () => {
            expect(isSharePointUrl('https://mycompany.sharepoint.com/:u:/r/site/model.3dm')).toBe(true);
            expect(isSharePointUrl('https://1drv.ms/u/s!Al12345')).toBe(true);
            expect(isSharePointUrl('https://onedrive.live.com/?cid=123')).toBe(true);
            expect(isSharePointUrl('https://google.com')).toBe(false);
        });
    });

    describe('Proxy URL Resolution', () => {
        it('passes through blob and localhost URLs unchanged', () => {
            expect(resolveProxyUrl('blob:https://prevue.info/uuid')).toBe('blob:https://prevue.info/uuid');
            expect(resolveProxyUrl('http://localhost:5173/model.3dm')).toBe('http://localhost:5173/model.3dm');
        });
    });
});
