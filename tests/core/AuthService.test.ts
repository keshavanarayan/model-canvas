import { beforeEach, describe, expect, it, vi } from 'vitest';
import { supabase } from '../../src/core/Supabase';

vi.unmock('../../src/core/AuthService');
import { signInWithEmailPassword, signUpWithEmailPassword } from '../../src/core/AuthService';

describe('email and password authentication', () => {
    beforeEach(() => {
        vi.mocked(supabase.auth.signUp).mockResolvedValue({
            data: { session: null, user: null },
            error: null
        } as never);
        vi.mocked(supabase.auth.signInWithPassword).mockResolvedValue({
            data: { session: {}, user: {} },
            error: null
        } as never);
    });

    it('requires 12 characters for new accounts', async () => {
        await expect(signUpWithEmailPassword('user@example.com', 'short-pass'))
            .resolves.toMatchObject({ success: false, error: 'Password must be at least 12 characters.' });
        expect(supabase.auth.signUp).not.toHaveBeenCalled();

        await expect(signUpWithEmailPassword('user@example.com', 'long-password'))
            .resolves.toMatchObject({ success: true, needsConfirmation: true });
        expect(supabase.auth.signUp).toHaveBeenCalledTimes(1);
    });

    it('still permits existing users to sign in with shorter passwords', async () => {
        await expect(signInWithEmailPassword('user@example.com', 'short'))
            .resolves.toMatchObject({ success: true });
        expect(supabase.auth.signInWithPassword).toHaveBeenCalledTimes(1);
    });
});
