/**
 * ── Event Bus ──────────────────────────────────────────────────────────────
 * Simple Pub-Sub pattern for decoupled feature communication.
 * Allows components to listen for global events (like Auth, Geolocation, etc.)
 * without direct dependencies.
 */

// Centralized map of application events and their payload types
export interface AppEvents {
    'auth:change': { session?: any; user?: any } | null;
    'model:loaded': { model: any; project?: any };
    'project:change': any;
    'geo:update': any;
    'SHOW_TOAST': { message: string; type?: 'info' | 'success' | 'warning' | 'error' };
    'tool:activated': string | null;
    'PROJECT_LOADED': { project: any; model?: any; units?: any; incremental?: boolean; docStrings?: any[] };
    'PROJECT_LOADING_PROGRESS': { msg: string; pct: number };
    'COMMENTS_PARSED': void;
    'COMMENTS_LOADED': any[];
    'HIERARCHY_READY': { model?: any };
    'COMMENT_ADDED': any;
    'COMMENT_DELETED': string;
    'COMMENT_UPDATED': any;
    'PROJECT_UNLOADED': void;
    'PROJECT_UNITS_UPDATED': { units?: any };
    'PROJECT_EDIT_URL_REQUESTED': any;
    'UI_NAVIGATE_HOME': void;
    'UI_NAVIGATE_HOME_CONFIRMED': void;
    'UI_ZOOM_EXTENTS': void;
    'UI_MODAL_CLOSED': void;
    'UI_RUN_CLASH_DETECTION': { layerA?: string; layerB?: string; betweenModelsOnly?: boolean; tolerance?: number } | void;
    'UI_PROMPT_PROJECT_LINK': void;
    'UI_CONFIRM_UNSAVED_LINKS': { onProceed: () => void | Promise<void> };
    'UI_CLEAR_CLASHES': void;
    'MODEL_ALIGNMENT_CONFIRMED': { modelId: string; position: { x: number; y: number; z: number }; rotationZ: number; rotation?: { x: number; y: number; z: number }; scale?: { x: number; y: number; z: number } };
    'FOCUS_CLASH_POINT': { point: any };
    'CAMERA_FOCUS_SELECTED': void | { meshes?: any[]; box?: any };
    'SELECT_MESHES': { meshes: any[]; multiSelect?: boolean; centerCamera?: boolean };
    'HOVER_MESHES': { meshes: any[] };
    'CLEAR_HOVER': void;
    'TOGGLE_COMMENTS_PANEL': void;
    'LAYER_VISIBILITY_CHANGED': { layer: any; visible: boolean; modelKey?: string; model?: any };
    'DESELECT_GEOMETRY': void;
    'VIEW_MODE_SET': string;
    'VIEW_MODE_CYCLE': void;
    'VIEW_MODE_CHANGED': { name: string };
    'CAMERA_PROJECTION_TOGGLE': void;
    'CAMERA_PROJECTION_CHANGED': { projection: string };
    'CAMERA_MODE_CHANGED': { mode: 'Persp' | 'Ortho' | 'FPS' };
    'CAMERA_SET_MODE': 'Persp' | 'Ortho' | 'FPS';
    'VIEWPORT_LAYOUT_SET': 1 | 2 | 4;
    'VIEWPORT_LAYOUT_CHANGED': {
        layout: 1 | 2 | 4;
        activeView?: string;
        perspectiveRect?: { left: number; top: number; width: number; height: number };
        rect?: { left: number; top: number; width: number; height: number };
    };
    'VIEWPORT_ACTIVE_CHANGED': { activeView: string };
    'APP_CONTEXT_MENU_OPEN': { x: number; y: number };
    'APP_CONTEXT_MENU_CLOSE': void;
    'HIDE_SELECTED_GEOMETRY': void;
    'ISOLATE_SELECTED_GEOMETRY': void;
    'SHOW_ALL_GEOMETRY': void;
    'SHADOWS_TOGGLE': void;
    'SHADOWS_CHANGED': { enabled: boolean };
    'AO_TOGGLE': void;
    'AO_CHANGED': { enabled: boolean };
    'AO_INTENSITY_CHANGED': { intensity: number };
    'SUN_SETTINGS_CHANGED': { timeOfDay: number; azimuth: number; altitude: number; isSharp: boolean; enabled: boolean };
    'SUN_PANEL_TOGGLE': void;
    'LINES_TOGGLE': void;
    'LINES_CHANGED': { enabled: boolean };
    'LINES_OPACITY_CHANGED': { opacity: number };
    'SKY_TOGGLE': void;
    'SKY_CHANGED': { enabled: boolean };
    'SKY_OPACITY_CHANGED': { opacity: number };
    'GROUND_TOGGLE': void;
    'GROUND_CHANGED': { enabled: boolean };
    'GROUND_OPACITY_CHANGED': { opacity: number };
    'SHADOWS_OPACITY_CHANGED': { opacity: number };
    'MEASURE_SET_MODE': { mode: 'distance' | 'angle' | 'elevation' | 'area' | 'volume' };
    'MEASURE_MODE_CHANGED': { mode: string };
    'MEASURE_TOGGLE_DELTAS': { showDeltas?: boolean };
    'DELETE_ALL_MEASUREMENTS': void;
    'TOGGLE_UNIT_MODE': string;
    'MAPBOX_TOGGLE': void;
    'MAPBOX_STATE_CHANGED': { visible: boolean };
    'FLIP_CLIPPING_PLANES': void;
    'APP_STATE_CHANGED': { key: string; value: any; state: any };
    'HISTORY_STATE_CHANGED': { canUndo: boolean; canRedo: boolean; undoName: string | null; redoName: string | null };
    'HISTORY_UNDO': void;
    'HISTORY_REDO': void;
    'THEME_CHANGED': { theme?: string; isDark: boolean };
    'THREAD_OPENED': any;
    'THREAD_CLOSED': void;
    'ROOM_TAGS_VISIBILITY_CHANGED': { visible: boolean; hasRooms: boolean; count: number };
    'ROOMS_VISIBILITY_CHANGED': { visible: boolean; hasRooms: boolean; count: number };
    'SET_ROOM_TAGS_VISIBLE': { visible: boolean };
    'SET_ROOMS_VISIBLE': { visible: boolean };
    [key: string]: any;
}

type EventHandler<T = any> = (data: T) => void;

class EventBus {
    private events: Map<string, EventHandler<any>[]> = new Map();

    /**
     * Subscribe to an event
     */
    on<K extends keyof AppEvents>(event: K, handler: EventHandler<AppEvents[K]>): () => void;
    on<T = any>(event: string, handler: EventHandler<T>): () => void;
    on(event: string, handler: EventHandler<any>) {
        if (!this.events.has(event)) {
            this.events.set(event, []);
        }
        this.events.get(event)?.push(handler);
        
        // Return unsubscribe function
        return () => this.off(event, handler);
    }

    /**
     * Unsubscribe from an event
     */
    off<K extends keyof AppEvents>(event: K, handler: EventHandler<AppEvents[K]>): void;
    off<T = any>(event: string, handler: EventHandler<T>): void;
    off(event: string, handler: EventHandler<any>) {
        const handlers = this.events.get(event);
        if (!handlers) return;
        const filtered = handlers.filter(h => h !== handler);
        if (filtered.length === 0) {
            this.events.delete(event);
        } else if (filtered.length !== handlers.length) {
            this.events.set(event, filtered);
        }
    }

    /**
     * Check if an event has any active subscribers
     */
    has(event: string): boolean {
        return (this.events.get(event)?.length || 0) > 0;
    }

    private pendingBatchedEmits: Map<string, any> = new Map();
    private microtaskScheduled = false;

    /**
     * Emit an event immediately
     */
    emit<K extends keyof AppEvents>(event: K, data?: AppEvents[K]): void;
    emit<T = any>(event: string, data?: T): void;
    emit(event: string, data?: any) {
        const handlers = this.events.get(event);
        if (!handlers || handlers.length === 0) return;
        [...handlers].forEach(handler => handler(data));
    }

    /**
     * Queue an event to emit consolidated at the end of the current microtask.
     * Prevents cascading duplicate re-renders when multiple federated models load simultaneously.
     */
    queueEmit<K extends keyof AppEvents>(event: K, data?: AppEvents[K]): void;
    queueEmit<T = any>(event: string, data?: T): void;
    queueEmit(event: string, data?: any) {
        this.pendingBatchedEmits.set(event, data);
        if (!this.microtaskScheduled) {
            this.microtaskScheduled = true;
            queueMicrotask(() => {
                this.microtaskScheduled = false;
                const batch = Array.from(this.pendingBatchedEmits.entries());
                this.pendingBatchedEmits.clear();
                for (const [evt, payload] of batch) {
                    this.emit(evt, payload);
                }
            });
        }
    }

    /**
     * Helper for event names (Centralized constants)
     */
    static Events = {
        AUTH_CHANGE: 'auth:change',
        MODEL_LOADED: 'model:loaded',
        PROJECT_CHANGE: 'project:change',
        GEOLOCATION_UPDATE: 'geo:update',
        SHOW_TOAST: 'SHOW_TOAST',
        TOOL_ACTIVATED: 'tool:activated'
    };
}

export const eventBus = new EventBus();
if (typeof window !== 'undefined') {
    (window as any).eventBus = eventBus;
}

/**
 * Global helper to dispatch a toast notification via eventBus.
 */
export const showToast = (
    message: string,
    type: 'info' | 'success' | 'warning' | 'error' = 'info'
): void => {
    eventBus.emit('SHOW_TOAST', { message, type });
};
