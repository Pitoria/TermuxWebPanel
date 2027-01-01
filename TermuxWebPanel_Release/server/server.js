const express = require('express');
const http = require('http');
const net = require('net');
const WebSocket = require('ws');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const url = require('url');

// Port Configurations
const HTTP_PORT = process.env.HTTP_PORT || 3000;
const TCP_PORT = process.env.TCP_PORT || 3001;

const DATA_FILE = path.join(__dirname, 'servers.json');
const USERS_FILE = path.join(__dirname, 'users.json');
const INITIAL_PASSWORD_FILE = path.join(__dirname, 'admin-initial-password.txt');
const AUDIT_FILE = path.join(__dirname, 'audit.jsonl');
const AUDIT_MAX_ENTRIES = 3000;

// PBKDF2: OWASP recomienda >= 210000 iteraciones para SHA-512
const PBKDF2_ITERATIONS = 210000;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 horas

// Active sessions map: token -> { id, username, role, ip, createdAt, lastSeen, expiresAt }
const activeSessions = new Map();

// ---------- Registro de actividad (audit log) ----------
let auditLineCount = null;

function countAuditLines() {
  try {
    if (!fs.existsSync(AUDIT_FILE)) return 0;
    const raw = fs.readFileSync(AUDIT_FILE, 'utf8');
    return raw.split('\n').filter(l => l.trim()).length;
  } catch (e) {
    return 0;
  }
}

function trimAuditFile() {
  try {
    const raw = fs.readFileSync(AUDIT_FILE, 'utf8');
    const lines = raw.split('\n').filter(l => l.trim());
    const kept = lines.slice(-AUDIT_MAX_ENTRIES);
    fs.writeFileSync(AUDIT_FILE, kept.join('\n') + (kept.length ? '\n' : ''), { mode: 0o600 });
    auditLineCount = kept.length;
  } catch (err) {
    console.error('Error recortando audit log:', err.message);
  }
}

function truncAudit(value, max) {
  const s = value === undefined || value === null ? '' : String(value);
  return s.length > max ? s.slice(0, max) + '…' : s;
}

function writeAudit(entry) {
  try {
    if (auditLineCount === null) auditLineCount = countAuditLines();
    const e = {
      ts: new Date().toISOString(),
      username: truncAudit((entry && entry.username) || 'anonymous', 64),
      role: truncAudit((entry && entry.role) || '', 32),
      ip: truncAudit((entry && entry.ip) || 'unknown', 64),
      action: truncAudit((entry && entry.action) || '', 64),
      agent: truncAudit((entry && entry.agent) || '', 64),
      target: truncAudit((entry && entry.target) || '', 300),
      detail: truncAudit((entry && entry.detail) || '', 500)
    };
    fs.appendFileSync(AUDIT_FILE, JSON.stringify(e) + '\n', { mode: 0o600 });
    auditLineCount += 1;
    if (auditLineCount > AUDIT_MAX_ENTRIES + 100) trimAuditFile();
  } catch (err) {
    console.error('Error escribiendo audit log:', err.message);
  }
}

function reqClientIP(req) {
  if (!req) return 'unknown';
  if (req.auditIp) return req.auditIp;
  try {
    return clientIP(req);
  } catch (e) {
    return 'unknown';
  }
}

function audit(req, action, opts = {}) {
  const u = (req && req.user) || {};
  const actor = opts.actor || {};
  writeAudit({
    username: actor.username || u.username || (req && req.auditUsername) || 'anonymous',
    role: actor.role || u.role || (req && req.auditRole) || '',
    ip: actor.ip || reqClientIP(req),
    action,
    agent: opts.agent || (req && req.params && req.params.agentId) || '',
    target: opts.target || '',
    detail: opts.detail || ''
  });
}

function readAuditEntries() {
  try {
    if (!fs.existsSync(AUDIT_FILE)) return [];
    const raw = fs.readFileSync(AUDIT_FILE, 'utf8');
    const out = [];
    raw.split('\n').forEach(line => {
      if (!line.trim()) return;
      try {
        const e = JSON.parse(line);
        if (e && typeof e === 'object') out.push(e);
      } catch (err) { /* linea corrupta: se ignora */ }
    });
    return out;
  } catch (err) {
    console.error('Error leyendo audit log:', err.message);
    return [];
  }
}

function extractBearerToken(req) {
  const authHeader = req.headers && req.headers['authorization'];
  if (authHeader) {
    const parts = authHeader.split(' ');
    if (parts.length === 2 && parts[0].toLowerCase() === 'bearer') {
      return parts[1];
    }
  }
  if (req.query && req.query.token) return String(req.query.token);
  return null;
}

// Cierra las conexiones WebSocket asociadas a una sesion revocada
function closeSessionSockets(sessionId) {
  if (!sessionId) return;
  uiClients.forEach(ws => {
    if (ws.sessionId === sessionId && ws.readyState === WebSocket.OPEN) {
      try { ws.send(JSON.stringify({ type: 'session_revoked' })); } catch (e) {}
      try { ws.close(4401, 'session_revoked'); } catch (e) {}
    }
  });
}

// Preferencias esteticas del panel (por usuario)
const DEFAULT_PREFERENCES = Object.freeze({
  theme: 'dark',        // 'dark' | 'light'
  serversView: 'cards', // 'cards' | 'list'
  language: 'es'        // 'es' | 'en'
});

function normalizePreferences(prefs) {
  const p = (prefs && typeof prefs === 'object') ? prefs : {};
  return {
    theme: p.theme === 'light' ? 'light' : 'dark',
    serversView: p.serversView === 'list' ? 'list' : 'cards',
    language: p.language === 'en' ? 'en' : 'es'
  };
}

// Initialize users database
function loadUsers() {
  if (!fs.existsSync(USERS_FILE)) {
    const password = crypto.randomBytes(12).toString('base64url');
    const { hash, salt, iterations } = hashPassword(password);
    const initialUsers = {
      users: [
        {
          username: 'admin',
          passwordHash: hash,
          salt: salt,
          iterations: iterations,
          role: 'admin',
          permissions: {},
          apiKeys: []
        }
      ]
    };
    fs.writeFileSync(USERS_FILE, JSON.stringify(initialUsers, null, 2), { mode: 0o600 });
    fs.writeFileSync(INITIAL_PASSWORD_FILE, password + '\n', { mode: 0o600 });
    console.log('Base de usuarios creada. Contraseña inicial de admin en admin-initial-password.txt');
  }
  try {
    const data = JSON.parse(fs.readFileSync(USERS_FILE, 'utf8'));
    let changed = false;
    data.users.forEach(u => {
      if (!u.permissions) {
        u.permissions = {};
        changed = true;
      }
      if (!u.apiKeys) {
        u.apiKeys = [];
        changed = true;
      }
      const normPrefs = normalizePreferences(u.preferences);
      if (!u.preferences ||
          u.preferences.theme !== normPrefs.theme ||
          u.preferences.serversView !== normPrefs.serversView ||
          u.preferences.language !== normPrefs.language) {
        u.preferences = normPrefs;
        changed = true;
      }
      u.apiKeys.forEach(k => {
        if (!k.id) {
          k.id = crypto.randomBytes(8).toString('hex');
          changed = true;
        }
        if (k.key) {
          // La key en texto plano se conserva a proposito: el panel la muestra
          // y la copia cuando el admin la necesita (solo lo ve un admin logueado).
          if (!k.keyHash) { k.keyHash = hashApiKey(k.key); changed = true; }
          if (!k.keyPrefix) { k.keyPrefix = k.key.substring(0, 12) + '...'; changed = true; }
        }
      });
    });
    if (changed) {
      fs.writeFileSync(USERS_FILE, JSON.stringify(data, null, 2));
    }
    return data;
  } catch (err) {
    console.error("Error reading users database:", err);
    return { users: [] };
  }
}

function saveUsers(data) {
  fs.writeFileSync(USERS_FILE, JSON.stringify(data, null, 2));
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(password, salt, PBKDF2_ITERATIONS, 64, 'sha512').toString('hex');
  return { hash, salt, iterations: PBKDF2_ITERATIONS };
}

function verifyPassword(password, user) {
  if (!user || !user.salt || !user.passwordHash) return false;
  const iterations = Number(user.iterations) || 1000;
  const verifyHash = crypto.pbkdf2Sync(password, user.salt, iterations, 64, 'sha512');
  const stored = Buffer.from(String(user.passwordHash), 'hex');
  return stored.length === verifyHash.length && crypto.timingSafeEqual(stored, verifyHash);
}

function hashApiKey(key) {
  return crypto.createHash('sha256').update(String(key)).digest('hex');
}

function safeEqualHex(a, b) {
  const ba = Buffer.from(String(a), 'hex');
  const bb = Buffer.from(String(b), 'hex');
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function createSession(username, role, ip) {
  const token = crypto.randomBytes(24).toString('hex');
  const now = Date.now();
  activeSessions.set(token, {
    id: 'sess_' + crypto.randomBytes(8).toString('hex'),
    username,
    role,
    ip: ip || 'unknown',
    createdAt: now,
    lastSeen: now,
    expiresAt: now + SESSION_TTL_MS
  });
  return token;
}

function getSession(token) {
  if (!token) return null;
  const session = activeSessions.get(token);
  if (!session) return null;
  if (session.expiresAt && session.expiresAt < Date.now()) {
    activeSessions.delete(token);
    return null;
  }
  return session;
}

// Middleware: Require valid session token or API key
function isApiKeyExpired(k) {
  if (!k || !k.expiresAt) return false;
  const t = Date.parse(k.expiresAt);
  return !isNaN(t) && t <= Date.now();
}

function findUserByApiKey(key) {
  if (!key) return null;
  const keyHash = hashApiKey(key);
  const userDb = loadUsers();
  for (const u of userDb.users) {
    if (!u.apiKeys) continue;
    for (const k of u.apiKeys) {
      const matches = (k.keyHash && safeEqualHex(k.keyHash, keyHash)) || (k.key && k.key === key);
      if (matches) {
        if (isApiKeyExpired(k)) return null; // key vencida
        return u;
      }
    }
  }
  return null;
}

function requireAuth(req, res, next) {
  let token = null;
  const authHeader = req.headers['authorization'];
  if (authHeader) {
    const parts = authHeader.split(' ');
    if (parts.length === 2 && parts[0].toLowerCase() === 'bearer') {
      token = parts[1];
    }
  } else if (req.query.token) {
    token = req.query.token;
  }

  if (token) {
    // Check session first
    const session = getSession(token);
    if (session) {
      const userDb = loadUsers();
      const user = userDb.users.find(u => u.username.toLowerCase() === session.username.toLowerCase());
      if (!user) {
        activeSessions.delete(token);
        return res.status(401).json({ error: 'Usuario no encontrado' });
      }
      session.lastSeen = Date.now();
      session.role = user.role;
      req.sessionId = session.id;
      req.user = user;
      return next();
    }
    
    // Check API keys
    const apiUser = findUserByApiKey(token);
    if (apiUser) {
      req.sessionId = null;
      req.authType = 'apikey';
      req.user = apiUser;
      return next();
    }
    
    return res.status(401).json({ error: 'Token o API key inválido' });
  }

  // Fallback to basic auth check for agents
  if (authHeader) {
    const parts = authHeader.split(' ');
    if (parts.length === 2 && parts[0].toLowerCase() === 'basic') {
      const credential = parts[1];
      const decoded = Buffer.from(credential, 'base64').toString('utf8');
      const colonIdx = decoded.indexOf(':');
      if (colonIdx !== -1) {
        const username = decoded.substring(0, colonIdx);
        const password = decoded.substring(colonIdx + 1);
        const userDb = loadUsers();
        const user = userDb.users.find(u => u.username.toLowerCase() === username.toLowerCase());
        if (user && verifyPassword(password, user)) {
          req.sessionId = null;
          req.authType = 'basic';
          req.user = user;
          return next();
        }
      }
    }
  }
  
  return res.status(401).json({ error: 'No autorizado' });
}

// Middleware: Require admin role
function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Acceso denegado: Se requiere rol de Administrador' });
  }
  next();
}

// Helpers for checking user permissions on agents
function hasServerAccess(username, agentId) {
  const userDb = loadUsers();
  const user = userDb.users.find(u => u.username.toLowerCase() === username.toLowerCase());
  if (!user) return false;
  if (user.role === 'admin') return true;
  return !!(user.permissions && user.permissions[agentId]);
}

function hasPermission(username, agentId, permission) {
  const userDb = loadUsers();
  const user = userDb.users.find(u => u.username.toLowerCase() === username.toLowerCase());
  if (!user) return false;
  if (user.role === 'admin') return true;
  if (!user.permissions || !user.permissions[agentId]) return false;
  return user.permissions[agentId].includes(permission);
}

// Initialize database
function loadDatabase() {
  if (!fs.existsSync(DATA_FILE)) {
    fs.writeFileSync(DATA_FILE, JSON.stringify({ servers: [] }, null, 2));
  }
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  } catch (err) {
    console.error("Error reading database, resetting:", err);
    return { servers: [] };
  }
}

function saveDatabase(data) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
}

// Active Agent Connections map: agentId -> { socket, stats: {}, termSubscribers: Set }
const activeAgents = new Map();

function handleAgentFileResponse(msg) {
  const pending = pendingOps.get(msg.reqId);
  if (!pending) return;
  pendingOps.delete(msg.reqId);
  clearTimeout(pending.timer);
  if (msg.success) pending.resolve(msg);
  else pending.reject(new Error(msg.error || 'Error del agente'));
}

// Express & Server setup
const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// REST API for UI
// Rate limit simple por IP para /api/login
const loginAttempts = new Map();
const LOGIN_MAX_FAILS = 5;
const LOGIN_BLOCK_MS = 5 * 60 * 1000;

function clientIP(req) {
  // Detras de Cloudflare el socket es local: usamos el header real
  const cf = req.headers && req.headers['cf-connecting-ip'];
  return String(cf || req.ip || (req.socket && req.socket.remoteAddress) || req.remoteAddress || 'unknown');
}

function loginBlocked(ip) {
  const rec = loginAttempts.get(ip);
  if (!rec) return false;
  if (rec.blockedUntil && rec.blockedUntil > Date.now()) return true;
  if (rec.blockedUntil && rec.blockedUntil <= Date.now()) loginAttempts.delete(ip);
  return false;
}

app.post('/api/login', (req, res) => {
  const { username, password } = req.body || {};
  const ip = clientIP(req);

  if (loginBlocked(ip)) {
    audit(req, 'login_failed', { actor: { username: username || 'anonymous', role: 'anonymous' }, detail: 'Bloqueado por demasiados intentos' });
    return res.status(429).json({ success: false, message: 'Demasiados intentos. Esperá unos minutos.' });
  }
  if (!username || !password) {
    audit(req, 'login_failed', { actor: { username: username || 'anonymous', role: 'anonymous' }, detail: 'Faltan usuario o contraseña' });
    return res.status(400).json({ success: false, message: 'Usuario y contraseña son requeridos' });
  }

  const userDb = loadUsers();
  const user = userDb.users.find(u => u.username.toLowerCase() === String(username).toLowerCase());

  if (user && verifyPassword(password, user)) {
    loginAttempts.delete(ip);
    const token = createSession(user.username, user.role, ip);
    writeAudit({
      username: user.username,
      role: user.role,
      ip,
      action: 'login',
      target: user.username,
      detail: 'Inicio de sesión'
    });
    broadcastToUI({ type: 'sessions_update' });
    return res.json({
      success: true,
      token,
      username: user.username,
      role: user.role,
      preferences: normalizePreferences(user.preferences)
    });
  }

  audit(req, 'login_failed', { actor: { username: String(username || '').substring(0, 64) || 'anonymous', role: 'anonymous' }, detail: 'Credenciales inválidas' });
  const rec = loginAttempts.get(ip) || { fails: 0, blockedUntil: 0 };
  rec.fails += 1;
  if (rec.fails >= LOGIN_MAX_FAILS) {
    rec.blockedUntil = Date.now() + LOGIN_BLOCK_MS;
    rec.fails = 0;
  }
  loginAttempts.set(ip, rec);
  setTimeout(() => res.status(401).json({ success: false, message: 'Usuario o contraseña incorrectos' }), 350);
});

// Cerrar sesión: invalida el token en el servidor (no solo en el navegador)
app.post('/api/logout', (req, res) => {
  const token = extractBearerToken(req);
  const session = token ? activeSessions.get(token) : null;
  if (session) {
    activeSessions.delete(token);
    writeAudit({
      username: session.username,
      role: session.role,
      ip: clientIP(req),
      action: 'logout',
      target: session.username,
      detail: 'Sesión ' + session.id
    });
    closeSessionSockets(session.id);
    broadcastToUI({ type: 'sessions_update' });
  }
  res.json({ success: true });
});

// Sesiones activas (sin exponer tokens)
app.get('/api/sessions/active', requireAuth, (req, res) => {
  const now = Date.now();
  const openBySession = new Map();
  uiClients.forEach(ws => {
    if (ws.sessionId && ws.readyState === WebSocket.OPEN) {
      openBySession.set(ws.sessionId, (openBySession.get(ws.sessionId) || 0) + 1);
    }
  });
  for (const [token, s] of activeSessions.entries()) {
    if (s.expiresAt && s.expiresAt < now) activeSessions.delete(token);
  }
  const isAdmin = !!(req.user && req.user.role === 'admin');
  const sessions = [];
  for (const s of activeSessions.values()) {
    const item = {
      id: s.id,
      username: s.username,
      role: s.role,
      createdAt: new Date(s.createdAt || now).toISOString(),
      lastSeen: new Date(s.lastSeen || s.createdAt || now).toISOString(),
      expiresAt: new Date(s.expiresAt || now).toISOString(),
      online: (openBySession.get(s.id) || 0) > 0,
      current: !!(req.sessionId && s.id === req.sessionId)
    };
    if (isAdmin) item.ip = s.ip || 'unknown';
    sessions.push(item);
  }
  sessions.sort((a, b) => {
    if (a.online !== b.online) return a.online ? -1 : 1;
    return Date.parse(b.lastSeen) - Date.parse(a.lastSeen);
  });
  res.json({ sessions, now: new Date(now).toISOString() });
});

// Cerrar una sesión (admin: cualquiera; usuario: solo las propias; nunca la sesión actual)
app.delete('/api/sessions/:id', requireAuth, (req, res) => {
  const id = req.params.id;
  let tokenToDelete = null;
  let target = null;
  for (const [token, s] of activeSessions.entries()) {
    if (s.id === id) { tokenToDelete = token; target = s; break; }
  }
  if (!target) return res.status(404).json({ error: 'Sesión no encontrada' });
  const isAdmin = !!(req.user && req.user.role === 'admin');
  if (!isAdmin && String(target.username).toLowerCase() !== String(req.user.username).toLowerCase()) {
    return res.status(403).json({ error: 'Acceso denegado' });
  }
  if (req.sessionId && target.id === req.sessionId) {
    return res.status(400).json({ error: 'No podés cerrar tu propia sesión actual' });
  }
  activeSessions.delete(tokenToDelete);
  closeSessionSockets(target.id);
  audit(req, 'session_revoked', {
    target: target.username + ' (' + target.id + ')',
    detail: 'Sesión cerrada por ' + req.user.username
  });
  broadcastToUI({ type: 'sessions_update' });
  res.json({ success: true });
});

// Historial de actividad (solo admin)
app.get('/api/audit', requireAuth, requireAdmin, (req, res) => {
  const limitRaw = parseInt(req.query.limit, 10);
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 500) : 100;
  const username = String(req.query.username || '').trim().toLowerCase();
  const action = String(req.query.action || '').trim();
  const q = String(req.query.q || '').trim().toLowerCase();
  const all = readAuditEntries();
  const actions = Array.from(new Set(all.map(e => e.action).filter(Boolean))).sort();
  let entries = all.slice().reverse();
  if (username) entries = entries.filter(e => String(e.username || '').toLowerCase() === username);
  if (action) entries = entries.filter(e => e.action === action);
  if (q) {
    entries = entries.filter(e => [e.username, e.role, e.ip, e.action, e.agent, e.target, e.detail]
      .some(v => String(v || '').toLowerCase().includes(q)));
  }
  const total = entries.length;
  res.json({ entries: entries.slice(0, limit), total, limit, actions });
});

// List all registered servers with their online status
app.get('/api/servers', requireAuth, (req, res) => {
  const db = loadDatabase();
  const user = req.user;
  let allowedServers = db.servers;
  if (user.role !== 'admin') {
    allowedServers = db.servers.filter(srv => user.permissions && user.permissions[srv.id]);
  }
  const list = allowedServers.map(srv => ({
    id: srv.id,
    name: srv.name,
    addedAt: srv.addedAt,
    quickButtons: srv.quickButtons || [],
    // El token NO viaja en el listado; hay un endpoint admin aparte
    tokenPrefix: srv.token ? srv.token.substring(0, 4) + '...' : undefined,
    online: activeAgents.has(srv.id),
    stats: activeAgents.has(srv.id) ? activeAgents.get(srv.id).stats : null,
    userPermissions: user.role === 'admin' ? ['control:console', 'file:read', 'file:write', 'file:delete'] : (user.permissions[srv.id] || [])
  }));
  res.json(list);
});

// Token del agente: solo admin y bajo pedido explicito
app.get('/api/servers/:id/token', requireAuth, requireAdmin, (req, res) => {
  const db = loadDatabase();
  const srv = db.servers.find(s => s.id === req.params.id);
  if (!srv) return res.status(404).json({ error: 'Servidor no encontrado' });
  res.json({ id: srv.id, token: srv.token });
});

// Register a new server
app.post('/api/servers', requireAuth, requireAdmin, (req, res) => {
  const { name } = req.body;
  if (!name) return res.status(400).json({ error: 'Nombre es requerido' });

  const db = loadDatabase();
  const id = 'agent_' + crypto.randomBytes(4).toString('hex');
  const token = crypto.randomBytes(16).toString('hex');

  const newServer = {
    id,
    name,
    token,
    addedAt: new Date().toISOString()
  };

  db.servers.push(newServer);
  saveDatabase(db);

  audit(req, 'agent_added', { agent: id, target: `${newServer.name} (${id})` });

  res.json({ success: true, server: newServer });
});

// Delete a registered server
app.delete('/api/servers/:id', requireAuth, requireAdmin, (req, res) => {
  const { id } = req.params;
  const db = loadDatabase();
  const removedServer = db.servers.find(srv => srv.id === id);
  
  const initialLen = db.servers.length;
  db.servers = db.servers.filter(srv => srv.id !== id);
  
  if (db.servers.length === initialLen) {
    return res.status(404).json({ error: 'Servidor no encontrado' });
  }

  saveDatabase(db);
  audit(req, 'agent_deleted', {
    agent: id,
    target: removedServer ? `${removedServer.name} (${id})` : id
  });

  // Disconnect agent if connected
  if (activeAgents.has(id)) {
    const agent = activeAgents.get(id);
    agent.socket.destroy();
    activeAgents.delete(id);
    console.log(`Agent ${id} disconnected due to deletion.`);
  }

  // Notify UI clients
  broadcastToUI({ type: 'server_deleted', id });

  res.json({ success: true });
});

// Configure Quick Buttons for a server
app.put('/api/servers/:id/buttons', requireAuth, requireAdmin, (req, res) => {
  const { id } = req.params;
  const { quickButtons } = req.body;
  
  if (!Array.isArray(quickButtons)) {
    return res.status(400).json({ error: 'quickButtons debe ser un arreglo' });
  }

  const db = loadDatabase();
  const server = db.servers.find(s => s.id === id);
  if (!server) {
    return res.status(404).json({ error: 'Servidor no encontrado' });
  }

  server.quickButtons = quickButtons;
  saveDatabase(db);
  audit(req, 'quick_buttons_updated', {
    agent: id,
    target: server.name ? `${server.name} (${id})` : id,
    detail: quickButtons.map(b => b && b.label).filter(Boolean).join(', ')
  });
  
  // Notify UI clients about the update
  broadcastToUI({ type: 'server_updated', server });

  res.json({ success: true, quickButtons: server.quickButtons });
});

// PREFERENCIAS ESTETICAS DEL USUARIO AUTENTICADO
app.get('/api/me/preferences', requireAuth, (req, res) => {
  res.json({ success: true, preferences: normalizePreferences(req.user.preferences) });
});

app.put('/api/me/preferences', requireAuth, (req, res) => {
  const incoming = (req.body && typeof req.body === 'object') ? req.body : {};
  const userDb = loadUsers();
  const user = userDb.users.find(u => u.username.toLowerCase() === req.user.username.toLowerCase());
  if (!user) {
    return res.status(404).json({ error: 'Usuario no encontrado' });
  }
  const current = normalizePreferences(user.preferences);
  const merged = normalizePreferences({
    theme: incoming.theme !== undefined ? incoming.theme : current.theme,
    serversView: incoming.serversView !== undefined ? incoming.serversView : current.serversView,
    language: incoming.language !== undefined ? incoming.language : current.language
  });
  user.preferences = merged;
  saveUsers(userDb);
  audit(req, 'preferences_updated', {
    target: user.username,
    detail: `tema=${merged.theme}, vista=${merged.serversView}, idioma=${merged.language}`
  });
  res.json({ success: true, preferences: merged });
});

// USER MANAGEMENT API (Admin only)
app.get('/api/users', requireAuth, requireAdmin, (req, res) => {
  const userDb = loadUsers();
  const list = userDb.users.map(u => ({ username: u.username, role: u.role, permissions: u.permissions || {}, hasApiKeys: !!(u.apiKeys && u.apiKeys.length > 0) }));
  res.json(list);
});

app.post('/api/users', requireAuth, requireAdmin, (req, res) => {
  const { username, password, role } = req.body;
  if (!username || !password || !role) {
    return res.status(400).json({ error: 'Todos los campos son requeridos' });
  }

  const userDb = loadUsers();
  if (userDb.users.some(u => u.username.toLowerCase() === username.toLowerCase())) {
    return res.status(400).json({ error: 'El usuario ya existe' });
  }

  const { hash, salt, iterations } = hashPassword(password);
  const newUser = {
    username: username.trim(),
    passwordHash: hash,
    salt: salt,
    iterations: iterations,
    role: role,
    permissions: {}
  };

  userDb.users.push(newUser);
  saveUsers(userDb);
  audit(req, 'user_created', { target: newUser.username, detail: 'rol=' + newUser.role });

  res.json({ success: true, user: { username: newUser.username, role: newUser.role, permissions: newUser.permissions } });
});

app.put('/api/users/:username', requireAuth, requireAdmin, (req, res) => {
  const { username } = req.params;
  const { role, permissions, password } = req.body;
  
  const userDb = loadUsers();
  const user = userDb.users.find(u => u.username.toLowerCase() === username.toLowerCase());
  if (!user) {
    return res.status(404).json({ error: 'Usuario no encontrado' });
  }
  
  if (user.username.toLowerCase() === req.user.username.toLowerCase() && role && role !== 'admin') {
    const adminCount = userDb.users.filter(u => u.role === 'admin').length;
    if (adminCount <= 1) {
      return res.status(400).json({ error: 'No puedes quitarte el rol de Administrador siendo el único admin' });
    }
  }
  
  const prevRole = user.role;
  if (role) user.role = role;
  if (permissions) user.permissions = permissions;
  
  if (password && password.trim() !== '') {
    const { hash, salt, iterations } = hashPassword(password);
    user.passwordHash = hash;
    user.salt = salt;
    user.iterations = iterations;
  }
  
  saveUsers(userDb);
  
  const changes = [];
  if (role && role !== prevRole) changes.push('rol=' + role);
  if (permissions) changes.push('permisos actualizados');
  let revoked = 0;
  if (password && password.trim() !== '') {
    changes.push('contraseña cambiada');
    for (const [token, session] of activeSessions.entries()) {
      if (session.username.toLowerCase() === username.toLowerCase() && session.username.toLowerCase() !== req.user.username.toLowerCase()) {
        activeSessions.delete(token);
        closeSessionSockets(session.id);
        revoked += 1;
      }
    }
    if (revoked > 0) {
      changes.push('sesiones cerradas: ' + revoked);
      broadcastToUI({ type: 'sessions_update' });
    }
  }
  audit(req, 'user_updated', { target: user.username, detail: changes.join(', ') });
  
  res.json({ success: true, user: { username: user.username, role: user.role, permissions: user.permissions } });
});

// API KEY MANAGEMENT (Admin only)
app.get('/api/api-keys', requireAuth, requireAdmin, (req, res) => {
  const userDb = loadUsers();
  const keys = [];
  userDb.users.forEach(u => {
    if (u.apiKeys && u.apiKeys.length > 0) {
      u.apiKeys.forEach(k => {
        keys.push({
          username: u.username,
          name: k.name,
          id: k.id,
          key: k.key || null,
          keyPrefix: k.keyPrefix || (k.key ? k.key.substring(0, 12) + '...' : '...'),
          createdAt: k.createdAt,
          expiresAt: k.expiresAt || null
        });
      });
    }
  });
  res.json(keys);
});

app.post('/api/api-keys', requireAuth, requireAdmin, (req, res) => {
  const { username, name, expiresInHours } = req.body;
  if (!username || !name) {
    return res.status(400).json({ error: 'Usuario y nombre son requeridos' });
  }
  
  const userDb = loadUsers();
  const user = userDb.users.find(u => u.username.toLowerCase() === username.toLowerCase());
  if (!user) {
    return res.status(404).json({ error: 'Usuario no encontrado' });
  }
  
  const key = 'sk-' + crypto.randomBytes(24).toString('hex');
  // 0 / vacio / invalido = sin vencimiento
  const hours = Number(expiresInHours);
  const expiresAt = (Number.isFinite(hours) && hours > 0)
    ? new Date(Date.now() + hours * 3600 * 1000).toISOString()
    : null;
  const entry = {
    id: crypto.randomBytes(8).toString('hex'),
    name: name.trim(),
    key: key, // se guarda para poder verla/copiarla desde el panel
    keyHash: hashApiKey(key),
    keyPrefix: key.substring(0, 12) + '...',
    createdAt: new Date().toISOString(),
    expiresAt
  };
  
  if (!user.apiKeys) user.apiKeys = [];
  user.apiKeys.push(entry);
  saveUsers(userDb);
  audit(req, 'apikey_created', {
    target: `${user.username}/${entry.name}`,
    detail: entry.expiresAt ? 'vence ' + entry.expiresAt : 'sin vencimiento'
  });
  
  res.json({ success: true, key, id: entry.id, keyPrefix: entry.keyPrefix, name: entry.name, createdAt: entry.createdAt, expiresAt: entry.expiresAt });
});

app.delete('/api/api-keys/:username/:keyId', requireAuth, requireAdmin, (req, res) => {
  const { username, keyId } = req.params;
  const userDb = loadUsers();
  const user = userDb.users.find(u => u.username.toLowerCase() === username.toLowerCase());
  if (!user) {
    return res.status(404).json({ error: 'Usuario no encontrado' });
  }
  
  const providedHash = hashApiKey(keyId);
  const idx = (user.apiKeys || []).findIndex(k =>
    (k.id && k.id === keyId) ||
    (k.keyHash && k.keyHash === providedHash) ||
    (k.key && k.key === keyId)
  );
  if (idx === -1) {
    return res.status(404).json({ error: 'API key no encontrada' });
  }
  
  const removedKey = user.apiKeys[idx];
  user.apiKeys.splice(idx, 1);
  saveUsers(userDb);
  audit(req, 'apikey_revoked', {
    target: `${user.username}/${removedKey && removedKey.name ? removedKey.name : keyId}`,
    detail: removedKey && removedKey.id ? removedKey.id : ''
  });
  
  res.json({ success: true });
});

app.delete('/api/users/:username', requireAuth, requireAdmin, (req, res) => {
  const { username } = req.params;
  if (username.toLowerCase() === req.user.username.toLowerCase()) {
    return res.status(400).json({ error: 'No puedes eliminarte a ti mismo' });
  }

  const userDb = loadUsers();
  const index = userDb.users.findIndex(u => u.username.toLowerCase() === username.toLowerCase());
  if (index === -1) {
    return res.status(404).json({ error: 'Usuario no encontrado' });
  }

  // Ensure we don't delete the last admin
  const userToDelete = userDb.users[index];
  if (userToDelete.role === 'admin') {
    const adminCount = userDb.users.filter(u => u.role === 'admin').length;
    if (adminCount <= 1) {
      return res.status(400).json({ error: 'No se puede eliminar el último administrador' });
    }
  }

  userDb.users.splice(index, 1);
  saveUsers(userDb);

  // Terminate any active sessions for the deleted user
  let revoked = 0;
  for (const [token, session] of activeSessions.entries()) {
    if (session.username.toLowerCase() === username.toLowerCase()) {
      activeSessions.delete(token);
      closeSessionSockets(session.id);
      revoked += 1;
    }
  }
  audit(req, 'user_deleted', {
    target: userToDelete.username,
    detail: 'rol=' + userToDelete.role + (revoked > 0 ? ', sesiones cerradas: ' + revoked : '')
  });
  if (revoked > 0) broadcastToUI({ type: 'sessions_update' });

  res.json({ success: true });
});

// TERMINAL REST API (for AI agents)
app.post('/api/terminal/:agentId', requireAuth, (req, res) => {
  const { agentId } = req.params;
  const { data } = req.body;
  
  if (!hasPermission(req.user.username, agentId, 'control:console')) {
    return res.status(403).json({ error: 'Permiso denegado: control:console' });
  }
  
  const agent = activeAgents.get(agentId);
  if (!agent) {
    return res.status(404).json({ error: 'Agente no conectado' });
  }
  
  sendTCPPacket(agent.socket, 2, data);
  audit(req, 'console_command', { agent: agentId, target: agentId, detail: data });
  res.json({ success: true, sent: data.length });
});

app.get('/api/terminal/:agentId/output', requireAuth, (req, res) => {
  const { agentId } = req.params;
  
  if (!hasPermission(req.user.username, agentId, 'control:console')) {
    return res.status(403).json({ error: 'Permiso denegado: control:console' });
  }
  
  const agent = activeAgents.get(agentId);
  if (!agent) {
    return res.json({ output: '', online: false });
  }
  
  // Optional: clear after reading
  const clear = req.query.clear === 'true';
  const output = agent.termBuf || '';
  if (clear) agent.termBuf = '';
  
  res.json({ output, online: true, chars: output.length });
});

// HELPER: Clean IP address format
function getLocalServerIP(socket) {
  let ip = socket.localAddress;
  if (!ip) return '127.0.0.1';
  if (ip === '::1' || ip === '::ffff:127.0.0.1') {
    return '127.0.0.1';
  }
  if (ip.startsWith('::ffff:')) {
    return ip.substring(7);
  }
  return ip;
}

// ---------- Transferencia de archivos (via file_op del agente) ----------
const pendingOps = new Map(); // reqId -> { resolve, reject, timer }

function agentRequest(agent, payload, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const reqId = payload.reqId;
    const timer = setTimeout(() => {
      pendingOps.delete(reqId);
      reject(new Error('Timeout esperando al agente'));
    }, timeoutMs);
    pendingOps.set(reqId, { resolve, reject, timer });
    sendTCPPacket(agent.socket, 1, JSON.stringify(payload));
  });
}

function handleAgentFileResponse(msg) {
  const pending = pendingOps.get(msg.reqId);
  if (!pending) return;
  pendingOps.delete(msg.reqId);
  clearTimeout(pending.timer);
  if (msg.success) pending.resolve(msg);
  else pending.reject(new Error(msg.error || 'Error del agente'));
}

// Descarga de archivo: el panel pide el archivo al agente por el canal TCP
app.get('/api/servers/:agentId/download', requireAuth, async (req, res) => {
  const { agentId } = req.params;
  const filePath = req.query.path;

  if (!filePath) {
    return res.status(400).json({ error: 'La ruta del archivo es requerida' });
  }
  if (!hasPermission(req.user.username, agentId, 'file:read')) {
    return res.status(403).json({ error: 'Permiso denegado: file:read' });
  }
  const agent = activeAgents.get(agentId);
  if (!agent) {
    return res.status(404).json({ error: 'Agente no conectado' });
  }

  try {
    const msg = await agentRequest(agent, {
      type: 'file_op',
      op: 'read',
      path: filePath,
      reqId: 'http_' + crypto.randomBytes(8).toString('hex')
    });
    const buf = Buffer.from(msg.content || '', 'base64');
    const filename = path.basename(filePath);
    audit(req, 'file_download', { agent: agentId, target: filePath, detail: buf.length + ' bytes' });
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(filename)}"`);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.send(buf);
  } catch (err) {
    if (!res.headersSent) res.status(500).json({ error: err.message });
  }
});

// Subida de archivo: el browser envía el archivo, el panel se lo pide al agente por TCP (file_op)
app.post('/api/servers/:agentId/upload', requireAuth, async (req, res) => {
  const { agentId } = req.params;
  const filePath = req.query.path;

  if (!filePath) {
    return res.status(400).json({ error: 'La ruta de destino es requerida' });
  }
  if (!hasPermission(req.user.username, agentId, 'file:write')) {
    return res.status(403).json({ error: 'Permiso denegado: file:write' });
  }
  const agent = activeAgents.get(agentId);
  if (!agent) {
    return res.status(404).json({ error: 'Agente no conectado' });
  }

  let chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const buf = Buffer.concat(chunks);

  try {
    await agentRequest(agent, {
      type: 'file_op',
      op: 'write',
      path: filePath,
      content: buf.toString('base64'),
      reqId: 'http_' + crypto.randomBytes(8).toString('hex')
    });
    audit(req, 'file_upload', { agent: agentId, target: filePath, detail: buf.length + ' bytes' });
    res.json({ success: true });
  } catch (err) {
    if (!res.headersSent) res.status(500).json({ error: err.message });
  }
});

// GLOBAL UPDATE ENDPOINT: Force all connected agents to update themselves from the server
app.post('/api/servers/update-all', requireAuth, requireAdmin, (req, res) => {
  let count = 0;
  for (const [agentId, agent] of activeAgents.entries()) {
    const serverIP = getLocalServerIP(agent.socket);
    const agentUrl = `http://${serverIP}:${HTTP_PORT}/agent.py`;
    const payload = JSON.stringify({
      type: 'update_agent',
      url: agentUrl
    });
    sendTCPPacket(agent.socket, 1, payload);
    count++;
  }
  audit(req, 'agents_update_all', { detail: 'agentes actualizados: ' + count });
  res.json({ success: true, updatedCount: count });
});

// Start HTTP Server
const httpServer = http.createServer(app);
const wss = new WebSocket.Server({ noServer: true });

httpServer.on('upgrade', (request, socket, head) => {
  const parsedUrl = url.parse(request.url, true);
  const token = parsedUrl.query.token;
  const ip = String(
    (request.headers && request.headers['cf-connecting-ip']) ||
    (request.socket && request.socket.remoteAddress) ||
    'unknown'
  );

  if (!token) {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    socket.destroy();
    return;
  }

  // Session token
  const session = getSession(token);
  if (session) {
    session.lastSeen = Date.now();
    return wss.handleUpgrade(request, socket, head, (ws) => {
      ws.username = session.username;
      ws.role = session.role;
      ws.sessionId = session.id;
      ws.ip = ip;
      wss.emit('connection', ws, request);
    });
  }

  // API key
  const apiUser = findUserByApiKey(token);
  if (apiUser) {
    return wss.handleUpgrade(request, socket, head, (ws) => {
      ws.username = apiUser.username;
      ws.role = apiUser.role;
      ws.sessionId = null;
      ws.ip = ip;
      wss.emit('connection', ws, request);
    });
  }

  socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
  socket.destroy();
});

// WebSocket Server (for UI communication)
const uiClients = new Set();

wss.on('connection', (ws) => {
  uiClients.add(ws);
  console.log('UI client connected. Total:', uiClients.size);

  let currentSubscribedAgent = null;
  let termLineBuf = '';
  const wsAuditReq = () => ({
    user: { username: ws.username || 'anonymous', role: ws.role || '' },
    auditIp: ws.ip || 'unknown'
  });

  if (ws.sessionId) broadcastToUI({ type: 'sessions_update' });

  ws.on('message', (message) => {
    try {
      const msg = JSON.parse(message);
      const username = ws.username;

      if (!username) {
        console.error('WebSocket connection message without bound username');
        return;
      }

      // Handle UI-specific messages
      if (msg.type === 'subscribe') {
        const { agentId } = msg;
        if (!hasServerAccess(username, agentId)) {
          console.log(`User ${username} denied subscription access to agent ${agentId}`);
          ws.send(JSON.stringify({ type: 'status', agentId, online: false, error: 'Acceso denegado' }));
          return;
        }
        if (currentSubscribedAgent) {
          unsubscribeAgent(currentSubscribedAgent, ws);
        }
        currentSubscribedAgent = agentId;
        subscribeAgent(agentId, ws);
        
        // If agent is online, send confirmation and latest stats
        if (activeAgents.has(agentId)) {
          const agent = activeAgents.get(agentId);
          ws.send(JSON.stringify({ type: 'status', agentId, online: true, stats: agent.stats }));
        } else {
          ws.send(JSON.stringify({ type: 'status', agentId, online: false }));
        }
      }

      else if (msg.type === 'term_data') {
        const { agentId, data } = msg;
        if (!hasPermission(username, agentId, 'control:console')) {
          console.log(`User ${username} denied console write to agent ${agentId}`);
          return;
        }
        const agent = activeAgents.get(agentId);
        if (agent) {
          sendTCPPacket(agent.socket, 2, data); // Type 2 = TERM_DATA
          // Registro de comandos escritos en la consola (linea completa)
          termLineBuf += typeof data === 'string' ? data : String(data || '');
          if (termLineBuf.length > 4000) termLineBuf = termLineBuf.slice(-2000);
          const lines = termLineBuf.split(/[\r\n]+/);
          termLineBuf = lines.pop() || '';
          lines.forEach(rawLine => {
            const clean = rawLine
              .replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, '')
              .replace(/\x1b\][^\x07]*\x07/g, '')
              .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
              .trim();
            if (clean) {
              audit(wsAuditReq(), 'console_command', { agent: agentId, target: agentId, detail: clean });
            }
          });
        }
      }

      else if (msg.type === 'term_resize') {
        const { agentId, cols, rows } = msg;
        if (!hasPermission(username, agentId, 'control:console')) return;
        const agent = activeAgents.get(agentId);
        if (agent) {
          const payload = JSON.stringify({ type: 'term_resize', cols, rows });
          sendTCPPacket(agent.socket, 1, payload); // Type 1 = JSON Control Message
        }
      }

      else if (msg.type === 'file_op') {
        const { agentId, op, path, reqId, ...extra } = msg;
        
        // Check permissions based on file operation type
        let requiredPerm = '';
        if (op === 'list') {
          requiredPerm = 'file:read';
        } else if (op === 'read' || op === 'read_text') {
          requiredPerm = 'file:read';
        } else if (op === 'write_text' || op === 'upload_chunk' || op === 'mkdir') {
          requiredPerm = 'file:write';
        } else if (op === 'delete') {
          requiredPerm = 'file:delete';
        }

        if (!requiredPerm || !hasPermission(username, agentId, requiredPerm)) {
          console.log(`User ${username} denied file_op:${op} on agent ${agentId} for path ${path}`);
          ws.send(JSON.stringify({ type: 'file_op_res', reqId, success: false, error: 'Permiso denegado' }));
          return;
        }

        const agent = activeAgents.get(agentId);
        if (agent) {
          const payload = JSON.stringify({ type: 'file_op', op, path, reqId, ...extra });
          sendTCPPacket(agent.socket, 1, payload); // Type 1 = JSON Control Message
          if (op === 'write_text') {
            audit(wsAuditReq(), 'file_edit', {
              agent: agentId,
              target: path,
              detail: 'contenido: ' + String(extra.content || '').length + ' chars'
            });
          } else if (op === 'upload_chunk') {
            audit(wsAuditReq(), 'file_edit', {
              agent: agentId,
              target: path,
              detail: 'upload_chunk' + (extra.chunkIndex !== undefined ? ' #' + extra.chunkIndex : '')
            });
          } else if (op === 'mkdir') {
            audit(wsAuditReq(), 'file_mkdir', { agent: agentId, target: path });
          } else if (op === 'delete') {
            audit(wsAuditReq(), 'file_delete', { agent: agentId, target: path });
          }
        } else {
          ws.send(JSON.stringify({ type: 'file_op_res', reqId, success: false, error: 'Agent is offline' }));
        }
      }

      else if (msg.type === 'tmux_op') {
        const { agentId, reqId, ...extra } = msg;
        if (!hasPermission(username, agentId, 'control:console')) {
          ws.send(JSON.stringify({ type: 'tmux_op_res', reqId, success: false, error: 'Permiso denegado' }));
          return;
        }
        const agent = activeAgents.get(agentId);
        if (agent) {
          sendTCPPacket(agent.socket, 1, JSON.stringify({ type: 'tmux_op', reqId, ...extra }));
          const tmuxAction = extra.action;
          if (['send', 'start', 'stop', 'restart', 'kill'].includes(tmuxAction)) {
            audit(wsAuditReq(), 'tmux_' + tmuxAction, {
              agent: agentId,
              target: String(extra.session || extra.name || ''),
              detail: tmuxAction === 'send' ? String(extra.command || '') : ''
            });
          }
        } else {
          ws.send(JSON.stringify({ type: 'tmux_op_res', reqId, success: false, error: 'Agent is offline' }));
        }
      }

    } catch (err) {
      console.error('Error processing UI WS message:', err);
    }
  });

  ws.on('close', () => {
    uiClients.delete(ws);
    if (currentSubscribedAgent) {
      unsubscribeAgent(currentSubscribedAgent, ws);
    }
    console.log('UI client disconnected. Total:', uiClients.size);
    if (ws.sessionId) broadcastToUI({ type: 'sessions_update' });
  });
});

function subscribeAgent(agentId, ws) {
  if (!activeAgents.has(agentId)) return;
  const agent = activeAgents.get(agentId);
  agent.subscribers.add(ws);
}

function unsubscribeAgent(agentId, ws) {
  if (!activeAgents.has(agentId)) return;
  const agent = activeAgents.get(agentId);
  agent.subscribers.delete(ws);
}

function broadcastToUI(msg) {
  const data = JSON.stringify(msg);
  uiClients.forEach(ws => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(data);
    }
  });
}

function broadcastToAgentSubscribers(agentId, msg) {
  if (!activeAgents.has(agentId)) return;
  const agent = activeAgents.get(agentId);
  const data = JSON.stringify(msg);
  agent.subscribers.forEach(ws => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(data);
    }
  });
}

// TCP Protocol Helper Functions
function sendTCPPacket(socket, type, payload) {
  try {
    const payloadBuf = typeof payload === 'string' ? Buffer.from(payload, 'utf8') : payload;
    const headerBuf = Buffer.alloc(5);
    headerBuf.writeUInt32BE(payloadBuf.length, 0);
    headerBuf.writeUInt8(type, 4);
    socket.write(Buffer.concat([headerBuf, payloadBuf]));
  } catch (err) {
    console.error('Error sending TCP packet:', err);
  }
}

function createTCPParser(socket, onPacket) {
  let buffer = Buffer.alloc(0);
  return (data) => {
    buffer = Buffer.concat([buffer, data]);
    while (true) {
      if (buffer.length < 5) return; // Need header
      const len = buffer.readUInt32BE(0);
      const type = buffer.readUInt8(4);
      if (buffer.length < 5 + len) return; // Need full payload
      const payload = buffer.subarray(5, 5 + len);
      buffer = buffer.subarray(5 + len);
      onPacket(type, payload);
    }
  };
}

// TCP Server (for Termux Agents)
const tcpServer = net.createServer((socket) => {
  let agentId = null;
  let authenticated = false;
  
  socket.setNoDelay(true);
  
  const remoteAddr = `${socket.remoteAddress}:${socket.remotePort}`;
  console.log(`Agent connecting from TCP: ${remoteAddr}`);

  // Set timeout to prevent idle hanging before auth
  socket.setTimeout(10000); 

  const parser = createTCPParser(socket, (type, payload) => {
    // Reset timeout since we received data
    socket.setTimeout(0);

    if (!authenticated) {
      // First packet must be auth (JSON Control Msg type 1)
      if (type !== 1) {
        console.log(`TCP Handshake rejected: Expected JSON Control packet, got type ${type}`);
        socket.destroy();
        return;
      }
      try {
        const credentials = JSON.parse(payload.toString('utf8'));
        const db = loadDatabase();
        const registered = db.servers.find(srv => srv.id === credentials.id && srv.token === credentials.token);

        if (!registered) {
          console.log(`TCP Handshake rejected: Invalid credentials for agent ID: ${credentials.id}`);
          sendTCPPacket(socket, 1, JSON.stringify({ success: false, error: 'Authentication failed' }));
          socket.destroy();
          return;
        }

        agentId = credentials.id;
        authenticated = true;
        
        // If there was a previous connection for this agent, terminate it
        if (activeAgents.has(agentId)) {
          console.log(`Agent ${agentId} reconnected, terminating old session.`);
          activeAgents.get(agentId).socket.destroy();
        }

        activeAgents.set(agentId, {
          socket,
          stats: {},
          subscribers: new Set(),
          ip: socket.remoteAddress.replace(/^.*:/, ''),
          termBuf: '' // terminal output buffer for REST API
        });

        console.log(`Agent ${agentId} ("${registered.name}") authenticated successfully from ${socket.remoteAddress}`);
        sendTCPPacket(socket, 1, JSON.stringify({ success: true }));

        // Notify UI
        broadcastToUI({ type: 'status', agentId, online: true });

      } catch (err) {
        console.error('Error during handshake parsing:', err);
        socket.destroy();
      }
      return;
    }

    // Authenticated flow
    if (type === 1) {
      // JSON Control Message
      try {
        let rawStr = payload.toString('utf8').replace(/\\u(?![a-fA-F0-9]{4})/g, '\\\\u'); const msg = JSON.parse(rawStr);
        
        if (msg.type === 'stats') {
          // Store stats in memory
          if (activeAgents.has(agentId)) {
            const agent = activeAgents.get(agentId);
            agent.stats = msg.stats;
            if (disconnectedAgents.delete(agentId)) {
              notifyDiscord(`?? **${getAgentDisplayName(agentId)}** volvi? a conectarse.`);
            }
            const bat = msg.stats && typeof msg.stats.battery === 'number' ? msg.stats.battery : null;
            const charging = msg.stats && (msg.stats.charging === true || String(msg.stats.battery_status || '').toUpperCase() === 'CHARGING');
            if (bat !== null) {
              if (bat < 20 && !charging && !lowBatteryAlerted.has(agentId)) {
                lowBatteryAlerted.add(agentId);
                notifyDiscord(`?? **${getAgentDisplayName(agentId)}** tiene bater?a baja (${bat}%).`);
              } else if (bat >= 25 || charging) {
                lowBatteryAlerted.delete(agentId);
              }
            }
            // Broadcast metrics update to UI
            broadcastToUI({ type: 'stats', agentId, stats: msg.stats });
          }
        }
        
        else if (msg.type === 'file_op_res') {
          handleAgentFileResponse(msg);
          // Forward response directly to subscribers
          broadcastToAgentSubscribers(agentId, msg);
        }

        else if (msg.type === 'tmux_op_res') {
          handleAgentFileResponse(msg);
          broadcastToAgentSubscribers(agentId, msg);
        }

      } catch (err) {
        console.error(`Error parsing JSON message from agent ${agentId}:`, err);
      }
    } 
    
    else if (type === 2) {
      // Terminal Output data
      const dataStr = payload.toString('latin1');
      // Buffer for REST API (keep last ~10000 chars)
      if (activeAgents.has(agentId)) {
        const agent = activeAgents.get(agentId);
        agent.termBuf = (agent.termBuf || '') + dataStr;
        if (agent.termBuf.length > 20000) agent.termBuf = agent.termBuf.slice(-10000);
      }
      broadcastToAgentSubscribers(agentId, { type: 'term_data', agentId, data: dataStr });
    }
  });

  socket.on('data', parser);

  socket.on('timeout', () => {
    console.log(`TCP Handshake timeout for ${remoteAddr}`);
    socket.destroy();
  });

  socket.on('error', (err) => {
    console.log(`TCP socket error for agent ${agentId || remoteAddr}:`, err.message);
  });

  socket.on('close', () => {
    if (agentId && activeAgents.has(agentId) && activeAgents.get(agentId).socket === socket) {
      activeAgents.delete(agentId);
      console.log(`Agent ${agentId} disconnected.`);
      disconnectedAgents.add(agentId);
      notifyDiscord(`?? **${getAgentDisplayName(agentId)}** se desconect?.`);
      broadcastToUI({ type: 'status', agentId, online: false });
    } else {
      console.log(`Unauthenticated TCP connection closed from ${remoteAddr}`);
    }
  });
});


// --- Discord Webhook Alerts ---
const DISCORD_WEBHOOK_URL = process.env.DISCORD_WEBHOOK_URL || 'https://discord.com/api/webhooks/1588574892926963754/zcItgpgbLea9kLgodXY5Ok7-ZOSCTdzv_7WdxV_jhsCYqwoMAh6peTVV1iB6dvTfi0yB';
const disconnectedAgents = new Set();
const lowBatteryAlerted = new Set();

function getAgentDisplayName(agentId) {
  try {
    const cfg = typeof loadConfig === 'function' ? loadConfig() : null;
    const srv = cfg && Array.isArray(cfg.servers) ? cfg.servers.find(s => s.id === agentId) : null;
    return (srv && srv.name) || agentId;
  } catch {
    return agentId;
  }
}

async function notifyDiscord(content) {
  if (!DISCORD_WEBHOOK_URL) return;
  try {
    await fetch(DISCORD_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content })
    });
  } catch (err) {
    console.error('Discord webhook error:', err.message);
  }
}
// ------------------------------

// --- Game Servers Integration ---
const createGameServersApi = require('./game_servers_api');
app.use('/api/game-servers', requireAuth, createGameServersApi({
  getAgent: (id) => activeAgents.get(id),
  agentRequest,
  audit
}));
// --------------------------------

// Inicializar base de usuarios al arrancar: crea admin y contraseña inicial si no existe
try {
  loadUsers();
} catch (err) {
  console.error('Error inicializando base de usuarios:', err.message);
}

// Start listening
httpServer.listen(HTTP_PORT, () => {
  console.log(`Web Panel HTTP Server running on http://localhost:${HTTP_PORT}`);
});

tcpServer.listen(TCP_PORT, () => {
  console.log(`Agent TCP Server running on port ${TCP_PORT}`);
});
