import type * as OBC from '@thatopen/components';
import embedTurntableHtml from './embed-turntable.html?raw';

/**
 * TurntableController
 * Manages auto-rotation turntable loop and minimalist controls in iframe embed mode.
 */
export class TurntableController {
  private world: OBC.World;
  private container: HTMLElement;
  private turntableActive = false;
  private turntablePaused = false;
  private turntableRafId: number | null = null;
  private userInteractionTimeout: any = null;

  constructor(world: OBC.World, container: HTMLElement) {
    this.world = world;
    this.container = container;
  }

  public isRunning(): boolean {
    return this.turntableActive;
  }

  public toggle(): boolean {
    if (this.turntableActive) {
      this.stop();
      return false;
    }
    this.start();
    return true;
  }

  private onUserInteraction = () => {
    this.turntablePaused = true;
    if (this.userInteractionTimeout) clearTimeout(this.userInteractionTimeout);
    this.userInteractionTimeout = setTimeout(() => {
      this.turntablePaused = false;
    }, 3000);
  };

  public setupEmbedMode(toggleFullscreenFn: () => void) {
    document.body.classList.add('is-embed-mode');

    let embedWrapper = document.getElementById('embed-turntable-wrapper');
    if (!embedWrapper) {
      embedWrapper = document.createElement('div');
      embedWrapper.id = 'embed-turntable-wrapper';
      embedWrapper.innerHTML = embedTurntableHtml;
      document.body.appendChild(embedWrapper);

      const btnToggle = embedWrapper.querySelector('#btn-toggle-turntable') as HTMLButtonElement | null;
      const btnFull = embedWrapper.querySelector('#btn-embed-fullscreen') as HTMLButtonElement | null;
      const pauseIcon = embedWrapper.querySelector('#icon-turntable-pause');
      const playIcon = embedWrapper.querySelector('#icon-turntable-play');

      btnToggle?.addEventListener('click', (e) => {
        e.stopPropagation();
        this.turntablePaused = !this.turntablePaused;
        if (this.turntablePaused) {
          pauseIcon?.classList.add('hidden');
          playIcon?.classList.remove('hidden');
        } else {
          playIcon?.classList.add('hidden');
          pauseIcon?.classList.remove('hidden');
        }
      });

      btnFull?.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleFullscreenFn();
      });
    }
  }

  public start() {
    this.turntableActive = true;
    this.turntablePaused = false;

    const controls = (this.world.camera.controls as any);

    this.container.removeEventListener('pointerdown', this.onUserInteraction);
    this.container.removeEventListener('wheel', this.onUserInteraction);
    this.container.addEventListener('pointerdown', this.onUserInteraction, { passive: true });
    this.container.addEventListener('wheel', this.onUserInteraction, { passive: true });

    const animateTurntable = () => {
      if (!this.turntableActive) return;

      if (!this.turntablePaused && controls && typeof controls.rotate === 'function') {
        controls.rotate(0.005, 0, true);
      }

      this.turntableRafId = requestAnimationFrame(animateTurntable);
    };

    if (this.turntableRafId) cancelAnimationFrame(this.turntableRafId);
    this.turntableRafId = requestAnimationFrame(animateTurntable);
  }

  public stop() {
    this.turntableActive = false;
    if (this.turntableRafId) {
      cancelAnimationFrame(this.turntableRafId);
      this.turntableRafId = null;
    }
    if (this.userInteractionTimeout) {
      clearTimeout(this.userInteractionTimeout);
      this.userInteractionTimeout = null;
    }
    this.container.removeEventListener('pointerdown', this.onUserInteraction);
    this.container.removeEventListener('wheel', this.onUserInteraction);
    document.getElementById('embed-turntable-wrapper')?.remove();
    document.body.classList.remove('is-embed-mode');
  }
}
