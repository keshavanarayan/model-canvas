import { showToast } from '../../shared/DOMUtils';
import type { PeerUser } from './CollaborateTypes';
import type { CollaborateService } from './CollaborateService';

export class CollaborateUI {
  private service: CollaborateService;
  private stackEl: HTMLElement | null = null;
  private bannerEl: HTMLElement | null = null;
  private peers: PeerUser[] = [];

  constructor(service: CollaborateService) {
    this.service = service;
  }

  public init(): void {
    this.ensureStack();
  }

  private ensureStack(): HTMLElement | null {
    if (this.stackEl && document.body.contains(this.stackEl)) {
      return this.stackEl;
    }
    const headerRight = document.querySelector('.top-header .header-right');
    if (!headerRight) return null;

    let el = document.getElementById('collaborate-avatar-stack');
    if (!el) {
      el = document.createElement('div');
      el.id = 'collaborate-avatar-stack';
      el.className = 'collaborate-avatar-stack';
      const shareBtn = document.getElementById('btn-header-share');
      if (shareBtn) {
        headerRight.insertBefore(el, shareBtn);
      } else {
        headerRight.appendChild(el);
      }
    }
    this.stackEl = el;
    return el;
  }

  public syncPeers(peers: PeerUser[]): void {
    this.peers = peers;
    const followingId = this.service.getFollowing();
    if (followingId && !peers.some((p) => p.id === followingId)) {
      this.service.setFollowing(null);
      this.removeBanner();
      showToast('Collaborator left the session', 'info');
    }
    this.render();
  }

  public updateFollowing(userId: string | null): void {
    this.render();
    if (userId) {
      const peer = this.peers.find((p) => p.id === userId);
      const name = peer?.name || 'Collaborator';
      this.showBanner(name);
    } else {
      this.removeBanner();
    }
  }

  private render(): void {
    const stack = this.ensureStack();
    if (!stack) return;

    stack.innerHTML = '';
    const followingId = this.service.getFollowing();

    this.peers.forEach((peer) => {
      const pill = document.createElement('div');
      pill.className = 'collaborate-pill';
      if (followingId === peer.id) {
        pill.classList.add('is-following');
        pill.title = `${peer.name} (Following - Click to stop)`;
      } else {
        pill.title = `${peer.name} (Click to follow view)`;
      }
      pill.style.backgroundColor = peer.color;

      const initial = (peer.name || 'C').trim().charAt(0).toUpperCase();
      pill.textContent = initial;

      pill.onclick = (e) => {
        e.stopPropagation();
        if (this.service.getFollowing() === peer.id) {
          this.service.setFollowing(null);
          showToast(`Stopped following ${peer.name}`, 'info');
        } else {
          this.service.setFollowing(peer.id);
          showToast(`Following ${peer.name}`, 'info');
        }
      };

      stack.appendChild(pill);
    });
  }

  private showBanner(name: string): void {
    this.removeBanner();

    const banner = document.createElement('div');
    banner.id = 'collaborate-banner';
    banner.className = 'collaborate-banner';

    const dot = document.createElement('span');
    dot.className = 'collaborate-banner-dot';

    const text = document.createElement('span');
    text.textContent = `Following ${name}`;

    const stopBtn = document.createElement('button');
    stopBtn.className = 'btn-stop-follow';
    stopBtn.textContent = 'Stop';
    stopBtn.onclick = () => {
      this.service.setFollowing(null);
      showToast('Stopped following', 'info');
    };

    banner.appendChild(dot);
    banner.appendChild(text);
    banner.appendChild(stopBtn);

    document.body.appendChild(banner);
    this.bannerEl = banner;
  }

  private removeBanner(): void {
    if (this.bannerEl) {
      this.bannerEl.remove();
      this.bannerEl = null;
    }
    const existing = document.getElementById('collaborate-banner');
    if (existing) existing.remove();
  }

  public clear(): void {
    this.removeBanner();
    if (this.stackEl) {
      this.stackEl.innerHTML = '';
    }
    this.peers = [];
  }
}
