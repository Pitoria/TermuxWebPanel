// ==========================================
// GAME SERVERS & MULTI-CONSOLE MODULE
// Minimalist Redesign
// ==========================================

let activeGameServers = [];
let selectedConsoleServerId = null;
let consolePollInterval = null;
let agentsById = {};
let discoverAgentsLoaded = false;
let consoleHasContent = false;
let gsModalMode = 'config';

function gsT(key, vars) {
  return typeof t === 'function' ? t(key, vars) : key;
}

// ==========================================
// CONSOLA: HISTORIAL (↑/↓) Y AUTOCOMPLETADO (Tab)
// ==========================================

const GS_HISTORY_KEY = 'twp_gs_cmd_history_v1';
const GS_HISTORY_MAX = 150;

const GS_COMMON_COMMANDS = [
  'advancement', 'attribute', 'ban', 'ban-ip', 'banlist', 'bossbar', 'clear', 'clone',
  'data', 'datapack', 'deop', 'difficulty', 'effect', 'enchant', 'execute', 'fill',
  'function', 'gamemode', 'gamerule', 'give', 'help', 'kick', 'kill', 'list', 'locate',
  'loot', 'me', 'msg', 'op', 'pardon', 'particle', 'perf', 'place', 'playsound', 'plugins',
  'publish', 'reload', 'restart', 'save-all', 'save-off', 'save-on', 'say', 'schedule',
  'scoreboard', 'seed', 'setblock', 'setidletimeout', 'setworldspawn', 'spawnpoint',
  'spectate', 'spreadplayers', 'stop', 'stopsound', 'summon', 'tag', 'team', 'teleport',
  'tell', 'tellraw', 'tick', 'time', 'title', 'tp', 'tps', 'trigger', 'version', 'weather',
  'whitelist', 'worldborder', 'xp'
];

const GS_COMMON_ARGS = [
  'true', 'false', 'day', 'night', 'clear', 'rain', 'thunder', 'survival', 'creative',
  'adventure', 'spectator', '@a', '@p', '@s', '@r', 'keep', 'replace', 'destroy', 'add',
  'remove', 'list', 'on', 'off', 'reload', 'reset'
];

let gsHistoryIndex = -1;
let gsHistoryDraft = '';
let gsCompletion = null;
let gsConsoleListenersBound = false;

function gsHistoryStore() {
  try {
    const raw = JSON.parse(localStorage.getItem(GS_HISTORY_KEY) || '{}');
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  } catch (err) {
    return {};
  }
}

function gsHistoryFor(serverId) {
  const all = gsHistoryStore();
  const list = all[serverId || ''];
  return Array.isArray(list) ? list.filter(item => typeof item === 'string' && item.trim()) : [];
}

function gsHistoryPush(serverId, command) {
  gsResetConsoleNav();
  if (!serverId || !command) return;
  const all = gsHistoryStore();
  const list = gsHistoryFor(serverId);
  if (list[list.length - 1] !== command) list.push(command);
  while (list.length > GS_HISTORY_MAX) list.shift();
  all[serverId] = list;
  try {
    localStorage.setItem(GS_HISTORY_KEY, JSON.stringify(all));
  } catch (err) { /* sin espacio o localStorage bloqueado */ }
}

function gsResetConsoleNav() {
  gsHistoryIndex = -1;
  gsHistoryDraft = '';
  gsCompletion = null;
}

function gsTokenStart(value, pos) {
  const before = value.slice(0, pos);
  const m = before.match(/\S*$/);
  return before.length - (m ? m[0].length : 0);
}

function gsTokenEnd(value, pos) {
  const after = value.slice(pos);
  const m = after.match(/^\S*/);
  return pos + (m ? m[0].length : 0);
}

function gsCompletionCandidates(serverId, value, start, prefix) {
  const isCommand = value.slice(0, start).trim() === '';
  const lowerPrefix = prefix.toLowerCase();
  const withSlash = isCommand && prefix.startsWith('/');
  const seen = new Set();
  const out = [];
  const add = (word) => {
    if (!word) return;
    let candidate = String(word);
    if (withSlash && !candidate.startsWith('/')) candidate = '/' + candidate;
    if (!candidate.toLowerCase().startsWith(lowerPrefix)) return;
    if (candidate.toLowerCase() === lowerPrefix) return;
    if (seen.has(candidate)) return;
    seen.add(candidate);
    out.push(candidate);
  };
  const history = gsHistoryFor(serverId);
  if (isCommand) {
    GS_COMMON_COMMANDS.forEach(add);
    for (let i = history.length - 1; i >= 0; i--) {
      const first = String(history[i]).trim().split(/\s+/)[0];
      if (first) add(first);
    }
  } else {
    for (let i = history.length - 1; i >= 0; i--) {
      const words = String(history[i]).trim().split(/\s+/);
      for (let j = 1; j < words.length; j++) add(words[j]);
    }
    GS_COMMON_ARGS.forEach(add);
  }
  return out;
}

function gsApplyCompletion(input) {
  const value = input.value;
  const pos = typeof input.selectionStart === 'number' ? input.selectionStart : value.length;
  const start = gsTokenStart(value, pos);
  const end = gsTokenEnd(value, pos);
  const prefix = value.slice(start, end);
  const canCycle = gsCompletion
    && gsCompletion.serverId === selectedConsoleServerId
    && gsCompletion.start === start
    && gsCompletion.value === value
    && gsCompletion.candidates.length > 0;
  if (canCycle) {
    gsCompletion.index = (gsCompletion.index + 1) % gsCompletion.candidates.length;
  } else {
    if (!prefix) return false;
    const candidates = gsCompletionCandidates(selectedConsoleServerId, value, start, prefix);
    if (!candidates.length) return false;
    gsCompletion = { serverId: selectedConsoleServerId, start, candidates, index: 0, value: '' };
  }
  const word = gsCompletion.candidates[gsCompletion.index];
  const nextValue = value.slice(0, start) + word + value.slice(end);
  input.value = nextValue;
  const caret = start + word.length;
  try { input.setSelectionRange(caret, caret); } catch (err) {}
  gsCompletion.value = nextValue;
  return true;
}

function gsHandleConsoleKeydown(e) {
  const input = e.target;
  if (!input || input.id !== 'game-console-input') return;
  if (e.isComposing) return;
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const list = gsHistoryFor(selectedConsoleServerId);
    if (!list.length) return;
    e.preventDefault();
    gsCompletion = null;
    if (e.key === 'ArrowUp') {
      if (gsHistoryIndex === -1) {
        gsHistoryDraft = input.value;
        gsHistoryIndex = list.length - 1;
      } else if (gsHistoryIndex > 0) {
        gsHistoryIndex--;
      }
    } else if (gsHistoryIndex === -1) {
      return;
    } else if (gsHistoryIndex < list.length - 1) {
      gsHistoryIndex++;
    } else {
      gsHistoryIndex = -1;
      input.value = gsHistoryDraft;
      try { input.setSelectionRange(input.value.length, input.value.length); } catch (err) {}
      return;
    }
    input.value = list[gsHistoryIndex];
    try { input.setSelectionRange(input.value.length, input.value.length); } catch (err) {}
  } else if (e.key === 'Tab') {
    e.preventDefault();
    gsApplyCompletion(input);
  } else if (e.key === 'Escape') {
    gsResetConsoleNav();
  }
}

function gsBindConsoleInput() {
  const input = document.getElementById('game-console-input');
  if (!input || gsConsoleListenersBound) return;
  gsConsoleListenersBound = true;
  input.addEventListener('keydown', gsHandleConsoleKeydown);
  input.addEventListener('input', gsResetConsoleNav);
}

document.addEventListener('DOMContentLoaded', () => {
  if (consolePollInterval) clearInterval(consolePollInterval);
  gsBindConsoleInput();
});

if (document.readyState !== 'loading') gsBindConsoleInput();

window.showGameServersView = function() {
  const viewDashboard = document.getElementById('view-dashboard');
  const viewServer = document.getElementById('view-server');
  const currentServerTitle = document.getElementById('current-server-title');
  const serverStatusBadge = document.getElementById('server-status-badge');
  const btnServerConfig = document.getElementById('btn-server-config');
  const btnDeleteServer = document.getElementById('btn-delete-server');
  const btnQB = document.getElementById('btn-quick-buttons');

  if (viewDashboard) viewDashboard.classList.add('hidden');
  if (viewServer) viewServer.classList.add('hidden');
  
  if (currentServerTitle) currentServerTitle.innerText = gsT('gs.title');
  if (serverStatusBadge) serverStatusBadge.classList.add('hidden');
  if (btnServerConfig) btnServerConfig.classList.add('hidden');
  if (btnDeleteServer) btnDeleteServer.classList.add('hidden');
  if (btnQB) btnQB.classList.add('hidden');

  const secGS = document.getElementById('view-game-servers');
  if (secGS) secGS.classList.remove('hidden');

  if (typeof window.closeSidebar === 'function') window.closeSidebar();

  loadGameServersData();
  
  if (!consolePollInterval) {
    consolePollInterval = setInterval(refreshActiveConsoleLog, 2500);
  }
};

window.hideGameServersView = function() {
  const secGS = document.getElementById('view-game-servers');
  if (secGS) secGS.classList.add('hidden');
  if (consolePollInterval) {
    clearInterval(consolePollInterval);
    consolePollInterval = null;
  }
};

window.refreshGameServersLanguage = function() {
  const input = document.getElementById('game-console-input');
  if (input) {
    input.setAttribute('placeholder', gsT('gs.commandPlaceholder'));
    input.setAttribute('title', gsT('gs.commandHint'));
  }

  const results = document.getElementById('discover-results');
  if (results && results.children.length === 0) {
    results.textContent = gsT('gs.detectHint');
  }

  const wrapper = document.getElementById('game-console-terminal-wrapper');
  if (wrapper && !consoleHasContent) {
    wrapper.textContent = gsT('gs.selectServer');
  }

  const modalTitle = document.getElementById('gs-modal-title');
  if (modalTitle) {
    modalTitle.textContent = gsT(gsModalMode === 'add' ? 'gs.addModalTitle' : 'gs.settingsModalTitle');
  }

  if (activeGameServers.length > 0) {
    renderMinimalistTabs(activeGameServers);
    updateConsoleHeaderControls();
  }
};

async function loadGameServersData() {
  try {
    if (Object.keys(agentsById).length === 0) {
      try {
        const ares = await fetch('/api/servers', {
          headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` }
        });
        if (ares.ok) {
          const agents = await ares.json();
          agents.forEach(a => { agentsById[a.id] = a.name; });
        }
      } catch (e) { /* ignora */ }
    }

    const res = await fetch('/api/game-servers/status', {
      headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` }
    });
    if (!res.ok) return;
    const servers = await res.json();
    activeGameServers = servers;
    
    if (!selectedConsoleServerId && servers.length > 0) {
      selectedConsoleServerId = servers[0].id;
    }
    
    renderMinimalistTabs(servers);
    updateConsoleHeaderControls();
  } catch (err) {
    console.error('Error loading game servers:', err);
  }
}

function renderMinimalistTabs(servers) {
  const container = document.getElementById('game-console-tabs');
  if (!container) return;
  container.innerHTML = '';

  servers.forEach(s => {
    const btn = document.createElement('button');
    const isActive = s.id === selectedConsoleServerId;
    const isOnline = s.online;
    
    const dotColor = isOnline ? 'var(--accent-emerald)' : 'var(--accent-rose)';
    const dotShadow = isOnline ? `0 0 8px ${dotColor}` : 'none';
    
    let serverIcon = '<i class="fa-solid fa-server"></i>';
    if (s.id.includes('bungee') || s.id.includes('proxy')) serverIcon = '<i class="fa-solid fa-network-wired"></i>';
    else if (s.id.includes('lobby')) serverIcon = '<i class="fa-solid fa-archway"></i>';
    else if (s.id.includes('survival')) serverIcon = '<i class="fa-solid fa-cubes"></i>';
    else if (s.id.includes('valheim')) serverIcon = '<i class="fa-solid fa-shield-halved"></i>';

    btn.style.cssText = `
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 8px 16px; 
      border-radius: 8px; 
      font-size: 13px; 
      font-weight: 700; 
      cursor: pointer; 
      border: 1px solid ${isActive ? 'rgba(59, 130, 246, 0.5)' : 'transparent'}; 
      background: ${isActive ? 'rgba(59, 130, 246, 0.1)' : 'transparent'}; 
      color: ${isActive ? 'var(--text-main)' : 'var(--text-muted)'}; 
      transition: all 0.2s; 
      white-space: nowrap;
    `;
    
    btn.innerHTML = `
      ${serverIcon}
      <span>${s.name}</span>
      ${s.agentId ? `<span style="font-size: 9px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.04em; padding: 2px 5px; border-radius: 4px; background: rgba(56, 189, 248, 0.12); color: var(--accent-sky);">${(agentsById[s.agentId] || s.agentId)}</span>` : ''}
      <span style="width: 6px; height: 6px; border-radius: 50%; background: ${dotColor}; box-shadow: ${dotShadow}; margin-left: 4px;"></span>
    `;
    
    btn.onclick = () => selectGameServerConsole(s.id);
    container.appendChild(btn);

    // Botón configurar ajustes del servidor
    const btnEdit = document.createElement('button');
    btnEdit.innerHTML = '<i class="fa-solid fa-gear" style="font-size: 11px;"></i>';
    btnEdit.title = gsT('gs.configure');
    btnEdit.style.cssText = `
      margin-left: 6px;
      padding: 4px 8px;
      border-radius: 6px;
      border: none;
      background: rgba(56, 189, 248, 0.12);
      color: var(--accent-sky);
      cursor: pointer;
      font-size: 11px;
      display: flex;
      align-items: center;
      gap: 4px;
    `;
    btnEdit.onclick = (e) => {
      e.stopPropagation();
      openGameServerModal(s.id);
    };
    container.appendChild(btnEdit);

    // Botón eliminar (solo admin en el backend)
    const btnDel = document.createElement('button');
    btnDel.innerHTML = '<i class="fa-solid fa-trash-can" style="font-size: 11px;"></i>';
    btnDel.title = gsT('gs.deleteTitle');
    btnDel.style.cssText = `
      margin-left: 6px;
      padding: 4px 8px;
      border-radius: 6px;
      border: none;
      background: rgba(239, 68, 68, 0.15);
      color: var(--accent-rose);
      cursor: pointer;
      font-size: 11px;
      display: flex;
      align-items: center;
      gap: 4px;
    `;
    btnDel.onclick = (e) => {
      e.stopPropagation();
      deleteGameServer(s.id, s.name);
    };
    container.appendChild(btnDel);
  });
}

window.deleteGameServer = async function(serverId, name) {
  if (!confirm(gsT('gs.deleteConfirm', { name }))) return;
  try {
    const res = await fetch(`/api/game-servers/${serverId}`, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` }
    });
    if (res.ok) {
      if (selectedConsoleServerId === serverId) selectedConsoleServerId = null;
      loadGameServersData();
    } else {
      const data = await res.json();
      alert('Error: ' + (data.error || gsT('gs.deleteError')));
    }
  } catch (err) {
    alert(gsT('gs.deleteFailed') + err.message);
  }
};

function updateConsoleHeaderControls() {
  const controlsContainer = document.getElementById('console-header-controls');
  if (!controlsContainer) return;
  
  const s = activeGameServers.find(item => item.id === selectedConsoleServerId);
  if (!s) {
    controlsContainer.innerHTML = '';
    return;
  }

  const isOnline = s.online;
  const badgeHtml = isOnline 
    ? `<span style="background: rgba(34, 197, 94, 0.15); color: var(--accent-emerald); border: 1px solid rgba(34, 197, 94, 0.3); padding: 4px 10px; border-radius: 6px; font-size: 11px; font-weight: 800; display: inline-flex; align-items: center; gap: 6px;">${gsT('gs.online')}</span>`
    : `<span style="background: rgba(239, 68, 68, 0.15); color: var(--accent-rose); border: 1px solid rgba(239, 68, 68, 0.3); padding: 4px 10px; border-radius: 6px; font-size: 11px; font-weight: 800; display: inline-flex; align-items: center; gap: 6px;">${gsT('gs.offline')}</span>`;

  controlsContainer.innerHTML = `
    <div style="display: flex; align-items: center; gap: 16px;">
      ${badgeHtml}
      <span style="font-family: monospace; font-size: 12px; color: var(--accent-sky); font-weight: 700;" title="${gsT('gs.memoryTitle')}"><i class="fa-solid fa-memory" style="margin-right:4px;"></i>${s.memory}</span>
      <div style="display: flex; gap: 6px; border-left: 1px solid var(--border-color); padding-left: 16px;">
        <button onclick="triggerGameServerAction('${s.id}', 'start')" class="btn-primary" style="background: ${isOnline ? 'var(--btn-disabled-bg)' : 'var(--accent-emerald)'}; color: ${isOnline ? 'var(--btn-disabled-text)' : '#fff'}; border: none; padding: 6px 12px; border-radius: 6px; font-size: 12px; font-weight: 700; cursor: ${isOnline ? 'not-allowed' : 'pointer'};" ${isOnline ? 'disabled' : ''}><i class="fa-solid fa-play"></i> ${gsT('gs.start')}</button>
        <button onclick="triggerGameServerAction('${s.id}', 'stop')" class="btn-primary" style="background: ${!isOnline ? 'var(--btn-disabled-bg)' : 'var(--accent-rose)'}; color: ${!isOnline ? 'var(--btn-disabled-text)' : '#fff'}; border: none; padding: 6px 12px; border-radius: 6px; font-size: 12px; font-weight: 700; cursor: ${!isOnline ? 'not-allowed' : 'pointer'};" ${!isOnline ? 'disabled' : ''}><i class="fa-solid fa-stop"></i> ${gsT('gs.stop')}</button>
        <button onclick="triggerGameServerAction('${s.id}', 'restart')" class="btn-secondary" style="background: var(--bg-tertiary); color: ${!isOnline ? 'var(--btn-disabled-text)' : 'var(--text-main)'}; border: 1px solid var(--border-color); padding: 6px 12px; border-radius: 6px; font-size: 12px; font-weight: 700; cursor: ${!isOnline ? 'not-allowed' : 'pointer'};" ${!isOnline ? 'disabled' : ''}><i class="fa-solid fa-rotate"></i> ${gsT('gs.restart')}</button>
      </div>
    </div>
  `;
}

window.selectGameServerConsole = function(serverId) {
  selectedConsoleServerId = serverId;
  gsResetConsoleNav();
  renderMinimalistTabs(activeGameServers);
  updateConsoleHeaderControls();
  refreshActiveConsoleLog();
};

async function refreshActiveConsoleLog() {
  if (!selectedConsoleServerId) return;
  const wrapper = document.getElementById('game-console-terminal-wrapper');
  if (!wrapper) return;

  try {
    const res = await fetch(`/api/game-servers/${selectedConsoleServerId}/console`, {
      headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` }
    });
    if (!res.ok) return;
    const data = await res.json();
    if (data.console) {
      const isScrolledToBottom = wrapper.scrollHeight - wrapper.clientHeight <= wrapper.scrollTop + 50;
      wrapper.innerText = data.console;
      consoleHasContent = true;
      if (isScrolledToBottom) {
        wrapper.scrollTop = wrapper.scrollHeight;
      }
    }
  } catch (err) {
    console.error('Error fetching console:', err);
  }
}

window.sendGameConsoleCommand = async function(e) {
  e.preventDefault();
  const input = document.getElementById('game-console-input');
  if (!input || !input.value.trim() || !selectedConsoleServerId) return;
  
  const command = input.value.trim();
  const historyServerId = selectedConsoleServerId;
  input.value = '';
  gsHistoryPush(historyServerId, command);
  gsResetConsoleNav();

  try {
    await fetch(`/api/game-servers/${selectedConsoleServerId}/action`, {
      method: 'POST',
      headers: { 
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${localStorage.getItem('token')}`
      },
      body: JSON.stringify({ action: 'command', command })
    });
    setTimeout(refreshActiveConsoleLog, 300);
  } catch (err) {
    alert(gsT('gs.commandError') + err.message);
  }
};

window.triggerGameServerAction = async function(serverId, action) {
  const s = activeGameServers.find(item => item.id === serverId);
  const name = s ? s.name : serverId;
  
  if (action === 'stop' && !confirm(gsT('gs.stopConfirm', { name }))) {
    return;
  }

  try {
    const res = await fetch(`/api/game-servers/${serverId}/action`, {
      method: 'POST',
      headers: { 
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${localStorage.getItem('token')}`
      },
      body: JSON.stringify({ action })
    });
    const data = await res.json();
    if (data.success) {
      setTimeout(loadGameServersData, 1000);
    } else {
      alert('Error: ' + data.error);
    }
  } catch (err) {
    alert(gsT('gs.actionError') + err.message);
  }
};

let gsSettingsSeq = 0;

function gsSetVal(id, val) {
  const el = document.getElementById(id);
  if (el) el.value = val == null ? '' : String(val);
}

function gsShowSettingsError(msg) {
  const el = document.getElementById('edit-mc-error');
  if (!el) return;
  el.textContent = msg || '';
  el.style.display = msg ? '' : 'none';
}

function gsToggleWhitelistField() {
  const sel = document.getElementById('edit-mc-whitelist');
  const field = document.getElementById('edit-mc-whitelist-field');
  if (!sel || !field) return;
  field.style.display = sel.value === 'true' ? '' : 'none';
}

function gsSplitNames(raw) {
  return String(raw == null ? '' : raw).split(/[\s,;]+/).map(s => s.trim()).filter(Boolean);
}

function onGameServerSelectChange(serverId) {
  fillGameServerModal(serverId || '');
}

function fillGameServerModal(serverId) {
  const sel = document.getElementById('edit-server-select');
  if (sel && sel.value !== (serverId || '')) sel.value = serverId || '';
  const existing = activeGameServers.find(s => s.id === serverId);
  const section = document.getElementById('gs-settings-section');
  const loading = document.getElementById('gs-settings-loading');
  const form = document.getElementById('gs-settings-form');
  const unavail = document.getElementById('gs-settings-unavailable');
  gsShowSettingsError('');
  gsSettingsSeq++;
  const seq = gsSettingsSeq;
  if (unavail) { unavail.style.display = 'none'; unavail.textContent = ''; }
  if (existing) {
    const arEn = document.getElementById('edit-mc-autorestart-enabled');
    const arTm = document.getElementById('edit-mc-autorestart-time');
    if (arEn) arEn.checked = !!(existing.autoRestart && existing.autoRestart.enabled);
    if (arTm) arTm.value = (existing.autoRestart && existing.autoRestart.time) || '05:00';
  }

  if (!existing) {
    gsSetVal('edit-server-id', '');
    gsSetVal('edit-server-name', '');
    gsSetVal('edit-server-tmux', '');
    gsSetVal('edit-server-dir', '');
    gsSetVal('edit-server-start', './start.sh');
    gsSetVal('edit-server-stop', 'stop');
    gsSetVal('edit-server-agent', '');
    const arEn = document.getElementById('edit-mc-autorestart-enabled');
    const arTm = document.getElementById('edit-mc-autorestart-time');
    if (arEn) arEn.checked = false;
    if (arTm) arTm.value = '05:00';
    if (section) section.style.display = 'none';
    if (loading) loading.style.display = 'none';
    if (form) form.style.display = 'none';
    return;
  }

  gsSetVal('edit-server-id', existing.id);
  gsSetVal('edit-server-name', existing.name);
  gsSetVal('edit-server-tmux', existing.tmuxSession);
  gsSetVal('edit-server-dir', existing.directory || '');
  gsSetVal('edit-server-start', existing.startCommand || './start.sh');
  gsSetVal('edit-server-stop', existing.stopCommand || '');
  gsSetVal('edit-server-agent', existing.agentId || '');

  // Precarga desde el entry; luego se refresca con los archivos reales
  gsSetVal('edit-mc-motd', existing.motd || existing.name || '');
  gsSetVal('edit-mc-online', existing.onlineMode === false ? 'false' : 'true');
  gsSetVal('edit-mc-whitelist', existing.whitelist ? 'true' : 'false');
  gsSetVal('edit-mc-whitelist-players', Array.isArray(existing.whitelistPlayers) ? existing.whitelistPlayers.join(', ') : (existing.whitelistPlayers || ''));
  gsSetVal('edit-mc-ops', Array.isArray(existing.ops) ? existing.ops.join(', ') : (existing.ops || ''));
  gsSetVal('edit-mc-perf', existing.optimized === false ? 'default' : 'optimized');
  gsToggleWhitelistField();

  if (section) section.style.display = '';
  if (loading) loading.style.display = '';
  if (form) form.style.display = 'none';

  fetch(`/api/game-servers/${encodeURIComponent(existing.id)}/settings`, {
    headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` }
  }).then(async res => {
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.success === false) throw new Error(data.error || ('HTTP ' + res.status));
    return data;
  }).then(data => {
    if (seq !== gsSettingsSeq) return;
    if (!data.available || !data.settings) {
      if (section) section.style.display = 'none';
      return;
    }
    const st = data.settings;
    gsSetVal('edit-mc-motd', st.motd || existing.name || '');
    gsSetVal('edit-mc-online', st.onlineMode === false ? 'false' : 'true');
    gsSetVal('edit-mc-whitelist', st.whitelist ? 'true' : 'false');
    gsSetVal('edit-mc-whitelist-players', st.whitelistPlayers || '');
    gsSetVal('edit-mc-ops', st.ops || '');
    gsSetVal('edit-mc-perf', st.optimize ? 'optimized' : 'default');
    gsToggleWhitelistField();
    if (loading) loading.style.display = 'none';
    if (form) form.style.display = '';
  }).catch(err => {
    if (seq !== gsSettingsSeq) return;
    if (loading) loading.style.display = 'none';
    if (form) form.style.display = 'none';
    if (section) section.style.display = '';
    if (unavail) {
      unavail.style.display = '';
      unavail.textContent = gsT('gs.settingsLoadError') + (err.message || '');
    }
  });
}

function gsApplyModalMode(mode) {
  gsModalMode = mode === 'add' ? 'add' : 'config';
  const isAdd = gsModalMode === 'add';
  const title = document.getElementById('gs-modal-title');
  if (title) title.textContent = gsT(isAdd ? 'gs.addModalTitle' : 'gs.settingsModalTitle');
  const selectorField = document.getElementById('gs-selector-field');
  if (selectorField) selectorField.style.display = isAdd ? 'none' : '';
  const detectBox = document.getElementById('gs-detect-box');
  if (detectBox) detectBox.style.display = isAdd ? '' : 'none';
  const details = document.getElementById('gs-base-details');
  if (details) details.open = isAdd;
}

function openGameServerModalWithMode(mode, serverId = null) {
  const modal = document.getElementById('modal-game-server');
  if (!modal) return;
  modal.style.display = 'flex';
  modal.classList.remove('hidden');
  gsApplyModalMode(mode);

  const results = document.getElementById('discover-results');
  if (results) {
    results.style.color = 'var(--text-muted)';
    results.textContent = gsT('gs.detectHint');
  }
  loadDiscoverAgents();

  const sel = document.getElementById('edit-server-select');
  if (sel) {
    sel.innerHTML = '';
    const optNew = document.createElement('option');
    optNew.value = '';
    optNew.textContent = gsT('gs.newService');
    sel.appendChild(optNew);
    activeGameServers.forEach(s => {
      const o = document.createElement('option');
      o.value = s.id;
      o.textContent = (s.name || s.id) + (s.agentId ? ' · ' + (agentsById[s.agentId] || s.agentId) : '');
      sel.appendChild(o);
    });
  }

  if (gsModalMode === 'add') {
    fillGameServerModal('');
    return;
  }

  let target = '';
  if (serverId && activeGameServers.some(s => s.id === serverId)) {
    target = serverId;
  } else if (selectedConsoleServerId && activeGameServers.some(s => s.id === selectedConsoleServerId)) {
    target = selectedConsoleServerId;
  } else if (activeGameServers.length > 0) {
    target = activeGameServers[0].id;
  }
  fillGameServerModal(target);
}

window.openGameServerModal = function(serverId = null) {
  openGameServerModalWithMode('config', serverId);
};

window.openGameServerAddModal = function() {
  openGameServerModalWithMode('add', null);
};

window.closeGameServerModal = function() {
  const modal = document.getElementById('modal-game-server');
  if (modal) {
    modal.style.display = 'none';
    modal.classList.add('hidden');
  }
};

window.saveGameServerConfig = async function(e) {
  e.preventDefault();
  const id = document.getElementById('edit-server-id').value || ('server_' + Date.now());
  const name = document.getElementById('edit-server-name').value.trim();
  const tmuxSession = document.getElementById('edit-server-tmux').value.trim();
  const directory = document.getElementById('edit-server-dir').value.trim();
  const startCommand = document.getElementById('edit-server-start').value.trim();
  const stopCommand = document.getElementById('edit-server-stop').value.trim();
  const agentField = document.getElementById('edit-server-agent');
  const agentId = agentField ? agentField.value : '';

  const existing = activeGameServers.find(s => s.id === id);
  const section = document.getElementById('gs-settings-section');
  const form = document.getElementById('gs-settings-form');
  const settingsVisible = !!(section && section.style.display !== 'none' && form && form.style.display !== 'none' && existing);
  const arEn = document.getElementById('edit-mc-autorestart-enabled');
  const arTm = document.getElementById('edit-mc-autorestart-time');
  let savedSettings = null;
  let savedAutoRestart = null;

  if (existing && arEn && arTm) {
    const arTime = arTm.value || '05:00';
    if (!/^\d{2}:\d{2}$/.test(arTime)) {
      gsShowSettingsError('Formato de hora inválido (HH:MM)');
      return;
    }
    savedAutoRestart = { enabled: !!arEn.checked, time: arTime };
  }

  if (settingsVisible) {
    gsShowSettingsError('');
    const perf = (document.getElementById('edit-mc-perf') || {}).value || 'optimized';
    const whitelist = (document.getElementById('edit-mc-whitelist') || {}).value === 'true';
    const wlPlayersRaw = ((document.getElementById('edit-mc-whitelist-players') || {}).value || '').trim();
    if (whitelist && gsSplitNames(wlPlayersRaw).length === 0) {
      gsShowSettingsError(gsT('gs.invalidWhitelist'));
      return;
    }
    const payload = {
      motd: ((document.getElementById('edit-mc-motd') || {}).value || '').trim(),
      onlineMode: ((document.getElementById('edit-mc-online') || {}).value || 'true') !== 'false',
      whitelist,
      whitelistPlayers: wlPlayersRaw,
      ops: ((document.getElementById('edit-mc-ops') || {}).value || '').trim(),
      optimize: perf === 'optimized',
      perf
    };
    try {
      const r = await fetch(`/api/game-servers/${encodeURIComponent(id)}/settings`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        },
        body: JSON.stringify(payload)
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok || data.success === false) throw new Error(data.error || ('HTTP ' + r.status));
      savedSettings = data.settings || null;
    } catch (err) {
      gsShowSettingsError(err.message || gsT('gs.saveFailed'));
      return;
    }
  }

  const servers = activeGameServers.map(toConfigEntry);
  const idx = servers.findIndex(s => s.id === id);
  const newObj = { id, name, tmuxSession, directory, startCommand, stopCommand, restartCommand: stopCommand, agentId };

  if (idx >= 0) {
    servers[idx] = { ...servers[idx], ...newObj };
    if (savedAutoRestart) {
      servers[idx].autoRestart = savedAutoRestart;
    }
    if (savedSettings) {
      servers[idx].type = savedSettings.type || servers[idx].type;
      servers[idx].motd = savedSettings.motd;
      servers[idx].onlineMode = savedSettings.onlineMode;
      servers[idx].whitelist = savedSettings.whitelist;
      servers[idx].whitelistPlayers = gsSplitNames(savedSettings.whitelistPlayers);
      servers[idx].ops = gsSplitNames(savedSettings.ops);
      servers[idx].optimized = savedSettings.optimize;
    }
  } else {
    servers.push(newObj);
  }

  try {
    const res = await fetch('/api/game-servers', {
      method: 'POST',
      headers: { 
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${localStorage.getItem('token')}`
      },
      body: JSON.stringify({ servers })
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || ('HTTP ' + res.status));
    }
    if (existing && savedAutoRestart) {
      existing.autoRestart = savedAutoRestart;
    }
    if (existing && savedAutoRestart) {
      const arRes = await fetch(`/api/game-servers/${encodeURIComponent(id)}/auto-restart`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        },
        body: JSON.stringify(savedAutoRestart)
      });
      if (!arRes.ok) {
        const arData = await arRes.json().catch(() => ({}));
        throw new Error(arData.error || ('HTTP ' + arRes.status));
      }
    }
    closeGameServerModal();
    if (savedSettings && existing && existing.online) {
      alert(gsT('gs.settingsSavedRestart'));
    }
    loadGameServersData();
  } catch (err) {
    if (savedSettings) {
      alert(gsT('gs.settingsSavedBaseError') + (err.message || ''));
      closeGameServerModal();
      loadGameServersData();
    } else {
      alert(gsT('gs.saveError') + (err.message || ''));
    }
  }
};

// ---------- Detección de servicios activos ----------

function toConfigEntry(s) {
  const out = {};
  Object.keys(s || {}).forEach(k => {
    if (k === 'online' || k === 'memory' || k === 'agentOffline') return;
    out[k] = s[k];
  });
  return {
    ...out,
    id: s.id,
    name: s.name,
    tmuxSession: s.tmuxSession,
    directory: s.directory || '',
    startCommand: s.startCommand || './start.sh',
    stopCommand: s.stopCommand || '',
    restartCommand: s.restartCommand || s.stopCommand || '',
    agentId: s.agentId || ''
  };
}

function escHtml(v) {
  if (typeof escapeHtmlText === 'function') return escapeHtmlText(v);
  return String(v == null ? '' : v).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[c]);
}

function slugify(name) {
  return String(name).toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || ('server_' + Date.now());
}

async function loadDiscoverAgents() {
  const sel = document.getElementById('discover-agent');
  if (!sel || discoverAgentsLoaded) return;
  try {
    const res = await fetch('/api/servers', {
      headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` }
    });
    if (!res.ok) return;
    const agents = await res.json();
    sel.innerHTML = '';
    agents.forEach(a => {
      agentsById[a.id] = a.name;
      const opt = document.createElement('option');
      opt.value = a.id;
      opt.textContent = a.name + (a.online ? '' : ' (' + gsT('gs.offline').toLowerCase() + ')');
      sel.appendChild(opt);
    });
    discoverAgentsLoaded = true;
  } catch (e) {
    console.error('Error cargando agentes:', e);
  }
}

window.discoverServices = async function() {
  const sel = document.getElementById('discover-agent');
  const box = document.getElementById('discover-results');
  if (!sel || !box) return;

  const agentId = sel.value;
  if (!agentId) {
    box.textContent = gsT('gs.noAgents');
    return;
  }

  box.style.color = 'var(--text-muted)';
  box.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> ${gsT('gs.searching')}`;

  try {
    const res = await fetch('/api/game-servers/discover/' + encodeURIComponent(agentId), {
      headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` }
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || gsT('gs.searchError'));
    renderDiscoveredSessions(data.sessions || [], agentId);
  } catch (err) {
    box.style.color = 'var(--accent-rose)';
    box.textContent = 'Error: ' + err.message;
  }
};

function renderDiscoveredSessions(sessions, agentId) {
  const box = document.getElementById('discover-results');
  if (!box) return;

  if (sessions.length === 0) {
    box.style.color = 'var(--accent-amber)';
    box.textContent = gsT('gs.noSessions');
    return;
  }

  box.style.color = 'var(--text-muted)';
  box.innerHTML = '';
  const list = document.createElement('div');
  list.style.cssText = 'display: flex; flex-direction: column; gap: 6px; max-height: 210px; overflow-y: auto;';

  sessions.forEach(s => {
    const row = document.createElement('div');
    row.style.cssText = 'display: flex; align-items: center; gap: 10px; padding: 8px 10px; border: 1px solid var(--border-color); border-radius: 8px; background: var(--bg-input);';

    const info = document.createElement('div');
    info.style.cssText = 'flex: 1; min-width: 0;';
    info.innerHTML = `
      <div style="font-family: monospace; color: var(--text-main); font-weight: 700; font-size: 13px;">${escHtml(s.name)}</div>
      <div style="color: var(--text-muted); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">
        ${escHtml(s.command || '?')} &middot; ${escHtml(s.path || '')}
      </div>`;
    row.appendChild(info);

    if (s.alreadyAdded) {
      const tag = document.createElement('span');
      tag.style.cssText = 'font-size: 10px; font-weight: 800; color: var(--accent-emerald); white-space: nowrap;';
      tag.textContent = gsT('gs.alreadyAdded');
      row.appendChild(tag);
    } else {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn-primary';
      btn.style.cssText = 'padding: 6px 10px; font-size: 11px; white-space: nowrap;';
      btn.innerHTML = `<i class="fa-solid fa-plus"></i> ${gsT('gs.add')}`;
      btn.onclick = () => addDiscoveredServer(s, agentId, btn);
      row.appendChild(btn);
    }

    list.appendChild(row);
  });

  box.appendChild(list);
}

async function addDiscoveredServer(session, agentId, btn) {
  if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>'; }

  const servers = activeGameServers.map(toConfigEntry);
  const id = slugify(session.name);
  if (servers.some(s => s.id === id && (s.agentId || '') === (agentId || ''))) {
    if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-check"></i>'; }
    return;
  }

  servers.push({
    id,
    name: session.name,
    tmuxSession: session.name,
    directory: session.path || '',
    startCommand: './start.sh',
    stopCommand: 'stop',
    restartCommand: 'stop',
    agentId: agentId
  });

  try {
    const res = await fetch('/api/game-servers', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${localStorage.getItem('token')}`
      },
      body: JSON.stringify({ servers })
    });
    if (!res.ok) throw new Error(gsT('gs.saveFailed'));
    await loadGameServersData();
    await window.discoverServices();
  } catch (err) {
    alert(gsT('gs.addError') + err.message);
    if (btn) { btn.disabled = false; btn.innerHTML = `<i class="fa-solid fa-plus"></i> ${gsT('gs.add')}`; }
  }
}

// Aplicar idioma actual a los textos dinamicos al cargar el modulo
if (typeof window.refreshGameServersLanguage === 'function') {
  window.refreshGameServersLanguage();
}
