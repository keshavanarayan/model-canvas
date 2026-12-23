import { eventBus } from '../../shared/EventBus';

/**
 * RightSidebarAccordion
 * Encapsulates mutual exclusivity and expansion/collapsing between Comments, Chat, and Hierarchy.
 */
export class RightSidebarAccordion {
    private static isInitialized = false;

    public static init(): void {
        if (this.isInitialized) return;
        this.isInitialized = true;

        // Listen for system-wide expansion/collapse requests
        eventBus.on('UI_EXPAND_COMMENTS', () => this.expandComments());
        eventBus.on('UI_EXPAND_CHAT', () => this.collapseComments());
        eventBus.on('UI_EXPAND_HIERARCHY', () => this.expandHierarchy());
        eventBus.on('UI_COLLAPSE_COMMENTS', () => this.collapseComments());
        eventBus.on('UI_COLLAPSE_CHAT', () => this.collapseChat());
        eventBus.on('UI_COLLAPSE_HIERARCHY', () => this.collapseHierarchy());

        // Document-level capture click delegation
        document.addEventListener('click', (e: MouseEvent) => {
            const target = e.target as HTMLElement | null;
            if (!target) return;

            // 1. Comments card or header interaction
            const commentsHeader = target.closest('#comments-toggle-header');
            if (commentsHeader) {
                const commentsCard = document.getElementById('comments-card');
                if (commentsCard?.classList.contains('collapsed')) {
                    this.expandComments();
                    return;
                }

                if (!target.closest('.panel-header-actions') && !target.closest('button')) {
                    this.collapseComments();
                }
                return;
            }

            const commentsCard = target.closest('#comments-card');
            if (commentsCard && commentsCard.classList.contains('collapsed')) {
                this.expandComments();
                return;
            }

            // 2. Hierarchy card or header interaction
            const layersHeader = target.closest('#layers-toggle-header');
            if (layersHeader) {
                const layersCard = document.getElementById('layers-card');
                if (layersCard?.classList.contains('collapsed')) {
                    this.expandHierarchy();
                    return;
                }

                if (!target.closest('.panel-header-actions') && !target.closest('button')) {
                    this.collapseHierarchy();
                }
                return;
            }

            const layersCard = target.closest('#layers-card');
            if (layersCard && layersCard.classList.contains('collapsed')) {
                this.expandHierarchy();
                return;
            }
        }, true);

        console.log('[RightSidebarAccordion] Initialized.');
    }

    public static expandComments(): void {
        const commentsCard = document.getElementById('comments-card');
        const layersCard = document.getElementById('layers-card');
        if (commentsCard) {
            commentsCard.classList.remove('hidden', 'collapsed');
        }
        if (layersCard) {
            layersCard.classList.add('collapsed');
        }
        eventBus.emit('UI_COLLAPSE_HIERARCHY');
    }

    public static expandChat(): void {
        // Comments & chat are disabled.
        this.collapseComments();
    }

    public static expandHierarchy(): void {
        const commentsCard = document.getElementById('comments-card');
        const layersCard = document.getElementById('layers-card');
        if (layersCard) {
            layersCard.classList.remove('hidden', 'collapsed');
        }
        if (commentsCard) {
            commentsCard.classList.add('collapsed');
        }
        eventBus.emit('UI_COLLAPSE_COMMENTS');
    }

    public static collapseComments(): void {
        document.getElementById('comments-card')?.classList.add('collapsed');
    }

    public static collapseChat(): void {
        // No-op: chat is unified inside comments card
    }

    public static collapseHierarchy(): void {
        document.getElementById('layers-card')?.classList.add('collapsed');
    }
}
