import * as THREE from 'three';
import { supabase } from '../../core/Supabase';
import type { Comment, CommentReply } from '../../shared/Types';
import { isValidUuid } from '../../shared/Utilities';
import { showToast } from '../../shared/DOMUtils';
import { eventBus } from '../../shared/EventBus';

/**
 * ── Comment Database Service ────────────────────────────────────────────────
 * Handles CRUD queries for 3D pins and annotations.
 */
export async function fetchComments(projectId: string): Promise<Comment[]> {
    if (!supabase || !isValidUuid(projectId)) return [];
    const { data, error } = await supabase
        .from('project_comments')
        .select('*')
        .eq('project_id', projectId)
        .order('created_at', { ascending: true });

    if (error) {
        console.error('[CommentService] Error fetching comments:', error.message);
        return [];
    }
    return data || [];
}

export async function syncOfflineComments(): Promise<number> {
    return 0;
}

export async function saveComment(
    projectId: string, 
    title: string, 
    description: string, 
    pos: THREE.Vector3, 
    cam: THREE.Vector3, 
    target: THREE.Vector3,
    user?: any,
    markupData?: string,
    priority?: 'critical' | 'high' | 'medium' | 'low',
    viewportSnapshot?: string
): Promise<Comment | null> {
    if (!supabase || !isValidUuid(projectId)) return null;
    
    // Use provided user or get current session (faster than getUser)
    let activeUser = user;
    if (!activeUser) {
        const { data: { session } } = await supabase.auth.getSession();
        activeUser = session?.user;
    }
    
    if (!activeUser) {
        console.error('[CommentService] Cannot save comment: No active user.');
        return null;
    }

    const authorName = 
        activeUser.full_name || 
        activeUser.user_metadata?.full_name || 
        activeUser.email || 
        'Anonymous';

    const authorEmail = activeUser.email || '';

    const newComment: any = {
        project_id: projectId,
        user_id: activeUser.id,
        author_name: authorName,
        author_email: authorEmail,
        title,
        description,
        x: pos.x, y: pos.y, z: pos.z,
        cam_x: cam.x, cam_y: cam.y, cam_z: cam.z,
        target_x: target.x, target_y: target.y, target_z: target.z,
        is_completed: false
    };

    if (priority) {
        newComment.priority = priority;
    }

    if (markupData) {
        newComment.markup_data = markupData;
    }

    if (viewportSnapshot) {
        newComment.viewport_snapshot = viewportSnapshot;
    }

    // Offline saving is not allowed
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
        showToast('You are offline. Connect to the internet to save.', 'error');
        return null;
    }

    let { data, error } = await supabase
        .from('project_comments')
        .insert(newComment)
        .select()
        .single();

    // Fallback: If 'priority', 'markup_data', or 'viewport_snapshot' column does not exist yet in Supabase schema, retry insert
    if (error && error.message && (
        error.message.includes('markup_data') ||
        error.message.includes('priority') ||
        error.message.includes('viewport_snapshot')
    )) {
        console.warn('[CommentService] Schema column missing. Retrying insert with base fields.');
        if (error.message.includes('markup_data')) delete newComment.markup_data;
        if (error.message.includes('priority')) delete newComment.priority;
        if (error.message.includes('viewport_snapshot')) delete newComment.viewport_snapshot;
        const retry = await supabase
            .from('project_comments')
            .insert(newComment)
            .select()
            .single();
        data = retry.data;
        error = retry.error;
    }

    if (error) {
        console.error('[CommentService] Error saving comment:', error.message);
        showToast('Failed to save to cloud. Please check your connection.', 'error');
        return null;
    }
    return data;
}

export async function deleteComment(commentId: string): Promise<boolean> {
    if (commentId.startsWith('local_')) {
        return true;
    }
    const { error } = await supabase.from('project_comments').delete().eq('id', commentId);
    if (error) {
        console.error('[CommentService] Error deleting comment:', error.message);
        return false;
    }
    return true;
}

export async function bulkDeleteComments(commentIds: string[]): Promise<boolean> {
    const cloudIds = commentIds.filter(id => !id.startsWith('local_') && !id.startsWith('offline_'));
    if (cloudIds.length === 0) return true;
    if (!supabase) return false;
    const { error } = await supabase.from('project_comments').delete().in('id', cloudIds);
    if (error) {
        console.error('[CommentService] Error bulk deleting comments:', error.message);
        return false;
    }
    return true;
}

export async function updateComment(commentId: string, updates: Partial<Comment>): Promise<boolean> {
    if (commentId.startsWith('local_') || commentId.startsWith('offline_')) {
        return true;
    }
    const { error } = await supabase.from('project_comments').update(updates).eq('id', commentId);
    if (error) {
        console.error('[CommentService] Error updating comment:', error.message);
        return false;
    }
    return true;
}

export async function bulkUpdateComments(commentIds: string[], updates: Partial<Comment>): Promise<boolean> {
    const cloudIds = commentIds.filter(id => !id.startsWith('local_') && !id.startsWith('offline_'));
    if (cloudIds.length === 0) return true;
    if (!supabase) return false;
    const { error } = await supabase.from('project_comments').update(updates).in('id', cloudIds);
    if (error) {
        console.error('[CommentService] Error bulk updating comments:', error.message);
        return false;
    }
    return true;
}

export { fetchProjectCollaborators } from '../../shared/ProjectCollaborators';

// ── Comment Thread Replies Service ──────────────────────────────────────────

const localRepliesMap = new Map<string, CommentReply[]>();

function getStoredReplies(commentId: string): CommentReply[] {
    try {
        const key = `prevue_replies_${commentId}`;
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : [];
    } catch {
        return [];
    }
}

function persistStoredReplies(commentId: string, replies: CommentReply[]): void {
    try {
        const key = `prevue_replies_${commentId}`;
        localStorage.setItem(key, JSON.stringify(replies));
    } catch (e) {
        console.warn('[CommentService] Could not persist replies to localStorage:', e);
    }
}

export async function fetchCommentReplies(commentId: string): Promise<CommentReply[]> {
    if (!commentId) return [];

    const cached = localRepliesMap.get(commentId) || getStoredReplies(commentId);

    if (!supabase || !isValidUuid(commentId)) {
        return cached;
    }

    try {
        const { data, error } = await supabase
            .from('comment_replies')
            .select('*')
            .eq('comment_id', commentId)
            .order('created_at', { ascending: true });

        if (!error && Array.isArray(data)) {
            // Merge cloud replies with any local-only replies
            const cloudIds = new Set(data.map(r => r.id));
            const merged = [...data];
            for (const c of cached) {
                if (!cloudIds.has(c.id)) {
                    merged.push(c);
                }
            }
            localRepliesMap.set(commentId, merged);
            persistStoredReplies(commentId, merged);
            return merged;
        }
    } catch (e) {
        console.warn('[CommentService] Fetching cloud replies skipped or table unavailable:', e);
    }

    return cached;
}

export async function saveCommentReply(
    commentId: string,
    message: string,
    attachmentUrl?: string,
    user?: any,
    role?: string
): Promise<CommentReply | null> {
    if (!commentId || !message.trim()) return null;

    let activeUser = user;
    if (!activeUser && supabase) {
        const { data: { session } } = await supabase.auth.getSession();
        activeUser = session?.user;
    }

    const authorName = 
        activeUser?.full_name || 
        activeUser?.user_metadata?.full_name || 
        activeUser?.email?.split('@')[0] || 
        'Team Member';

    const authorEmail = activeUser?.email || '';

    const newReply: CommentReply = {
        id: `reply_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        comment_id: commentId,
        user_id: activeUser?.id || 'local_user',
        author_name: authorName,
        author_email: authorEmail,
        role: role || (activeUser ? 'partner' : 'reviewer'),
        message: message.trim(),
        attachment_url: attachmentUrl,
        created_at: new Date().toISOString()
    };

    // Store in memory & localStorage immediately
    const existing = localRepliesMap.get(commentId) || getStoredReplies(commentId);
    existing.push(newReply);
    localRepliesMap.set(commentId, existing);
    persistStoredReplies(commentId, existing);

    // Save to Supabase if available
    if (supabase && isValidUuid(commentId) && (typeof navigator === 'undefined' || navigator.onLine)) {
        try {
            const { data, error } = await supabase
                .from('comment_replies')
                .insert({
                    comment_id: commentId,
                    user_id: activeUser?.id,
                    author_name: authorName,
                    author_email: authorEmail,
                    role: newReply.role,
                    message: newReply.message,
                    attachment_url: newReply.attachment_url
                })
                .select()
                .single();

            if (error) {
                console.warn('[CommentService] Supabase rejected reply insert:', error.message);
                showToast('Reply saved locally, but failed to sync to cloud.', 'error');
            } else if (data) {
                newReply.id = data.id;
                newReply.created_at = data.created_at;
                persistStoredReplies(commentId, existing);
            }
        } catch (e) {
            console.warn('[CommentService] Could not persist reply to Supabase table:', e);
        }
    }

    eventBus.emit('COMMENT_REPLY_ADDED', newReply);
    return newReply;
}

export async function updateCommentReply(commentId: string, replyId: string, message: string): Promise<boolean> {
    const trimmed = message.trim();
    if (!trimmed) return false;

    const existing = localRepliesMap.get(commentId) || getStoredReplies(commentId);
    const idx = existing.findIndex(r => r.id === replyId);
    if (idx !== -1) {
        existing[idx] = { ...existing[idx], message: trimmed };
        localRepliesMap.set(commentId, existing);
        persistStoredReplies(commentId, existing);
    }

    if (supabase && isValidUuid(replyId) && (typeof navigator === 'undefined' || navigator.onLine)) {
        try {
            const { error } = await supabase
                .from('comment_replies')
                .update({ message: trimmed })
                .eq('id', replyId);
            if (error) {
                console.error('[CommentService] Error updating reply:', error.message);
                return false;
            }
        } catch (e) {
            console.warn('[CommentService] Failed to update reply in Supabase:', e);
            return false;
        }
    }

    eventBus.emit('COMMENT_REPLY_UPDATED', { commentId, replyId, message: trimmed });
    return true;
}

export async function deleteCommentReply(commentId: string, replyId: string): Promise<boolean> {
    const existing = localRepliesMap.get(commentId) || getStoredReplies(commentId);
    const filtered = existing.filter(r => r.id !== replyId);
    localRepliesMap.set(commentId, filtered);
    persistStoredReplies(commentId, filtered);

    if (supabase && isValidUuid(replyId) && (typeof navigator === 'undefined' || navigator.onLine)) {
        try {
            const { error } = await supabase
                .from('comment_replies')
                .delete()
                .eq('id', replyId);
            if (error) {
                console.error('[CommentService] Error deleting reply:', error.message);
                return false;
            }
        } catch (e) {
            console.warn('[CommentService] Failed to delete reply in Supabase:', e);
            return false;
        }
    }

    eventBus.emit('COMMENT_REPLY_DELETED', { commentId, replyId });
    return true;
}
