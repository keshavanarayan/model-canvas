import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ClashInspectorView, mountClashCard } from '../../../src/features/clash/ClashInspectorView';
import { eventBus } from '../../../src/shared/EventBus';

describe('ClashInspectorView', () => {
    beforeEach(() => {
        document.body.innerHTML = '<div id="app"></div>';
        vi.clearAllMocks();
    });

    it('mounts in left-sidebar-stack, renders clashes, toggles filters, highlights active row, and closes from left button', () => {
        mountClashCard(document.getElementById('app')!);
        const view = new ClashInspectorView();
        view.setProject({ id: '123e4567-e89b-12d3-a456-426614174000', name: 'Cloud.rvt' } as any);

        const card = document.getElementById('clash-card')!;
        expect(card.parentElement?.classList.contains('left-sidebar-stack')).toBe(true);

        const controlsBar = document.getElementById('clash-controls-bar')!;
        expect(controlsBar.classList.contains('hidden')).toBe(true);

        // Toggle filter drawer open
        document.getElementById('btn-clash-filters-toggle')!.click();
        expect(controlsBar.classList.contains('hidden')).toBe(false);

        const clashes = [
            {
                sourceLayer: 'Ceilings',
                targetLayer: 'Columns',
                clashPoint: [1, 2, 3],
                distance: 0,
                elementA: { nativeId: '4128', uuid: 'u1' },
                elementB: { nativeId: '8914', uuid: 'u2' },
            },
            {
                sourceLayer: 'Pipes',
                targetLayer: 'Walls',
                clashPoint: [4, 5, 6],
                distance: 0.015,
                elementA: { nativeId: '1001', uuid: 'u3' },
                elementB: { nativeId: '1002', uuid: 'u4' },
            },
        ];

        eventBus.emit('CLASHES_RENDER_LIST', { clashes });
        expect(card.classList.contains('hidden')).toBe(false);
        expect(document.getElementById('clash-count-badge')!.textContent).toBe('2');

        const rows = document.querySelectorAll('.clash-item-card');
        expect(rows.length).toBe(2);

        // Clicking a clash row sets .is-active and emits UI_ISOLATE_CLASH
        const isolateSpy = vi.fn();
        const unsubIsolate = eventBus.on('UI_ISOLATE_CLASH', isolateSpy);
        (rows[0] as HTMLElement).click();
        expect(rows[0].classList.contains('is-active')).toBe(true);
        expect(isolateSpy).toHaveBeenCalledWith({ clash: clashes[0] });
        unsubIsolate();

        // Layer A filter narrows list
        const selectA = document.getElementById('clash-filter-layer-a') as HTMLSelectElement;
        selectA.value = 'Pipes';
        selectA.dispatchEvent(new Event('change'));
        expect(document.querySelectorAll('.clash-item-card').length).toBe(1);
        expect(document.getElementById('clash-count-badge')!.textContent).toBe('1');

        // Left close button hides card and emits UI_CLEAR_CLASHES
        const clearSpy = vi.fn();
        const unsubClear = eventBus.on('UI_CLEAR_CLASHES', clearSpy);
        document.getElementById('btn-clash-close')!.click();
        expect(card.classList.contains('hidden')).toBe(true);
        expect(clearSpy).toHaveBeenCalledTimes(1);
        unsubClear();
    });
});
