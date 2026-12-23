import { loginWithGoogle, logout, initGoogleAuthButton, signInWithEmailPassword, signUpWithEmailPassword, sendPasswordResetEmail, type UserProfile } from '../../core/AuthService';
import { eventBus } from '../../shared/EventBus';
import { mountAuthOverlay } from './AuthOverlay';
import { setConsoleVisibility, showConfirmModal, showLoading, hideLoading } from '../../shared/DOMUtils';
import { clearAllModelCaches } from '../../shared/NetworkUtils';
import { OWNER_EMAIL } from '../../shared/Config';
import { isDisposableEmail } from '../../shared/Utilities';
import './auth.css';

/**
 * Manages the UI elements related to Authentication.
 */
export class AuthUIManager {
    private loginOverlay: HTMLElement | null = null;

    private getUserProfile(): HTMLElement | null {
        return document.getElementById('user-profile');
    }

    private getUserLabel(): HTMLElement | null {
        return document.getElementById('user-name');
    }

    private getUserAvatar(): HTMLImageElement | null {
        return document.getElementById('user-avatar') as HTMLImageElement | null;
    }

    private getLogoutBtn(): HTMLElement | null {
        return document.getElementById('btn-logout');
    }

    constructor() {
        mountAuthOverlay();
        this.loginOverlay = document.getElementById('login-overlay');

        this.initEventListeners();
        
        // Optimistic UI: Check if a session exists in localStorage to decide which screen to show initially
        // This avoids waiting for the Supabase network request.
        const sessionKey = 'rhinocloudsync-auth-session';
        const hasSession = !!localStorage.getItem(sessionKey);
        const hasAuthParams = window.location.hash.includes('access_token') || 
                              window.location.search.includes('code=') ||
                              window.location.search.includes('error=');
        
        if (!hasSession && !hasAuthParams) {
            console.log('[AuthUI] No session found in storage, showing login overlay immediately.');
            this.showLogin(true);
        } else {
            console.log('[AuthUI] Session or auth redirect detected, waiting for Supabase to validate...');
            this.loginOverlay?.classList.add('hidden');
        }

        // Listen for auth state changes from core
        eventBus.on('AUTH_STATE_CHANGED', (user: UserProfile | null) => {
            this.updateUI(user, false);
        });
    }

    private showLogin(visible: boolean) {
        document.body.classList.toggle('is-authenticated', !visible);
        if (visible) {
            this.loginOverlay?.classList.remove('hidden');
            this.getUserProfile()?.classList.add('hidden');
            document.body.classList.add('is-landing');
            document.getElementById('modal-empty-state')?.classList.add('hidden');
        } else {
            this.loginOverlay?.classList.add('hidden');
            if (document.body.classList.contains('is-landing')) {
                document.getElementById('modal-empty-state')?.classList.remove('hidden');
            }
        }
    }

    private initEventListeners() {
        const googleContainer = document.getElementById('google-auth-button-container');
        if (googleContainer) {
            initGoogleAuthButton(googleContainer);
        }

        const btnLogin = document.getElementById('btn-login-google');
        if (btnLogin) {
            btnLogin.onclick = async () => {
                await loginWithGoogle();
            };
        }

        // Email & Password login / register elements
        const btnShowEmail = document.getElementById('btn-show-email-login');
        const emailForm = document.getElementById('email-login-form');
        const nameInput = document.getElementById('auth-name-input') as HTMLInputElement | null;
        const emailInput = document.getElementById('auth-email-input') as HTMLInputElement | null;
        const passwordInput = document.getElementById('auth-password-input') as HTMLInputElement | null;
        const btnSubmitEmailAuth = document.getElementById('btn-submit-email-auth') as HTMLButtonElement | null;
        const btnBackGoogle = document.getElementById('btn-back-to-google');
        const emailFeedback = document.getElementById('email-auth-feedback');
        const tabSignIn = document.getElementById('tab-auth-signin');
        const tabSignUp = document.getElementById('tab-auth-signup');

        let currentAuthMode: 'signin' | 'signup' = 'signin';

        const updateAuthMode = (mode: 'signin' | 'signup') => {
            currentAuthMode = mode;
            if (emailFeedback) {
                emailFeedback.className = 'email-feedback hidden';
                emailFeedback.textContent = '';
            }
            if (mode === 'signin') {
                tabSignIn?.classList.add('active');
                tabSignUp?.classList.remove('active');
                nameInput?.classList.add('hidden');
                if (btnSubmitEmailAuth) btnSubmitEmailAuth.textContent = 'Sign In';
                passwordInput?.setAttribute('autocomplete', 'current-password');
            } else {
                tabSignUp?.classList.add('active');
                tabSignIn?.classList.remove('active');
                nameInput?.classList.remove('hidden');
                if (btnSubmitEmailAuth) btnSubmitEmailAuth.textContent = 'Create Account';
                passwordInput?.setAttribute('autocomplete', 'new-password');
            }
        };

        if (tabSignIn) tabSignIn.onclick = () => updateAuthMode('signin');
        if (tabSignUp) tabSignUp.onclick = () => updateAuthMode('signup');

        if (btnShowEmail && emailForm) {
            btnShowEmail.onclick = () => {
                btnShowEmail.classList.add('hidden');
                emailForm.classList.remove('hidden');
                emailInput?.focus();
            };
        }

        if (btnBackGoogle && emailForm && btnShowEmail) {
            btnBackGoogle.onclick = () => {
                emailForm.classList.add('hidden');
                btnShowEmail.classList.remove('hidden');
                if (emailFeedback) emailFeedback.className = 'email-feedback hidden';
            };
        }

        const handleEmailAuthSubmit = async () => {
            const email = (emailInput?.value || '').trim();
            const password = passwordInput?.value || '';

            if (emailFeedback) {
                emailFeedback.className = 'email-feedback hidden';
                emailFeedback.textContent = '';
            }

            if (!email || !email.includes('@')) {
                if (emailFeedback) {
                    emailFeedback.className = 'email-feedback error';
                    emailFeedback.textContent = 'Please enter a valid email address.';
                }
                emailInput?.focus();
                return;
            }

            // Temp email check
            if (isDisposableEmail(email)) {
                if (emailFeedback) {
                    emailFeedback.className = 'email-feedback error';
                    emailFeedback.textContent = 'Temporary or disposable email domains are not allowed.';
                }
                return;
            }

            if (!password || (currentAuthMode === 'signup' && password.length < 12)) {
                if (emailFeedback) {
                    emailFeedback.className = 'email-feedback error';
                    emailFeedback.textContent = currentAuthMode === 'signup'
                        ? 'Password must be at least 12 characters.'
                        : 'Please enter your password.';
                }
                passwordInput?.focus();
                return;
            }

            if (btnSubmitEmailAuth) {
                btnSubmitEmailAuth.disabled = true;
                btnSubmitEmailAuth.textContent = currentAuthMode === 'signin' ? 'Signing in...' : 'Creating account...';
            }

            try {
                if (currentAuthMode === 'signin') {
                    const res = await signInWithEmailPassword(email, password);
                    if (!res.success && emailFeedback) {
                        emailFeedback.className = 'email-feedback error';
                        emailFeedback.textContent = res.error || 'Invalid email or password.';
                    }
                } else {
                    const fullName = nameInput?.value?.trim() || undefined;
                    const res = await signUpWithEmailPassword(email, password, fullName);
                    if (res.success) {
                        if (emailFeedback) {
                            emailFeedback.className = 'email-feedback success';
                            emailFeedback.textContent = res.needsConfirmation
                                ? 'Account created! Please check your inbox to confirm your email.'
                                : 'Account created successfully! Signing you in...';
                        }
                    } else if (emailFeedback) {
                        emailFeedback.className = 'email-feedback error';
                        emailFeedback.textContent = res.error || 'Failed to create account.';
                    }
                }
            } catch (err: any) {
                if (emailFeedback) {
                    emailFeedback.className = 'email-feedback error';
                    emailFeedback.textContent = err?.message || 'Authentication error.';
                }
            } finally {
                if (btnSubmitEmailAuth) {
                    btnSubmitEmailAuth.disabled = false;
                    btnSubmitEmailAuth.textContent = currentAuthMode === 'signin' ? 'Sign In' : 'Create Account';
                }
            }
        };

        if (btnSubmitEmailAuth) {
            btnSubmitEmailAuth.onclick = handleEmailAuthSubmit;
        }

        // Password visibility toggle
        const btnTogglePassword = document.getElementById('btn-toggle-password');
        const eyeIconShow = document.getElementById('eye-icon-show');
        const eyeIconHide = document.getElementById('eye-icon-hide');

        if (btnTogglePassword && passwordInput) {
            btnTogglePassword.onclick = () => {
                const isPass = passwordInput.type === 'password';
                passwordInput.type = isPass ? 'text' : 'password';
                if (isPass) {
                    eyeIconShow?.classList.add('hidden');
                    eyeIconHide?.classList.remove('hidden');
                } else {
                    eyeIconHide?.classList.add('hidden');
                    eyeIconShow?.classList.remove('hidden');
                }
            };
        }

        // Forgot password flow
        const btnForgotPassword = document.getElementById('btn-forgot-password');
        if (btnForgotPassword) {
            btnForgotPassword.onclick = async () => {
                const email = (emailInput?.value || '').trim();
                if (!email || !email.includes('@')) {
                    if (emailFeedback) {
                        emailFeedback.className = 'email-feedback error';
                        emailFeedback.textContent = 'Please enter your email above first, then click Forgot password.';
                    }
                    emailInput?.focus();
                    return;
                }

                btnForgotPassword.textContent = 'Sending reset link...';
                try {
                    const res = await sendPasswordResetEmail(email);
                    if (res.success) {
                        if (emailFeedback) {
                            emailFeedback.className = 'email-feedback success';
                            emailFeedback.textContent = 'Password reset email sent! Check your inbox.';
                        }
                    } else if (emailFeedback) {
                        emailFeedback.className = 'email-feedback error';
                        emailFeedback.textContent = res.error || 'Failed to send reset email.';
                    }
                } finally {
                    btnForgotPassword.textContent = 'Forgot password?';
                }
            };
        }

        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Enter') {
                handleEmailAuthSubmit();
            }
        };

        nameInput?.addEventListener('keydown', handleKeyDown);
        emailInput?.addEventListener('keydown', handleKeyDown);
        passwordInput?.addEventListener('keydown', handleKeyDown);

        const logoutBtn = this.getLogoutBtn();
        if (logoutBtn) {
            logoutBtn.onclick = async () => {
                const menu = document.getElementById('user-dropdown-menu');
                menu?.classList.add('hidden');
                await logout();
                eventBus.emit('SHOW_TOAST', { message: 'Signed out successfully', type: 'success' });
            };
        }

        const clearCacheBtn = document.getElementById('btn-clear-model-cache') || document.getElementById('btn-clear-local-cache');
        if (clearCacheBtn) {
            clearCacheBtn.onclick = async () => {
                const menu = document.getElementById('user-dropdown-menu');
                menu?.classList.add('hidden');

                const confirmed = await showConfirmModal({
                    title: 'Clear Model Cache',
                    message: 'Delete all cached 3D models and processed geometry? Your login session and credentials will remain active.',
                    confirmText: 'Clear Cache',
                    cancelText: 'Cancel',
                    isDestructive: true
                });

                if (confirmed) {
                    showLoading('Clearing model caches...');
                    try {
                        await clearAllModelCaches();
                        eventBus.emit('SHOW_TOAST', { message: 'All 3D model caches cleared. Saved projects refreshed.', type: 'success' });
                    } catch (clearErr) {
                        console.error('[AuthUIManager] Error clearing model cache:', clearErr);
                        eventBus.emit('SHOW_TOAST', { message: 'Error clearing model cache.', type: 'error' });
                    } finally {
                        hideLoading();
                    }
                }
            };
        }

        // Toggle user dropdown menu
        const userProfile = this.getUserProfile();
        const userMenu = document.getElementById('user-dropdown-menu');

        if (userProfile && userMenu) {
            userProfile.onclick = (e) => {
                e.stopPropagation();
                const isHidden = userMenu.classList.contains('hidden');
                userMenu.classList.toggle('hidden');
                userProfile.setAttribute('aria-expanded', String(isHidden));
            };

            // Close on click outside or Escape
            document.addEventListener('click', (e) => {
                const target = e.target as HTMLElement;
                if (!target.closest('#user-dropdown-wrap')) {
                    userMenu.classList.add('hidden');
                    userProfile.setAttribute('aria-expanded', 'false');
                }
            });

            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape' && !userMenu.classList.contains('hidden')) {
                    userMenu.classList.add('hidden');
                    userProfile.setAttribute('aria-expanded', 'false');
                }
            });
        }
    }

    private updateUI(user: UserProfile | null, isInitialCheck: boolean = false) {
        console.log('[AuthUI] Updating UI for user:', user?.email || 'Unauthenticated');
        const userProfile = this.getUserProfile();
        const userLabel = this.getUserLabel();
        const userAvatar = this.getUserAvatar();
        const userDropdownName = document.getElementById('user-dropdown-name');
        const userDropdownEmail = document.getElementById('user-dropdown-email');
        const userMenu = document.getElementById('user-dropdown-menu');

        if (user) {
            this.loginOverlay?.classList.add('hidden');
            userProfile?.classList.remove('hidden');
            const displayName = user.full_name || user.email;
            if (userLabel) {
                userLabel.textContent = displayName;
            }
            if (userDropdownName) {
                userDropdownName.textContent = displayName;
            }
            if (userDropdownEmail) {
                userDropdownEmail.textContent = user.email || '';
            }
            
            if (isInitialCheck) {
                eventBus.emit('SHOW_TOAST', { 
                    message: `Welcome back, ${user.full_name ? user.full_name.split(' ')[0] : 'User'}!`, 
                    type: 'success' 
                });
            }
            if (user.avatar_url && userAvatar) {
                userAvatar.src = user.avatar_url;
                userAvatar.alt = user.full_name;
            }

            // Un-hide empty state if on landing screen
            if (document.body.classList.contains('is-landing')) {
                document.getElementById('modal-empty-state')?.classList.remove('hidden');
            }
            
            // Show owner-only tools
            const isDev = (import.meta as any).env.DEV;
            const userEmail = (user.email || '').trim().toLowerCase();
            const isOwner = !!(user.is_owner || isDev || userEmail === OWNER_EMAIL.trim().toLowerCase());
            setConsoleVisibility(isOwner);
        } else {
            this.loginOverlay?.classList.remove('hidden');
            userProfile?.classList.add('hidden');
            userMenu?.classList.add('hidden');
            if (userLabel) {
                userLabel.textContent = 'Not Signed In';
            }
            
            // Ensure app returns to landing state
            document.body.classList.add('is-landing');
            
            // Hide any open project modals/sidebars
            document.getElementById('modal-empty-state')?.classList.add('hidden');
            document.getElementById('modal-link-project')?.classList.add('hidden');
            document.getElementById('toolbar')?.classList.remove('visible');
            document.getElementById('sidebar')?.classList.remove('open');
            
            const isDev = (import.meta as any).env.DEV;
            setConsoleVisibility(isDev);
        }
    }
}
