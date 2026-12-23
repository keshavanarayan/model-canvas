/**
 * Egnyte Authentication Storage
 * Manages domain and token persistence in localStorage,
 * and mirrors tokens to Supabase for cross-device silent access.
 *
 * Local and production environments use separate storage keys.
 * Only production credentials are synchronized with Supabase.
 */

import { STORAGE_KEYS } from '../Config';
import { saveEgnyteTokenToCloud, deleteEgnyteTokenFromCloud } from './EgnyteTokenStore';

/**
 * Checks if the current execution context is production.
 * Returns false on localhost, 127.0.0.1, or local previews.
 */
export function isProductionEnvironment(): boolean {
    if (typeof window === 'undefined') return true;
    const host = window.location.hostname.toLowerCase();
    return host !== 'localhost' && host !== '127.0.0.1' && !host.endsWith('.local');
}

export function getEgnyteDomainStorageKey(): string {
    return isProductionEnvironment() ? STORAGE_KEYS.EGNYTE_DOMAIN : `${STORAGE_KEYS.EGNYTE_DOMAIN}_local`;
}

export function getEgnyteTokenStorageKey(): string {
    return isProductionEnvironment() ? STORAGE_KEYS.EGNYTE_TOKEN : `${STORAGE_KEYS.EGNYTE_TOKEN}_local`;
}

export function getEgnyteTimestampStorageKey(): string {
    return isProductionEnvironment() ? 'prevue_egnyte_token_ts' : 'prevue_egnyte_token_ts_local';
}

export function getCachedEgnyteDomain(): string {
    return localStorage.getItem(getEgnyteDomainStorageKey()) || '';
}

export function setCachedEgnyteDomain(domain: string | null): void {
    const key = getEgnyteDomainStorageKey();
    if (domain) {
        const clean = domain.replace(/^https?:\/\//i, '').replace(/\/.*$/, '').trim();
        localStorage.setItem(key, clean);
    } else {
        localStorage.removeItem(key);
    }
}

export function getCachedEgnyteToken(): string | null {
    return localStorage.getItem(getEgnyteTokenStorageKey());
}

/**
 * Saves the Egnyte token to localStorage and conditionally to Supabase.
 * ONLY production tokens are saved to Supabase cloud storage.
 * Local development tokens remain exclusively in local storage.
 */
export function setCachedEgnyteToken(token: string | null): void {
    const key = getEgnyteTokenStorageKey();
    const isProd = isProductionEnvironment();

    if (token) {
        localStorage.setItem(key, token.trim());

        // Mirror to Supabase ONLY in production for cross-device silent access
        if (isProd) {
            const domain = getCachedEgnyteDomain();
            if (domain) {
                saveEgnyteTokenToCloud(domain, token.trim()).catch(() => {});
            }
        } else {
            console.info('[EgnyteAuthStorage] Local environment detected. Skipping Supabase cloud token sync.');
        }
    } else {
        // On sign-out, remove from Supabase ONLY in production
        if (isProd) {
            const domain = getCachedEgnyteDomain();
            if (domain) {
                deleteEgnyteTokenFromCloud(domain).catch(() => {});
            }
        }
        localStorage.removeItem(key);
    }
}
