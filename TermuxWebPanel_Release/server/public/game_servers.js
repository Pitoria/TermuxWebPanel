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

function gsT(key, vars) {
  return typeof t === 'function' ? t(key, vars) : key;
}

document.addEventListener('DOMContentLoaded', () => {
  if (consolePollInterval) clearInterval(consolePollInterval);
});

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
  if (input) input.setAttribute('placeholder', gsT('gs.commandPlaceholder'));

  const results = document.getElementById('discover-results');
  if (results && results.children.length === 0) {
    results.textContent = gsT('gs.detectHint');
  }

  const wrapper = document.getElementById('game-console-terminal-wrapper');
  if (wrapper && !consoleHasContent) {
    wrapper.textContent = gsT('gs.selectServer');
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
  input.value = '';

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

window.openGameServerModal = function(serverId = null) {
  const modal = document.getElementById('modal-game-server');
  if (!modal) return;
  modal.style.display = 'flex';
  modal.classList.remove('hidden');

  const results = document.getElementById('discover-results');
  if (results) {
    results.style.color = 'var(--text-muted)';
    results.textContent = gsT('gs.detectHint');
  }
  loadDiscoverAgents();

  if (serverId) {
    const s = activeGameServers.find(item => item.id === serverId);
    if (s) {
      document.getElementById('edit-server-id').value = s.id;
      document.getElementById('edit-server-name').value = s.name;
      document.getElementById('edit-server-tmux').value = s.tmuxSession;
      document.getElementById('edit-server-dir').value = s.directory;
      document.getElementById('edit-server-start').value = s.startCommand;
      document.getElementById('edit-server-stop').value = s.stopCommand;
      const agentField = document.getElementById('edit-server-agent');
      if (agentField) agentField.value = s.agentId || '';
      return;
    }
  }

  document.getElementById('edit-server-id').value = '';
  document.getElementById('edit-server-name').value = '';
  document.getElementById('edit-server-tmux').value = '';
  document.getElementById('edit-server-dir').value = '';
  document.getElementById('edit-server-start').value = './start.sh';
  document.getElementById('edit-server-stop').value = 'stop';
  const agentFieldNew = document.getElementById('edit-server-agent');
  if (agentFieldNew) agentFieldNew.value = '';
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

  const servers = activeGameServers.map(toConfigEntry);
  const idx = servers.findIndex(s => s.id === id);
  const newObj = { id, name, tmuxSession, directory, startCommand, stopCommand, restartCommand: stopCommand, agentId };

  if (idx >= 0) {
    servers[idx] = newObj;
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
    if (res.ok) {
      closeGameServerModal();
      loadGameServersData();
    }
  } catch (err) {
    alert(gsT('gs.saveError') + err.message);
  }
};

// ---------- Detección de servicios activos ----------

function toConfigEntry(s) {
  return {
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
