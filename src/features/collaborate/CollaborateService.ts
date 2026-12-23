import { supabase } from '../../core/Supabase';
import { getCurrentUser } from '../../core/AuthService';
import { eventBus } from '../../shared/EventBus';
import type { PeerUser, PeerBroadcastPayload, PeerCameraState, PeerPointerState } from './CollaborateTypes';

const AVATAR_PALETTE = ['#10b981', '#f59e0b', '#f43f5e', '#8b5cf6', '#fb923c'];

export class CollaborateService {
  private channel: any = null;
  private currentProjectId: string | null = null;
  private localUser: PeerUser | null = null;
  private lastSentTime = 0;
  private lastPointerSentTime = 0;
  private lastPosition: [number, number, number] = [0, 0, 0];
  private lastCamera: PeerCameraState | null = null;
  private lastPointer: PeerPointerState = { hitPoint: null, isClicking: false };
  private followingUserId: string | null = null;

  public async init(projectId: string): Promise<void> {
    if (!supabase || !projectId) return;
    this.currentProjectId = projectId;

    const user = await getCurrentUser();
    const colorIndex = Math.abs((user?.id || 'guest').split('').reduce((acc, c) => acc + c.charCodeAt(0), 0)) % AVATAR_PALETTE.length;

    this.localUser = {
      id: user?.id || `user_${Math.random().toString(36).substring(2, 8)}`,
      name: user?.full_name || (user as any)?.user_metadata?.full_name || user?.email?.split('@')[0] || 'Collaborator',
      email: user?.email,
      color: AVATAR_PALETTE[colorIndex],
      role: 'viewer',
      joinedAt: Date.now()
    };

    this.connectChannel();
    this.bindVisibilityHandler();
  }

  private connectChannel(): void {
    if (!this.currentProjectId || !supabase) return;

    this.channel = supabase.channel(`presence:${this.currentProjectId}`, {
      config: { presence: { key: this.localUser!.id } }
    });

    this.channel
      .on('presence', { event: 'sync' }, () => {
        const state = this.channel.presenceState();
        const peers: PeerUser[] = [];
        for (const id in state) {
          if (id !== this.localUser!.id && state[id][0]) {
            peers.push(state[id][0] as PeerUser);
          }
        }
        eventBus.emit('COLLABORATE_PEERS_UPDATED', peers);
        eventBus.emit('PRESENCE_PEERS_UPDATED', peers);
      })
      .on('presence', { event: 'join' }, ({ newPresences }: any) => {
        eventBus.emit('COLLABORATE_PEER_JOINED', newPresences);
        eventBus.emit('PRESENCE_PEER_JOINED', newPresences);
      })
      .on('presence', { event: 'leave' }, ({ leftPresences }: any) => {
        eventBus.emit('COLLABORATE_PEER_LEFT', leftPresences);
        eventBus.emit('PRESENCE_PEER_LEFT', leftPresences);
      });

    this.channel.on('broadcast', { event: 'peer_transform' }, ({ payload }: { payload: PeerBroadcastPayload }) => {
      if (payload.userId === this.localUser?.id) return;
      eventBus.emit('COLLABORATE_TRANSFORM_RECEIVED', payload);
      eventBus.emit('PRESENCE_TRANSFORM_RECEIVED', payload);

      if (this.followingUserId === payload.userId) {
        eventBus.emit('COLLABORATE_FOLLOW_CAMERA', payload.camera);
        eventBus.emit('PRESENCE_FOLLOW_CAMERA', payload.camera);
      }
    });

    this.channel.subscribe(async (status: string) => {
      if (status === 'SUBSCRIBED') {
        await this.channel.track(this.localUser);
      }
    });
  }

  public broadcastCamera(camera: PeerCameraState): void {
    this.lastCamera = camera;
    if (!this.channel || !this.localUser) return;
    const now = performance.now();

    if (now - this.lastSentTime < 83) return;

    const dx = camera.position[0] - this.lastPosition[0];
    const dy = camera.position[1] - this.lastPosition[1];
    const dz = camera.position[2] - this.lastPosition[2];
    if (dx * dx + dy * dy + dz * dz < 0.0004) return;

    this.lastSentTime = now;
    this.lastPosition = [...camera.position];

    this.channel.send({
      type: 'broadcast',
      event: 'peer_transform',
      payload: {
        userId: this.localUser.id,
        timestamp: Date.now(),
        camera,
        pointer: this.lastPointer
      }
    });
  }

  public broadcastPointer(pointer: PeerPointerState, camera?: PeerCameraState): void {
    if (camera) this.lastCamera = camera;
    if (!this.channel || !this.localUser || !this.lastCamera) return;

    const now = performance.now();
    const clickChanged = pointer.isClicking !== this.lastPointer.isClicking;
    if (!clickChanged && now - this.lastPointerSentTime < 66) return;

    if (!clickChanged && pointer.hitPoint && this.lastPointer.hitPoint) {
      const dx = pointer.hitPoint[0] - this.lastPointer.hitPoint[0];
      const dy = pointer.hitPoint[1] - this.lastPointer.hitPoint[1];
      const dz = pointer.hitPoint[2] - this.lastPointer.hitPoint[2];
      if (dx * dx + dy * dy + dz * dz < 0.0001) return;
    } else if (!clickChanged && !pointer.hitPoint && !this.lastPointer.hitPoint) {
      return;
    }

    this.lastPointerSentTime = now;
    this.lastPointer = pointer;

    this.channel.send({
      type: 'broadcast',
      event: 'peer_transform',
      payload: {
        userId: this.localUser.id,
        timestamp: Date.now(),
        camera: this.lastCamera,
        pointer
      }
    });
  }

  private bindVisibilityHandler(): void {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (this.channel) this.channel.untrack();
      } else {
        if (this.channel && this.localUser) this.channel.track(this.localUser);
      }
    });
  }

  public setFollowing(userId: string | null): void {
    if (this.followingUserId === userId) return;
    this.followingUserId = userId;
    eventBus.emit('COLLABORATE_FOLLOWING_CHANGED', userId);
  }

  public getFollowing(): string | null {
    return this.followingUserId;
  }

  public dispose(): void {
    if (this.channel && supabase) {
      this.channel.untrack();
      supabase.removeChannel(this.channel);
      this.channel = null;
    }
    this.setFollowing(null);
    this.currentProjectId = null;
  }
}
