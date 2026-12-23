import { type Feature } from '../index';
import { eventBus } from '../../shared/EventBus';
import toastHtml from './toast.html?raw';
import './toast.css';

/**
 * ToastManager
 * Encapsulates the logic for creating and removing notification elements.
 */
export class ToastManager {
    /**
     * Display a toast message in the specified container.
     */
    public show(message: string, type: 'success' | 'error' | 'warning' | 'info' = 'success') {
        const container = document.getElementById('toast-container');
        if (!container) {
            console.warn('[ToastManager] toast-container not found in DOM.');
            return;
        }

        // Remove emoji characters to enforce clean typography and SVG icons
        const cleanMessage = (message || '')
            .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}]/gu, '')
            .replace(/\s+/g, ' ')
            .trim();

        const toast = document.createElement('div');
        toast.className = `toast ${type}`;
        toast.innerHTML = toastHtml;

        const messageEl = toast.querySelector('.toast-message');
        if (messageEl) {
            messageEl.textContent = cleanMessage || message;
        }

        container.appendChild(toast);

        // Auto-remove after duration
        setTimeout(() => {
            toast.classList.add('out');
            setTimeout(() => {
                toast.remove();
            }, 400); // Wait for fade out animation
        }, 4000); // 4 seconds for better readability
    }
}

/**
 * ToastFeature
 * Decoupled notification system that listens for global SHOW_TOAST events.
 */
export const ToastFeature: Feature = {
    id: 'toast',

    init: () => {
        const manager = new ToastManager();

        // Listen for global toast requests
        const unsub = eventBus.on('SHOW_TOAST', (data: { message: string, type?: 'success' | 'error' | 'warning' | 'info' }) => {
            manager.show(data.message, data.type || 'info');
        });

        // Cleanup
        return () => {
            unsub();
        };
    }
};
