import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
    getDropboxAppKey,
    setDropboxAppKey,
    launchDropboxChooser,
    openDropboxPicker
} from '../../../src/features/landing/dropbox/DropboxPicker';

describe('DropboxPicker and Chooser', () => {
    beforeEach(() => {
        localStorage.clear();
        vi.restoreAllMocks();
        document.body.innerHTML = `
            <div id="modal-dropbox-picker" class="hidden">
                <input id="input-dropbox-app-key" />
                <input id="input-dropbox-url" />
                <input id="input-dropbox-name" />
                <button id="btn-close-dropbox-picker"></button>
                <button id="btn-cancel-dropbox-picker"></button>
                <button id="btn-launch-dropbox-chooser"></button>
                <button id="btn-submit-dropbox-load"></button>
            </div>
        `;
    });

    describe('app key management', () => {
        it('persists and retrieves Dropbox app key', () => {
            expect(getDropboxAppKey()).toBe('');
            setDropboxAppKey('my-dropbox-app-key-123');
            expect(getDropboxAppKey()).toBe('my-dropbox-app-key-123');

            setDropboxAppKey(null);
            expect(getDropboxAppKey()).toBe('');
        });
    });

    describe('launchDropboxChooser', () => {
        it('opens modal if no app key is set', async () => {
            const onSelected = vi.fn();
            await launchDropboxChooser(onSelected);

            const modal = document.getElementById('modal-dropbox-picker');
            expect(modal?.classList.contains('hidden')).toBe(false);
            expect(onSelected).not.toHaveBeenCalled();
        });

        it('invokes Dropbox.choose with direct linkType and supported 3D extensions', async () => {
            setDropboxAppKey('test-key');

            const chooseMock = vi.fn((opts: any) => {
                opts.success([{ name: 'Tower.3dm', link: 'https://dl.dropboxusercontent.com/s/123/Tower.3dm' }]);
            });

            (window as any).Dropbox = {
                choose: chooseMock
            };

            const onSelected = vi.fn();
            await launchDropboxChooser(onSelected, 'test-key');

            expect(chooseMock).toHaveBeenCalledWith(
                expect.objectContaining({
                    linkType: 'direct',
                    multiselect: false,
                    extensions: ['.3dm', '.skp', '.ifc']
                })
            );

            expect(onSelected).toHaveBeenCalledWith({
                name: 'Tower.3dm',
                url: 'https://dl.dropboxusercontent.com/s/123/Tower.3dm'
            });
        });
    });

    describe('openDropboxPicker', () => {
        it('forces modal when forceModal flag is true', () => {
            setDropboxAppKey('test-key');
            const onSelected = vi.fn();

            openDropboxPicker(onSelected, true);

            const modal = document.getElementById('modal-dropbox-picker');
            expect(modal?.classList.contains('hidden')).toBe(false);
        });
    });
});
