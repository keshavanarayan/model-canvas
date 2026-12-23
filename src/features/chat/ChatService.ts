import { supabase } from '../../core/Supabase';
import { isValidUuid } from '../../shared/Utilities';
import { eventBus } from '../../shared/EventBus';

export interface ChatViewpoint {
    cameraPosition: { x: number; y: number; z: number };
    target: { x: number; y: number; z: number };
}

export interface ProjectChatMessage {
    id: string;
    project_id: string;
    user_id: string;
    author_name: string;
    author_email: string;
    role: string;
    message: string;
    created_at: string;
    attachment_url?: string;
    viewpoint?: ChatViewpoint;
}

const localMessagesMap = new Map<string, ProjectChatMessage[]>();
const STORAGE_PREFIX = 'prevue_project_chat_';

function getStoredMessages(projectId: string): ProjectChatMessage[] {
    try {
        const raw = localStorage.getItem(`${STORAGE_PREFIX}${projectId}`);
        return raw ? JSON.parse(raw) : [];
    } catch {
        return [];
    }
}

function persistStoredMessages(projectId: string, messages: ProjectChatMessage[]): void {
    try {
        localStorage.setItem(`${STORAGE_PREFIX}${projectId}`, JSON.stringify(messages));
    } catch (e) {
        console.warn('[ChatService] Failed to cache messages to localStorage:', e);
    }
}

export async function fetchProjectMessages(projectId: string): Promise<ProjectChatMessage[]> {
    if (!projectId) return [];

    let cached = localMessagesMap.get(projectId);
    if (!cached) {
        cached = getStoredMessages(projectId);
        localMessagesMap.set(projectId, cached);
    }

    if (!supabase || !isValidUuid(projectId) || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        return cached;
    }

    try {
        const { data, error } = await supabase
            .from('project_chat_messages')
            .select('*')
            .eq('project_id', projectId)
            .order('created_at', { ascending: true });

        if (!error && Array.isArray(data)) {
            const merged = [...cached];
            for (const item of data) {
                if (!merged.some(m => m.id === item.id)) {
                    merged.push(item);
                }
            }
            localMessagesMap.set(projectId, merged);
            persistStoredMessages(projectId, merged);
            return merged;
        }
    } catch (e) {
        console.warn('[ChatService] Supabase project chat query skipped or table unavailable:', e);
    }

    return cached;
}

export async function saveProjectMessage(
    projectId: string,
    message: string,
    options?: {
        attachmentUrl?: string;
        viewpoint?: ChatViewpoint;
        user?: any;
        role?: string;
    }
): Promise<ProjectChatMessage | null> {
    if (!projectId || !message.trim()) return null;

    let activeUser = options?.user;
    if (!activeUser && supabase) {
        try {
            const { data: { session } } = await supabase.auth.getSession();
            activeUser = session?.user;
        } catch {
            // Offline or unauthenticated session
        }
    }

    const authorName = 
        activeUser?.full_name || 
        activeUser?.user_metadata?.full_name || 
        activeUser?.email?.split('@')[0] || 
        'Team Member';

    const authorEmail = activeUser?.email || '';

    const newMsg: ProjectChatMessage = {
        id: `chat_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        project_id: projectId,
        user_id: activeUser?.id || 'local_user',
        author_name: authorName,
        author_email: authorEmail,
        role: options?.role || (activeUser ? 'member' : 'guest'),
        message: message.trim(),
        attachment_url: options?.attachmentUrl,
        viewpoint: options?.viewpoint,
        created_at: new Date().toISOString()
    };

    // Store in memory & localStorage
    const existing = localMessagesMap.get(projectId) || getStoredMessages(projectId);
    existing.push(newMsg);
    localMessagesMap.set(projectId, existing);
    persistStoredMessages(projectId, existing);

    // Sync to Supabase if table is available
    if (supabase && isValidUuid(projectId) && (typeof navigator === 'undefined' || navigator.onLine)) {
        try {
            const { data, error } = await supabase
                .from('project_chat_messages')
                .insert({
                    project_id: projectId,
                    user_id: activeUser?.id,
                    author_name: authorName,
                    author_email: authorEmail,
                    role: newMsg.role,
                    message: newMsg.message,
                    attachment_url: newMsg.attachment_url,
                    viewpoint: newMsg.viewpoint
                })
                .select()
                .single();

            if (!error && data) {
                newMsg.id = data.id;
                newMsg.created_at = data.created_at;
                persistStoredMessages(projectId, existing);
            }
        } catch (e) {
            console.warn('[ChatService] Could not persist message to Supabase:', e);
        }
    }

    eventBus.emit('PROJECT_CHAT_MESSAGE_ADDED', newMsg);
    return newMsg;
}
