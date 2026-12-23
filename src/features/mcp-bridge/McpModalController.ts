import { eventBus, showToast } from '../../shared/EventBus';
import { isAppOwner } from '../../core/AuthService';
import { MCP_ENDPOINT_URL, STORAGE_KEYS } from '../../shared/Config';
import { bindModalBackdrop, copyToClipboard } from '../../shared/DOMUtils';
import mcpModalHtml from './mcp-modal.html?raw';

/**
 * McpModalController
 * Manages the Cloudflare Streamable HTTP (/mcp) + Browser WASM MCP configuration dialog and mode switches.
 */
export class McpModalController {
  public static init() {
    if (!document.getElementById('modal-mcp-config')) {
      const wrap = document.createElement('div');
      wrap.innerHTML = mcpModalHtml;
      if (wrap.firstElementChild) {
        document.body.appendChild(wrap.firstElementChild);
      }
    }

    const pill = document.getElementById('mcp-status-pill');
    const modal = document.getElementById('modal-mcp-config');
    if (!pill && !modal) return;

    const btnSave = document.getElementById('btn-mcp-modal-save');
    const btnDisconnect = document.getElementById('btn-mcp-modal-disconnect');
    const btnCancel = document.getElementById('btn-mcp-modal-cancel');
    const btnCloseMcpCorner = document.getElementById('btn-close-mcp-corner');
    const configJsonPre = document.getElementById('mcp-config-json-pre');
    const mcpConfigJson = JSON.stringify({
      mcpServers: {
        prevuemcp: {
          command: 'npx',
          args: ['-y', 'mcp-remote', MCP_ENDPOINT_URL],
        },
      },
    }, null, 2);
    if (configJsonPre) configJsonPre.textContent = mcpConfigJson;
    const btnCopyPrompt = document.getElementById('btn-mcp-copy-prompt');
    const btnCopyConfig = document.getElementById('btn-mcp-copy-config');
    const btnCopyInstallPrompt = document.getElementById('btn-mcp-copy-install-prompt');

    const modeSwitcher = document.getElementById('mcp-mode-switcher-container');
    const btnModeCloud = document.getElementById('btn-mcp-mode-cloud');
    const btnModeLocal = document.getElementById('btn-mcp-mode-local');
    const secCloud = document.getElementById('mcp-section-cloud');
    const secLocal = document.getElementById('mcp-section-local');
    const btnReconnectLocal = document.getElementById('btn-mcp-reconnect-local');

    const updateModeUI = (mode: 'cloud' | 'local') => {
      const isOwner = isAppOwner();
      if (modeSwitcher) {
        modeSwitcher.classList.toggle('hidden', !isOwner);
      }
      const active = isOwner ? mode : 'cloud';
      if (active === 'cloud') {
        if (btnModeCloud) btnModeCloud.className = 'pill-btn primary btn-full-width';
        if (btnModeLocal) btnModeLocal.className = 'pill-btn secondary btn-full-width';
        secCloud?.classList.remove('hidden');
        secLocal?.classList.add('hidden');
      } else {
        if (btnModeLocal) btnModeLocal.className = 'pill-btn primary btn-full-width';
        if (btnModeCloud) btnModeCloud.className = 'pill-btn secondary btn-full-width';
        secLocal?.classList.remove('hidden');
        secCloud?.classList.add('hidden');
      }
    };

    if (btnModeCloud) {
      btnModeCloud.onclick = () => {
        updateModeUI('cloud');
        eventBus.emit('MCP_SET_MODE', 'cloud');
      };
    }

    if (btnModeLocal) {
      btnModeLocal.onclick = () => {
        if (isAppOwner()) {
          updateModeUI('local');
          eventBus.emit('MCP_SET_MODE', 'local');
        }
      };
    }

    if (btnReconnectLocal) {
      btnReconnectLocal.onclick = () => {
        if (isAppOwner()) {
          eventBus.emit('MCP_SET_MODE', 'local');
          eventBus.emit('MCP_ACTIVATE');
          showToast('Connecting to local MCP server (ws://localhost:8765)...', 'info');
        }
      };
    }

    eventBus.on('AUTH_STATE_CHANGED', () => {
      const currentMode = isAppOwner() && localStorage.getItem(STORAGE_KEYS.MCP_BRIDGE_MODE) === 'local' ? 'local' : 'cloud';
      updateModeUI(currentMode);
    });

    eventBus.on('MCP_STATUS_CHANGED', (status: any) => {
      const dot = document.getElementById('mcp-status-dot');
      const label = document.getElementById('mcp-status-label');
      const modalDot = document.getElementById('mcp-modal-status-dot');
      const modalText = document.getElementById('mcp-modal-status-text');
      const toolBadge = document.getElementById('mcp-tool-count-badge');

      const toolCount = typeof status?.toolCount === 'number' ? status.toolCount : 41;
      if (toolBadge) toolBadge.textContent = `${toolCount} Tools`;

      if (status?.connected) {
        pill?.classList.add('connected');
        if (dot) dot.className = 'status-dot online connected';
        if (label) label.textContent = 'AI: Connected';
        if (modalDot) modalDot.className = 'status-dot online connected';
        if (modalText) modalText.textContent = 'Connected';
        btnDisconnect?.classList.remove('hidden');
        if (btnSave) btnSave.textContent = 'Re-Connect';
      } else {
        pill?.classList.remove('connected');
        if (dot) dot.className = 'status-dot';
        if (label) label.textContent = 'AI Bridge';
        if (modalDot) modalDot.className = 'status-dot';
        if (modalText) modalText.textContent = 'Ready to Connect';
        btnDisconnect?.classList.add('hidden');
        if (btnSave) btnSave.textContent = 'Connect';
      }
    });

    if (pill && modal) {
      pill.onclick = () => {
        if (pill.hasAttribute('disabled') || pill.classList.contains('disabled')) {
          showToast('AI Assistant integration is coming soon.', 'info');
          return;
        }
        const currentMode = isAppOwner() && localStorage.getItem(STORAGE_KEYS.MCP_BRIDGE_MODE) === 'local' ? 'local' : 'cloud';
        updateModeUI(currentMode);

        modal.classList.remove('hidden');
      };
    }

    if (btnCopyPrompt) {
      btnCopyPrompt.onclick = () => {
        copyToClipboard('In prevuemcp, inspect my active model.', 'AI prompt copied to clipboard!');
      };
    }

    if (btnCopyInstallPrompt) {
      btnCopyInstallPrompt.onclick = () => {
        const installPrompt = `Please add the Prevue MCP server to my MCP configuration file: Name: "prevuemcp", Command: "npx", Args: ["-y", "mcp-remote", "${MCP_ENDPOINT_URL}"]`;
        copyToClipboard(installPrompt, 'AI install prompt copied to clipboard!');
      };
    }

    if (btnCopyConfig) {
      btnCopyConfig.onclick = () => {
        copyToClipboard(mcpConfigJson, 'MCP client config copied to clipboard!');
      };
    }

    const closeMcpModal = () => {
      modal?.classList.add('hidden');
      eventBus.emit('UI_MODAL_CLOSED');
    };

    bindModalBackdrop(modal, closeMcpModal, [btnCloseMcpCorner, btnCancel]);
    eventBus.on('UI_NAVIGATE_HOME', closeMcpModal);
    eventBus.on('PROJECT_UNLOADED', closeMcpModal);

    if (btnDisconnect) {
      btnDisconnect.onclick = () => {
        eventBus.emit('MCP_DISCONNECT');
        showToast('AI Assistant Disconnected', 'info');
        closeMcpModal();
      };
    }

    if (btnSave && modal) {
      btnSave.onclick = () => {
        eventBus.emit('MCP_ACTIVATE');
        closeMcpModal();
      };
    }
  }
}
