import { eventBus } from '../../shared/EventBus';
import { showToast } from '../../shared/DOMUtils';

export interface HistoryCommand {
    name: string;
    execute: () => void | Promise<void>;
    undo: () => void | Promise<void>;
    redo?: () => void | Promise<void>;
}

export interface HistoryState {
    canUndo: boolean;
    canRedo: boolean;
    undoName: string | null;
    redoName: string | null;
}

/**
 * HistoryManager
 * Implements the Command pattern to manage undo and redo operations.
 */
export class HistoryManager {
    private static instance: HistoryManager;
    private undoStack: HistoryCommand[] = [];
    private redoStack: HistoryCommand[] = [];
    private readonly maxHistory = 40;
    private isBusy = false;

    public static getInstance(): HistoryManager {
        if (!HistoryManager.instance) {
            HistoryManager.instance = new HistoryManager();
        }
        return HistoryManager.instance;
    }

    public async execute(command: HistoryCommand, runExecute = true): Promise<void> {
        if (this.isBusy) return;
        this.isBusy = true;
        try {
            if (runExecute) {
                await command.execute();
            }
            this.undoStack.push(command);
            if (this.undoStack.length > this.maxHistory) {
                this.undoStack.shift();
            }
            this.redoStack = [];
            this.emitState();
        } catch (error) {
            console.error('[HistoryManager] Failed to execute command:', command.name, error);
        } finally {
            this.isBusy = false;
        }
    }

    public async undo(): Promise<void> {
        if (this.isBusy || this.undoStack.length === 0) return;
        this.isBusy = true;
        const command = this.undoStack.pop()!;
        try {
            await command.undo();
            this.redoStack.push(command);
            this.emitState();
            showToast(`Undo: ${command.name}`, 'info');
        } catch (error) {
            console.error('[HistoryManager] Failed to undo command:', command.name, error);
            this.undoStack.push(command);
        } finally {
            this.isBusy = false;
        }
    }

    public async redo(): Promise<void> {
        if (this.isBusy || this.redoStack.length === 0) return;
        this.isBusy = true;
        const command = this.redoStack.pop()!;
        try {
            if (command.redo) {
                await command.redo();
            } else {
                await command.execute();
            }
            this.undoStack.push(command);
            this.emitState();
            showToast(`Redo: ${command.name}`, 'info');
        } catch (error) {
            console.error('[HistoryManager] Failed to redo command:', command.name, error);
            this.redoStack.push(command);
        } finally {
            this.isBusy = false;
        }
    }

    public canUndo(): boolean {
        return this.undoStack.length > 0;
    }

    public canRedo(): boolean {
        return this.redoStack.length > 0;
    }

    public clear(): void {
        this.undoStack = [];
        this.redoStack = [];
        this.emitState();
    }

    private emitState(): void {
        const state: HistoryState = {
            canUndo: this.canUndo(),
            canRedo: this.canRedo(),
            undoName: this.undoStack.length > 0 ? this.undoStack[this.undoStack.length - 1].name : null,
            redoName: this.redoStack.length > 0 ? this.redoStack[this.redoStack.length - 1].name : null
        };
        eventBus.emit('HISTORY_STATE_CHANGED', state);
    }
}

export const historyManager = HistoryManager.getInstance();
