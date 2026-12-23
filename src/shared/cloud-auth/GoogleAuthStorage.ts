/**
 * GoogleAuthStorage
 * Lightweight token cache access without importing full Google Picker UI or GIS SDK.
 */

import { STORAGE_KEYS } from '../Config';

let currentAccessToken: string | null = null;

export function getCachedGoogleToken(): string | null {
    if (!currentAccessToken) {
        currentAccessToken = localStorage.getItem(STORAGE_KEYS.GOOGLE_DRIVE_TOKEN);
    }
    if (!currentAccessToken) return null;

    const expiryStr = localStorage.getItem(STORAGE_KEYS.GOOGLE_DRIVE_TOKEN_EXPIRY);
    if (expiryStr) {
        const expiry = parseInt(expiryStr, 10);
        if (!isNaN(expiry) && Date.now() > expiry) {
            console.warn('[GoogleAuthStorage] Google token has expired. Clearing cache.');
            setCachedGoogleToken(null);
            return null;
        }
    }
    return currentAccessToken;
}

export function setCachedGoogleToken(token: string | null, expiresInSeconds?: number): void {
    currentAccessToken = token;
    if (token) {
        localStorage.setItem(STORAGE_KEYS.GOOGLE_DRIVE_TOKEN, token);
        const ttl = (expiresInSeconds && expiresInSeconds > 60) ? (expiresInSeconds - 60) : 3500;
        localStorage.setItem(STORAGE_KEYS.GOOGLE_DRIVE_TOKEN_EXPIRY, String(Date.now() + ttl * 1000));
    } else {
        localStorage.removeItem(STORAGE_KEYS.GOOGLE_DRIVE_TOKEN);
        localStorage.removeItem(STORAGE_KEYS.GOOGLE_DRIVE_TOKEN_EXPIRY);
    }
}

