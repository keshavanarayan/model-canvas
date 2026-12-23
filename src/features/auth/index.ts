import type { Feature } from '../index';
import { initAuth } from '../../core/AuthService';
import { AuthUIManager } from './AuthUIManager';

export * from '../../shared/EmailValidator';
export * from './AuthUIManager';

/**
 * Authentication Feature
 * Manages user login state, Supabase session lifecycle, and auth-related UI overlays.
 */
export const AuthFeature: Feature = {
    id: 'auth',

    init: (_context) => {
        // 1. Initialize core auth logic (session listeners)
        initAuth();

        // 2. Initialize UI Manager
        new AuthUIManager();
    }
};
