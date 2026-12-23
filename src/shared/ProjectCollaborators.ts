import { supabase } from '../core/Supabase';
import { isValidUuid } from './Utilities';
import { getColorForUser } from './DOMUtils';
import { type CollaboratorInfo } from './mentions/MentionAutocomplete';

/**
 * Fetches all user emails that have access to the specified project.
 * Queries project owner and project_shares records.
 */
export async function fetchProjectCollaborators(projectId: string): Promise<string[]> {
    if (!isValidUuid(projectId) || !supabase) {
        try {
            const { data: { user } } = await supabase.auth.getUser();
            return user?.email ? [user.email] : [];
        } catch {
            return [];
        }
    }

    const collaborators = new Set<string>();

    try {
        const { data: projects } = await supabase.from('projects').select('user_id').eq('id', projectId);
        const project = projects && projects.length > 0 ? projects[0] : null;

        if (project) {
            const { data: { user } } = await supabase.auth.getUser();
            if (user && user.id === project.user_id) {
                if (user.email) collaborators.add(user.email);
            } else {
                const { data: comments } = await supabase
                    .from('project_comments')
                    .select('author_email')
                    .eq('project_id', projectId)
                    .eq('user_id', project.user_id)
                    .limit(1);
                if (comments && comments.length > 0 && comments[0].author_email) {
                    collaborators.add(comments[0].author_email);
                }
            }
        }

        const { data: shares } = await supabase
            .from('project_shares')
            .select('shared_with_email')
            .eq('project_id', projectId);

        if (shares) {
            shares.forEach((s: any) => {
                if (s.shared_with_email) collaborators.add(s.shared_with_email.trim());
            });
        }
    } catch (e) {
        console.warn('[ProjectCollaborators] Error fetching collaborators:', e);
    }

    return Array.from(collaborators);
}

/**
 * Builds rich CollaboratorInfo list from email list, optional comments, and current user.
 */
export function buildCollaboratorInfo(
    collaboratorEmails: string[],
    comments: any[] = [],
    currentUser: any = null
): CollaboratorInfo[] {
    const map = new Map<string, CollaboratorInfo>();

    // 1. Current logged-in user
    if (currentUser) {
        const email = (currentUser.email || '').trim();
        const fullName = (currentUser.user_metadata?.full_name || '').trim();
        const name = fullName || email.split('@')[0] || 'Me';
        const handle = (fullName ? fullName.replace(/\s+/g, '') : email.split('@')[0]) || 'me';
        if (email) {
            map.set(email.toLowerCase(), {
                name,
                email,
                handle,
                color: getColorForUser(email),
                initials: name.split(' ').map((n: string) => n[0]).slice(0, 2).join('').toUpperCase() || 'ME'
            });
        }
    }

    // 2. Project collaborators list
    if (Array.isArray(collaboratorEmails)) {
        collaboratorEmails.forEach(email => {
            if (!email) return;
            const cleanEmail = email.trim();
            const key = cleanEmail.toLowerCase();
            if (!map.has(key)) {
                const name = cleanEmail.split('@')[0];
                map.set(key, {
                    name,
                    email: cleanEmail,
                    handle: name,
                    color: getColorForUser(cleanEmail),
                    initials: name.slice(0, 2).toUpperCase()
                });
            }
        });
    }

    // 3. Comment authors and assignees
    if (Array.isArray(comments)) {
        comments.forEach(c => {
            if (c.author_email) {
                const key = c.author_email.trim().toLowerCase();
                if (!map.has(key)) {
                    const name = c.author_name || c.author_email.split('@')[0];
                    const handle = (c.author_name ? c.author_name.replace(/\s+/g, '') : c.author_email.split('@')[0]);
                    map.set(key, {
                        name,
                        email: c.author_email.trim(),
                        handle,
                        color: getColorForUser(c.author_email),
                        initials: name.split(' ').map((n: string) => n[0]).slice(0, 2).join('').toUpperCase() || 'U'
                    });
                }
            }
            if (c.assignee_email) {
                const key = c.assignee_email.trim().toLowerCase();
                if (!map.has(key)) {
                    const name = c.assignee_name || c.assignee_email.split('@')[0];
                    const handle = (c.assignee_name ? c.assignee_name.replace(/\s+/g, '') : c.assignee_email.split('@')[0]);
                    map.set(key, {
                        name,
                        email: c.assignee_email.trim(),
                        handle,
                        color: getColorForUser(c.assignee_email),
                        initials: name.split(' ').map((n: string) => n[0]).slice(0, 2).join('').toUpperCase() || 'A'
                    });
                }
            }
        });
    }

    return Array.from(map.values());
}
