/**
 * ZohoAuthStorage
 * Lightweight token and region cache access without importing full Zoho Picker UI.
 */

import { STORAGE_KEYS } from '../Config';

let accessToken: string | null = sessionStorage.getItem(STORAGE_KEYS.ZOHO_TOKEN) || localStorage.getItem(STORAGE_KEYS.ZOHO_TOKEN);

export function getCachedZohoToken(): string | null {
    if (!accessToken) {
        accessToken = sessionStorage.getItem(STORAGE_KEYS.ZOHO_TOKEN) || localStorage.getItem(STORAGE_KEYS.ZOHO_TOKEN);
    }
    return accessToken;
}

export function setCachedZohoToken(token: string | null): void {
    accessToken = token;
    if (token) {
        sessionStorage.setItem(STORAGE_KEYS.ZOHO_TOKEN, token);
        localStorage.setItem(STORAGE_KEYS.ZOHO_TOKEN, token);
    } else {
        sessionStorage.removeItem(STORAGE_KEYS.ZOHO_TOKEN);
        localStorage.removeItem(STORAGE_KEYS.ZOHO_TOKEN);
    }
}

export function getZohoRegion(): string {
    const fromStorage = localStorage.getItem(STORAGE_KEYS.ZOHO_REGION) || sessionStorage.getItem(STORAGE_KEYS.ZOHO_REGION);
    const region = fromStorage || 'in';
    console.log(`[ZohoAuth] Active region retrieved: '${region}' (source: ${fromStorage ? 'localStorage' : 'default "in"'})`);
    return region;
}

export function setZohoRegion(region: string): void {
    if (!region) return;
    localStorage.setItem(STORAGE_KEYS.ZOHO_REGION, region);
    sessionStorage.setItem(STORAGE_KEYS.ZOHO_REGION, region);
    console.log(`[ZohoAuth] Region successfully saved to localStorage: prevue_zoho_region = '${region}'`);
    const select = document.getElementById('select-zoho-region') as HTMLSelectElement | null;
    if (select && select.value !== region) {
        select.value = region;
    }
}

export function getZohoHost(): string {
    const region = getZohoRegion();
    const host = region === 'com' ? 'workdrive.zoho.com' : `workdrive.zoho.${region}`;
    console.log(`[ZohoAuth] Target API host resolved: '${host}' for region '${region}'`);
    return host;
}
