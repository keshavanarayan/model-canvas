import { supabase } from './Supabase';
import { eventBus } from '../shared/EventBus';
import { OWNER_EMAIL } from '../shared/Config';
import { showToast } from '../shared/DOMUtils';

export interface UserProfile {
    id: string;
    email: string;
    full_name: string;
    avatar_url: string;
    is_owner: boolean;
}

let currentUser: UserProfile | null = null;

/**
 * Initializes authentication state and registers listener for session changes.
 */
export async function initAuth() {
    // 0. Clean any OAuth error query or hash parameters from redirect
    const urlParams = new URLSearchParams(window.location.search);
    const hashParams = new URLSearchParams(window.location.hash.startsWith('#') ? window.location.hash.slice(1) : window.location.hash);
    const errorDescription = urlParams.get('error_description') || hashParams.get('error_description');
    if (errorDescription) {
        const decoded = decodeURIComponent(errorDescription.replace(/\+/g, ' '));
        console.warn('[AuthService] OAuth error received from provider:', decoded);
        showToast(`Authentication failed: ${decoded}`, 'error');
        window.history.replaceState({}, document.title, window.location.pathname);
    }


    // 1. Listen for auth changes (login, logout, token refresh, INITIAL_SESSION)
    // Registering the listener immediately triggers it for the current session if one exists.
    supabase.auth.onAuthStateChange(async (event, session) => {
        if (import.meta.env.DEV) {
            console.log(`[AuthService] Auth Event: ${event}`);
        }
        await updateAuthState(session?.user || null);
    });

    // 2. Proactively check for existing session without blocking the entire call
    // This serves as an alternative/backup to onAuthStateChange's initial trigger
    supabase.auth.getSession().then(({ data: { session }, error }) => {
        if (error) {
            console.warn('[AuthService] Session recovery failed:', error.message);
            // Purge stale or invalid refresh token to prevent 400 Bad Request loops
            localStorage.removeItem('rhinocloudsync-auth-session');
            supabase.auth.signOut().catch(() => {});
            updateAuthState(null);
            return;
        }
        if (session?.user && !currentUser) {
            updateAuthState(session.user);
        }
    }).catch(() => {
        localStorage.removeItem('rhinocloudsync-auth-session');
        updateAuthState(null);
    });

    if (import.meta.env.DEV) {
        console.info('[AuthService] Initialized listener.');
    }
}

/**
 * Updates internal state and broadcasts events via EventBus.
 */
async function updateAuthState(sbUser: any | null) {
    if (!sbUser) {
        currentUser = null;
        eventBus.emit('AUTH_STATE_CHANGED', null);
        return;
    }

    const userEmail = (sbUser.email || '').trim().toLowerCase();
    const ownerEmail = (OWNER_EMAIL || '').trim().toLowerCase();
    const isOwner = Boolean(ownerEmail) && userEmail === ownerEmail;
    
    const emailFallbackName = sbUser.email ? sbUser.email.split('@')[0] : 'User';
    const metadataName = (sbUser.user_metadata?.full_name || '').trim();
    const resolvedName = metadataName && metadataName.toLowerCase() !== 'anonymous' 
        ? metadataName 
        : emailFallbackName;

    currentUser = {
        id: sbUser.id,
        email: sbUser.email || '',
        full_name: resolvedName,
        avatar_url: sbUser.user_metadata?.avatar_url || '',
        is_owner: isOwner
    };

    eventBus.emit('AUTH_STATE_CHANGED', currentUser);
}

export async function getCurrentUser(): Promise<UserProfile | null> {
    if (currentUser) return currentUser;
    try {
        const { data: { session }, error } = await supabase.auth.getSession();
        if (error) {
            localStorage.removeItem('rhinocloudsync-auth-session');
            return null;
        }
        if (session?.user) {
            await updateAuthState(session.user);
        }
    } catch {
        localStorage.removeItem('rhinocloudsync-auth-session');
        return null;
    }
    return currentUser;
}

export function isAppOwner(): boolean {
    const isLocalDev = import.meta.env.DEV &&
        (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
    return isLocalDev || !!currentUser?.is_owner;
}

/**
 * Dynamically loads the official Google Identity Services script.
 */
export function loadGoogleIdentityScript(): Promise<void> {
    if ((window as any).google?.accounts?.id) {
        return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
        const existing = document.getElementById('google-gsi-script');
        if (existing) {
            existing.addEventListener('load', () => resolve());
            existing.addEventListener('error', (e) => reject(e));
            return;
        }
        const script = document.createElement('script');
        script.id = 'google-gsi-script';
        script.src = 'https://accounts.google.com/gsi/client';
        script.async = true;
        script.defer = true;
        script.onload = () => resolve();
        script.onerror = () => reject(new Error('Failed to load Google Identity Services'));
        document.head.appendChild(script);
    });
}

/**
 * Initializes Google Identity Services on a container element.
 */
export async function initGoogleAuthButton(container: HTMLElement): Promise<void> {
    const env = (import.meta as any).env;
    const clientId = env.VITE_GOOGLE_CLIENT_ID;
    if (!clientId) {
        console.warn('[AuthService] VITE_GOOGLE_CLIENT_ID is not configured.');
        return;
    }

    try {
        await loadGoogleIdentityScript();
        const google = (window as any).google;
        if (!google?.accounts?.id) return;

        google.accounts.id.initialize({
            client_id: clientId,
            callback: async (response: { credential: string }) => {
                if (!response.credential) return;
                showToast('Signing in with Google...', 'info');
                const { data, error } = await supabase.auth.signInWithIdToken({
                    provider: 'google',
                    token: response.credential
                });
                if (error) {
                    console.error('[AuthService] signInWithIdToken failed:', error.message);
                    showToast(`Sign in failed: ${error.message}`, 'error');
                } else if (data?.user) {
                    showToast('Signed in successfully!', 'success');
                }
            },
            auto_select: false,
            cancel_on_tap_outside: true
        });

        google.accounts.id.renderButton(container, {
            theme: 'outline',
            size: 'large',
            shape: 'pill',
            width: 280,
            text: 'signin_with'
        });

    } catch (e) {
        console.warn('[AuthService] Could not render Google GSI button:', e);
    }
}

export async function loginWithGoogle() {
    try {
        const { error } = await supabase.auth.signInWithOAuth({
            provider: 'google',
            options: {
                redirectTo: window.location.origin,
                queryParams: {
                    access_type: 'offline',
                    prompt: 'consent'
                }
            }
        });
        if (error) {
            console.error('[AuthService] signInWithOAuth failed:', error.message);
            showToast(error.message, 'error');
        }
    } catch (err: any) {
        console.error('[AuthService] Unexpected error during Google login:', err);
        showToast(err?.message || 'Login failed', 'error');
    }
}

import { isDisposableEmail } from '../shared/Utilities';

/**
 * Signs in with email and password using Supabase auth.
 */
export async function signInWithEmailPassword(email: string, password: string): Promise<{ success: boolean; error?: string }> {
    const cleanEmail = email.trim().toLowerCase();
    if (isDisposableEmail(cleanEmail)) {
        const msg = 'Temporary or disposable email addresses are not allowed.';
        showToast(msg, 'error');
        return { success: false, error: msg };
    }

    try {
        const { error } = await supabase.auth.signInWithPassword({
            email: cleanEmail,
            password: password
        });

        if (error) {
            console.error('[AuthService] signInWithPassword failed:', error.message);
            showToast(error.message, 'error');
            return { success: false, error: error.message };
        }
        return { success: true };
    } catch (err: any) {
        console.error('[AuthService] Unexpected error during password login:', err);
        const msg = err?.message || 'Login failed';
        showToast(msg, 'error');
        return { success: false, error: msg };
    }
}

/**
 * Registers a new account with email and password using Supabase auth.
 */
export async function signUpWithEmailPassword(email: string, password: string, fullName?: string): Promise<{ success: boolean; needsConfirmation?: boolean; error?: string }> {
    const cleanEmail = email.trim().toLowerCase();
    if (isDisposableEmail(cleanEmail)) {
        const msg = 'Temporary or disposable email addresses are not allowed.';
        showToast(msg, 'error');
        return { success: false, error: msg };
    }

    if (password.length < 12) {
        const msg = 'Password must be at least 12 characters.';
        showToast(msg, 'error');
        return { success: false, error: msg };
    }

    try {
        const { data, error } = await supabase.auth.signUp({
            email: cleanEmail,
            password: password,
            options: {
                data: fullName && fullName.trim().length > 0 ? { full_name: fullName.trim() } : undefined,
                emailRedirectTo: window.location.origin
            }
        });

        if (error) {
            console.error('[AuthService] signUp failed:', error.message);
            showToast(error.message, 'error');
            return { success: false, error: error.message };
        }

        // If user is returned without an active session, confirmation email was sent
        const needsConfirmation = !data.session;
        return { success: true, needsConfirmation };
    } catch (err: any) {
        console.error('[AuthService] Unexpected error during sign up:', err);
        const msg = err?.message || 'Sign up failed';
        showToast(msg, 'error');
        return { success: false, error: msg };
    }
}

/**
 * Sends a password reset email via Supabase Auth.
 */
export async function sendPasswordResetEmail(email: string): Promise<{ success: boolean; error?: string }> {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
        const msg = 'Please enter a valid email address.';
        showToast(msg, 'error');
        return { success: false, error: msg };
    }

    try {
        const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
            redirectTo: `${window.location.origin}/#reset-password`
        });

        if (error) {
            console.error('[AuthService] resetPasswordForEmail failed:', error.message);
            showToast(error.message, 'error');
            return { success: false, error: error.message };
        }
        return { success: true };
    } catch (err: any) {
        console.error('[AuthService] Unexpected error during password reset:', err);
        const msg = err?.message || 'Password reset request failed';
        showToast(msg, 'error');
        return { success: false, error: msg };
    }
}

export async function logout() {
    await supabase.auth.signOut();
}


