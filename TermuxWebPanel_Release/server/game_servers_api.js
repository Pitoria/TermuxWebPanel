const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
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

  const JAR_MAX_BYTES = 100 * 1024 * 1024;
  const JAR_UPLOAD_TTL = 30 * 60 * 1000;
  const JAR_CHUNK_BYTES = 1024 * 1024;
  const jarUploads = new Map();

  function cleanJarName(raw) {
    let base = String(raw == null ? '' : raw).replace(/\\/g, '/');
    base = base.split('/').pop() || '';
    base = base.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 120);
    return base;
  }

  function pruneJarUploads() {
    const now = Date.now();
    for (const [id, up] of jarUploads.entries()) {
      if (now - up.createdAt > JAR_UPLOAD_TTL) {
        jarUploads.delete(id);
        const agent = getAgent(up.agentId);
        if (agent) {
          agentFileOp(agent, 'delete', up.relDir).catch(() => {});
        }
      }
    }
  }

  function allocateSlug(current, name) {
    const usedIds = new Set(current.map(s => s.id));
    const usedSessions = new Set(current.map(s => s.tmuxSession));
    for (const up of jarUploads.values()) {
      usedIds.add('mc-' + up.slug);
      usedSessions.add('mc-' + up.slug);
    }
    const baseSlug = mcSlugify(name);
    let slug = baseSlug;
    let n = 2;
    while (usedIds.has('mc-' + slug) || usedSessions.has('mc-' + slug)) {
      slug = baseSlug.slice(0, 20) + '-' + n;
      n++;
    }
    return slug;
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

  // ---------- Mago de servidores Minecraft ----------

  const MC_CACHE_TTL = 10 * 60 * 1000;
  const mcCache = new Map();

  async function fetchJson(url, timeoutMs = 15000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const resp = await fetch(url, {
        headers: {
          'User-Agent': 'TermuxWebPanel/1.1 (+https://github.com/Pitoria/TermuxWebPanel)',
          'Accept': 'application/json'
        },
        signal: ctrl.signal
      });
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      return await resp.json();
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchText(url, timeoutMs = 15000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const resp = await fetch(url, {
        headers: {
          'User-Agent': 'TermuxWebPanel/1.1 (+https://github.com/Pitoria/TermuxWebPanel)',
          'Accept': 'text/plain, */*'
        },
        signal: ctrl.signal
      });
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      return await resp.text();
    } finally {
      clearTimeout(timer);
    }
  }

  function cachedMc(key, fn) {
    const hit = mcCache.get(key);
    if (hit && Date.now() - hit.at < MC_CACHE_TTL) return hit.promise;
    const promise = fn().catch(err => { mcCache.delete(key); throw err; });
    mcCache.set(key, { at: Date.now(), promise });
    return promise;
  }

  function seg(v) { return encodeURIComponent(String(v)); }

  async function getPaperVersions() {
    return cachedMc('paper', async () => {
      const project = await fetchJson('https://fill.papermc.io/v3/projects/paper');
      const groups = project.versions || {};
      const picked = [];
      for (const group of Object.keys(groups)) {
        for (const v of (groups[group] || [])) {
          if (/-rc|-pre|snapshot/i.test(v)) continue;
          picked.push({ id: v, group });
          if (picked.length >= 24) break;
        }
        if (picked.length >= 24) break;
      }
      const usedGroups = [...new Set(picked.map(p => p.group))];
      const javaByGroup = {};
      await Promise.all(usedGroups.map(async (g) => {
        try {
          const info = await fetchJson('https://fill.papermc.io/v3/projects/paper/versions/' + seg(g));
          const min = info && info.version && info.version.java && info.version.java.version && info.version.java.version.minimum;
          if (min) javaByGroup[g] = Number(min);
        } catch (e) { /* sin dato de java */ }
      }));
      const versions = picked.map(p => ({ id: p.id, java: javaByGroup[p.group] || null }));
      return { type: 'paper', latest: versions[0] ? versions[0].id : null, versions };
    });
  }

  async function getVanillaVersions() {
    return cachedMc('vanilla', async () => {
      const manifest = await fetchJson('https://launchermeta.mojang.com/mc/game/version_manifest_v2.json');
      const releases = (manifest.versions || []).filter(v => v.type === 'release').slice(0, 18);
      const versions = await Promise.all(releases.map(async v => {
        let java = null;
        try {
          const info = await fetchJson(v.url);
          if (info && info.javaVersion && info.javaVersion.majorVersion) java = Number(info.javaVersion.majorVersion);
        } catch (e) { /* sin dato de java */ }
        return { id: v.id, java };
      }));
      const latest = (manifest.latest && manifest.latest.release) || (versions[0] && versions[0].id) || null;
      return { type: 'vanilla', latest, versions };
    });
  }

  const PUMPKIN_REPO = 'Pumpkin-MC/Pumpkin';
  const PUMPKIN_ANDROID_ASSET = 'pumpkin-aarch64-android';

  async function getPumpkinReleases() {
    return cachedMc('pumpkin', async () => {
      const rels = await fetchJson('https://api.github.com/repos/' + PUMPKIN_REPO + '/releases?per_page=30');
      const versions = [];
      for (const rel of (Array.isArray(rels) ? rels : [])) {
        if (!rel || rel.draft || rel.prerelease) continue;
        const tag = String(rel.tag_name || '').trim();
        if (!tag) continue;
        const assets = Array.isArray(rel.assets) ? rel.assets : [];
        const asset = assets.find(a => a.name === PUMPKIN_ANDROID_ASSET);
        if (!asset || !asset.browser_download_url) continue;
        const checksums = assets.find(a => a.name === 'checksums.sha256');
        const tail = tag.split('+')[1] || '';
        const mc = tail.split('-')[0] || null;
        const engine = tag.split('+')[0] || null;
        versions.push({
          id: tag,
          mc,
          engine,
          java: null,
          url: asset.browser_download_url,
          size: asset.size || null,
          checksumsUrl: checksums ? checksums.browser_download_url : null
        });
        if (versions.length >= 18) break;
      }
      return { type: 'pumpkin', latest: versions[0] ? versions[0].id : null, versions };
    });
  }

  async function getPumpkinVersions() {
    const data = await getPumpkinReleases();
    return {
      type: 'pumpkin',
      latest: data.latest,
      versions: data.versions.map(v => ({ id: v.id, mc: v.mc, engine: v.engine, java: null }))
    };
  }

  async function resolvePumpkinDownload(version) {
    const data = await getPumpkinReleases();
    const v = data.versions.find(x => x.id === version);
    if (!v || !v.url) throw new Error('No se encontro una version de Pumpkin para ' + version);
    let sha256 = null;
    if (v.checksumsUrl) {
      try {
        const txt = await fetchText(v.checksumsUrl);
        const line = String(txt || '').split('\n').find(l => {
          const parts = l.trim().split(/\s+/);
          return parts.length >= 2 && parts[1] === PUMPKIN_ANDROID_ASSET && /^[0-9a-f]{64}$/i.test(parts[0]);
        });
        if (line) sha256 = line.trim().split(/\s+/)[0].toLowerCase();
      } catch (e) { /* sin checksum */ }
    }
    return { url: v.url, filename: 'pumpkin', sha256, java: null, flags: [] };
  }

  async function resolvePaperDownload(version) {
    const base = 'https://fill.papermc.io/v3/projects/paper/versions/' + seg(version);
    const info = await fetchJson(base);
    const build = await fetchJson(base + '/builds/latest');
    const dl = build && build.downloads && build.downloads['server:default'];
    if (!dl || !dl.url) throw new Error('No se encontro una build de Paper para ' + version);
    const javaInfo = info && info.version && info.version.java ? info.version.java : {};
    const minJava = javaInfo.version && javaInfo.version.minimum ? Number(javaInfo.version.minimum) : null;
    const flags = javaInfo.flags && Array.isArray(javaInfo.flags.recommended) ? javaInfo.flags.recommended : [];
    return { url: dl.url, filename: dl.name || 'server.jar', sha256: dl.checksums && dl.checksums.sha256, java: minJava, flags, buildId: build.id };
  }

  async function resolveVanillaDownload(version) {
    const manifest = await fetchJson('https://launchermeta.mojang.com/mc/game/version_manifest_v2.json');
    const entry = (manifest.versions || []).find(v => v.id === version);
    if (!entry) throw new Error('Version de Vanilla no encontrada: ' + version);
    const info = await fetchJson(entry.url);
    const dl = info && info.downloads && info.downloads.server;
    if (!dl || !dl.url) throw new Error('Minecraft Vanilla ' + version + ' no tiene descarga de servidor');
    const minJava = info.javaVersion && info.javaVersion.majorVersion ? Number(info.javaVersion.majorVersion) : null;
    const flags = [
      '-XX:+UseG1GC', '-XX:+ParallelRefProcEnabled', '-XX:MaxGCPauseMillis=200',
      '-XX:+UnlockExperimentalVMOptions', '-XX:+DisableExplicitGC', '-XX:+AlwaysPreTouch',
      '-XX:G1NewSizePercent=30', '-XX:G1MaxNewSizePercent=40', '-XX:G1HeapRegionSize=8M',
      '-XX:G1ReservePercent=20', '-XX:G1HeapWastePercent=5', '-XX:G1MixedGCCountTarget=4',
      '-XX:InitiatingHeapOccupancyPercent=15', '-XX:G1MixedGCLiveThresholdPercent=90',
      '-XX:G1RSetUpdatingPauseTimePercent=5', '-XX:SurvivorRatio=32', '-XX:+PerfDisableSharedMem',
      '-XX:MaxTenuringThreshold=1'
    ];
    return { url: dl.url, filename: 'server.jar', sha1: dl.sha1, java: minJava, flags };
  }

  function mcSlugify(name) {
    const base = String(name || '').toLowerCase().normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 24);
    return base || 'server';
  }

  function propsValue(v) {
    return String(v == null ? '' : v).replace(/[\r\n]+/g, ' ').trim();
  }

  function formatUuidHex(hex) {
    const h = String(hex || '').replace(/-/g, '').toLowerCase();
    if (!/^[0-9a-f]{32}$/.test(h)) return null;
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  }

  function offlineUuid(name) {
    const hash = crypto.createHash('md5').update('OfflinePlayer:' + name, 'utf8').digest();
    hash[6] = (hash[6] & 0x0f) | 0x30;
    hash[8] = (hash[8] & 0x3f) | 0x80;
    return formatUuidHex(hash.toString('hex'));
  }

  function parsePlayerList(raw, label) {
    const arr = Array.isArray(raw) ? raw : String(raw == null ? '' : raw).split(/[\s,;]+/);
    const out = [];
    const seen = new Set();
    for (const item of arr) {
      const n = String(item || '').trim();
      if (!n) continue;
      if (n.length > 32 || !/^[A-Za-z0-9_.-]+$/.test(n)) {
        throw new Error('Nombre de jugador invalido en ' + label + ': ' + n.slice(0, 40));
      }
      const key = n.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(n);
      if (out.length >= 50) break;
    }
    return out;
  }

  async function lookupMojangUuid(name) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6000);
    try {
      const resp = await fetch('https://api.mojang.com/users/profiles/minecraft/' + seg(name), {
        headers: {
          'User-Agent': 'TermuxWebPanel/1.1 (+https://github.com/Pitoria/TermuxWebPanel)',
          'Accept': 'application/json'
        },
        signal: ctrl.signal
      });
      if (resp.status === 404) return { notFound: true };
      if (!resp.ok) return { error: 'HTTP ' + resp.status };
      const j = await resp.json();
      const uuid = formatUuidHex(j && j.id);
      if (!uuid) return { error: 'Respuesta invalida' };
      return { uuid, name: String(j.name || name) };
    } catch (e) {
      return { error: e.message || 'error de red' };
    } finally {
      clearTimeout(timer);
    }
  }

  async function resolvePlayerEntries(names, onlineMode) {
    return Promise.all((names || []).map(async (name) => {
      if (!onlineMode) return { uuid: offlineUuid(name), name };
      const r = await lookupMojangUuid(name);
      if (r.uuid) return { uuid: r.uuid, name: r.name };
      if (r.notFound) throw new Error('Jugador no encontrado en Mojang: ' + name + ' (revisa el nombre o desactiva online-mode)');
      return { uuid: offlineUuid(name), name };
    }));
  }

  function buildOpsJson(players) {
    return JSON.stringify((players || []).map(p => ({
      uuid: p.uuid,
      name: p.name,
      level: 4,
      bypassesPlayerLimit: false
    })), null, 2) + '\n';
  }

  function buildWhitelistJson(players) {
    return JSON.stringify((players || []).map(p => ({
      uuid: p.uuid,
      name: p.name
    })), null, 2) + '\n';
  }

  function buildServerProperties(opts) {
    const optimize = !!opts.optimize;
    const whitelist = !!opts.whitelist;
    const onlineMode = opts.onlineMode !== false;
    const motd = opts.motd ? String(opts.motd) : opts.name;
    return [
      '#Minecraft server properties',
      '#Generado por TermuxWebPanel',
      'level-name=world',
      'server-port=' + opts.port,
      'max-players=' + opts.maxPlayers,
      'difficulty=' + opts.difficulty,
      'gamemode=' + opts.gamemode,
      'motd=' + propsValue(motd),
      'online-mode=' + (onlineMode ? 'true' : 'false'),
      'pvp=true',
      'white-list=' + (whitelist ? 'true' : 'false'),
      'enforce-whitelist=' + (whitelist ? 'true' : 'false'),
      'enable-command-block=false',
      'view-distance=' + (optimize ? 6 : 10),
      'simulation-distance=' + (optimize ? 4 : 10),
      'enable-status=true'
    ].join('\n') + '\n';
  }

  const BUKKIT_YML_OPTIMIZED = [
    '# Generado por TermuxWebPanel (optimizacion para celular)',
    'spawn-limits:',
    '  monsters: 35',
    '  animals: 6',
    '  water-animals: 3',
    '  water-ambient: 6',
    '  water-underground-creature: 2',
    '  axolotls: 2',
    '  ambient: 5',
    'ticks-per:',
    '  animal-spawns: 400',
    '  monster-spawns: 2',
    '  water-spawns: 1',
    '  water-ambient-spawns: 1',
    '  water-underground-creature-spawns: 1',
    '  axolotl-spawns: 1',
    '  ambient-spawns: 1',
    '  autosave: 6000'
  ].join('\n') + '\n';

  function shQuote(v) {
    return "'" + String(v).replace(/'/g, "'\\''") + "'";
  }

  function buildStartScript(opts) {
    const flags = (opts.flags || []).join(' ');
    const javaNote = opts.java || 21;
    return [
      '#!/usr/bin/env bash',
      'set -u',
      'if ! command -v java >/dev/null 2>&1; then',
      '  echo "[TWP] Java no esta instalado. Instala Java ' + javaNote + '+ (ej: pkg install openjdk-' + javaNote + ') y volve a iniciar."',
      '  sleep 30',
      '  exit 1',
      'fi',
      'JAVA_MAJOR=$(java -version 2>&1 | head -n 1 | sed -E \'s/.*version "([0-9]+).*/\\1/\')',
      'if [ -n "$JAVA_MAJOR" ] && [ "$JAVA_MAJOR" -lt ' + javaNote + ' ] 2>/dev/null; then',
      '  echo "[TWP] Aviso: Java $JAVA_MAJOR detectado, se recomienda Java ' + javaNote + '+."',
      'fi',
      'if [ ! -f server.jar ]; then',
      '  echo "[TWP] Descargando ' + opts.label + '..."',
      '  if command -v curl >/dev/null 2>&1; then',
      '    curl -fL --retry 3 --connect-timeout 15 -o server.jar.part ' + shQuote(opts.url) + ' || rm -f server.jar.part',
      '  elif command -v wget >/dev/null 2>&1; then',
      '    wget -O server.jar.part ' + shQuote(opts.url) + ' || rm -f server.jar.part',
      '  else',
      '    echo "[TWP] Falta curl o wget en el dispositivo"',
      '  fi',
      '  [ -f server.jar.part ] && mv server.jar.part server.jar',
      'fi',
      'if [ ! -f server.jar ]; then echo "[TWP] No se pudo descargar el servidor."; sleep 30; exit 1; fi',
      'exec java ' + flags + ' -Xms' + Math.min(Number(opts.memoryMb) || 1024, 512) + 'M -Xmx' + (Number(opts.memoryMb) || 1024) + 'M -jar server.jar nogui'
    ].join('\n') + '\n';
  }

  function normalizeJavaVersion(raw, fallback) {
    const n = Math.round(Number(raw));
    if (Number.isFinite(n) && n >= 8 && n <= 25) return n;
    return fallback || 21;
  }

  function validateDownloadUrl(raw) {
    const s = String(raw == null ? '' : raw).trim();
    if (!s) return { error: 'Falta la URL del servidor' };
    if (s.length > 2000) return { error: 'La URL es demasiado larga (maximo 2000 caracteres)' };
    if (/[\x00-\x1f\x7f]/.test(s)) return { error: 'La URL tiene caracteres invalidos' };
    let u;
    try { u = new URL(s); } catch (e) { return { error: 'La URL no es valida' }; }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      return { error: 'La URL debe empezar con http:// o https://' };
    }
    if (!u.hostname) return { error: 'La URL no es valida' };
    u.hash = '';
    let base = '';
    try { base = decodeURIComponent(String(u.pathname || '').split('/').filter(Boolean).pop() || ''); }
    catch (e) { base = String(u.pathname || '').split('/').pop() || ''; }
    base = cleanJarName(base).replace(/[^A-Za-z0-9._+-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
    if (!base) base = 'server.jar';
    if (!/\.jar$/i.test(base)) base += '.jar';
    return { url: u.toString(), host: u.host, fileName: base };
  }

  function buildCustomStartScript(opts) {
    const memoryMb = Number(opts.memoryMb) || 1024;
    const javaNote = normalizeJavaVersion(opts.java, 21);
    return [
      '#!/usr/bin/env bash',
      'set -u',
      'if ! command -v java >/dev/null 2>&1; then',
      '  echo "[TWP] Java no esta instalado. Instala Java ' + javaNote + '+ (ej: pkg install openjdk-' + javaNote + ') y volve a iniciar."',
      '  sleep 30',
      '  exit 1',
      'fi',
      'JAVA_MAJOR=$(java -version 2>&1 | head -n 1 | sed -E \'s/.*version "([0-9]+).*/\\1/\')',
      'if [ -n "$JAVA_MAJOR" ] && [ "$JAVA_MAJOR" -lt ' + javaNote + ' ] 2>/dev/null; then',
      '  echo "[TWP] Aviso: Java $JAVA_MAJOR detectado, se recomienda Java ' + javaNote + '+."',
      'fi',
      'if [ ! -f server.jar ]; then echo "[TWP] Falta el archivo server.jar."; sleep 30; exit 1; fi',
      'exec java -Xms' + Math.min(memoryMb, 512) + 'M -Xmx' + memoryMb + 'M -jar server.jar nogui'
    ].join('\n') + '\n';
  }

  function tomlString(v) {
    return '"' + String(v == null ? '' : v).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ') + '"';
  }

  function buildPumpkinToml(opts) {
    const diff = { peaceful: 'Peaceful', easy: 'Easy', normal: 'Normal', hard: 'Hard' }[opts.difficulty] || 'Normal';
    const mode = { survival: 'Survival', creative: 'Creative', adventure: 'Adventure', spectator: 'Spectator' }[opts.gamemode] || 'Survival';
    const port = Number(opts.port) || 25565;
    const maxPlayers = Number(opts.maxPlayers) || 20;
    const optimize = !!opts.optimize;
    const onlineMode = opts.onlineMode !== false;
    const whitelist = !!opts.whitelist;
    const motd = opts.motd ? String(opts.motd) : opts.name;
    return [
      '# Generado por TermuxWebPanel',
      'default_difficulty = ' + tomlString(diff),
      'default_gamemode = ' + tomlString(mode),
      'allow_nether = true',
      'allow_end = true',
      'white_list = ' + (whitelist ? 'true' : 'false'),
      'enforce_whitelist = ' + (whitelist ? 'true' : 'false'),
      '',
      '[logging]',
      'enabled = true',
      'level = "info"',
      'color = true',
      'banner = true',
      'timestamp = true',
      'file = "latest.log"',
      '',
      '[networking.java]',
      'enabled = true',
      'address = "0.0.0.0:' + port + '"',
      'online_mode = ' + (onlineMode ? 'true' : 'false'),
      'max_players = ' + maxPlayers,
      'view_distance = ' + (optimize ? 6 : 10),
      'simulation_distance = ' + (optimize ? 4 : 10),
      'motd = ' + tomlString(motd),
      '',
      '[networking.bedrock]',
      'enabled = false',
      '',
      '[networking.bedrock.nethernet]',
      'enabled = false',
      '',
      '[plugins]',
      'enabled = true',
      'allow_unsigned = true'
    ].join('\n') + '\n';
  }

  function buildPumpkinStartScript(opts) {
    const lines = [
      '#!/usr/bin/env bash',
      'set -u',
      'if [ ! -f pumpkin ]; then',
      '  echo "[TWP] Descargando ' + opts.label + '..."',
      '  if command -v curl >/dev/null 2>&1; then',
      '    curl -fL --retry 3 --connect-timeout 15 -o pumpkin.part ' + shQuote(opts.url) + ' || rm -f pumpkin.part',
      '  elif command -v wget >/dev/null 2>&1; then',
      '    wget -O pumpkin.part ' + shQuote(opts.url) + ' || rm -f pumpkin.part',
      '  else',
      '    echo "[TWP] Falta curl o wget en el dispositivo"',
      '  fi'
    ];
    if (opts.sha256) {
      lines.push('  if [ -f pumpkin.part ] && command -v sha256sum >/dev/null 2>&1; then');
      lines.push('    echo ' + shQuote(opts.sha256 + '  pumpkin.part') + ' | sha256sum -c - >/dev/null 2>&1 || rm -f pumpkin.part');
      lines.push('  fi');
    }
    lines.push(
      '  [ -f pumpkin.part ] && chmod +x pumpkin.part && mv pumpkin.part pumpkin',
      'fi',
      'if [ ! -f pumpkin ]; then echo "[TWP] No se pudo descargar el servidor."; sleep 30; exit 1; fi',
      'exec ./pumpkin'
    );
    return lines.join('\n') + '\n';
  }

  function agentFileOp(agent, op, relPath, extra) {
    return agentRequest(agent, {
      type: 'file_op',
      op,
      path: relPath,
      ...(extra || {}),
      reqId: 'mcw_' + newReqId()
    }, 20000);
  }

  // ---------- Ajustes de servidores Minecraft existentes ----------

  function resolveLocalDir(dir) {
    const d = String(dir || '');
    if (d === '~' || d.startsWith('~/') || d.startsWith('~\\')) {
      return path.join(os.homedir(), d.slice(1).replace(/^[\\/]/, ''));
    }
    if (path.isAbsolute(d)) return d;
    return path.join(os.homedir(), d);
  }

  function remoteJoin(dir, name) {
    const base = String(dir || '').replace(/\/+$/, '');
    return base ? base + '/' + name : name;
  }

  function fileOpsFor(srv) {
    if (srv.agentId) {
      const agent = getAgent(srv.agentId);
      if (!agent) throw new Error('El agente ' + srv.agentId + ' está desconectado');
      return {
        read: (rel) => agentFileOp(agent, 'read_text', remoteJoin(srv.directory, rel)).then(r => r.content || ''),
        write: (rel, content) => agentFileOp(agent, 'write_text', remoteJoin(srv.directory, rel), { content }),
        mkdir: (rel) => agentFileOp(agent, 'mkdir', remoteJoin(srv.directory, rel)),
        remove: (rel) => agentFileOp(agent, 'delete', remoteJoin(srv.directory, rel))
      };
    }
    const base = resolveLocalDir(srv.directory);
    return {
      read: async (rel) => fs.readFileSync(path.join(base, rel), 'utf8'),
      write: async (rel, content) => {
        const p = path.join(base, rel);
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, content, 'utf8');
      },
      mkdir: async (rel) => { fs.mkdirSync(path.join(base, rel), { recursive: true }); },
      remove: async (rel) => {
        try { fs.unlinkSync(path.join(base, rel)); }
        catch (e) { if (e.code !== 'ENOENT') throw e; }
      }
    };
  }

  async function readTextSafe(ops, rel) {
    try { return await ops.read(rel); } catch (e) { return null; }
  }

  function parseProps(text) {
    const map = {};
    String(text || '').split(/\r?\n/).forEach(line => {
      const t = line.trim();
      if (!t || t.startsWith('#') || t.startsWith('!')) return;
      const i = t.indexOf('=');
      if (i < 0) return;
      map[t.slice(0, i).trim()] = t.slice(i + 1).trim();
    });
    return map;
  }

  function updateProps(text, updates) {
    const lines = String(text || '').split(/\r?\n/);
    const remaining = { ...updates };
    const out = lines.map(line => {
      const t = line.trim();
      if (!t || t.startsWith('#') || t.startsWith('!')) return line;
      const i = line.indexOf('=');
      if (i < 0) return line;
      const key = line.slice(0, i).trim();
      if (Object.prototype.hasOwnProperty.call(remaining, key)) {
        const val = remaining[key];
        delete remaining[key];
        return key + '=' + val;
      }
      return line;
    });
    while (out.length && out[out.length - 1] === '') out.pop();
    Object.keys(remaining).forEach(k => out.push(k + '=' + remaining[k]));
    return out.join('\n') + '\n';
  }

  function stripTomlComment(s) {
    let inStr = false, esc = false;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (inStr) {
        if (esc) esc = false;
        else if (c === '\\') esc = true;
        else if (c === '"') inStr = false;
      } else {
        if (c === '"') inStr = true;
        else if (c === '#') return s.slice(0, i);
      }
    }
    return s;
  }

  function parseTomlScalar(raw) {
    const s = stripTomlComment(String(raw || '')).trim();
    if (/^"(?:[^"\\]|\\.)*"$/.test(s)) {
      try { return JSON.parse(s); } catch (e) { return s.slice(1, -1); }
    }
    if (/^'.*'$/.test(s)) return s.slice(1, -1);
    if (s === 'true') return true;
    if (s === 'false') return false;
    if (/^-?\d+(?:\.\d+)?$/.test(s)) return Number(s);
    return s;
  }

  function parsePumpkinToml(text) {
    const res = { top: {}, networkingJava: {} };
    let section = '';
    String(text || '').split(/\r?\n/).forEach(line => {
      const t = line.trim();
      if (!t || t.startsWith('#')) return;
      const m = t.match(/^\[([^\]]+)\]/);
      if (m) { section = m[1].trim(); return; }
      const eq = t.indexOf('=');
      if (eq < 0) return;
      const key = t.slice(0, eq).trim();
      const val = parseTomlScalar(t.slice(eq + 1));
      if (!section) res.top[key] = val;
      else if (section === 'networking.java') res.networkingJava[key] = val;
    });
    return res;
  }

  function upsertTomlKeys(text, updates) {
    const lines = String(text || '').split(/\r?\n/);
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    const found = {};
    Object.keys(updates).forEach(sec => { found[sec] = {}; });
    let section = '';
    for (let i = 0; i < lines.length; i++) {
      const t = lines[i].trim();
      if (!t || t.startsWith('#')) continue;
      const m = t.match(/^\[([^\]]+)\]/);
      if (m) { section = m[1].trim(); continue; }
      const eq = t.indexOf('=');
      if (eq < 0) continue;
      const key = t.slice(0, eq).trim();
      if (updates[section] && Object.prototype.hasOwnProperty.call(updates[section], key)) {
        lines[i] = key + ' = ' + String(updates[section][key]);
        found[section][key] = true;
      }
    }
    Object.keys(updates).forEach(sec => {
      const missing = Object.keys(updates[sec]).filter(k => !found[sec][k]);
      if (!missing.length) return;
      const newLines = missing.map(k => k + ' = ' + String(updates[sec][k]));
      if (!sec) {
        let idx = lines.findIndex(l => /^\s*\[/.test(l));
        if (idx < 0) idx = lines.length;
        lines.splice(idx, 0, ...newLines);
      } else {
        let start = lines.findIndex(l => {
          const m = l.trim().match(/^\[([^\]]+)\]/);
          return m && m[1].trim() === sec;
        });
        if (start < 0) {
          while (lines.length && lines[lines.length - 1] === '') lines.pop();
          lines.push('', '[' + sec + ']', ...newLines);
        } else {
          let end = lines.length;
          for (let i = start + 1; i < lines.length; i++) {
            if (/^\s*\[/.test(lines[i])) { end = i; break; }
          }
          let ins = end;
          while (ins > start + 1 && lines[ins - 1].trim() === '') ins--;
          lines.splice(ins, 0, ...newLines);
        }
      }
    });
    return lines.join('\n') + '\n';
  }

  function parseJsonPlayers(text) {
    if (!text) return [];
    try {
      const arr = JSON.parse(text);
      if (!Array.isArray(arr)) return [];
      return arr.map(p => String((p && p.name) || '').trim()).filter(Boolean);
    } catch (e) { return []; }
  }

  async function readServerSettings(srv) {
    const ops = fileOpsFor(srv);
    const propsText = await readTextSafe(ops, 'server.properties');
    const pumpkinText = await readTextSafe(ops, 'pumpkin.toml');
    let type = srv.type || '';
    if (type === 'pumpkin' || (!type && pumpkinText != null && propsText == null)) {
      if (pumpkinText == null) throw new Error('No se encontro pumpkin.toml en el servidor');
      const parsed = parsePumpkinToml(pumpkinText);
      const ji = parsed.networkingJava || {};
      const top = parsed.top || {};
      const view = Number.isFinite(ji.view_distance) ? ji.view_distance : 16;
      const sim = Number.isFinite(ji.simulation_distance) ? ji.simulation_distance : 16;
      const opsNames = parseJsonPlayers(await readTextSafe(ops, 'data/ops.json'));
      const wlNames = parseJsonPlayers(await readTextSafe(ops, 'data/whitelist.json'));
      const motd = typeof ji.motd === 'string' && ji.motd ? ji.motd : (srv.motd || srv.name || '');
      const portMatch = String(ji.address || '').match(/:(\d{1,5})\s*$/);
      const parsedPort = portMatch ? Number(portMatch[1]) : 25565;
      const port = Number.isFinite(parsedPort) && parsedPort >= 1 && parsedPort <= 65535 ? parsedPort : 25565;
      return {
        type: 'pumpkin',
        port,
        motd,
        onlineMode: ji.online_mode !== false,
        whitelist: top.white_list === true || top.enforce_whitelist === true,
        whitelistPlayers: wlNames.join(', '),
        ops: opsNames.join(', '),
        optimize: view <= 6 && sim <= 4,
        viewDistance: view,
        simulationDistance: sim
      };
    }
    if (propsText == null) {
      throw new Error('No se encontraron archivos de configuracion de Minecraft');
    }
    const props = parseProps(propsText);
    const view = Number(props['view-distance']);
    const sim = Number(props['simulation-distance']);
    const v = Number.isFinite(view) && view > 0 ? view : 10;
    const s = Number.isFinite(sim) && sim > 0 ? sim : 10;
    const opsNames = parseJsonPlayers(await readTextSafe(ops, 'ops.json'));
    const wlNames = parseJsonPlayers(await readTextSafe(ops, 'whitelist.json'));
    const parsedPort = Number(props['server-port']);
    const port = Number.isFinite(parsedPort) && parsedPort >= 1 && parsedPort <= 65535 ? parsedPort : 25565;
    return {
      type: type || 'paper',
      port,
      motd: props.motd || srv.motd || srv.name || '',
      onlineMode: props['online-mode'] !== 'false',
      whitelist: props['white-list'] === 'true',
      whitelistPlayers: wlNames.join(', '),
      ops: opsNames.join(', '),
      optimize: v <= 6 && s <= 4,
      viewDistance: v,
      simulationDistance: s
    };
  }

  const legacyPortCache = new Map();

  async function effectivePort(srv) {
    const direct = Number(srv && srv.port);
    if (Number.isFinite(direct) && direct >= 1 && direct <= 65535) return direct;
    const key = [(srv && srv.id) || '', (srv && srv.agentId) || '', (srv && srv.directory) || ''].join('|');
    if (legacyPortCache.has(key)) return legacyPortCache.get(key);
    let found = null;
    try {
      const st = await readServerSettings(srv);
      const p = Number(st && st.port);
      if (Number.isFinite(p) && p >= 1 && p <= 65535) found = p;
    } catch (e) { /* sin datos: se reintenta despues */ }
    if (found) legacyPortCache.set(key, found);
    return found;
  }

  // ---------- Rutas ----------

  // Versiones disponibles para el mago
  router.get('/wizard/versions', async (req, res) => {
    const type = String(req.query.type || '').toLowerCase();
    if (type !== 'paper' && type !== 'vanilla' && type !== 'pumpkin') return res.status(400).json({ error: 'Tipo invalido' });
    try {
      const data = type === 'paper' ? await getPaperVersions() : type === 'pumpkin' ? await getPumpkinVersions() : await getVanillaVersions();
      res.json(data);
    } catch (e) {
      res.status(502).json({ error: 'No se pudieron obtener las versiones: ' + e.message });
    }
  });

  // Subida de jar propio: reserva carpeta y devuelve un id de subida
  router.post('/wizard/custom/init', requireAdmin, async (req, res) => {
    try {
      pruneJarUploads();
      const body = req.body || {};
      const agentId = String(body.agentId || '').trim();
      const name = String(body.name || '').trim().slice(0, 40);
      const jarName = cleanJarName(body.jarName || '');
      const jarSize = Number(body.jarSize);
      if (!agentId) return res.status(400).json({ success: false, error: 'Elegi un dispositivo' });
      if (!name) return res.status(400).json({ success: false, error: 'Falta el nombre del servidor' });
      if (!jarName || !/\.jar$/i.test(jarName)) {
        return res.status(400).json({ success: false, error: 'El archivo del servidor debe ser un .jar valido' });
      }
      if (!Number.isFinite(jarSize) || jarSize <= 0) {
        return res.status(400).json({ success: false, error: 'El archivo esta vacio' });
      }
      if (jarSize > JAR_MAX_BYTES) {
        return res.status(400).json({ success: false, error: 'El jar supera el maximo de ' + Math.round(JAR_MAX_BYTES / 1048576) + ' MB' });
      }
      const agent = getAgent(agentId);
      if (!agent) return res.status(400).json({ success: false, error: 'El dispositivo no esta conectado' });
      const current = getGameServersConfig();
      const portRaw = Number(body.port);
      if (Number.isFinite(portRaw) && portRaw >= 1024 && portRaw <= 65535) {
        for (const s of current.filter(s => (s.agentId || '') === agentId)) {
          if ((await effectivePort(s)) === portRaw) {
            return res.status(409).json({ success: false, error: 'El puerto ' + portRaw + ' ya está en uso por "' + (s.name || s.id) + '" en ese dispositivo' });
          }
        }
      }
      const slug = allocateSlug(current, name);
      const relDir = 'mc-servers/' + slug;
      const uploadId = 'jar_' + crypto.randomBytes(12).toString('hex');
      jarUploads.set(uploadId, {
        agentId,
        name,
        slug,
        relDir,
        jarName,
        jarSize: Math.round(jarSize),
        received: 0,
        createdAt: Date.now()
      });
      try {
        await agentFileOp(agent, 'mkdir', relDir);
      } catch (e) {
        jarUploads.delete(uploadId);
        throw e;
      }
      res.json({ success: true, uploadId, slug, relDir, chunkBytes: JAR_CHUNK_BYTES });
    } catch (e) {
      res.status(500).json({ success: false, error: e.message || 'No se pudo preparar la subida' });
    }
  });

  // Subida de jar propio: un chunk binario por request (application/octet-stream)
  router.post('/wizard/custom/chunk', requireAdmin, async (req, res) => {
    try {
      pruneJarUploads();
      const uploadId = String(req.query.uploadId || '');
      const up = jarUploads.get(uploadId);
      if (!up) return res.status(400).json({ success: false, error: 'La subida expiro o no existe' });
      const offset = Number(req.query.offset);
      if (!Number.isFinite(offset) || offset !== up.received) {
        return res.status(409).json({ success: false, error: 'Chunk fuera de orden (esperado ' + up.received + ')' });
      }
      const chunks = [];
      let total = 0;
      let tooBig = false;
      for await (const chunk of req) {
        total += chunk.length;
        if (total > JAR_CHUNK_BYTES) { tooBig = true; continue; }
        chunks.push(chunk);
      }
      if (tooBig) return res.status(413).json({ success: false, error: 'Chunk demasiado grande' });
      const buf = chunks.length ? Buffer.concat(chunks) : Buffer.alloc(0);
      if (!buf.length) return res.status(400).json({ success: false, error: 'Chunk vacio' });
      if (up.received + buf.length > up.jarSize) {
        return res.status(400).json({ success: false, error: 'El archivo supera el tamano declarado' });
      }
      const agent = getAgent(up.agentId);
      if (!agent) return res.status(400).json({ success: false, error: 'El dispositivo se desconecto' });
      await agentFileOp(agent, 'upload_chunk', up.relDir + '/server.jar', { chunk: buf.toString('base64'), offset: up.received });
      up.received += buf.length;
      up.updatedAt = Date.now();
      res.json({ success: true, received: up.received });
    } catch (e) {
      if (!res.headersSent) res.status(500).json({ success: false, error: e.message || 'No se pudo subir el chunk' });
    }
  });

  // Cancelar una subida de jar en curso
  router.delete('/wizard/custom/:uploadId', requireAdmin, async (req, res) => {
    const up = jarUploads.get(req.params.uploadId);
    if (!up) return res.json({ success: true });
    jarUploads.delete(req.params.uploadId);
    try {
      const agent = getAgent(up.agentId);
      if (agent) await agentFileOp(agent, 'delete', up.relDir);
    } catch (e) { /* limpieza best effort */ }
    res.json({ success: true });
  });

  // Crear servidor Minecraft (instala archivos y lo inicia en tmux)
  router.post('/wizard/create', requireAdmin, async (req, res) => {
    try {
      const body = req.body || {};
      const agentId = String(body.agentId || '').trim();
      const name = String(body.name || '').trim().slice(0, 40);
      const type = String(body.type || '').toLowerCase();
      const rawVersion = String(body.version || '').trim();
      const isCustom = type === 'custom';
      const isUrl = type === 'url';
      const version = isCustom ? 'custom' : isUrl ? 'url' : rawVersion;
      let memoryMb = Math.round(Number(body.memoryMb));
      let port = Math.round(Number(body.port));
      let maxPlayers = Math.round(Number(body.maxPlayers));
      const difficulty = ['peaceful', 'easy', 'normal', 'hard'].includes(body.difficulty) ? body.difficulty : 'normal';
      const gamemode = ['survival', 'creative', 'adventure', 'spectator'].includes(body.gamemode) ? body.gamemode : 'survival';
      let motd = String(body.motd == null ? '' : body.motd).replace(/[\r\n]+/g, ' ').trim().slice(0, 100);
      if (!motd) motd = name;
      const onlineMode = !(body.onlineMode === false || body.onlineMode === 'false');
      const whitelist = !!(body.whitelist === true || body.whitelist === 'true');
      const optimize = !(body.optimize === false || body.optimize === 'false' || body.perf === 'default' || body.mode === 'default');

      if (!agentId) return res.status(400).json({ success: false, error: 'Elegi un dispositivo' });
      if (!name) return res.status(400).json({ success: false, error: 'Falta el nombre del servidor' });
      if (type !== 'paper' && type !== 'vanilla' && type !== 'pumpkin' && type !== 'custom' && type !== 'url') return res.status(400).json({ success: false, error: 'Tipo de servidor invalido' });
      if (!isCustom && !isUrl && !/^[A-Za-z0-9._+-]+$/.test(version)) return res.status(400).json({ success: false, error: 'Version invalida' });
      let jarName = '';
      let jarSizeReq = 0;
      let customUp = null;
      let customUploadId = '';
      if (isCustom) {
        pruneJarUploads();
        customUploadId = String(body.uploadId || '');
        customUp = jarUploads.get(customUploadId) || null;
        if (!customUp) {
          return res.status(400).json({ success: false, error: 'La subida del jar no existe o expiro. Volve a intentar.' });
        }
        if (customUp.agentId !== agentId) {
          return res.status(400).json({ success: false, error: 'El jar se subio a otro dispositivo' });
        }
        if (customUp.received !== customUp.jarSize) {
          return res.status(400).json({ success: false, error: 'El jar no termino de subirse' });
        }
        jarName = customUp.jarName;
        jarSizeReq = customUp.jarSize;
        if (!jarName || !/\.jar$/i.test(jarName)) {
          return res.status(400).json({ success: false, error: 'El archivo del servidor debe ser un .jar valido' });
        }
        if (jarSizeReq > JAR_MAX_BYTES) {
          return res.status(400).json({ success: false, error: 'El jar supera el maximo de ' + Math.round(JAR_MAX_BYTES / 1048576) + ' MB' });
        }
      }
      let urlInfo = null;
      if (isUrl) {
        urlInfo = validateDownloadUrl(body.url);
        if (urlInfo.error) return res.status(400).json({ success: false, error: urlInfo.error });
      }
      const customJava = isCustom ? normalizeJavaVersion(body.javaVersion, 21) : 21;
      if (!Number.isFinite(memoryMb)) memoryMb = 1024;
      memoryMb = Math.max(256, Math.min(16384, Math.round(memoryMb / 128) * 128));
      if (!Number.isFinite(port)) port = 25565;
      if (port < 1024 || port > 65535) return res.status(400).json({ success: false, error: 'Puerto invalido (1024-65535)' });
      if (!Number.isFinite(maxPlayers)) maxPlayers = 20;
      maxPlayers = Math.max(1, Math.min(200, maxPlayers));

      let opNames = [];
      let wlNames = [];
      try {
        opNames = parsePlayerList(body.ops, 'ops');
        wlNames = whitelist ? parsePlayerList(body.whitelistPlayers, 'whitelist') : [];
      } catch (e) {
        return res.status(400).json({ success: false, error: e.message });
      }
      if (whitelist && wlNames.length === 0) {
        return res.status(400).json({ success: false, error: 'La whitelist esta activada pero no tiene jugadores' });
      }

      const agent = getAgent(agentId);
      if (!agent) return res.status(400).json({ success: false, error: 'El dispositivo no esta conectado' });

      const current = getGameServersConfig();
      const sameDevice = current.filter(s => (s.agentId || '') === agentId);
      let portOwner = null;
      for (const s of sameDevice) {
        const ep = await effectivePort(s);
        if (ep === port) { portOwner = s; break; }
      }
      if (portOwner) {
        return res.status(409).json({ success: false, error: 'El puerto ' + port + ' ya está en uso por "' + (portOwner.name || portOwner.id) + '" en ese dispositivo' });
      }

      let opsPlayers = [];
      let wlPlayers = [];
      try {
        opsPlayers = await resolvePlayerEntries(opNames, onlineMode);
        wlPlayers = await resolvePlayerEntries(wlNames, onlineMode);
      } catch (e) {
        return res.status(400).json({ success: false, error: e.message });
      }

      const dl = isCustom
        ? { url: null, filename: 'server.jar', java: customJava, flags: [] }
        : isUrl
          ? { url: urlInfo.url, filename: urlInfo.fileName, java: 21, flags: [] }
          : type === 'paper' ? await resolvePaperDownload(version) : type === 'pumpkin' ? await resolvePumpkinDownload(version) : await resolveVanillaDownload(version);

      let slug;
      if (customUp) {
        slug = customUp.slug;
        if (current.some(s => s.id === 'mc-' + slug || s.tmuxSession === 'mc-' + slug)) {
          return res.status(409).json({ success: false, error: 'El nombre ya esta en uso, elegi otro' });
        }
      } else {
        slug = allocateSlug(current, name);
      }
      const id = 'mc-' + slug;
      const session = id;
      const relDir = 'mc-servers/' + slug;
      const startCommand = 'bash start.sh';
      const label = isCustom
        ? ('Tu jar ' + jarName)
        : isUrl
          ? ('URL ' + urlInfo.fileName)
          : (type === 'paper' ? 'Paper' : type === 'pumpkin' ? 'Pumpkin' : 'Vanilla') + ' ' + version;

      let files;
      if (type === 'pumpkin') {
        files = {
          'pumpkin.toml': buildPumpkinToml({ name, motd, port, maxPlayers, difficulty, gamemode, onlineMode, whitelist, optimize }),
          'start.sh': buildPumpkinStartScript({ url: dl.url, label, sha256: dl.sha256 })
        };
        if (opsPlayers.length) files['data/ops.json'] = buildOpsJson(opsPlayers);
        if (whitelist) files['data/whitelist.json'] = buildWhitelistJson(wlPlayers);
      } else {
        files = {
          'eula.txt': 'eula=true\n',
          'server.properties': buildServerProperties({ name, motd, port, maxPlayers, difficulty, gamemode, onlineMode, whitelist, optimize }),
          'start.sh': isCustom
            ? buildCustomStartScript({ memoryMb, java: customJava })
            : buildStartScript({ url: dl.url, label, version, flags: dl.flags, java: dl.java, memoryMb })
        };
        if (opsPlayers.length) files['ops.json'] = buildOpsJson(opsPlayers);
        if (whitelist) files['whitelist.json'] = buildWhitelistJson(wlPlayers);
        if (type === 'paper' && optimize) files['bukkit.yml'] = BUKKIT_YML_OPTIMIZED;
      }

      await agentFileOp(agent, 'mkdir', relDir);
      if (type === 'pumpkin' && (opsPlayers.length || whitelist)) {
        await agentFileOp(agent, 'mkdir', relDir + '/data');
      }
      for (const fname of Object.keys(files)) {
        await agentFileOp(agent, 'write_text', relDir + '/' + fname, { content: files[fname] });
      }

      await agentRequest(agent, {
        type: 'tmux_op',
        action: 'start',
        session,
        startCommand: 'cd "' + relDir + '" && ' + startCommand,
        reqId: 'mcw_' + newReqId()
      }, 20000);

      const entry = {
        id,
        name,
        agentId,
        tmuxSession: session,
        startCommand,
        stopCommand: 'stop',
        directory: relDir,
        type,
        version,
        port,
        memoryMb,
        maxPlayers,
        difficulty,
        gamemode,
        motd,
        onlineMode,
        whitelist,
        whitelistPlayers: wlPlayers.map(p => p.name),
        ops: opsPlayers.map(p => p.name),
        optimized: optimize,
        java: dl.java || null,
        ...(isCustom ? { jarName, jarSize: jarSizeReq } : {}),
        ...(isUrl ? { jarName: urlInfo.fileName, sourceHost: urlInfo.host } : {}),
        createdAt: new Date().toISOString()
      };
      current.push(entry);
      saveGameServersConfig(current);
      if (customUp) jarUploads.delete(customUploadId);
      logAudit(req, 'game_server_created', {
        agent: agentId,
        target: name + ' (' + session + ')',
        detail: label + ' - ' + memoryMb + ' MB - puerto ' + port + (optimize ? ' - optimizado' : ' - predeterminado')
      });
      res.json({ success: true, server: entry, directory: relDir, java: dl.java || null });
    } catch (e) {
      res.status(500).json({ success: false, error: e.message || 'No se pudo crear el servidor' });
    }
  });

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

  // GET configuración (completa puertos faltantes de configs viejas)
  router.get('/', async (req, res) => {
    const servers = getGameServersConfig();
    await Promise.all(servers.map(async (s) => {
      const p = await effectivePort(s);
      if (p) s.port = p;
    }));
    res.json(servers);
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

  // GET ajustes de un servidor Minecraft (leidos de los archivos reales)
  router.get('/:id/settings', requireAdmin, async (req, res) => {
    const srv = findServer(req.params.id);
    if (!srv) return res.status(404).json({ success: false, error: 'Server not found' });
    try {
      const settings = await readServerSettings(srv);
      settings.id = srv.id;
      settings.name = srv.name || srv.id;
      res.json({ success: true, available: true, settings });
    } catch (e) {
      const msg = e.message || 'No se pudieron leer los ajustes';
      if (/No se encontr/.test(msg)) {
        return res.json({ success: true, available: false, error: msg });
      }
      res.status(502).json({ success: false, error: msg });
    }
  });

  // PUT ajustes de un servidor Minecraft (escribe server.properties / pumpkin.toml / listas / bukkit.yml)
  router.put('/:id/settings', requireAdmin, async (req, res) => {
    const servers = getGameServersConfig();
    const srv = servers.find(s => s.id === req.params.id);
    if (!srv) return res.status(404).json({ success: false, error: 'Server not found' });
    if (!srv.directory) return res.status(400).json({ success: false, error: 'El servidor no tiene directorio configurado' });

    const body = req.body || {};
    let current;
    try {
      current = await readServerSettings(srv);
    } catch (e) {
      return res.status(400).json({ success: false, error: e.message });
    }
    if (srv.agentId && !getAgent(srv.agentId)) {
      return res.status(400).json({ success: false, error: 'El agente ' + srv.agentId + ' está desconectado' });
    }

    const name = srv.name || srv.id;
    const motd = (propsValue(body.motd == null ? current.motd : body.motd).slice(0, 100)) || name;
    const onlineMode = !(body.onlineMode === false || body.onlineMode === 'false');
    const whitelist = !!(body.whitelist === true || body.whitelist === 'true');
    const optimize = !(body.optimize === false || body.optimize === 'false' || body.perf === 'default');

    let opNames = [];
    let wlNames = [];
    try {
      opNames = parsePlayerList(body.ops == null ? current.ops : body.ops, 'ops');
      wlNames = parsePlayerList(body.whitelistPlayers == null ? current.whitelistPlayers : body.whitelistPlayers, 'whitelist');
    } catch (e) {
      return res.status(400).json({ success: false, error: e.message });
    }
    if (whitelist && wlNames.length === 0) {
      return res.status(400).json({ success: false, error: 'La whitelist esta activada pero no tiene jugadores' });
    }

    let opsPlayers = [];
    let wlPlayers = [];
    try {
      opsPlayers = await resolvePlayerEntries(opNames, onlineMode);
      wlPlayers = await resolvePlayerEntries(wlNames, onlineMode);
    } catch (e) {
      return res.status(400).json({ success: false, error: e.message });
    }

    let fileOps;
    try {
      fileOps = fileOpsFor(srv);
      if (current.type === 'pumpkin') {
        const text = await fileOps.read('pumpkin.toml');
        const updated = upsertTomlKeys(text, {
          '': {
            white_list: whitelist ? 'true' : 'false',
            enforce_whitelist: whitelist ? 'true' : 'false'
          },
          'networking.java': {
            online_mode: onlineMode ? 'true' : 'false',
            view_distance: String(optimize ? 6 : 10),
            simulation_distance: String(optimize ? 4 : 10),
            motd: tomlString(motd)
          }
        });
        await fileOps.write('pumpkin.toml', updated);
        await fileOps.mkdir('data');
        await fileOps.write('data/ops.json', buildOpsJson(opsPlayers));
        await fileOps.write('data/whitelist.json', buildWhitelistJson(wlPlayers));
      } else {
        const text = await fileOps.read('server.properties');
        const updated = updateProps(text, {
          motd: propsValue(motd),
          'online-mode': onlineMode ? 'true' : 'false',
          'white-list': whitelist ? 'true' : 'false',
          'enforce-whitelist': whitelist ? 'true' : 'false',
          'view-distance': String(optimize ? 6 : 10),
          'simulation-distance': String(optimize ? 4 : 10)
        });
        await fileOps.write('server.properties', updated);
        await fileOps.write('ops.json', buildOpsJson(opsPlayers));
        await fileOps.write('whitelist.json', buildWhitelistJson(wlPlayers));
        if (current.type === 'paper') {
          const existingBukkit = await readTextSafe(fileOps, 'bukkit.yml');
          if (optimize) {
            if (existingBukkit == null) await fileOps.write('bukkit.yml', BUKKIT_YML_OPTIMIZED);
          } else if (existingBukkit != null && existingBukkit.trim() === BUKKIT_YML_OPTIMIZED.trim()) {
            await fileOps.remove('bukkit.yml');
          }
        }
      }
    } catch (e) {
      return res.status(500).json({ success: false, error: 'No se pudieron guardar los archivos: ' + e.message });
    }

    if (!srv.type) srv.type = current.type;
    srv.motd = motd;
    srv.onlineMode = onlineMode;
    srv.whitelist = whitelist;
    srv.whitelistPlayers = wlPlayers.map(p => p.name);
    srv.ops = opsPlayers.map(p => p.name);
    srv.optimized = optimize;
    srv.updatedAt = new Date().toISOString();
    saveGameServersConfig(servers);

    logAudit(req, 'game_server_settings_updated', {
      agent: srv.agentId || 'local',
      target: name + (srv.tmuxSession ? ' (' + srv.tmuxSession + ')' : ''),
      detail: 'online-mode=' + (onlineMode ? 'on' : 'off') +
        ' - whitelist=' + (whitelist ? 'on (' + wlPlayers.length + ')' : 'off') +
        ' - ops=' + (opsPlayers.length ? opsPlayers.map(p => p.name).join(',') : 'ninguno') +
        ' - ' + (optimize ? 'optimizado' : 'predeterminado')
    });

    res.json({
      success: true,
      settings: {
        id: srv.id,
        name,
        type: current.type,
        motd,
        onlineMode,
        whitelist,
        whitelistPlayers: wlPlayers.map(p => p.name).join(', '),
        ops: opsPlayers.map(p => p.name).join(', '),
        optimize
      }
    });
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
        const relDir = !!srv.directory && !path.isAbsolute(srv.directory) && !srv.directory.startsWith('~');
        let effectiveStart = srv.startCommand;
        if (relDir && effectiveStart && !/^cd\s/.test(effectiveStart)) {
          effectiveStart = 'cd "' + srv.directory.replace(/"/g, '\\"') + '" && ' + effectiveStart;
        }
        const r = await agentRequest(agent, {
          type: 'tmux_op',
          action: action === 'command' ? 'send' : action,
          session: srv.tmuxSession,
          command: action === 'command' ? command : undefined,
          startCommand: effectiveStart,
          stopCommand: srv.stopCommand,
          directory: relDir ? '' : srv.directory,
          reqId: newReqId()
        }, 40000);
        logAudit(req, 'game_server_action', { agent: actionAgent, target: actionTarget, detail: actionDetail });
        return res.json({ success: true, result: r });
      } catch (e) {
        logAudit(req, 'game_server_action', { agent: actionAgent, target: actionTarget, detail: actionDetail + ' (error: ' + e.message + ')' });
        return res.json({ success: false, error: e.message });
      }
    }

    const localDir = (srv.directory && !path.isAbsolute(srv.directory) && !srv.directory.startsWith('~')) ? path.join(os.homedir(), srv.directory) : srv.directory;
    try {
      if (action === 'start') {
        await execPromise(`tmux new-session -d -s ${srv.tmuxSession} -c ${localDir} "${srv.startCommand}"`);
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
            exec(`tmux new-session -d -s ${srv.tmuxSession} -c ${localDir} "${srv.startCommand}"`).catch(() => {});
          }, 3000);
        } else {
          await execPromise(`tmux kill-session -t ${srv.tmuxSession}`);
          await execPromise(`tmux new-session -d -s ${srv.tmuxSession} -c ${localDir} "${srv.startCommand}"`);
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

  // AUTO-RESTART SCHEDULE
  const lastAutoRestartByServer = new Map();
  router.put('/:id/auto-restart', requireAdmin, (req, res) => {
    const servers = getGameServersConfig();
    const srv = servers.find(s => s.id === req.params.id);
    if (!srv) return res.status(404).json({ success: false, error: 'Server not found' });
    const enabled = Boolean(req.body && req.body.enabled);
    const time = String((req.body && req.body.time) || '05:00').trim();
    if (!/^\d{2}:\d{2}$/.test(time)) {
      return res.status(400).json({ success: false, error: 'Formato de hora inválido (HH:MM)' });
    }
    srv.autoRestart = { enabled, time };
    lastAutoRestartByServer.delete(srv.id);
    saveGameServersConfig(servers);
    res.json({ success: true, autoRestart: srv.autoRestart });
  });

  setInterval(async () => {
    try {
      const now = new Date();
      const hhmm = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
      const today = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
      const servers = getGameServersConfig();
      for (const srv of servers) {
        if (!srv.autoRestart || !srv.autoRestart.enabled || srv.autoRestart.time !== hhmm) continue;
        if (lastAutoRestartByServer.get(srv.id) === today) continue;
        lastAutoRestartByServer.set(srv.id, today);
        if (!srv.agentId) continue;
        const agent = getAgent(srv.agentId);
        if (!agent) continue;
        const relDir = !!srv.directory && !path.isAbsolute(srv.directory) && !srv.directory.startsWith('~');
        let effectiveStart = srv.startCommand;
        if (relDir && effectiveStart && !/^cd\s/.test(effectiveStart)) {
          effectiveStart = 'cd "' + srv.directory.replace(/"/g, '\\"') + '" && ' + effectiveStart;
        }
        try {
          await agentRequest(agent, {
            type: 'tmux_op',
            action: 'stop',
            session: srv.tmuxSession,
            stopCommand: srv.stopCommand,
            directory: relDir ? '' : srv.directory,
            reqId: newReqId()
          }, 40000);
          setTimeout(() => {
            const ag = getAgent(srv.agentId);
            if (!ag) return;
            agentRequest(ag, {
              type: 'tmux_op',
              action: 'start',
              session: srv.tmuxSession,
              startCommand: effectiveStart,
              directory: relDir ? '' : srv.directory,
              reqId: newReqId()
            }, 40000).catch(() => {});
          }, 15000);
        } catch (e) {
          console.error('Auto-restart error for', srv.id, e.message);
        }
      }
    } catch {}
  }, 60000);

  return router;
};
