/**
 * EgnyteTokenStore
 * Persists and retrieves Egnyte OAuth tokens in Supabase per user per domain.
 * Provides silent fallback when localStorage has been cleared.
 */

import { supabase } from '../../core/Supabase';
import { isProductionEnvironment } from './EgnyteAuthStorage';

const PROVIDER = 'egnyte';

/**
 * Saves an Egnyte OAuth token to Supabase for the signed-in user.
 * Uses upsert so repeated sign-ins update the existing row.
 * Silent — never throws, only logs on error.
 * Only saves in production mode.
 */
export async function saveEgnyteTokenToCloud(domain: string, token: string): Promise<void> {
    if (!domain || !token) return;
    if (!isProductionEnvironment()) {
        console.info('[EgnyteTokenStore] Skipping Supabase save: local development mode active.');
        return;
    }

    try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) return;

        const cleanDomain = domain.replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase().trim();

        const { error } = await supabase
            .from('cloud_tokens')
            .upsert(
                {
                    user_id: user.id,
                    provider: PROVIDER,
                    domain: cleanDomain,
                    token: token.trim(),
                    updated_at: new Date().toISOString()
                },
                { onConflict: 'user_id,provider,domain' }
            );

        if (error) {
            console.warn('[EgnyteTokenStore] Failed to save token to Supabase:', error.message);
        } else {
            console.info(`[EgnyteTokenStore] Token saved to Supabase for domain: ${cleanDomain}`);
        }
    } catch (err: any) {
        console.warn('[EgnyteTokenStore] saveEgnyteTokenToCloud failed silently:', err?.message);
    }
}

/**
 * Retrieves the stored Egnyte OAuth token from Supabase for a given domain.
 * Returns null if not found or user is not signed in.
 */
export async function loadEgnyteTokenFromCloud(domain: string): Promise<string | null> {
    if (!domain) return null;
    if (!isProductionEnvironment()) {
        console.info('[EgnyteTokenStore] Skipping Supabase load: local development mode active.');
        return null;
    }

    try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) return null;

        const cleanDomain = domain.replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase().trim();

        const { data, error } = await supabase
            .from('cloud_tokens')
            .select('token')
            .eq('user_id', user.id)
            .eq('provider', PROVIDER)
            .eq('domain', cleanDomain)
            .maybeSingle();

        if (error) {
            console.warn('[EgnyteTokenStore] Failed to load token from Supabase:', error.message);
            return null;
        }

        if (data?.token) {
            console.info(`[EgnyteTokenStore] Token loaded from Supabase for domain: ${cleanDomain}`);
            return data.token;
        }

        return null;
    } catch (err: any) {
        console.warn('[EgnyteTokenStore] loadEgnyteTokenFromCloud failed silently:', err?.message);
        return null;
    }
}

/**
 * Removes the stored Egnyte token for a domain from Supabase.
 * Called on explicit sign-out.
 */
export async function deleteEgnyteTokenFromCloud(domain: string): Promise<void> {
    if (!domain) return;
    if (!isProductionEnvironment()) {
        console.info('[EgnyteTokenStore] Skipping Supabase delete: local development mode active.');
        return;
    }

    try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) return;

        const cleanDomain = domain.replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase().trim();

        await supabase
            .from('cloud_tokens')
            .delete()
            .eq('user_id', user.id)
            .eq('provider', PROVIDER)
            .eq('domain', cleanDomain);

        console.info(`[EgnyteTokenStore] Token removed from Supabase for domain: ${cleanDomain}`);
    } catch (err: any) {
        console.warn('[EgnyteTokenStore] deleteEgnyteTokenFromCloud failed silently:', err?.message);
    }
}
