import { describe, it, expect, vi, beforeEach } from 'vitest';
import { eventBus } from '../../src/shared/EventBus';

describe('EventBus', () => {
    beforeEach(() => {
        // Clear all handlers before each test if possible
        // Since eventBus is a singleton, we need to be careful.
        // The implementation doesn't have a clearAll method, so we'll just test additions.
    });

    it('should subscribe and emit events', () => {
        const handler = vi.fn();
        eventBus.on('test-event', handler);

        eventBus.emit('test-event', { foo: 'bar' });

        expect(handler).toHaveBeenCalledWith({ foo: 'bar' });
    });

    it('should unsubscribe from events', () => {
        const handler = vi.fn();
        const unsubscribe = eventBus.on('unsubscribe-event', handler);

        unsubscribe();
        eventBus.emit('unsubscribe-event');

        expect(handler).not.toHaveBeenCalled();
    });

    it('should call multiple handlers for the same event', () => {
        const handler1 = vi.fn();
        const handler2 = vi.fn();
        
        eventBus.on('multi-event', handler1);
        eventBus.on('multi-event', handler2);

        eventBus.emit('multi-event');

        expect(handler1).toHaveBeenCalled();
        expect(handler2).toHaveBeenCalled();
    });
});
