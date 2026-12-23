import { eventBus, showToast } from '../../shared/EventBus';
import { historyManager } from '../../core/history/HistoryManager';

export interface ShortcutLayoutDelegate {
  activeToolName: string | null;
  isReadOnly: boolean;
  activateTool: (tool: 'highlight' | 'clipper' | 'measure' | 'comment' | 'markup' | 'map' | null, force?: boolean) => void;
  toggleFullscreen: () => void;
  toggleTurntable?: () => boolean | void;
  stopTurntable?: () => void;
  isFpsMode?: () => boolean;
  stopFps?: () => void;
}

/**
 * GlobalShortcutsManager
 * Central authority for application-wide keyboard shortcuts in accordance with AGENTS.md rules.
 */
export class GlobalShortcutsManager {
  public static bind(delegate: ShortcutLayoutDelegate) {
    window.addEventListener('keydown', (e) => {
      const target = e.target as HTMLElement;
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') return;

      // In markup mode, ignore global hotkeys except Escape
      if (delegate.activeToolName === 'markup' && e.code !== 'Escape') return;

      const hasCtrl = e.ctrlKey || e.metaKey;
      const inFps = delegate.isFpsMode?.() ?? false;
      const key = e.key.toLowerCase();

      // Undo and Redo shortcuts
      if (hasCtrl && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          historyManager.redo();
        } else {
          historyManager.undo();
        }
        return;
      }
      if (hasCtrl && key === 'y') {
        e.preventDefault();
        historyManager.redo();
        return;
      }
      if (hasCtrl && key === 'f') {
        e.preventDefault();
        eventBus.emit('OPEN_ELEMENT_SEARCH');
        return;
      }

      // Do not allow single-key shortcuts when modifier keys are pressed
      if (hasCtrl) return;

      if (key === 't') {
        delegate.toggleTurntable?.();
      }
      if (key === 'z' || key === 'e') {
        if (!inFps) {
          eventBus.emit('UI_ZOOM_EXTENTS');
          eventBus.emit('UPDATE_USAGE_GUIDE', 'Zoom');
        }
      }
      if (key === 'd') {
        if (!inFps) {
          eventBus.emit('VIEW_MODE_CYCLE');
          eventBus.emit('UPDATE_USAGE_GUIDE', 'View Style');
        }
      }
      if (key === 's') {
        if (!inFps) {
          eventBus.emit('SHADOWS_TOGGLE');
          eventBus.emit('UPDATE_USAGE_GUIDE', 'Shadows');
        }
      }
      if (key === 'p') {
        eventBus.emit('CAMERA_PROJECTION_TOGGLE');
        eventBus.emit('UPDATE_USAGE_GUIDE', 'Projection');
      }
      if (key === 'h' && e.altKey) {
        eventBus.emit('UI_NAVIGATE_HOME');
      } else if (key === 'h') {
        delegate.activateTool('highlight');
      }
      if (key === 'm') {
        delegate.activateTool(delegate.activeToolName === 'measure' ? null : 'measure');
      }
      if (key === 'c') {
        if (e.shiftKey) {
          eventBus.emit('RESET_SECTION_BOX');
        } else {
          delegate.activateTool(delegate.activeToolName === 'clipper' ? null : 'clipper');
        }
      }
      if (key === 'k') {
        if (delegate.isReadOnly) {
          showToast('Markup is disabled in public view mode.', 'info');
          return;
        }
        delegate.activateTool(delegate.activeToolName === 'markup' ? null : 'markup');
      }
      if (key === 'l' && e.shiftKey) {
        eventBus.emit('TOGGLE_3D_LEVELS');
      }
      if (key === 'g') {
        if (e.shiftKey) {
          eventBus.emit('TOGGLE_3D_GRIDS');
          return;
        }
        eventBus.emit('MAP_TOGGLE');
      }
      if (key === 'f' && !e.shiftKey) {
        eventBus.emit('CAMERA_FOCUS_SELECTED');
      }
      if (e.shiftKey && key === 'f') {
        e.preventDefault();
        delegate.toggleFullscreen();
      }
      if (e.key === '?') {
        const shortcutsModal = document.getElementById('modal-shortcuts');
        shortcutsModal?.classList.toggle('hidden');
      }
      if (e.code === 'Delete' || (key === 'backspace' && !e.metaKey && !e.ctrlKey)) {
        if (delegate.activeToolName === 'measure') {
          eventBus.emit('DELETE_ALL_MEASUREMENTS');
          return;
        }
        if (delegate.activeToolName === 'clipper') {
          eventBus.emit('CLEAR_CLIPPING_PLANES');
          return;
        }
      }
      if (e.code === 'Escape') {
        // -1. Exit FPS walk mode if active
        if (delegate.isFpsMode?.()) {
          delegate.stopFps?.();
          return;
        }

        // 0. Exit fullscreen card mode if active
        const fullscreenCard = document.querySelector('.nav-card.is-fullscreen');
        if (fullscreenCard) {
          eventBus.emit('COMMENTS_EXIT_FULLSCREEN');
          return;
        }

        // 1. Close open modals first
        const openModal = document.querySelector('.overlay:not(.hidden), .center-modal:not(.hidden):not(#modal-empty-state)');
        if (openModal) {
          openModal.classList.add('hidden');
          eventBus.emit('UI_MODAL_CLOSED');
          return;
        }

        // 2. Stop turntable if active
        delegate.stopTurntable?.();

        // 3. Deactivate any active toolbar mode
        if (delegate.activeToolName !== null) {
          delegate.activateTool(null);
          return;
        }

        // 4. Close open side cards/panels
        const openPanel = document.querySelector('.nav-card:not(.hidden):not(.collapsed)');
        if (openPanel && !openPanel.classList.contains('collapsed')) {
          openPanel.classList.add('collapsed');
          return;
        }

        // 4. Deselect any active 3D selection
        eventBus.emit('DESELECT_GEOMETRY');
      }
    });
  }
}
