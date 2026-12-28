const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { exec } = require('child_process');
const util = require('util');
const execPromise = util.promisify(exec);

const SEP = '|';
const TMUX_FMT = [
  '#{session_name}',
  '#{session_windows}',
  '#{session_attached}',
  '#{pane_current_command}',
  '#{pane_current_path}',
  '#{session_created}'
].join(SEP);

function newReqId() {
  return 'tmux_' + crypto.randomBytes(6).toString('hex');
}

/**
 * Factory: necesita el puente con los agentes (getAgent + agentRequest)
 * para poder listar/controlar tmux en otros dispositivos.
 */
module.exports = function createGameServersApi({ getAgent, agentRequest, audit }) {
  const GAME_SERVERS_FILE = path.join(__dirname, 'game_servers.json');

  function logAudit(req, action, opts) {
    if (typeof audit !== 'function') return;
    try {
      audit(req, action, opts || {});
    } catch (e) { /* el audit nunca debe romper la operacion */ }
  }

  function requireAdmin(req, res, next) {
    if (!req.user || req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Acceso denegado: Se requiere rol de Administrador' });
    }
    next();
  }

  function getGameServersConfig() {
    if (fs.existsSync(GAME_SERVERS_FILE)) {
      try {
        const data = JSON.parse(fs.readFileSync(GAME_SERVERS_FILE, 'utf8'));
        return Array.isArray(data) ? data : (data.servers || []);
      } catch (e) {
        console.error('Error reading game_servers.json', e);
      }
    }
    return [];
  }

  function saveGameServersConfig(data) {
    fs.writeFileSync(GAME_SERVERS_FILE, JSON.stringify(data, null, 2), 'utf8');
  }

  function findServer(id) {
    return getGameServersConfig().find(s => s.id === id);
  }

  // ---------- Descubrimiento de sesiones tmux ----------

  function parseSessions(stdout) {
    const sessions = {};
    String(stdout || '').split('\n').forEach(line => {
      if (!line.trim()) return;
      const p = line.split(SEP);
      if (p.length < 6) return;
      const name = p[0];
      if (!sessions[name]) {
        sessions[name] = {
          name,
          windows: Number(p[1] || 1),
          attached: p[2] === '1',
          command: p[3],
          path: p[4],
          created: Number(p[5] || 0),
          panes: 0
        };
      }
      sessions[name].panes += 1;
    });
    return Object.values(sessions).sort((a, b) => a.name.localeCompare(b.name));
  }

  async function localSessions() {
    try {
      const { stdout } = await execPromise(`tmux list-panes -a -F '${TMUX_FMT}'`);
      return parseSessions(stdout);
    } catch (e) {
      return [];
    }
  }

  async function agentSessions(agentId) {
    const agent = getAgent(agentId);
    if (!agent) throw new Error('El agente "' + agentId + '" está desconectado');
    const res = await agentRequest(agent, {
      type: 'tmux_op',
      action: 'list',
      reqId: newReqId()
    }, 20000);
    return res.sessions || [];
  }

  // agentId vacío => el equipo donde corre el panel
  async function sessionsFor(agentId) {
    return agentId ? agentSessions(agentId) : localSessions();
  }

  // ---------- Memoria de una sesión local ----------

  async function getTmuxMemory(sessionName) {
    try {
      const { stdout: panePids } = await execPromise(`tmux list-panes -t ${sessionName} -F '#{pane_pid}'`);
      const pids = panePids.trim().split('\n').filter(Boolean);
      if (pids.length === 0) return '0 MB';

      let allPids = [...pids];
      for (const pid of pids) {
        try {
          const { stdout: children } = await execPromise(`pgrep -P ${pid}`);
          const childPids = children.trim().split('\n').filter(Boolean);
          allPids = allPids.concat(childPids);
          for (const cPid of childPids) {
            try {
              const { stdout: grandChildren } = await execPromise(`pgrep -P ${cPid}`);
              allPids = allPids.concat(grandChildren.trim().split('\n').filter(Boolean));
            } catch (e) {}
          }
        } catch (e) {}
      }

      if (allPids.length === 0) return '0 MB';

      const pidList = [...new Set(allPids)].join(',');
      const { stdout: rssList } = await execPromise(`ps -p ${pidList} -o rss=`);
      const totalKb = rssList.trim().split('\n').map(Number).reduce((a, b) => a + (b || 0), 0);

      if (totalKb > 1024 * 1024) return (totalKb / (1024 * 1024)).toFixed(2) + ' GB';
      return (totalKb / 1024).toFixed(2) + ' MB';
    } catch (e) {
      return '0 MB';
    }
  }

  // ---------- Rutas ----------

  // Estado en tiempo real (agrupa por agente para no pedir N veces lo mismo)
  router.get('/status', async (req, res) => {
    const servers = getGameServersConfig();
    const groups = new Map();
    servers.forEach(s => {
      const key = s.agentId || '';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(s);
    });

    const cache = new Map();
    await Promise.all([...groups.keys()].map(async (key) => {
      try {
        const list = await sessionsFor(key);
        cache.set(key, new Set(list.map(s => s.name)));
      } catch (e) {
        cache.set(key, null); // agente caído
      }
    }));

    const results = await Promise.all(servers.map(async (s) => {
      const key = s.agentId || '';
      const set = cache.get(key);
      const online = !!(set && set.has(s.tmuxSession));
      let memory = '—';
      if (online && !key) memory = await getTmuxMemory(s.tmuxSession);
      return { ...s, online, memory, agentOffline: set === null };
    }));

    res.json(results);
  });

  // Descubrir sesiones activas de un agente (agentId = "local" => este equipo)
  router.get('/discover/:agentId', requireAdmin, async (req, res) => {
    const raw = req.params.agentId;
    const agentId = raw === 'local' ? '' : raw;
    try {
      const sessions = await sessionsFor(agentId);
      const config = getGameServersConfig();
      const already = new Set(config
        .filter(s => (s.agentId || '') === agentId)
        .map(s => s.tmuxSession));
      res.json({
        agentId: raw,
        sessions: sessions.map(s => ({ ...s, alreadyAdded: already.has(s.name) }))
      });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // GET configuración
  router.get('/', (req, res) => {
    res.json(getGameServersConfig());
  });

  // POST actualizar configuración
  router.post('/', requireAdmin, (req, res) => {
    const { servers } = req.body;
    if (Array.isArray(servers)) {
      saveGameServersConfig(servers);
      logAudit(req, 'game_servers_updated', { target: 'Servicios', detail: 'servicios configurados: ' + servers.length });
      res.json({ success: true });
    } else {
      res.status(400).json({ success: false, error: 'Invalid data' });
    }
  });

  // GET consola
  router.get('/:id/console', async (req, res) => {
    const srv = findServer(req.params.id);
    if (!srv) return res.status(404).json({ error: 'Server not found' });

    if (srv.agentId) {
      const agent = getAgent(srv.agentId);
      if (!agent) return res.json({ console: 'El agente ' + srv.agentId + ' está desconectado.' });
      try {
        const r = await agentRequest(agent, {
          type: 'tmux_op',
          action: 'capture',
          session: srv.tmuxSession,
          lines: 200,
          reqId: newReqId()
        }, 20000);
        return res.json({ console: r.console || '' });
      } catch (e) {
        return res.json({ console: 'La consola no está disponible: ' + e.message });
      }
    }

    try {
      const { stdout } = await execPromise(`tmux capture-pane -p -t ${srv.tmuxSession} -S -100`);
      res.json({ console: stdout });
    } catch (e) {
      res.json({ console: 'La consola no está disponible o el servidor está apagado.' });
    }
  });

  // POST acción (start, stop, restart, command)
  router.post('/:id/action', requireAdmin, async (req, res) => {
    const srv = findServer(req.params.id);
    if (!srv) return res.status(404).json({ error: 'Server not found' });

    const { action, command } = req.body;
    const actionTarget = (srv.name || srv.id) + (srv.tmuxSession ? ' (' + srv.tmuxSession + ')' : '');
    const actionAgent = srv.agentId || 'local';
    const actionDetail = String(action || '') + (action === 'command' && command ? ': ' + command : '');

    if (srv.agentId) {
      const agent = getAgent(srv.agentId);
      if (!agent) {
        logAudit(req, 'game_server_action', { agent: actionAgent, target: actionTarget, detail: actionDetail + ' (agente desconectado)' });
        return res.json({ success: false, error: 'El agente ' + srv.agentId + ' está desconectado' });
      }
      try {
        const r = await agentRequest(agent, {
          type: 'tmux_op',
          action: action === 'command' ? 'send' : action,
          session: srv.tmuxSession,
          command: action === 'command' ? command : undefined,
          startCommand: srv.startCommand,
          stopCommand: srv.stopCommand,
          directory: srv.directory,
          reqId: newReqId()
        }, 40000);
        logAudit(req, 'game_server_action', { agent: actionAgent, target: actionTarget, detail: actionDetail });
        return res.json({ success: true, result: r });
      } catch (e) {
        logAudit(req, 'game_server_action', { agent: actionAgent, target: actionTarget, detail: actionDetail + ' (error: ' + e.message + ')' });
        return res.json({ success: false, error: e.message });
      }
    }

    try {
      if (action === 'start') {
        await execPromise(`tmux new-session -d -s ${srv.tmuxSession} -c ${srv.directory} "${srv.startCommand}"`);
      } else if (action === 'stop') {
        if (srv.stopCommand) {
          await execPromise(`tmux send-keys -t ${srv.tmuxSession} "${srv.stopCommand}" ENTER`);
        } else {
          await execPromise(`tmux kill-session -t ${srv.tmuxSession}`);
        }
      } else if (action === 'restart') {
        if (srv.stopCommand) {
          await execPromise(`tmux send-keys -t ${srv.tmuxSession} "${srv.stopCommand}" ENTER`);
          setTimeout(() => {
            exec(`tmux new-session -d -s ${srv.tmuxSession} -c ${srv.directory} "${srv.startCommand}"`).catch(() => {});
          }, 3000);
        } else {
          await execPromise(`tmux kill-session -t ${srv.tmuxSession}`);
          await execPromise(`tmux new-session -d -s ${srv.tmuxSession} -c ${srv.directory} "${srv.startCommand}"`);
        }
      } else if (action === 'command' && command) {
        await execPromise(`tmux send-keys -t ${srv.tmuxSession} "${command.replace(/"/g, '\\"')}" ENTER`);
      }
      logAudit(req, 'game_server_action', { agent: actionAgent, target: actionTarget, detail: actionDetail });
      res.json({ success: true });
    } catch (e) {
      logAudit(req, 'game_server_action', { agent: actionAgent, target: actionTarget, detail: actionDetail + ' (error: ' + e.message + ')' });
      res.json({ success: false, error: e.message });
    }
  });

  // DELETE
  router.delete('/:id', requireAdmin, (req, res) => {
    const servers = getGameServersConfig();
    const idx = servers.findIndex(s => s.id === req.params.id);
    if (idx === -1) {
      return res.status(404).json({ success: false, error: 'Server not found' });
    }
    const removed = servers[idx];
    servers.splice(idx, 1);
    saveGameServersConfig(servers);
    logAudit(req, 'game_server_deleted', {
      agent: removed.agentId || 'local',
      target: (removed.name || removed.id) + (removed.tmuxSession ? ' (' + removed.tmuxSession + ')' : ''),
      detail: 'eliminado'
    });
    res.json({ success: true });
  });

  return router;
};
