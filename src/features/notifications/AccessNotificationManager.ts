import { supabase } from '../../core/Supabase';
import { eventBus } from '../../shared/EventBus';
import { showToast, bindModalBackdrop } from '../../shared/DOMUtils';
import { shareProject } from '../../core/ProjectService';
import type { UserProfile } from '../../core/AuthService';
import notificationModalHtml from './notification-modal.html?raw';
import './notifications.css';

export interface ModelAccessRequest {
    id: string;
    project_id: string;
    linked_model_id?: string;
    model_name: string;
    model_url?: string;
    requester_id?: string;
    requester_email: string;
    requester_name?: string;
    owner_id: string;
    owner_email?: string;
    status: 'pending' | 'approved' | 'rejected';
    created_at: string;
}

export class AccessNotificationManager {
    private currentUser: UserProfile | null = null;
    private pendingRequests: ModelAccessRequest[] = [];
    private btnBell: HTMLElement | null = null;
    private badgeEl: HTMLElement | null = null;
    private dropdownMenu: HTMLElement | null = null;
    private listEl: HTMLElement | null = null;
    private unbindBackdrop: (() => void) | null = null;
    private hasNotifiedLogin = false;

    constructor() {
        this.mountUI();
        this.initEventListeners();
    }

    private mountUI(): void {
        const headerRight = document.querySelector('.header-right');
        if (!headerRight || document.getElementById('btn-header-notifications')) return;

        const wrap = document.createElement('div');
        wrap.className = 'notifications-wrapper';

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.id = 'btn-header-notifications';
        btn.className = 'header-notifications-btn hidden';
        btn.title = 'Access Requests & Notifications';
        btn.setAttribute('aria-label', 'Access Requests & Notifications');
        btn.innerHTML = `
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path>
                <path d="M13.73 21a2 2 0 0 1-3.46 0"></path>
            </svg>
            <span class="notification-badge hidden" id="notification-badge">0</span>
        `;

        const temp = document.createElement('div');
        temp.innerHTML = notificationModalHtml.trim();
        const menu = temp.firstElementChild as HTMLElement;

        wrap.appendChild(btn);
        if (menu) wrap.appendChild(menu);

        const userDropdownWrap = document.getElementById('user-dropdown-wrap');
        if (userDropdownWrap) {
            headerRight.insertBefore(wrap, userDropdownWrap);
        } else {
            headerRight.appendChild(wrap);
        }

        this.btnBell = btn;
        this.badgeEl = btn.querySelector('#notification-badge');
        this.dropdownMenu = menu;
        this.listEl = menu?.querySelector('#notifications-list') || null;

        btn.addEventListener('click', () => this.toggleDropdown());
        const btnClose = menu?.querySelector('#btn-close-notifications');
        btnClose?.addEventListener('click', () => this.closeDropdown());
    }

    private initEventListeners(): void {
        eventBus.on('AUTH_STATE_CHANGED', (user: UserProfile | null) => {
            this.currentUser = user;
            if (user) {
                this.mountUI();
                this.refreshRequests();
            } else {
                this.pendingRequests = [];
                this.updateBadge();
                this.btnBell?.classList.add('hidden');
                this.hasNotifiedLogin = false;
            }
        });
    }

    public async refreshRequests(): Promise<void> {
        if (!this.currentUser || !supabase) return;

        try {
            const { data, error } = await supabase
                .from('model_access_requests')
                .select('*')
                .eq('owner_id', this.currentUser.id)
                .eq('status', 'pending')
                .order('created_at', { ascending: false });

            if (error) {
                return;
            }

            this.pendingRequests = (data as ModelAccessRequest[]) || [];
            this.updateBadge();
            this.renderList();

            if (this.pendingRequests.length > 0 && !this.hasNotifiedLogin) {
                this.hasNotifiedLogin = true;
                showToast(`You have ${this.pendingRequests.length} pending model access request${this.pendingRequests.length > 1 ? 's' : ''}.`, 'info');
            }
        } catch (_) { }
    }

    private updateBadge(): void {
        const count = this.pendingRequests.length;
        if (!this.badgeEl || !this.btnBell) return;

        if (count > 0) {
            this.badgeEl.textContent = count > 99 ? '99+' : count.toString();
            this.badgeEl.classList.remove('hidden');
            this.btnBell.classList.remove('hidden');
        } else {
            this.badgeEl.classList.add('hidden');
            if (!this.currentUser) {
                this.btnBell.classList.add('hidden');
            }
        }
    }

    private renderList(): void {
        if (!this.listEl) return;
        this.listEl.innerHTML = '';

        if (this.pendingRequests.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'notifications-empty';
            empty.innerHTML = `
                <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.5">
                    <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path>
                    <path d="M13.73 21a2 2 0 0 1-3.46 0"></path>
                </svg>
                <p>No pending access requests.</p>
            `;
            this.listEl.appendChild(empty);
            return;
        }

        this.pendingRequests.forEach(req => {
            const card = document.createElement('div');
            card.className = 'notification-card';

            const title = document.createElement('div');
            title.className = 'notification-card-title';
            title.textContent = `Model: ${req.model_name}`;

            const requester = document.createElement('div');
            requester.className = 'notification-card-requester';
            requester.textContent = req.requester_name 
                ? `${req.requester_name} (${req.requester_email})`
                : req.requester_email;

            const actions = document.createElement('div');
            actions.className = 'notification-card-actions';

            const btnDismiss = document.createElement('button');
            btnDismiss.type = 'button';
            btnDismiss.className = 'pill-btn secondary';
            btnDismiss.textContent = 'Dismiss';
            btnDismiss.onclick = () => this.handleDismiss(req);

            const btnApprove = document.createElement('button');
            btnApprove.type = 'button';
            btnApprove.className = 'pill-btn primary';
            btnApprove.textContent = 'Approve';
            btnApprove.onclick = () => this.handleApprove(req);

            actions.appendChild(btnDismiss);
            actions.appendChild(btnApprove);

            card.appendChild(title);
            card.appendChild(requester);
            card.appendChild(actions);

            this.listEl!.appendChild(card);
        });
    }

    private async handleApprove(req: ModelAccessRequest): Promise<void> {
        if (!supabase) return;

        try {
            const { error } = await supabase
                .from('model_access_requests')
                .update({ status: 'approved', updated_at: new Date().toISOString() })
                .eq('id', req.id);

            if (error) {
                showToast('Failed to approve request.', 'error');
                return;
            }

            if (req.project_id && req.requester_email) {
                await shareProject(req.project_id, req.requester_email);
            }

            showToast(`Approved access for ${req.requester_email}.`, 'success');
            await this.refreshRequests();
        } catch (e: any) {
            showToast(e.message || 'Error approving request.', 'error');
        }
    }

    private async handleDismiss(req: ModelAccessRequest): Promise<void> {
        if (!supabase) return;

        try {
            const { error } = await supabase
                .from('model_access_requests')
                .update({ status: 'rejected', updated_at: new Date().toISOString() })
                .eq('id', req.id);

            if (error) {
                showToast('Failed to dismiss request.', 'error');
                return;
            }

            showToast(`Dismissed access request from ${req.requester_email}.`, 'info');
            await this.refreshRequests();
        } catch (e: any) {
            showToast(e.message || 'Error dismissing request.', 'error');
        }
    }

    private toggleDropdown(): void {
        if (this.dropdownMenu?.classList.contains('hidden')) {
            this.openDropdown();
        } else {
            this.closeDropdown();
        }
    }

    private openDropdown(): void {
        this.mountUI();
        this.renderList();
        this.dropdownMenu?.classList.remove('hidden');

        if (!this.unbindBackdrop && this.dropdownMenu) {
            this.unbindBackdrop = bindModalBackdrop(this.dropdownMenu, () => this.closeDropdown());
        }
    }

    private closeDropdown(): void {
        this.dropdownMenu?.classList.add('hidden');
        if (this.unbindBackdrop) {
            this.unbindBackdrop();
            this.unbindBackdrop = null;
        }
    }
}

export const accessNotificationManager = new AccessNotificationManager();
