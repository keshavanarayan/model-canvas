import { eventBus } from '../../../shared/EventBus';
import { bindModalBackdrop } from '../../../shared/DOMUtils';
import { escapeHTML } from '../../../shared/DOMUtils';
import changelogMd from '../../../../CHANGELOG.md?raw';
import './plugins-modal.css';
import { BugReportController } from '../../bug-report/BugReportController';

/**
 * ChangelogModalController
 * Parses markdown changelog and populates structured release notes into the UI modal.
 */
export class ChangelogModalController {
  public static populate(changelogMarkdown: string) {
    const body = document.getElementById('changelog-modal-body');
    if (!body || !changelogMarkdown) return;

    const sections = changelogMarkdown.split(/\n(?=##\s+\[)/);
    const entries: Array<{ version: string; date: string; items: string[] }> = [];

    sections.forEach((sec, idx) => {
      const headerMatch = sec.match(/^##\s+\[([^\]]+)\](?:\s*-\s*([^\n]+))?/m);
      if (!headerMatch) return;
      const rawVersion = headerMatch[1].trim();
      const isUnreleased = rawVersion.toLowerCase() === 'unreleased';
      if (isUnreleased) return;
      const version = `v${rawVersion}`;
      const rawDate = headerMatch[2]?.trim();
      const date = rawDate || (idx === 0 ? 'Latest Release' : 'Previous');

      const items: string[] = [];
      let currentCategory = '';
      const lines = sec.split('\n');

      for (const line of lines) {
        const catMatch = line.match(/^###\s+([A-Za-z0-9\s_-]+)/);
        if (catMatch) {
          currentCategory = catMatch[1].trim();
          continue;
        }
        const bulletMatch = line.match(/^-\s+(.+)$/);
        if (bulletMatch) {
          const rawContent = bulletMatch[1].trim();
          const boldPrefixMatch = rawContent.match(/^\*\*([^*]+)\*\*:\s*(.+)$/);
          if (boldPrefixMatch) {
            items.push(`<b>${escapeHTML(boldPrefixMatch[1])}:</b> ${escapeHTML(boldPrefixMatch[2])}`);
          } else if (currentCategory) {
            items.push(`<b>${escapeHTML(currentCategory)}:</b> ${escapeHTML(rawContent)}`);
          } else {
            items.push(escapeHTML(rawContent));
          }
        }
      }

      if (items.length > 0) {
        entries.push({ version, date, items });
      }
    });

    if (entries.length === 0) return;

    body.innerHTML = entries.map((entry) => `
      <div class="changelog-entry">
        <div class="changelog-meta">
          <span class="changelog-version">${escapeHTML(entry.version)}</span>
          <span class="changelog-date">${escapeHTML(entry.date)}</span>
        </div>
        <ul class="changelog-list">
          ${entry.items.map((item) => `<li>${item}</li>`).join('')}
        </ul>
      </div>
    `).join('');
  }
}

/**
 * PluginsModalController
 * Manages the CAD plugins and browser extensions download modal.
 */
export class PluginsModalController {
    private static _initialized = false;

    public static init(): void {
        if (this._initialized) return;
        this._initialized = true;

        const getModal = () => document.getElementById('modal-plugins');
        const btnHeaderOpen = document.getElementById('btn-open-plugins');
        const btnSupportOpen = document.getElementById('btn-support-plugins');
        const btnClose = document.getElementById('btn-close-plugins');
        const btnFooterClose = document.getElementById('btn-plugins-close-footer');

        const openModal = (e?: Event) => {
            if (e) e.stopPropagation();
            const modal = getModal();
            modal?.classList.remove('hidden');
        };

        const closeModal = () => {
            const modal = getModal();
            modal?.classList.add('hidden');
            eventBus.emit('UI_MODAL_CLOSED');
        };

        if (btnHeaderOpen) btnHeaderOpen.onclick = openModal;
        if (btnSupportOpen) btnSupportOpen.onclick = openModal;

        // Global delegated click listener ensures dynamically mounted buttons always work
        document.addEventListener('click', (e) => {

            const btn = (e.target as HTMLElement | null)?.closest('#btn-landing-plugins, #btn-open-plugins, #btn-support-plugins, .btn-open-plugins') as HTMLButtonElement | null;
            if (btn && !btn.disabled && !btn.classList.contains('disabled')) {
                e.preventDefault();
                e.stopPropagation();
                openModal();
            }
        });

        const modal = getModal();
        bindModalBackdrop(modal, closeModal, [btnClose, btnFooterClose]);

        eventBus.on('OPEN_PLUGINS_MODAL', openModal);
        eventBus.on('UI_NAVIGATE_HOME', closeModal);
        eventBus.on('PROJECT_UNLOADED', closeModal);
    }

    public static open(): void {
        const modal = document.getElementById('modal-plugins');
        modal?.classList.remove('hidden');
    }

    public static close(): void {
        const modal = document.getElementById('modal-plugins');
        modal?.classList.add('hidden');
        eventBus.emit('UI_MODAL_CLOSED');
    }
}

/**
 * SupportMenuController
 * Manages the top-header support menu dropdown, changelog viewer modal, and shortcuts cheat sheet dialog.
 */
export class SupportMenuController {
    private static _initialized = false;

    public static init(world?: any): void {
        BugReportController.init(world);

        if (this._initialized) return;

        const supportBtn = document.getElementById('btn-support-toggle');
        const supportMenu = document.getElementById('support-dropdown-menu');
        if (!supportBtn || !supportMenu) return;
        this._initialized = true;

        const closeLegalPanel = () => {
            const panel = document.getElementById('support-legal-panel');
            const legalBtn = document.getElementById('btn-open-legal');
            panel?.classList.add('hidden');
            legalBtn?.setAttribute('aria-expanded', 'false');
        };

        const closeSupportMenu = () => {
            closeLegalPanel();
            supportMenu.classList.add('hidden');
            supportBtn.setAttribute('aria-expanded', 'false');
        };

        supportBtn.onclick = (e) => {
            e.stopPropagation();
            const isHidden = supportMenu.classList.contains('hidden');
            if (isHidden) {
                document.getElementById('user-dropdown-menu')?.classList.add('hidden');
                document.getElementById('user-profile')?.setAttribute('aria-expanded', 'false');
                supportMenu.classList.remove('hidden');
                supportBtn.setAttribute('aria-expanded', 'true');
            } else {
                closeSupportMenu();
            }
        };

        // Close support dropdown on outside click (capture phase ensures clicks on other header dropdowns also close it)
        document.addEventListener('click', (e) => {
            if (!supportMenu.classList.contains('hidden') && !supportBtn.contains(e.target as Node) && !supportMenu.contains(e.target as Node)) {
                closeSupportMenu();
            }
        }, true);

        // Close support dropdown on Escape
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && !supportMenu.classList.contains('hidden')) {
                closeSupportMenu();
            }
        });

        // Close support dropdown when an item is selected (except inline Legal toggle)
        supportMenu.querySelectorAll('.support-dropdown-item').forEach(item => {
            if (item.id === 'btn-open-legal') return;
            item.addEventListener('click', closeSupportMenu);
        });

        // Changelog Modal Handlers
        const changelogModal = document.getElementById('modal-changelog');
        const btnOpenChangelog = document.getElementById('btn-open-changelog');
        const btnCloseChangelog = document.getElementById('btn-close-changelog');
        const btnFooterCloseChangelog = document.getElementById('btn-changelog-close-footer');

        const openChangelog = (e?: Event) => {
            if (e) {
                e.preventDefault();
                e.stopPropagation();
            }
            supportMenu.classList.add('hidden');
            supportBtn.setAttribute('aria-expanded', 'false');
            ChangelogModalController.populate(changelogMd);
            const modal = document.getElementById('modal-changelog');
            modal?.classList.remove('hidden');
        };

        ChangelogModalController.populate(changelogMd);

        if (btnOpenChangelog) {
            btnOpenChangelog.onclick = openChangelog;
        }

        // Global delegated click listener ensures dynamically mounted changelog buttons work
        document.addEventListener('click', (e) => {
            const btn = (e.target as HTMLElement | null)?.closest('#btn-open-changelog, .btn-open-changelog') as HTMLButtonElement | null;
            if (btn && !btn.disabled && !btn.classList.contains('disabled')) {
                openChangelog(e);
            }
        });

        const closeChangelog = () => {
            const modal = document.getElementById('modal-changelog');
            modal?.classList.add('hidden');
            eventBus.emit('UI_MODAL_CLOSED');
        };
        bindModalBackdrop(changelogModal, closeChangelog, [btnCloseChangelog, btnFooterCloseChangelog]);

        eventBus.on('OPEN_CHANGELOG_MODAL', openChangelog);

        // Inline Legal Dropdown Toggle
        const btnOpenLegal = document.getElementById('btn-open-legal');
        const toggleLegal = (e?: Event) => {
            if (e) {
                e.preventDefault();
                e.stopPropagation();
            }
            const panel = document.getElementById('support-legal-panel');
            const legalBtn = document.getElementById('btn-open-legal');
            if (!panel || !legalBtn) return;
            const willOpen = panel.classList.contains('hidden');
            panel.classList.toggle('hidden', !willOpen);
            legalBtn.setAttribute('aria-expanded', String(willOpen));
        };

        if (btnOpenLegal) {
            btnOpenLegal.onclick = toggleLegal;
        }

        eventBus.on('OPEN_LEGAL_MODAL', () => {
            supportMenu.classList.remove('hidden');
            supportBtn.setAttribute('aria-expanded', 'true');
            const panel = document.getElementById('support-legal-panel');
            const legalBtn = document.getElementById('btn-open-legal');
            panel?.classList.remove('hidden');
            legalBtn?.setAttribute('aria-expanded', 'true');
        });

        // Shortcuts Cheat Sheet Handlers
        const shortcutsModal = document.getElementById('modal-shortcuts');
        const btnCloseShortcuts = document.getElementById('btn-close-shortcuts');
        const closeShortcuts = () => {
            shortcutsModal?.classList.add('hidden');
            eventBus.emit('UI_MODAL_CLOSED');
        };
        bindModalBackdrop(shortcutsModal, closeShortcuts, [btnCloseShortcuts]);

        // CAD Plugins & Extensions Modal Handlers
        PluginsModalController.init();

        const closeAll = () => {
            closeChangelog();
            closeLegalPanel();
            closeShortcuts();
            PluginsModalController.close();
            supportMenu.classList.add('hidden');
            supportBtn.setAttribute('aria-expanded', 'false');
        };

        eventBus.on('UI_NAVIGATE_HOME', closeAll);
        eventBus.on('PROJECT_UNLOADED', closeAll);
    }
}
