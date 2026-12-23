import { supabase } from './Supabase';
import type { Project, LinkedModelReference, CustomLevelMetadata, RoomTagMetadata } from '../shared/Types';
import { isValidUuid, detectModelFormat } from '../shared/Utilities';
import { STORAGE_KEYS } from '../shared/Config';
import { purgeModelCache } from '../shared/NetworkUtils';
import { eventBus } from '../shared/EventBus';

export {
    checkCloudFileStatus,
    getRemoteFileModifiedTime,
    updateProjectFileModifiedAt,
    verifyAndPurgeCloudProjects,
    purgeDeletedProject
} from './ProjectCloudSync';

export function updateProjectCacheModifiedAt(projectId: string, modifiedAt: string): void {
    if (!_cache) return;
    const found = _cache.projects.find(p => p.id === projectId);
    if (found) found.file_modified_at = modifiedAt;
}

// ── Linked Models Storage & Persistence ──────────────────────────────────
let _hasRemoteLinkedModelsColumn: boolean | null = null;

export function setRemoteLinkedModelsColumnAvailable(available: boolean): void {
    _hasRemoteLinkedModelsColumn = available;
}

export function getStoredLinkedModels(projectId: string): LinkedModelReference[] {
    try {
        const stored = localStorage.getItem(`${STORAGE_KEYS.LINKED_MODELS_PREFIX}${projectId}`);
        if (stored) {
            const parsed = JSON.parse(stored);
            if (Array.isArray(parsed)) return parsed;
        }
    } catch (err) {
        if (import.meta.env.DEV) console.warn('[ProjectService] Failed to read linked models from storage:', err);
    }
    return [];
}

export function setStoredLinkedModels(projectId: string, links: LinkedModelReference[]): void {
    try {
        localStorage.setItem(`${STORAGE_KEYS.LINKED_MODELS_PREFIX}${projectId}`, JSON.stringify(links));
    } catch (err) {
        if (import.meta.env.DEV) console.warn('[ProjectService] Failed to save linked models to storage:', err);
    }
}

async function fetchProjectLinks(id: string): Promise<LinkedModelReference[]> {
    const currentLinks = getStoredLinkedModels(id);
    if (!supabase || !isValidUuid(id) || _hasRemoteLinkedModelsColumn === false || currentLinks.length > 0) {
        return currentLinks;
    }

    try {
        const { data, error } = await supabase
            .from('projects')
            .select('linked_models')
            .eq('id', id)
            .maybeSingle();

        if (!error && data?.linked_models && Array.isArray(data.linked_models)) {
            return data.linked_models;
        }
        if (error && (error.code === '42703' || error.message?.includes('linked_models'))) {
            _hasRemoteLinkedModelsColumn = false;
        }
    } catch (err) {
        if (import.meta.env.DEV) console.warn('[ProjectService] Failed to fetch remote linked_models:', err);
    }

    return currentLinks;
}

export async function updateProjectLinks(id: string, links: LinkedModelReference[]): Promise<boolean> {
    if (!id) return false;

    // Always keep localStorage synchronized
    setStoredLinkedModels(id, links);

    if (_cache) {
        const found = _cache.projects.find(p => p.id === id);
        if (found) found.linked_models = links;
    }

    if (!supabase || !isValidUuid(id)) return false;
    if (_hasRemoteLinkedModelsColumn === false) return false;

    try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) {
            console.warn('[ProjectService] Cannot save linked_models to Supabase: No authenticated user session.');
            return false;
        }

        const { data, error } = await supabase.rpc('update_shared_project_metadata', {
            p_project_id: id,
            p_column: 'linked_models',
            p_value: links
        });

        if (error) {
            console.error('[ProjectService] Failed to persist linked_models to Supabase:', error);
            if (error.code === '42703' || error.message?.includes('linked_models') || error.message?.includes('column')) {
                _hasRemoteLinkedModelsColumn = false;
            }
            return false;
        } else if (data !== true) {
            console.warn('[ProjectService] No permission to update linked_models for project:', id);
            return false;
        } else {
            _hasRemoteLinkedModelsColumn = true;
            invalidateProjectsCache();
            console.info(`[ProjectService] Successfully saved ${links.length} linked model(s) to Supabase for project: ${id}`);
        }
    } catch (e: any) {
        console.error('[ProjectService] Exception updating linked_models in Supabase:', e);
        return false;
    }

    return true;
}

export async function addProjectLink(id: string, newLink: LinkedModelReference): Promise<boolean> {
    if (!isValidUuid(id)) return false;

    const currentLinks = await fetchProjectLinks(id);
    const updatedLinks = currentLinks.filter(l => l.id !== newLink.id && l.url !== newLink.url);
    updatedLinks.push(newLink);

    return await updateProjectLinks(id, updatedLinks);
}

export async function removeProjectLink(id: string, linkIdOrUrl: string): Promise<boolean> {
    if (!id) return false;

    const currentLinks = await fetchProjectLinks(id);
    const filtered = currentLinks.filter(l => l.id !== linkIdOrUrl && l.url !== linkIdOrUrl);
    return await updateProjectLinks(id, filtered);
}

// ── Custom Levels & Room Tags Storage & Persistence ──────────────────────
function getStoredJsonArray<T>(prefix: string, projectId: string): T[] {
    if (!projectId) return [];
    try {
        const stored = localStorage.getItem(`${prefix}${projectId}`);
        if (stored) {
            const parsed = JSON.parse(stored);
            if (Array.isArray(parsed)) return parsed;
        }
    } catch (err) {
        if (import.meta.env.DEV) console.warn(`[ProjectService] Failed to read ${prefix}${projectId}:`, err);
    }
    return [];
}

function setStoredJsonArray<T>(prefix: string, projectId: string, items: T[]): void {
    if (!projectId) return;
    try {
        localStorage.setItem(`${prefix}${projectId}`, JSON.stringify(items));
    } catch (err) {
        if (import.meta.env.DEV) console.warn(`[ProjectService] Failed to write ${prefix}${projectId}:`, err);
    }
}

function hydrateJsonArrayField<T>(record: any, field: string, prefix: string): void {
    if (typeof record[field] === 'string') {
        try {
            record[field] = JSON.parse(record[field]);
        } catch (err) {
            if (import.meta.env.DEV) console.warn(`[ProjectService] Failed to parse JSON field "${field}":`, err);
            record[field] = [];
        }
    }
    if (!record[field] || !Array.isArray(record[field]) || record[field].length === 0) {
        record[field] = getStoredJsonArray<T>(prefix, record.id);
    }
}

async function updateProjectJsonColumn<T>(
    id: string,
    column: 'custom_levels' | 'room_tags',
    prefix: string,
    items: T[]
): Promise<boolean> {
    if (!id) return false;
    setStoredJsonArray(prefix, id, items);

    if (_cache) {
        const found = _cache.projects.find(p => p.id === id);
        if (found) (found as any)[column] = items;
    }

    if (!supabase || !isValidUuid(id)) return false;

    try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) return false;

        const { data, error } = await supabase.rpc('update_shared_project_metadata', {
            p_project_id: id,
            p_column: column,
            p_value: items
        });

        if (error) {
            console.error(`[ProjectService] Failed to persist ${column} to Supabase:`, error.message);
            return false;
        }
        if (data !== true) {
            console.warn(`[ProjectService] No permission to update ${column} for project:`, id);
            return false;
        }
        invalidateProjectsCache();
        return true;
    } catch (e: any) {
        console.error(`[ProjectService] Exception updating ${column} in Supabase:`, e);
        return false;
    }
}

export function getStoredCustomLevels(projectId: string): CustomLevelMetadata[] {
    return getStoredJsonArray<CustomLevelMetadata>(STORAGE_KEYS.CUSTOM_LEVELS_PREFIX, projectId);
}

export function setStoredCustomLevels(projectId: string, levels: CustomLevelMetadata[]): void {
    setStoredJsonArray(STORAGE_KEYS.CUSTOM_LEVELS_PREFIX, projectId, levels);
}

export async function updateProjectCustomLevels(id: string, levels: CustomLevelMetadata[]): Promise<boolean> {
    return updateProjectJsonColumn(id, 'custom_levels', STORAGE_KEYS.CUSTOM_LEVELS_PREFIX, levels);
}

export function getStoredRoomTags(projectId: string): RoomTagMetadata[] {
    return getStoredJsonArray<RoomTagMetadata>(STORAGE_KEYS.ROOM_TAGS_PREFIX, projectId);
}

export function setStoredRoomTags(projectId: string, tags: RoomTagMetadata[]): void {
    setStoredJsonArray(STORAGE_KEYS.ROOM_TAGS_PREFIX, projectId, tags);
}

export async function updateProjectRoomTags(id: string, tags: RoomTagMetadata[]): Promise<boolean> {
    return updateProjectJsonColumn(id, 'room_tags', STORAGE_KEYS.ROOM_TAGS_PREFIX, tags);
}

// ── Persistent & in-memory cache ──────────────────────────────────────────
const STORAGE_PROJECTS_CACHE = 'prevue_projects_cache';
const CACHE_TTL_MS = 300_000; // 5 minutes
let _cache: { projects: Project[]; userId: string; ts: number } | null = null;

export function invalidateProjectsCache(): void {
    _cache = null;
    try {
        localStorage.removeItem(STORAGE_PROJECTS_CACHE);
    } catch (_) {}
}

/** Returns cached data immediately (from memory or localStorage). Returns null if no cache. */
export function getProjectsCache(): { projects: Project[]; userId: string } | null {
    if (_cache) return { projects: _cache.projects, userId: _cache.userId };
    try {
        const stored = localStorage.getItem(STORAGE_PROJECTS_CACHE);
        if (stored) {
            const parsed = JSON.parse(stored);
            if (parsed && Array.isArray(parsed.projects)) {
                _cache = { projects: parsed.projects, userId: parsed.userId || '', ts: parsed.ts || Date.now() };
                return { projects: parsed.projects, userId: parsed.userId || '' };
            }
        }
    } catch (_) {}
    return null;
}

/**
 * ── Project Data Management (Pure Data Service) ─────────────────────────────
 */
export async function saveProject(url: string, name: string, format?: string, fileModifiedAt?: string | null): Promise<Project | null> {
    if (!supabase) return null;

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
        console.error('[ProjectService] Cannot save project: No user logged in.');
        return null;
    }

    // Determine format if not explicitly passed
    let resolvedFormat = format?.toLowerCase().replace('.', '') || detectModelFormat(name || url) || undefined;

    const projectPayload: any = { file_url: url, name, user_id: user.id };
    if (resolvedFormat) {
        projectPayload.format = resolvedFormat;
    }
    if (fileModifiedAt) {
        projectPayload.file_modified_at = fileModifiedAt;
    }

    const { data, error } = await supabase
        .from('projects')
        .insert([projectPayload])
        .select()
        .single();

    if (error) {
        console.error('[ProjectService] Failed to save project:', error.message);
        return null;
    }
    invalidateProjectsCache();
    return data as Project;
}

export async function loadProjects(forceRefresh = false): Promise<{ projects: Project[]; userId: string }> {
    if (!supabase) return { projects: [], userId: '' };

    // Return cached result if still fresh
    if (!forceRefresh && _cache && (Date.now() - _cache.ts) < CACHE_TTL_MS) {
        console.debug('[ProjectService] Serving projects from cache.');
        return { projects: _cache.projects, userId: _cache.userId };
    }
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return { projects: [], userId: '' };

    // Round-trip 1+2: fetch owned projects and user's share entries IN PARALLEL
    const [ownedResult, sharesResult] = await Promise.all([
        supabase
            .from('projects')
            .select('*')
            .eq('user_id', user.id)
            .order('created_at', { ascending: false }),
        supabase
            .from('project_shares')
            .select('project_id')
            .eq('shared_with_email', user.email)
    ]);

    const { data: owned, error: ownedError } = ownedResult;
    const { data: shares, error: shareError } = sharesResult;

    if (ownedError) console.error('[ProjectService] Failed to load owned projects:', ownedError.message);
    if (owned && owned.length > 0) {
        _hasRemoteLinkedModelsColumn = ('linked_models' in owned[0]);
        setRemoteLinkedModelsColumnAvailable(_hasRemoteLinkedModelsColumn);
    }

    const sharedIds = (!shareError && shares && shares.length > 0)
        ? shares.map((s: any) => s.project_id)
        : [];

    // Round-trip 3+4: fetch share-stats and shared project records IN PARALLEL
    const [statsResult, sharedDataResult] = await Promise.all([
        owned && owned.length > 0
            ? supabase
                .from('project_shares')
                .select('project_id')
                .in('project_id', owned.map((p: any) => p.id))
            : Promise.resolve({ data: [] as any[], error: null }),
        sharedIds.length > 0
            ? supabase
                .from('projects')
                .select('*')
                .in('id', sharedIds)
            : Promise.resolve({ data: [] as any[], error: null })
    ]);

    if (owned && statsResult.data) {
        owned.forEach((p: any) => {
            p.share_count = statsResult.data!.filter((s: any) => s.project_id === p.id).length;
        });
    }

    const shared: Project[] = (sharedDataResult.data ?? []).map((p: any) => ({ ...p, is_shared: true }));

    const projectMap = new Map<string, Project>();

    if (owned) {
        owned.forEach((p: any) => {
            p.is_shared = (p.share_count || 0) > 0;
            projectMap.set(p.id, p);
        });
    }
    shared.forEach((p: any) => {
        if (!projectMap.has(p.id)) projectMap.set(p.id, p);
    });

    const projects = Array.from(projectMap.values());
    projects.forEach((p: any) => {
        if (typeof p.linked_models === 'string') {
            try {
                p.linked_models = JSON.parse(p.linked_models);
            } catch (_) {
                p.linked_models = [];
            }
        }
        if (!p.linked_models || !Array.isArray(p.linked_models) || p.linked_models.length === 0) {
            p.linked_models = getStoredLinkedModels(p.id);
        }
        hydrateJsonArrayField<CustomLevelMetadata>(p, 'custom_levels', STORAGE_KEYS.CUSTOM_LEVELS_PREFIX);
        hydrateJsonArrayField<RoomTagMetadata>(p, 'room_tags', STORAGE_KEYS.ROOM_TAGS_PREFIX);
    });
    projects.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

    const result = { projects, userId: user.id };
    _cache = { ...result, ts: Date.now() };
    try {
        localStorage.setItem(STORAGE_PROJECTS_CACHE, JSON.stringify(_cache));
    } catch (_) {}
    console.debug('[ProjectService] Projects cache updated and persisted to storage.');
    return result;
}

export async function shareProject(projectId: string, emails: string | string[]): Promise<boolean> {
    if (!supabase) return false;
    const list = Array.isArray(emails) ? emails : emails.split(',').map(e => e.trim().toLowerCase());
    const data = list.map(e => ({ project_id: projectId, shared_with_email: e }));

    const { error } = await supabase.from('project_shares').insert(data);
    if (error) {
        console.error('[ProjectService] Failed to share project:', error.message);
        return false;
    }
    invalidateProjectsCache();
    return true;
}

export async function getProjectShares(projectId: string): Promise<{ id: string; email: string }[]> {
    if (!supabase || !isValidUuid(projectId)) return [];
    const { data, error } = await supabase
        .from('project_shares')
        .select('id, shared_with_email')
        .eq('project_id', projectId);

    if (error) {
        console.error('[ProjectService] Failed to fetch shares:', error.message);
        return [];
    }
    return (data ?? []).map((s: any) => ({ id: s.id, email: s.shared_with_email }));
}

export async function revokeAccess(shareId: string): Promise<boolean> {
    const { error } = await supabase.from('project_shares').delete().eq('id', shareId);
    if (error) {
        console.error('[ProjectService] Failed to revoke access:', error.message);
        return false;
    }
    invalidateProjectsCache();
    return true;
}

export async function deleteProject(id: string): Promise<boolean> {
    if (!supabase) return false;
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return false;

    // Explicitly delete related comments and shares to ensure no orphans
    try {
        const { error: commentsErr } = await supabase.from('project_comments').delete().eq('project_id', id);
        if (commentsErr) {
            console.warn('[ProjectService] Error deleting project comments:', commentsErr.message);
        }
        const { error: sharesErr } = await supabase.from('project_shares').delete().eq('project_id', id);
        if (sharesErr) {
            console.warn('[ProjectService] Error deleting project shares:', sharesErr.message);
        }
    } catch (cleanupErr) {
        console.warn('[ProjectService] Note during cascade cleanup:', cleanupErr);
    }

    // Clean up local linked models storage for this project
    try {
        localStorage.removeItem(`${STORAGE_KEYS.LINKED_MODELS_PREFIX}${id}`);
    } catch (_) {}

    // Clean up any other projects that link to this project
    try {
        if (_cache?.projects) {
            for (const otherProj of _cache.projects) {
                if (otherProj.id !== id && Array.isArray(otherProj.linked_models)) {
                    const hasLink = otherProj.linked_models.some(l => l.id === id);
                    if (hasLink) {
                        otherProj.linked_models = otherProj.linked_models.filter(l => l.id !== id);
                        await updateProjectLinks(otherProj.id, otherProj.linked_models).catch(() => {});
                    }
                }
            }
        }
    } catch (linkCleanupErr) {
        console.warn('[ProjectService] Note during linked models cascade cleanup:', linkCleanupErr);
    }

    // Try deleting project where user is owner, or remove share if collaborator
    const { error } = await supabase.from('projects').delete().eq('id', id);
    if (error) {
        try {
            await supabase.from('project_shares').delete().eq('project_id', id).eq('shared_with_email', user.email);
        } catch { }
        console.warn('[ProjectService] Note deleting project:', error.message);
    }

    try {
        await purgeModelCache(id);
    } catch { }

    invalidateProjectsCache();
    return true;
}

export async function updateProject(id: string, updates: Partial<Project>): Promise<boolean> {
    if (!supabase || !isValidUuid(id)) return false;
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return false;

    const { error } = await supabase
        .from('projects')
        .update(updates)
        .eq('id', id)
        .eq('user_id', user.id);

    if (error) {
        console.error('[ProjectService] Failed to update project:', error.message);
        return false;
    }
    invalidateProjectsCache();
    return true;
}

// Keep a wrapper for specific URL updates if needed elsewhere
export async function updateProjectUrl(id: string, newUrl: string): Promise<boolean> {
    return updateProject(id, { file_url: newUrl });
}

export async function updateProjectGeolocation(id: string, geo: any): Promise<boolean> {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return false;

    const { error } = await supabase
        .from('projects')
        .update({ geolocation: geo })
        .eq('id', id)
        .eq('user_id', user.id);

    if (error) {
        console.error('[ProjectService] Failed to update project geolocation:', error.message);
        return false;
    }
    return true;
}

export async function enablePublicShare(id: string): Promise<string | null> {
    if (!supabase || !isValidUuid(id)) return null;
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return null;

    const token = typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
        : Math.random().toString(36).slice(2, 18);

    const { error } = await supabase
        .from('projects')
        .update({ public_token: token })
        .eq('id', id)
        .eq('user_id', user.id);

    if (error) {
        console.error('[ProjectService] Failed to enable public share:', error.message);
        throw error;
    }

    if (_cache) {
        const found = _cache.projects.find(p => p.id === id);
        if (found) found.public_token = token;
    }
    invalidateProjectsCache();
    return token;
}

export async function disablePublicShare(id: string): Promise<boolean> {
    if (!supabase || !isValidUuid(id)) return false;
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return false;

    const { error } = await supabase
        .from('projects')
        .update({ public_token: null })
        .eq('id', id)
        .eq('user_id', user.id);

    if (error) {
        console.error('[ProjectService] Failed to disable public share:', error.message);
        throw error;
    }

    if (_cache) {
        const found = _cache.projects.find(p => p.id === id);
        if (found) found.public_token = null;
    }
    invalidateProjectsCache();
    return true;
}

/**
 * Loads a project by ID with access control.
 * If public token is provided, permits anonymous read-only access.
 * Otherwise, enforces email-restricted collaborator access.
 */
export async function getProjectWithAccessCheck(projectId: string, token?: string | null): Promise<{ project: Project | null; error?: string }> {
    if (!supabase) return { project: null, error: 'Database service unavailable.' };
    if (!isValidUuid(projectId)) return { project: null, error: 'Invalid project identifier.' };

    // 1. If public share token is provided, verify against public_token column
    if (token) {
        const { data: publicProject, error: pubErr } = await supabase
            .from('projects')
            .select('*')
            .eq('id', projectId)
            .eq('public_token', token)
            .maybeSingle();

        if (publicProject) {
            if (typeof publicProject.linked_models === 'string') {
                try {
                    publicProject.linked_models = JSON.parse(publicProject.linked_models);
                } catch (_) {
                    publicProject.linked_models = [];
                }
            }
            if (!publicProject.linked_models || !Array.isArray(publicProject.linked_models) || publicProject.linked_models.length === 0) {
                publicProject.linked_models = getStoredLinkedModels(projectId);
            }
            hydrateJsonArrayField<CustomLevelMetadata>(publicProject, 'custom_levels', STORAGE_KEYS.CUSTOM_LEVELS_PREFIX);
            hydrateJsonArrayField<RoomTagMetadata>(publicProject, 'room_tags', STORAGE_KEYS.ROOM_TAGS_PREFIX);
            return {
                project: {
                    ...publicProject,
                    is_shared: true,
                    is_public: true,
                    is_read_only: true // Disable markups, comments, and clash inspection
                } as Project
            };
        }

        // Secondary check: verify if model is linked to an authorized parent project holding this token
        try {
            const { data: parentProject } = await supabase
                .from('projects')
                .select('linked_models')
                .eq('public_token', token)
                .maybeSingle();

            if (parentProject && Array.isArray(parentProject.linked_models)) {
                const isLinked = parentProject.linked_models.some((m: any) => m.id === projectId);
                if (isLinked) {
                    const { data: linkedData } = await supabase
                        .from('projects')
                        .select('*')
                        .eq('id', projectId)
                        .maybeSingle();

                    if (linkedData) {
                        return {
                            project: {
                                ...linkedData,
                                is_shared: true,
                                is_public: true,
                                is_read_only: true
                            } as Project
                        };
                    }
                }
            }
        } catch (_) {}

        return {
            project: null,
            error: pubErr ? 'Unable to load public project.' : 'Invalid or expired public link token.'
        };
    }

    const { data: { user } } = await supabase.auth.getUser();

    // 2. Fetch project record for private collaborator check
    const { data: projectData, error: projectError } = await supabase
        .from('projects')
        .select('*')
        .eq('id', projectId)
        .maybeSingle();

    if (projectError || !projectData) {
        if (!user || !user.email) {
            return { project: null, error: 'AUTH_REQUIRED' };
        }
        return { project: null, error: 'Project not found.' };
    }

    if (typeof projectData.linked_models === 'string') {
        try {
            projectData.linked_models = JSON.parse(projectData.linked_models);
        } catch (_) {
            projectData.linked_models = [];
        }
    }
    if (!projectData.linked_models || !Array.isArray(projectData.linked_models) || projectData.linked_models.length === 0) {
        projectData.linked_models = getStoredLinkedModels(projectId);
    }
    hydrateJsonArrayField<CustomLevelMetadata>(projectData, 'custom_levels', STORAGE_KEYS.CUSTOM_LEVELS_PREFIX);
    hydrateJsonArrayField<RoomTagMetadata>(projectData, 'room_tags', STORAGE_KEYS.ROOM_TAGS_PREFIX);

    // 3. Check if current user is owner
    if (user && user.id === projectData.user_id) {
        return { project: projectData as Project };
    }

    // 4. Check if user's email is an authorized share recipient
    if (user && user.email) {
        const { data: shareData } = await supabase
            .from('project_shares')
            .select('id')
            .eq('project_id', projectId)
            .eq('shared_with_email', user.email.toLowerCase())
            .maybeSingle();

        if (shareData) {
            return { project: { ...projectData, is_shared: true } as Project };
        }
    }

    // 5. If not owner and not in share list -> Require auth or deny
    if (!user || !user.email) {
        return { project: null, error: 'AUTH_REQUIRED' };
    }

    return {
        project: null,
        error: `Access Denied: This project is restricted to authorized email addresses. Signed in as ${user.email}.`
    };
}

eventBus.on('PROJECTS_CACHE_CLEARED', () => {
    invalidateProjectsCache();
    loadProjects(true).catch(() => {});
});

