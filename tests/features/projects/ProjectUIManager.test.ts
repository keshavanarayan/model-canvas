import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ProjectUIManager } from '../../../src/features/projects/ProjectUIManager';
import type { Project } from '../../../src/shared/Types';

describe('ProjectUIManager Sorting & Filtering', () => {
    let container: HTMLElement;
    let uiManager: ProjectUIManager;

    beforeEach(() => {
        document.body.innerHTML = `
            <div id="saved-projects-filter-chips">
                <button type="button" class="project-filter-pill active" data-filter="all">All</button>
                <button type="button" class="project-filter-pill" data-filter="3dm">3DM</button>
            </div>
            <select id="saved-projects-sort-select">
                <option value="date-desc">Newest First</option>
                <option value="date-asc">Oldest First</option>
                <option value="name-asc">Name (A–Z)</option>
                <option value="name-desc">Name (Z–A)</option>
            </select>
            <input id="saved-projects-search-input" />
            <button id="btn-clear-project-search" class="hidden"></button>
            <div id="saved-projects-list"></div>
        `;
        container = document.getElementById('saved-projects-list')!;
        uiManager = new ProjectUIManager({
            containerId: 'saved-projects-list',
            onProjectSelect: vi.fn(),
            allowActions: true
        });
    });

    it('sorts projects by Name (A-Z) and Date (Oldest First)', async () => {
        const sampleProjects: Project[] = [
            { id: '1', name: 'Zebra Tower', file_url: 'zebra.3dm', user_id: 'u1', created_at: '2026-01-01T00:00:00Z' },
            { id: '2', name: 'Alpha Plaza', file_url: 'alpha.3dm', user_id: 'u1', created_at: '2026-03-01T00:00:00Z' },
            { id: '3', name: 'Beta Bridge', file_url: 'beta.3dm', user_id: 'u1', created_at: '2026-02-01T00:00:00Z' }
        ];

        // Direct test of renderProjects
        await (uiManager as any).renderProjects(sampleProjects, 'u1');

        // Default sort: date-desc (Alpha Plaza -> Beta Bridge -> Zebra Tower)
        let cards = container.querySelectorAll('.project-name');
        expect(cards[0].textContent).toBe('Alpha Plaza');
        expect(cards[1].textContent).toBe('Beta Bridge');
        expect(cards[2].textContent).toBe('Zebra Tower');

        // Switch to name-asc
        const sortSelect = document.getElementById('saved-projects-sort-select') as HTMLSelectElement;
        sortSelect.value = 'name-asc';
        sortSelect.dispatchEvent(new Event('change'));

        cards = container.querySelectorAll('.project-name');
        expect(cards[0].textContent).toBe('Alpha Plaza');
        expect(cards[1].textContent).toBe('Beta Bridge');
        expect(cards[2].textContent).toBe('Zebra Tower');

        // Switch to name-desc
        sortSelect.value = 'name-desc';
        sortSelect.dispatchEvent(new Event('change'));

        cards = container.querySelectorAll('.project-name');
        expect(cards[0].textContent).toBe('Zebra Tower');
        expect(cards[1].textContent).toBe('Beta Bridge');
        expect(cards[2].textContent).toBe('Alpha Plaza');

        expect(localStorage.getItem('prevue_dashboard_sort')).toBe('name-desc');
    });

    it('persists format filter selection to localStorage and restores on re-bind', async () => {
        localStorage.setItem('prevue_dashboard_filter', '3dm');
        localStorage.setItem('prevue_dashboard_sort', 'date-asc');

        const newManager = new ProjectUIManager({
            containerId: 'saved-projects-list',
            onProjectSelect: vi.fn(),
            allowActions: true
        });

        const sampleProjects: Project[] = [
            { id: '1', name: 'Zebra Tower', file_url: 'zebra.3dm', user_id: 'u1', created_at: '2026-01-01T00:00:00Z' },
            { id: '2', name: 'Alpha Plaza', file_url: 'alpha.skp', user_id: 'u1', created_at: '2026-03-01T00:00:00Z' }
        ];

        await (newManager as any).renderProjects(sampleProjects, 'u1');

        const cards = container.querySelectorAll('.project-name');
        expect(cards.length).toBe(1);
        expect(cards[0].textContent).toBe('Zebra Tower');

        const sortSelect = document.getElementById('saved-projects-sort-select') as HTMLSelectElement;
        expect(sortSelect.value).toBe('date-asc');
    });
});

