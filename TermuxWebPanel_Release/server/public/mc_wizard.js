// ==========================================
// MAGO: NUEVO SERVIDOR MINECRAFT
// ==========================================
(function () {
  'use strict';

  const MEMORY_OPTIONS = [512, 768, 1024, 1536, 2048, 3072, 4096, 6144, 8192];
  const JAR_MAX_BYTES = 100 * 1024 * 1024;
  const JAR_CHUNK_BYTES = 1024 * 1024;
  const state = {
    open: false,
    stepIndex: 0,
    steps: [],
    needsDevice: true,
    devices: [],
    devicesLoaded: false,
    servers: [],
    serversLoaded: false,
    deviceId: '',
    type: '',
    version: '',
    versions: null,
    versionsType: '',
    versionsLoading: false,
    versionsError: '',
    jarFile: null,
    jarError: '',
    jarInfo: null,
    jarChecking: false,
    jarInspectSeq: 0,
    url: '',
    urlError: '',
    form: { name: '', memoryMb: 1024, port: 25565, maxPlayers: 20, difficulty: 'normal', gamemode: 'survival', motd: '', onlineMode: true, whitelist: false, whitelistPlayers: '', ops: '', perf: 'optimized' },
    suggestedMb: 1024,
    memoryTouched: false,
    portTouched: false,
    creating: false,
    runId: 0,
    error: '',
    created: null,
    install: null
  };

  function tr(key, vars) {
    return typeof window.t === 'function' ? window.t(key, vars) : key;
  }
  function byId(id) { return document.getElementById(id); }
  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function fmtGb(bytes) {
    const gb = Number(bytes || 0) / (1024 * 1024 * 1024);
    if (gb >= 100) return Math.round(gb) + ' GB';
    if (gb >= 10) return gb.toFixed(0) + ' GB';
    return gb.toFixed(1) + ' GB';
  }
  function fmtMemory(mb) {
    const n = Number(mb) || 0;
    if (n >= 1024) return (Math.round((n / 1024) * 10) / 10) + ' GB';
    return n + ' MB';
  }
  function fmtBytes(n) {
    const b = Number(n) || 0;
    if (b >= 1024 * 1024) return (Math.round((b / (1024 * 1024)) * 10) / 10) + ' MB';
    if (b >= 1024) return Math.round(b / 1024) + ' KB';
    return b + ' B';
  }
  function typeLabel(type) {
    if (type === 'paper') return 'Paper';
    if (type === 'pumpkin') return 'Pumpkin';
    if (type === 'custom') return tr('mcw.type.customShort');
    if (type === 'url') return tr('mcw.type.urlShort');
    return 'Vanilla';
  }
  function jarKindKey(kind) {
    const map = {
      paper: 'mcw.jar.kind.paper', vanilla: 'mcw.jar.kind.vanilla',
      fabric: 'mcw.jar.kind.fabric', quilt: 'mcw.jar.kind.quilt',
      forge: 'mcw.jar.kind.forge', neoforge: 'mcw.jar.kind.neoforge',
      server: 'mcw.jar.kind.server', unknown: 'mcw.jar.kind.unknown'
    };
    return map[kind] || map.unknown;
  }
  function jarInfoParts(info) {
    const parts = [];
    if (!info) return parts;
    parts.push(tr(jarKindKey(info.kind)));
    if (info.version) parts.push(info.version);
    if (info.java) parts.push(tr('mcw.version.java', { v: info.java }));
    return parts;
  }
  function parseDownloadUrl(raw) {
    const s = String(raw == null ? '' : raw).trim();
    if (!s) return { error: 'mcw.url.empty' };
    if (s.length > 2000) return { error: 'mcw.url.tooLong' };
    if (/[\x00-\x1f\x7f]/.test(s)) return { error: 'mcw.url.invalid' };
    let u;
    try { u = new URL(s); } catch (e) { return { error: 'mcw.url.invalid' }; }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return { error: 'mcw.url.protocol' };
    if (!u.hostname) return { error: 'mcw.url.invalid' };
    u.hash = '';
    let base = '';
    try { base = decodeURIComponent(String(u.pathname || '').split('/').filter(Boolean).pop() || ''); }
    catch (e) { base = String(u.pathname || '').split('/').pop() || ''; }
    base = base.replace(/[^A-Za-z0-9._+-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'server.jar';
    if (!/\.jar$/i.test(base)) base += '.jar';
    return { url: u.toString(), host: u.host, fileName: base };
  }
  function parseManifestText(text) {
    const out = {};
    let lastKey = '';
    String(text || '').split(/\r?\n/).forEach(function (line) {
      if (/^\s/.test(line) && lastKey) { out[lastKey] += line.trim(); return; }
      const i = line.indexOf(':');
      if (i <= 0) return;
      lastKey = line.slice(0, i).trim().toLowerCase();
      out[lastKey] = line.slice(i + 1).trim();
    });
    return out;
  }
  async function inflateRawBytes(bytes) {
    if (typeof DecompressionStream === 'undefined') throw new Error('no inflate');
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([bytes]).stream().pipeThrough(ds);
    const ab = await new Response(stream).arrayBuffer();
    return new Uint8Array(ab);
  }
  async function readZipEntryText(file, meta) {
    if (!meta || meta.uncompSize > 2 * 1024 * 1024 || meta.compSize > 1024 * 1024) return '';
    const headerBuf = await file.slice(meta.localOffset, meta.localOffset + 30).arrayBuffer();
    const hv = new DataView(headerBuf);
    if (hv.byteLength < 30 || hv.getUint32(0, true) !== 0x04034b50) return '';
    const nameLen = hv.getUint16(26, true);
    const extraLen = hv.getUint16(28, true);
    const start = meta.localOffset + 30 + nameLen + extraLen;
    const dataBuf = await file.slice(start, start + meta.compSize).arrayBuffer();
    let bytes = new Uint8Array(dataBuf);
    if (meta.method === 8) bytes = await inflateRawBytes(bytes);
    else if (meta.method !== 0) return '';
    return new TextDecoder('utf-8').decode(bytes);
  }
  async function inspectJarFile(file) {
    const size = Number(file && file.size) || 0;
    if (!size) return { blocked: true, errorKey: 'mcw.jar.empty' };
    const tailLen = Math.min(size, 65557);
    const tailBuf = await file.slice(size - tailLen, size).arrayBuffer();
    const tail = new Uint8Array(tailBuf);
    const tv = new DataView(tailBuf);
    let eocd = -1;
    let fallback = -1;
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tv.getUint32(i, true) !== 0x06054b50) continue;
      const commentLen = tv.getUint16(i + 20, true);
      if (i + 22 + commentLen === tail.length) { eocd = i; break; }
      if (fallback < 0) fallback = i;
    }
    if (eocd < 0) eocd = fallback;
    if (eocd < 0) return { blocked: true, errorKey: 'mcw.jar.badZip' };
    const cdSize = tv.getUint32(eocd + 12, true);
    const cdOffset = tv.getUint32(eocd + 16, true);
    if (cdOffset === 0xffffffff || cdSize === 0xffffffff) {
      return { blocked: false, kind: 'unknown', version: '', java: null };
    }
    if (!cdSize || !cdOffset || cdOffset >= size) {
      return { blocked: true, errorKey: 'mcw.jar.badZip' };
    }
    const readSize = Math.min(cdSize, 8 * 1024 * 1024);
    const cdBuf = await file.slice(cdOffset, cdOffset + readSize).arrayBuffer();
    const cd = new Uint8Array(cdBuf);
    const dv = new DataView(cdBuf);
    const names = new Set();
    const wanted = {};
    ['meta-inf/manifest.mf', 'version.json', 'install_profile.json', 'plugin.yml', 'paper-plugin.yml',
      'bungee.yml', 'fabric.mod.json', 'quilt.mod.json', 'fabric-server-launch.properties',
      'fabric-server-launcher.properties', 'quilt-server-launch.properties', 'meta-inf/mods.toml',
      'meta-inf/neoforge.mods.toml'].forEach(function (n) { wanted[n] = true; });
    const entries = {};
    let p = 0;
    let count = 0;
    let prefixData = false;
    let prefixMaven = false;
    let prefixPaperclip = false;
    let prefixForge = false;
    let prefixNeo = false;
    while (p + 46 <= cd.length && count < 20000) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true);
      const compSize = dv.getUint32(p + 20, true);
      const uncompSize = dv.getUint32(p + 24, true);
      const nameLen = dv.getUint16(p + 28, true);
      const extraLen = dv.getUint16(p + 30, true);
      const commentLen = dv.getUint16(p + 32, true);
      const localOffset = dv.getUint32(p + 42, true);
      if (p + 46 + nameLen > cd.length) break;
      const name = new TextDecoder('utf-8').decode(cd.subarray(p + 46, p + 46 + nameLen)).replace(/\\/g, '/');
      const lower = name.toLowerCase();
      names.add(lower);
      if (lower.indexOf('data/') === 0) prefixData = true;
      if (lower.indexOf('maven/') === 0) prefixMaven = true;
      if (lower.indexOf('io/papermc/paperclip/') === 0) prefixPaperclip = true;
      if (lower.indexOf('net/minecraftforge/') === 0) prefixForge = true;
      if (lower.indexOf('net/neoforged/') === 0) prefixNeo = true;
      if (wanted[lower] && !entries[lower]) {
        entries[lower] = { method: method, compSize: compSize, uncompSize: uncompSize, localOffset: localOffset };
      }
      p += 46 + nameLen + extraLen + commentLen;
      count++;
    }
    if (count === 0) return { blocked: true, errorKey: 'mcw.jar.badZip' };
    let mainClass = '';
    try {
      const manifestText = await readZipEntryText(file, entries['meta-inf/manifest.mf']);
      if (manifestText) mainClass = parseManifestText(manifestText)['main-class'] || '';
    } catch (e) { /* manifiesto opcional */ }
    let versionId = '';
    let javaVer = null;
    try {
      const versionText = await readZipEntryText(file, entries['version.json']);
      if (versionText) {
        const vj = JSON.parse(versionText);
        const rawId = String((vj && (vj.id || vj.name)) || '').trim();
        if (rawId.length <= 24 && /^[A-Za-z0-9._+ -]+$/.test(rawId)) versionId = rawId;
        const jm = vj && vj.javaVersion && Number(vj.javaVersion.majorVersion);
        if (Number.isFinite(jm) && jm >= 8 && jm <= 25) javaVer = Math.round(jm);
      }
    } catch (e) { /* version.json opcional */ }
    const lcMain = String(mainClass || '').toLowerCase();
    const hasPlugin = names.has('plugin.yml') || names.has('paper-plugin.yml') || names.has('bungee.yml');
    const hasLaunch = names.has('fabric-server-launch.properties') || names.has('fabric-server-launcher.properties') || names.has('quilt-server-launch.properties');
    const serverMain = /net\.minecraft|paperclip|craftbukkit|spigot|fabricmc|quiltmc|minecraftforge|neoforge|cpw\.mods|bootstraplauncher|md_5\.bungee/.test(lcMain);
    const hasServerMarker = serverMain || prefixPaperclip || names.has('net/minecraft/server/main.class') ||
      names.has('org/bukkit/craftbukkit/main.class') || names.has('version.json') || hasLaunch || names.has('patch.properties');
    const installer = names.has('install_profile.json') && (names.has('version.json') || names.has('modlist.json') || prefixData || prefixMaven);
    if (installer) return { blocked: true, errorKey: 'mcw.jar.isInstaller' };
    if (hasPlugin && !hasServerMarker) return { blocked: true, errorKey: 'mcw.jar.isPlugin' };
    const hasModMarker = names.has('fabric.mod.json') || names.has('quilt.mod.json') ||
      names.has('meta-inf/mods.toml') || names.has('meta-inf/neoforge.mods.toml');
    if (hasModMarker && !hasServerMarker) return { blocked: true, errorKey: 'mcw.jar.isMod' };
    let kind = 'unknown';
    if (hasLaunch || names.has('quilt.mod.json') || /fabricmc/.test(lcMain) || names.has('fabric.mod.json')) {
      kind = (names.has('quilt.mod.json') || names.has('quilt-server-launch.properties') || /quiltmc/.test(lcMain)) ? 'quilt' : 'fabric';
    } else if (names.has('meta-inf/neoforge.mods.toml') || prefixNeo || /neoforge|neoforged/.test(lcMain)) {
      kind = 'neoforge';
    } else if (names.has('meta-inf/mods.toml') || prefixForge || /forge|cpw\.mods|bootstraplauncher/.test(lcMain)) {
      kind = 'forge';
    } else if (prefixPaperclip || /paperclip|craftbukkit|spigot/.test(lcMain) || names.has('patch.properties') || names.has('org/bukkit/craftbukkit/main.class')) {
      kind = 'paper';
    } else if (names.has('version.json') || names.has('net/minecraft/server/main.class') || /net\.minecraft/.test(lcMain)) {
      kind = 'vanilla';
    } else if (serverMain) {
      kind = 'server';
    }
    return { blocked: false, kind: kind, version: versionId, java: javaVer };
  }
  function rebuildSteps() {
    const cur = currentStep();
    const steps = [];
    if (state.needsDevice) steps.push('device');
    steps.push('type');
    steps.push(state.type === 'custom' ? 'jar' : state.type === 'url' ? 'url' : 'version');
    steps.push('perf', 'config', 'summary');
    state.steps = steps;
    if (cur) {
      const idx = steps.indexOf(cur);
      if (idx >= 0) state.stepIndex = idx;
    }
  }
  function parsePlayerNames(raw) {
    const tokens = String(raw == null ? '' : raw).split(/[\s,;]+/);
    const names = [];
    const invalid = [];
    const seen = {};
    tokens.forEach(function (t) {
      const n = t.trim();
      if (!n) return;
      if (n.length > 32 || !/^[A-Za-z0-9_.-]+$/.test(n)) { invalid.push(n); return; }
      const k = n.toLowerCase();
      if (seen[k]) return;
      seen[k] = true;
      names.push(n);
    });
    return { names: names, invalid: invalid };
  }
  function deviceById(id) {
    return state.devices.find(function (d) { return d.id === id; }) || null;
  }
  function selectedDevice() { return deviceById(state.deviceId); }
  function currentStep() { return state.steps[state.stepIndex] || ''; }
  function serversForDevice(agentId) {
    const id = agentId || '';
    return state.servers.filter(function (s) { return s && (s.agentId || '') === id; });
  }
  function portOwner(port) {
    const n = Number(port);
    if (!Number.isFinite(n)) return null;
    return serversForDevice(state.deviceId).find(function (s) { return Number(s.port) === n; }) || null;
  }
  function suggestPort(agentId) {
    const used = {};
    serversForDevice(agentId).forEach(function (s) {
      const n = Number(s.port);
      if (Number.isFinite(n)) used[n] = true;
    });
    let p = 25565;
    while (used[p] && p < 65535) p++;
    return p;
  }
  function isInstallBusy() {
    return !!state.creating || !!(state.install && !state.install.done && !state.install.error);
  }
  function authHeaders(extra) {
    const headers = { 'Authorization': 'Bearer ' + localStorage.getItem('token') };
    if (extra) Object.keys(extra).forEach(function (k) { headers[k] = extra[k]; });
    return headers;
  }
  function suggestMemory(device) {
    const st = device && device.stats ? device.stats : {};
    const total = Number(st.ram_total || 0);
    const used = Number(st.ram_used || 0);
    const freeGb = Math.max(0, total - used) / (1024 * 1024 * 1024);
    let mb = 1024;
    if (freeGb >= 4) mb = 2048;
    else if (freeGb >= 2.5) mb = 1536;
    else if (freeGb >= 1.2) mb = 1024;
    else mb = 512;
    if (total > 0 && total / (1024 * 1024 * 1024) < 3) mb = Math.min(mb, 1024);
    return mb;
  }

  function progressHtml() {
    if (state.creating || state.install || state.created) return '';
    let html = '';
    for (let i = 0; i < state.steps.length; i++) {
      let cls = 'mcw-seg';
      if (i < state.stepIndex) cls += ' is-done';
      else if (i === state.stepIndex) cls += ' is-active';
      html += '<span class="' + cls + '"></span>';
    }
    return html;
  }

  function renderDevices() {
    let html = '<h4 class="mcw-step-title">' + esc(tr('mcw.device.title')) + '</h4>';
    if (!state.devicesLoaded) return html + '<div class="mcw-empty">' + esc(tr('common.loading')) + '</div>';
    if (state.devices.length === 0) return html + '<div class="mcw-empty">' + esc(tr('mcw.device.none')) + '</div>';
    html += '<div class="mcw-list">';
    state.devices.forEach(function (d) {
      const st = d.stats || {};
      const freeRam = Math.max(0, Number(st.ram_total || 0) - Number(st.ram_used || 0));
      const freeDisk = Math.max(0, Number(st.disk_total || 0) - Number(st.disk_used || 0));
      const meta = tr('mcw.device.free', { ram: fmtGb(freeRam), disk: fmtGb(freeDisk) });
      const sel = state.deviceId === d.id ? ' selected' : '';
      html += '<button type="button" class="mcw-device' + sel + '" data-device="' + esc(d.id) + '">' +
        '<span class="mcw-device-main"><span class="mcw-device-dot"></span><span>' +
        '<span class="mcw-device-name">' + esc(d.name || d.id) + '</span>' +
        '<span class="mcw-device-meta">' + esc(meta) + '</span></span></span>' +
        '<i class="fa-solid fa-chevron-right mcw-chev"></i></button>';
    });
    html += '</div>';
    return html;
  }

  function renderTypes() {
    let html = '<h4 class="mcw-step-title">' + esc(tr('mcw.type.title')) + '</h4><div class="mcw-types">';
    const opts = [
      { id: 'paper', icon: 'fa-bolt', name: 'Paper', desc: tr('mcw.type.paperDesc'), badge: tr('mcw.type.recommended') },
      { id: 'vanilla', icon: 'fa-cube', name: 'Vanilla', desc: tr('mcw.type.vanillaDesc'), badge: '' },
      { id: 'pumpkin', icon: 'fa-rocket', name: 'Pumpkin', desc: tr('mcw.type.pumpkinDesc'), badge: tr('mcw.type.new') },
      { id: 'custom', icon: 'fa-file-arrow-up', name: tr('mcw.type.customName'), desc: tr('mcw.type.customDesc'), badge: '' },
      { id: 'url', icon: 'fa-link', name: tr('mcw.type.urlName'), desc: tr('mcw.type.urlDesc'), badge: '' }
    ];
    opts.forEach(function (o) {
      const sel = state.type === o.id ? ' selected' : '';
      html += '<button type="button" class="mcw-type' + sel + '" data-type="' + o.id + '">' +
        '<span class="mcw-type-name"><i class="fa-solid ' + o.icon + ' mcw-type-icon"></i>' + esc(o.name) +
        (o.badge ? '<span class="mcw-tag">' + esc(o.badge) + '</span>' : '') + '</span>' +
        '<span class="mcw-type-desc">' + esc(o.desc) + '</span></button>';
    });
    html += '</div>';
    return html;
  }

  function renderVersions() {
    let html = '<h4 class="mcw-step-title">' + esc(tr('mcw.version.title')) + '</h4>';
    if (state.versionsLoading) return html + '<div class="mcw-empty">' + esc(tr('mcw.version.loading')) + '</div>';
    if (state.versionsError) {
      return html + '<div class="mcw-empty mcw-error">' + esc(tr('mcw.version.error')) +
        (state.versionsError ? '<div class="mcw-error-detail">' + esc(state.versionsError) + '</div>' : '') + '</div>' +
        '<div class="mcw-retry"><button type="button" class="mcw-btn mcw-btn-ghost" data-action="retry-versions">' +
        '<i class="fa-solid fa-rotate-right"></i>' + esc(tr('mcw.version.retry')) + '</button></div>';
    }
    const list = state.versions && Array.isArray(state.versions.versions) ? state.versions.versions : [];
    if (list.length === 0) return html + '<div class="mcw-empty">' + esc(tr('mcw.version.error')) + '</div>';
    html += '<div class="mcw-versions">';
    list.forEach(function (v) {
      const sel = state.version === v.id ? ' selected' : '';
      const isPumpkin = !v.java && v.mc;
      const main = isPumpkin ? v.mc : v.id;
      let sub = '';
      if (v.java) sub = '<span class="mcw-chip-java">' + esc(tr('mcw.version.java', { v: v.java })) + '</span>';
      else if (v.engine) sub = '<span class="mcw-chip-java">' + esc(tr('mcw.version.pumpkin', { v: v.engine })) + '</span>';
      html += '<button type="button" class="mcw-chip' + sel + '" data-version="' + esc(v.id) + '" title="' + esc(v.id) + '"><span>' + esc(main) + '</span>' + sub + '</button>';
    });
    html += '</div>';
    return html;
  }

  function renderJar() {
    const f = state.jarFile;
    const blocked = !!(f && state.jarError);
    let html = '<h4 class="mcw-step-title">' + esc(tr('mcw.jar.title')) + '</h4>';
    html += '<div class="mcw-jar">';
    html += '<label class="mcw-jar-drop' + (f ? (blocked ? ' is-blocked' : ' has-file') : '') + '" for="mcw-jar-file">' +
      '<i class="fa-solid fa-file-arrow-up mcw-jar-icon"></i>' +
      '<span class="mcw-jar-main">' + esc(f ? f.name : tr('mcw.jar.choose')) + '</span>' +
      '<span class="mcw-jar-sub">' + esc(f ? fmtBytes(f.size) : tr('mcw.jar.hint')) + '</span>' +
      '</label>';
    html += '<input id="mcw-jar-file" class="mcw-jar-input" type="file" accept=".jar,application/java-archive">';
    if (state.jarChecking) {
      html += '<div class="mcw-jar-detect is-loading"><i class="fa-solid fa-spinner fa-spin"></i><span>' +
        esc(tr('mcw.jar.analyzing')) + '</span></div>';
    } else if (f && state.jarInfo) {
      html += '<div class="mcw-jar-detect is-ok"><i class="fa-solid fa-circle-check"></i><span>' +
        esc(tr('mcw.jar.detected', { label: jarInfoParts(state.jarInfo).join(' · ') })) + '</span></div>';
    }
    html += '</div>';
    html += '<div class="mcw-note">' + esc(tr('mcw.jar.note')) + '</div>';
    if (state.jarError) html += '<div class="mcw-error-line">' + esc(state.jarError) + '</div>';
    return html;
  }

  function renderUrl() {
    let html = '<h4 class="mcw-step-title">' + esc(tr('mcw.url.title')) + '</h4>';
    html += '<div class="mcw-url">' +
      '<label for="mcw-url-input">' + esc(tr('mcw.url.label')) + '</label>' +
      '<input id="mcw-url-input" class="mcw-input" type="url" inputmode="url" autocomplete="off" spellcheck="false" placeholder="' + esc(tr('mcw.url.placeholder')) + '" value="' + esc(state.url) + '">' +
      '</div>';
    html += '<div class="mcw-note">' + esc(tr('mcw.url.note')) + '</div>';
    if (state.urlError) html += '<div class="mcw-error-line">' + esc(state.urlError) + '</div>';
    return html;
  }

  function renderPerf() {
    let html = '<h4 class="mcw-step-title">' + esc(tr('mcw.perf.title')) + '</h4><div class="mcw-types">';
    const opts = [
      { id: 'default', icon: 'fa-sliders', name: tr('mcw.perf.defaultName'), desc: tr('mcw.perf.defaultDesc'), badge: '' },
      { id: 'optimized', icon: 'fa-gauge-high', name: tr('mcw.perf.optimizedName'), desc: tr('mcw.perf.optimizedDesc'), badge: tr('mcw.type.recommended') }
    ];
    opts.forEach(function (o) {
      const sel = state.form.perf === o.id ? ' selected' : '';
      html += '<button type="button" class="mcw-type' + sel + '" data-perf="' + o.id + '">' +
        '<span class="mcw-type-name"><i class="fa-solid ' + o.icon + ' mcw-type-icon"></i>' + esc(o.name) +
        (o.badge ? '<span class="mcw-tag">' + esc(o.badge) + '</span>' : '') + '</span>' +
        '<span class="mcw-type-desc">' + esc(o.desc) + '</span></button>';
    });
    html += '</div>';
    return html;
  }

  function renderConfig() {
    const f = state.form;
    let memOpts = '';
    MEMORY_OPTIONS.forEach(function (mb) {
      memOpts += '<option value="' + mb + '"' + (Number(f.memoryMb) === mb ? ' selected' : '') + '>' + fmtMemory(mb) + '</option>';
    });
    function opt(val, label, current) {
      return '<option value="' + val + '"' + (current === val ? ' selected' : '') + '>' + esc(label) + '</option>';
    }
    const hint = tr('mcw.config.suggested', { ram: fmtMemory(state.suggestedMb) });
    let html = '<h4 class="mcw-step-title">' + esc(tr('mcw.config.title')) + '</h4>';
    html += '<div class="mcw-form">';
    html += '<div class="mcw-field full"><label for="mcw-name">' + esc(tr('mcw.config.name')) + '</label>' +
      '<input id="mcw-name" class="mcw-input" type="text" maxlength="40" autocomplete="off" placeholder="' + esc(tr('mcw.config.namePlaceholder')) + '" value="' + esc(f.name) + '"></div>';
    if (state.type !== 'pumpkin') {
      html += '<div class="mcw-field"><label for="mcw-memory">' + esc(tr('mcw.config.memory')) +
        '<span class="mcw-label-hint">' + esc(hint) + '</span></label><select id="mcw-memory" class="mcw-select">' + memOpts + '</select></div>';
    }
    html += '<div class="mcw-field"><label for="mcw-port">' + esc(tr('mcw.config.port')) + '</label>' +
      '<input id="mcw-port" class="mcw-input" type="number" min="1024" max="65535" value="' + esc(f.port) + '"></div>';
    html += '<div class="mcw-field"><label for="mcw-players">' + esc(tr('mcw.config.players')) + '</label>' +
      '<input id="mcw-players" class="mcw-input" type="number" min="1" max="200" value="' + esc(f.maxPlayers) + '"></div>';
    html += '<div class="mcw-field"><label for="mcw-difficulty">' + esc(tr('mcw.config.difficulty')) + '</label><select id="mcw-difficulty" class="mcw-select">' +
      opt('peaceful', tr('mcw.diff.peaceful'), f.difficulty) + opt('easy', tr('mcw.diff.easy'), f.difficulty) +
      opt('normal', tr('mcw.diff.normal'), f.difficulty) + opt('hard', tr('mcw.diff.hard'), f.difficulty) + '</select></div>';
    html += '<div class="mcw-field"><label for="mcw-gamemode">' + esc(tr('mcw.config.gamemode')) + '</label><select id="mcw-gamemode" class="mcw-select">' +
      opt('survival', tr('mcw.mode.survival'), f.gamemode) + opt('creative', tr('mcw.mode.creative'), f.gamemode) +
      opt('adventure', tr('mcw.mode.adventure'), f.gamemode) + opt('spectator', tr('mcw.mode.spectator'), f.gamemode) + '</select></div>';
    html += '<div class="mcw-field"><label for="mcw-online">' + esc(tr('mcw.config.onlineMode')) + '</label><select id="mcw-online" class="mcw-select">' +
      '<option value="true"' + (f.onlineMode ? ' selected' : '') + '>' + esc(tr('mcw.config.onlineModeYes')) + '</option>' +
      '<option value="false"' + (!f.onlineMode ? ' selected' : '') + '>' + esc(tr('mcw.config.onlineModeNo')) + '</option></select></div>';
    html += '<div class="mcw-field"><label for="mcw-whitelist">' + esc(tr('mcw.config.whitelist')) + '</label><select id="mcw-whitelist" class="mcw-select">' +
      '<option value="false"' + (!f.whitelist ? ' selected' : '') + '>' + esc(tr('mcw.config.whitelistNo')) + '</option>' +
      '<option value="true"' + (f.whitelist ? ' selected' : '') + '>' + esc(tr('mcw.config.whitelistYes')) + '</option></select></div>';
    html += '<div class="mcw-field"><label for="mcw-motd">' + esc(tr('mcw.config.motd')) +
      '<span class="mcw-label-hint">' + esc(tr('mcw.config.motdHint')) + '</span></label>' +
      '<input id="mcw-motd" class="mcw-input" type="text" maxlength="100" autocomplete="off" placeholder="' + esc(tr('mcw.config.motdPlaceholder', { name: f.name || tr('mcw.config.namePlaceholder') })) + '" value="' + esc(f.motd) + '"></div>';
    html += '<div id="mcw-whitelist-field" class="mcw-field full"' + (f.whitelist ? '' : ' style="display:none"') + '><label for="mcw-whitelist-players">' + esc(tr('mcw.config.whitelistPlayers')) + '</label>' +
      '<input id="mcw-whitelist-players" class="mcw-input" type="text" autocomplete="off" placeholder="' + esc(tr('mcw.config.playersPlaceholder')) + '" value="' + esc(f.whitelistPlayers) + '"></div>';
    html += '<div class="mcw-field full"><label for="mcw-ops">' + esc(tr('mcw.config.ops')) +
      '<span class="mcw-label-hint">' + esc(tr('mcw.config.opsHint')) + '</span></label>' +
      '<input id="mcw-ops" class="mcw-input" type="text" autocomplete="off" placeholder="' + esc(tr('mcw.config.playersPlaceholder')) + '" value="' + esc(f.ops) + '"></div>';
    html += '</div>';
    if (state.error) html += '<div class="mcw-error-line">' + esc(state.error) + '</div>';
    return html;
  }

  function renderSummary() {
    const device = selectedDevice();
    const list = state.versions && Array.isArray(state.versions.versions) ? state.versions.versions : [];
    const vInfo = list.find(function (v) { return v.id === state.version; });
    const java = vInfo && vInfo.java ? Number(vInfo.java) : null;
    const f = state.form;
    const optimized = f.perf !== 'default';
    const jarInfo = state.type === 'custom' ? state.jarInfo : null;
    const urlInfo = state.type === 'url' ? parseDownloadUrl(state.url) : null;
    let perfText = optimized ? tr('mcw.summary.optimizedValue') : tr('mcw.summary.defaultValue');
    if (state.type === 'pumpkin') perfText += ' · ' + tr('mcw.summary.nativeRust');
    else if (java) perfText += ' · ' + tr('mcw.version.java', { v: java });
    else if (jarInfo && jarInfo.java) perfText += ' · ' + tr('mcw.version.java', { v: jarInfo.java });
    else if (state.type === 'url') perfText += ' · ' + tr('mcw.version.java', { v: 21 });
    const wl = parsePlayerNames(f.whitelistPlayers).names;
    const ops = parsePlayerNames(f.ops).names;
    let typeText;
    if (state.type === 'custom') {
      const parts = [tr('mcw.type.customName')];
      if (state.jarFile) parts.push(state.jarFile.name);
      if (state.jarInfo) parts.push(jarInfoParts(state.jarInfo).join(' · '));
      typeText = parts.join(' · ');
    } else if (state.type === 'url') {
      typeText = tr('mcw.type.urlName') + (urlInfo && !urlInfo.error && urlInfo.fileName ? ' · ' + urlInfo.fileName : '');
    } else {
      typeText = typeLabel(state.type) + ' ' + state.version;
    }
    const rows = [
      [tr('mcw.summary.name'), f.name],
      [tr('mcw.summary.device'), device ? (device.name || device.id) : state.deviceId],
      [tr('mcw.summary.type'), typeText]
    ];
    if (state.type === 'url' && urlInfo && !urlInfo.error) rows.push([tr('mcw.summary.url'), urlInfo.host]);
    if (state.type !== 'pumpkin') rows.push([tr('mcw.summary.memory'), fmtMemory(f.memoryMb)]);
    rows.push(
      [tr('mcw.summary.port'), String(f.port)],
      [tr('mcw.summary.players'), String(f.maxPlayers)],
      [tr('mcw.summary.motd'), f.motd || f.name],
      [tr('mcw.summary.onlineMode'), f.onlineMode ? tr('mcw.summary.yes') : tr('mcw.summary.no')],
      [tr('mcw.summary.whitelist'), f.whitelist ? tr('mcw.summary.yes') + ' (' + wl.length + ')' : tr('mcw.summary.no')],
      [tr('mcw.summary.ops'), ops.length ? ops.join(', ') : '—'],
      [tr('mcw.summary.performance'), perfText]
    );
    let html = '<div class="mcw-summary">';
    rows.forEach(function (r) {
      html += '<div class="mcw-summary-row"><span>' + esc(r[0]) + '</span><strong>' + esc(r[1]) + '</strong></div>';
    });
    html += '</div>';
    const noteKey = state.type === 'custom' ? 'mcw.summary.noteCustom' : state.type === 'url' ? 'mcw.summary.noteUrl' : 'mcw.summary.note';
    html += '<div class="mcw-note">' + esc(tr(noteKey)) + '</div>';
    if (state.error) html += '<div class="mcw-error-line">' + esc(state.error) + '</div>';
    return html;
  }

  function installOrder(inst) {
    if (inst.type === 'custom') return ['upload', 'start'];
    const order = ['prep', 'download'];
    if (inst.type === 'paper') order.push('install');
    order.push('start');
    return order;
  }

  function installDetailText(inst) {
    if (inst.stage === 'upload') {
      if (typeof inst.uploadPct === 'number') {
        return tr('mcw.install.detail.uploadingPct', { label: inst.label, pct: inst.uploadPct });
      }
      return tr('mcw.install.detail.uploading', { label: inst.label });
    }
    if (inst.stage === 'download') {
      if (typeof inst.downloadPct === 'number') {
        return tr('mcw.install.detail.downloadingPct', { label: inst.label, pct: inst.downloadPct });
      }
      return tr('mcw.install.detail.downloading', { label: inst.label });
    }
    if (inst.stage === 'install') return tr('mcw.install.detail.installing', { version: inst.version });
    if (inst.stage === 'start') return tr('mcw.install.detail.starting');
    return tr('mcw.install.detail.preparing');
  }

  function renderInstall() {
    const inst = state.install;
    if (!inst) return '';
    const order = installOrder(inst);
    const labels = {
      prep: tr('mcw.install.step.preparing'),
      download: tr('mcw.install.step.downloading', { label: inst.label }),
      install: tr('mcw.install.step.installing', { version: inst.version }),
      upload: tr('mcw.install.step.uploading', { label: inst.label }),
      start: tr('mcw.install.step.starting')
    };
    const ai = order.indexOf(inst.stage);
    const pct = Math.max(0, Math.min(100, Math.round(inst.progress || 0)));
    let steps = '';
    order.forEach(function (id, i) {
      let cls = 'is-pending';
      if (i < ai) cls = 'is-done';
      else if (i === ai) cls = 'is-active';
      const icon = cls === 'is-done' ? 'fa-check' : cls === 'is-active' ? 'fa-spinner fa-spin' : 'fa-circle';
      steps += '<li class="mcw-istep ' + cls + '" data-istep="' + id + '">' +
        '<span class="mcw-istep-icon"><i class="fa-solid ' + icon + '"></i></span>' +
        '<span>' + esc(labels[id]) + '</span></li>';
    });
    let html = '<div class="mcw-install">';
    html += '<div class="mcw-install-head">' +
      '<div class="mcw-install-icon"><i class="fa-solid fa-spinner fa-spin"></i></div>' +
      '<div><h4 class="mcw-install-title">' + esc(tr('mcw.install.title')) + '</h4>' +
      '<p class="mcw-install-sub">' + esc(tr('mcw.install.subtitle')) + '</p></div></div>';
    html += '<div class="mcw-bar-row">' +
      '<span id="mcw-install-detail" class="mcw-bar-detail">' + esc(installDetailText(inst)) + '</span>' +
      '<span id="mcw-install-pct" class="mcw-bar-pct">' + pct + '%</span></div>';
    html += '<div id="mcw-install-bar" class="mcw-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pct + '">' +
      '<div id="mcw-install-fill" class="mcw-bar-fill" style="width:' + (Math.round((inst.progress || 0) * 10) / 10) + '%"></div></div>';
    html += '<ul class="mcw-isteps">' + steps + '</ul>';
    html += '</div>';
    return html;
  }

  function renderInstallError() {
    const inst = state.install || {};
    const srv = inst.server || {};
    const detail = inst.errorDetail ? '<span class="mcw-error-detail">' + esc(inst.errorDetail) + '</span>' : '';
    return '<div class="mcw-done mcw-install-error">' +
      '<div class="mcw-done-icon mcw-done-icon-error"><i class="fa-solid fa-triangle-exclamation"></i></div>' +
      '<h4 class="mcw-done-title">' + esc(tr('mcw.install.errorTitle')) + '</h4>' +
      '<div class="mcw-done-name">' + esc(srv.name || '') + '</div>' +
      '<div class="mcw-error-line">' + esc(inst.error || '') + (detail ? '<br>' + detail : '') + '</div>' +
      '</div>';
  }

  function updateInstallDom(inst) {
    if (!state.install || state.install !== inst) return;
    const pct = Math.max(0, Math.min(100, Math.round(inst.progress || 0)));
    const fill = byId('mcw-install-fill');
    if (fill) fill.style.width = (Math.round((inst.progress || 0) * 10) / 10) + '%';
    const pctEl = byId('mcw-install-pct');
    if (pctEl) pctEl.textContent = pct + '%';
    const detEl = byId('mcw-install-detail');
    if (detEl) detEl.textContent = installDetailText(inst);
    const bar = byId('mcw-install-bar');
    if (bar) bar.setAttribute('aria-valuenow', String(pct));
    const order = installOrder(inst);
    const ai = order.indexOf(inst.stage);
    document.querySelectorAll('#mcw-body .mcw-istep').forEach(function (el) {
      const id = el.getAttribute('data-istep');
      const si = order.indexOf(id);
      let cls = 'is-pending';
      if (si >= 0 && ai >= 0 && si < ai) cls = 'is-done';
      else if (si === ai) cls = 'is-active';
      el.classList.remove('is-done', 'is-active', 'is-pending');
      el.classList.add(cls);
      const icon = el.querySelector('.mcw-istep-icon i');
      if (icon) icon.className = 'fa-solid ' + (cls === 'is-done' ? 'fa-check' : cls === 'is-active' ? 'fa-spinner fa-spin' : 'fa-circle');
    });
  }

  function parseInstallConsole(text, inst) {
    const raw = String(text || '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
    const flat = raw.replace(/\s+/g, ' ').trim();
    if (!flat) return { stage: 'prep' };
    if (inst.type === 'pumpkin') {
      if (/Server is now running|Started server; took/i.test(flat)) return { done: true, stage: 'done' };
    } else if (/Done\s*\(\s*[\d.,]+\s*s\s*\)\s*!/.test(flat)) return { done: true, stage: 'done' };

    if (/Java no esta instalado/i.test(flat)) {
      return { error: tr('mcw.install.javaMissing', { v: inst.java || 21 }), stage: inst.stage };
    }
    if (/No se pudo descargar/i.test(flat)) {
      return { error: tr('mcw.install.downloadFailed', { label: inst.label }), stage: inst.stage };
    }
    if (/Falta curl o wget/i.test(flat)) {
      return { error: tr('mcw.install.noDownloader'), stage: inst.stage };
    }
    if (/Falta el archivo server\.jar/i.test(flat)) {
      return { error: tr('mcw.install.jarMissing'), stage: inst.stage };
    }
    if (/FAILED TO BIND TO PORT|Address already in use/i.test(flat)) {
      return { error: tr('mcw.install.portInUse', { port: inst.port }), stage: inst.stage };
    }
    if (/OutOfMemoryError|Could not reserve enough space/i.test(flat)) {
      return { error: tr('mcw.install.outOfMemory', { ram: fmtMemory(inst.memoryMb) }), stage: inst.stage };
    }
    if (/Error:\s*Could not find or load main class|Invalid or corrupt jarfile|no main manifest attribute|UnsupportedClassVersionError|Encountered an unexpected exception|Exception in thread "main"|Stopping server|panicked at|cannot execute binary|Exec format error/i.test(flat)) {
      const line = flat.match(/(?:ERROR|Exception|Error).{0,160}/);
      return { error: tr('mcw.install.errorDetected'), errorDetail: line ? line[0].trim() : '', stage: inst.stage };
    }

    let stage = 'prep';
    if (/\[TWP\] Descargando/i.test(flat)) stage = 'download';
    if (/Downloading mojang_|Applying patches/i.test(flat)) stage = 'install';
    if (/Starting minecraft server|Loading properties|Preparing level|Preparing spawn|Starting Minecraft server on|This server is running/i.test(flat)) stage = 'start';
    if (inst.type === 'pumpkin' && /Starting Pumpkin|Loading minecraft:|Server is now running/i.test(flat)) stage = 'start';
    if (inst.type !== 'paper' && stage === 'install') stage = 'start';
    if (inst.type === 'custom' && stage === 'prep') stage = 'start';

    let pct = null;
    if (stage === 'download') {
      const idx = raw.lastIndexOf('[TWP] Descargando');
      const seg = idx >= 0 ? raw.slice(idx) : '';
      let m;
      let last = null;
      const reCurl = /(?:^|[\r\n])\s*(\d{1,3})\s+\d+(?:\.\d+)?[kKmMgG]?\s+\d{1,3}\s+\d+/g;
      while ((m = reCurl.exec(seg))) {
        const p = Number(m[1]);
        if (p >= 0 && p <= 100) last = p;
      }
      if (last === null) {
        const rePct = /\b(\d{1,3})%/g;
        while ((m = rePct.exec(seg))) {
          const p = Number(m[1]);
          if (p >= 0 && p <= 100) last = p;
        }
      }
      pct = last;
    }
    return { stage: stage, downloadPct: pct };
  }

  function advanceInstall(inst, stage, pct) {
    if (stage === 'done') { inst.stage = 'done'; inst.progress = 100; return; }
    if (inst.type === 'custom' && stage === 'prep') stage = 'start';
    const ranges = { prep: [6, 10], download: [12, 45], install: [45, 68], upload: [6, 65], start: [68, 95] };
    const r = ranges[stage] || ranges.prep;
    const cur = Number(inst.progress || 6);
    let val;
    if (inst.stage !== stage) {
      val = Math.max(cur, r[0]);
    } else if (stage === 'download' && typeof pct === 'number') {
      val = 12 + (pct / 100) * 33;
    } else {
      val = cur + Math.max(0.35, (r[1] - r[0]) * 0.045);
    }
    if (stage === 'download' && typeof pct === 'number') {
      const p = Math.max(0, Math.min(100, Math.round(pct)));
      inst.downloadPct = p;
      val = Math.max(val, 12 + (p / 100) * 33);
    }
    inst.stage = stage;
    inst.progress = Math.max(cur, Math.min(99, Math.min(r[1], val)));
  }

  function stopInstallTimer() {
    if (state.install && state.install.timer) {
      clearTimeout(state.install.timer);
      state.install.timer = null;
    }
  }

  function startInstallPolling(inst) {
    stopInstallTimer();
    const poll = function () {
      if (!state.open || state.install !== inst || inst.done || inst.error) return;
      if (Date.now() - inst.startedAt > 8 * 60 * 1000) {
        inst.error = tr('mcw.install.timeout');
        render();
        return;
      }
      fetch('/api/game-servers/' + encodeURIComponent(inst.server.id) + '/console', { headers: authHeaders() })
        .then(function (r) { return r.ok ? r.json() : null; })
        .catch(function () { return null; })
        .then(function (data) {
          if (!state.open || state.install !== inst || inst.done || inst.error) return;
          if (!data || typeof data.console !== 'string') {
            inst.failures = (inst.failures || 0) + 1;
            if (inst.failures >= 6) { inst.error = tr('mcw.install.consoleUnavailable'); render(); return; }
          } else if (/El agente .* está desconectado/.test(data.console)) {
            inst.failures = (inst.failures || 0) + 1;
            if (inst.failures >= 2) { inst.error = tr('mcw.install.disconnected'); render(); return; }
          } else if (/La consola no está disponible/.test(data.console)) {
            inst.failures = (inst.failures || 0) + 1;
            if (inst.failures >= 5) { inst.error = tr('mcw.install.consoleUnavailable'); render(); return; }
          } else {
            inst.failures = 0;
            const res = parseInstallConsole(data.console, inst);
            if (res.error) {
              inst.error = res.error;
              inst.errorDetail = res.errorDetail || '';
              render();
              return;
            }
            if (res.done) {
              inst.done = true;
              inst.stage = 'done';
              inst.progress = 100;
              if (typeof window.loadGameServersData === 'function') window.loadGameServersData();
              render();
              return;
            }
            advanceInstall(inst, res.stage, res.downloadPct);
            updateInstallDom(inst);
          }
          inst.timer = setTimeout(poll, 1200);
        });
    };
    inst.timer = setTimeout(poll, 800);
  }

  function renderInstallFoot() {
    return '<div></div><div class="mcw-foot-right"><button type="button" class="mcw-btn mcw-btn-ghost" data-action="close">' + esc(tr('mcw.close')) + '</button></div>';
  }

  function renderDone() {
    const srv = state.created && state.created.server ? state.created.server : {};
    const meta = [];
    if (srv.type === 'custom') meta.push(tr('mcw.type.customName') + (srv.jarName ? ' · ' + srv.jarName : ''));
    else if (srv.type === 'url') meta.push(tr('mcw.type.urlName') + (srv.jarName ? ' · ' + srv.jarName : ''));
    else if (srv.type) meta.push(typeLabel(srv.type) + ' ' + (srv.version || ''));
    if (srv.memoryMb && srv.type !== 'pumpkin') meta.push(fmtMemory(srv.memoryMb));
    if (srv.port) meta.push(tr('mcw.summary.port') + ' ' + srv.port);
    return '<div class="mcw-done">' +
      '<div class="mcw-done-icon"><i class="fa-solid fa-check"></i></div>' +
      '<h4 class="mcw-done-title">' + esc(tr('mcw.done.title')) + '</h4>' +
      '<div class="mcw-done-name">' + esc(srv.name || '') + '</div>' +
      (meta.length ? '<div class="mcw-done-meta">' + esc(meta.join(' · ')) + '</div>' : '') +
      '<div class="mcw-note">' + esc(tr('mcw.done.hint')) + '</div>' +
      '</div>';
  }

  function renderDoneFoot() {
    return '<div></div><div class="mcw-foot-right">' +
      '<button type="button" class="mcw-btn mcw-btn-ghost" data-action="close">' + esc(tr('mcw.close')) + '</button>' +
      '<button type="button" class="mcw-btn mcw-btn-primary" data-action="console"><i class="fa-solid fa-terminal"></i>' + esc(tr('mcw.done.console')) + '</button>' +
      '</div>';
  }

  function configError() {
    const nameEl = byId('mcw-name');
    if (nameEl) state.form.name = nameEl.value.trim();
    const portEl = byId('mcw-port');
    if (portEl) state.form.port = Number(portEl.value);
    const playersEl = byId('mcw-players');
    if (playersEl) state.form.maxPlayers = Number(playersEl.value);
    const memEl = byId('mcw-memory');
    if (memEl) state.form.memoryMb = Number(memEl.value);
    const difEl = byId('mcw-difficulty');
    if (difEl) state.form.difficulty = difEl.value;
    const gmEl = byId('mcw-gamemode');
    if (gmEl) state.form.gamemode = gmEl.value;
    const motdEl = byId('mcw-motd');
    if (motdEl) state.form.motd = motdEl.value.trim();
    const onlineEl = byId('mcw-online');
    if (onlineEl) state.form.onlineMode = onlineEl.value !== 'false';
    const wlEl = byId('mcw-whitelist');
    if (wlEl) state.form.whitelist = wlEl.value === 'true';
    const wlpEl = byId('mcw-whitelist-players');
    if (wlpEl) state.form.whitelistPlayers = wlpEl.value;
    const opsEl = byId('mcw-ops');
    if (opsEl) state.form.ops = opsEl.value;
    const f = state.form;
    let err = '';
    const baseOk = !!f.name && Number.isFinite(f.port) && f.port >= 1024 && f.port <= 65535 &&
      Number.isFinite(f.maxPlayers) && f.maxPlayers >= 1 && f.maxPlayers <= 200;
    if (!baseOk) {
      err = tr('mcw.invalid');
    } else {
      const owner = portOwner(f.port);
      const opsParsed = parsePlayerNames(f.ops);
      const wlParsed = parsePlayerNames(f.whitelistPlayers);
      if (owner) err = tr('mcw.portUsed', { port: f.port, name: owner.name || owner.id });
      else if (opsParsed.invalid.length) err = tr('mcw.invalidPlayerName', { name: opsParsed.invalid[0] });
      else if (f.whitelist && wlParsed.invalid.length) err = tr('mcw.invalidPlayerName', { name: wlParsed.invalid[0] });
      else if (f.whitelist && !wlParsed.names.length) err = tr('mcw.invalidWhitelist');
    }
    return err;
  }

  function validateConfig(showError) {
    const err = configError();
    if (showError) state.error = err;
    return !err;
  }

  function canContinue() {
    const step = currentStep();
    if (step === 'device') return !!state.deviceId;
    if (step === 'type') return !!state.type;
    if (step === 'version') return !!state.version;
    if (step === 'jar') return !!state.jarFile && !state.jarError && !state.jarChecking && !!state.jarInfo;
    if (step === 'url') return !parseDownloadUrl(state.url).error;
    if (step === 'perf') return !!state.form.perf;
    if (step === 'config') return validateConfig(false);
    if (step === 'summary') return true;
    return false;
  }

  function renderFoot() {
    const step = currentStep();
    const idx = state.stepIndex;
    const left = '<button type="button" class="mcw-btn mcw-btn-ghost' + (idx === 0 ? ' mcw-invisible' : '') + '" data-action="back">' + esc(tr('mcw.back')) + '</button>';
    let right = '';
    if (step === 'summary') {
      right = '<button type="button" class="mcw-btn mcw-btn-primary" data-action="create"' + (state.creating ? ' disabled' : '') + '>' +
        (state.creating ? '<i class="fa-solid fa-spinner fa-spin"></i>' + esc(tr('mcw.creating')) : '<i class="fa-solid fa-bolt"></i>' + esc(tr('mcw.create'))) + '</button>';
    } else {
      right = '<button type="button" class="mcw-btn mcw-btn-primary" data-action="next"' + (canContinue() ? '' : ' disabled') + '>' + esc(tr('mcw.next')) + ' <i class="fa-solid fa-arrow-right"></i></button>';
    }
    return left + '<div class="mcw-foot-right">' + right + '</div>';
  }

  function render() {
    const modal = byId('modal-mc-wizard');
    if (!modal) return;
    if (!state.open) { modal.classList.add('hidden'); return; }
    modal.classList.remove('hidden');
    const progress = byId('mcw-progress');
    const body = byId('mcw-body');
    const foot = byId('mcw-foot');
    if (progress) progress.innerHTML = progressHtml();
    let content = '';
    if (state.install && state.install.error) {
      content = renderInstallError();
    } else if (state.install && state.install.done) {
      content = renderDone();
    } else if (state.install) {
      content = renderInstall();
    } else if (state.created) {
      content = renderDone();
    } else {
      const step = currentStep();
      if (step === 'device') content = renderDevices();
      else if (step === 'type') content = renderTypes();
      else if (step === 'version') content = renderVersions();
      else if (step === 'jar') content = renderJar();
      else if (step === 'url') content = renderUrl();
      else if (step === 'perf') content = renderPerf();
      else if (step === 'config') content = renderConfig();
      else if (step === 'summary') content = renderSummary();
    }
    if (body) {
      body.innerHTML = content;
      body.scrollTop = 0;
    }
    if (foot) {
      if (state.install && (state.install.error || state.install.done)) foot.innerHTML = renderDoneFoot();
      else if (state.install) foot.innerHTML = renderInstallFoot();
      else if (state.created) foot.innerHTML = renderDoneFoot();
      else foot.innerHTML = renderFoot();
    }
    bindStepEvents();
  }

  function bindFoot() {
    const foot = byId('mcw-foot');
    if (!foot) return;
    const back = foot.querySelector('[data-action="back"]');
    if (back) back.addEventListener('click', function () {
      if (state.stepIndex > 0) {
        state.stepIndex--;
        state.error = '';
        onStepEnter();
        render();
      }
    });
    const next = foot.querySelector('[data-action="next"]');
    if (next) next.addEventListener('click', function () {
      if (!canContinue()) {
        if (currentStep() === 'config') {
          validateConfig(true);
          render();
        }
        return;
      }
      state.stepIndex++;
      state.error = '';
      onStepEnter();
      render();
    });
    const create = foot.querySelector('[data-action="create"]');
    if (create) create.addEventListener('click', createServer);
    const consoleBtn = foot.querySelector('[data-action="console"]');
    if (consoleBtn) consoleBtn.addEventListener('click', goToConsole);
    const closeBtn = foot.querySelector('[data-action="close"]');
    if (closeBtn) closeBtn.addEventListener('click', window.closeMcWizard);
  }

  function bindStepEvents() {
    const body = byId('mcw-body');
    if (body) {
      body.querySelectorAll('[data-device]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          state.deviceId = btn.getAttribute('data-device');
          state.suggestedMb = suggestMemory(selectedDevice());
          if (!state.memoryTouched) state.form.memoryMb = state.suggestedMb;
          if (!state.portTouched) state.form.port = suggestPort(state.deviceId);
          render();
        });
      });
      body.querySelectorAll('[data-type]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          const t = btn.getAttribute('data-type');
          if (state.type !== t) {
            state.type = t;
            state.version = '';
            state.versions = null;
            state.versionsType = '';
            state.versionsLoading = false;
            state.versionsError = '';
            state.jarFile = null;
            state.jarError = '';
            state.jarInfo = null;
            state.jarChecking = false;
            state.jarInspectSeq++;
            state.url = '';
            state.urlError = '';
            rebuildSteps();
          }
          render();
        });
      });
      const jarInput = byId('mcw-jar-file');
      if (jarInput) jarInput.addEventListener('change', function () {
        selectJarFile(jarInput.files && jarInput.files[0] ? jarInput.files[0] : null);
      });
      const urlInput = byId('mcw-url-input');
      if (urlInput) {
        const urlHandler = function () {
          state.url = urlInput.value;
          const parsed = parseDownloadUrl(state.url);
          let err = '';
          if (String(state.url || '').trim() && parsed.error) err = tr(parsed.error);
          state.urlError = err;
          let errLine = body.querySelector('.mcw-error-line');
          if (err) {
            if (!errLine) {
              errLine = document.createElement('div');
              errLine.className = 'mcw-error-line';
              body.appendChild(errLine);
            }
            errLine.textContent = err;
          } else if (errLine) {
            errLine.remove();
          }
          const nextBtn = document.querySelector('#mcw-foot [data-action="next"]');
          if (nextBtn) nextBtn.disabled = !canContinue();
        };
        urlInput.addEventListener('input', urlHandler);
        urlInput.addEventListener('change', urlHandler);
      }
      body.querySelectorAll('[data-version]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          state.version = btn.getAttribute('data-version');
          render();
        });
      });
      body.querySelectorAll('[data-perf]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          state.form.perf = btn.getAttribute('data-perf');
          render();
        });
      });
      const retryBtn = body.querySelector('[data-action="retry-versions"]');
      if (retryBtn) retryBtn.addEventListener('click', function () {
        state.versions = null;
        state.versionsType = '';
        state.versionsError = '';
        state.versionsLoading = false;
        if (state.type) loadVersions(state.type);
      });
      if (currentStep() === 'config') {
        ['mcw-name', 'mcw-port', 'mcw-players', 'mcw-memory', 'mcw-difficulty', 'mcw-gamemode', 'mcw-online', 'mcw-whitelist', 'mcw-whitelist-players', 'mcw-motd', 'mcw-ops'].forEach(function (id) {
          const el = byId(id);
          if (!el) return;
          const handler = function () {
            if (id === 'mcw-memory') state.memoryTouched = true;
            if (id === 'mcw-port') state.portTouched = true;
            const err = configError();
            if (id === 'mcw-whitelist') {
              const wlField = byId('mcw-whitelist-field');
              if (wlField) wlField.style.display = state.form.whitelist ? '' : 'none';
            }
            state.error = err;
            let errLine = body.querySelector('.mcw-error-line');
            if (err) {
              if (!errLine) {
                errLine = document.createElement('div');
                errLine.className = 'mcw-error-line';
                body.appendChild(errLine);
              }
              errLine.textContent = err;
            } else if (errLine) {
              errLine.remove();
            }
            const nextBtn = document.querySelector('#mcw-foot [data-action="next"]');
            if (nextBtn) nextBtn.disabled = !canContinue();
          };
          el.addEventListener('input', handler);
          el.addEventListener('change', handler);
        });
      }
    }
    bindFoot();
  }

  function loadVersions(type) {
    if (state.versions && state.versionsType === type) return;
    state.versionsLoading = true;
    state.versionsError = '';
    state.versionsType = type;
    state.versions = null;
    if (currentStep() === 'version') render();
    fetch('/api/game-servers/wizard/versions?type=' + encodeURIComponent(type), { headers: authHeaders() })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (data) {
          if (!r.ok) throw new Error(data.error || ('HTTP ' + r.status));
          return data;
        });
      })
      .then(function (data) {
        if (state.versionsType !== type) return;
        state.versionsLoading = false;
        state.versions = data;
        if (!state.version && data && data.latest) state.version = data.latest;
        if (currentStep() === 'version') render();
      })
      .catch(function (err) {
        if (state.versionsType !== type) return;
        state.versionsLoading = false;
        state.versionsError = err.message || 'error';
        if (currentStep() === 'version') render();
      });
  }

  function onStepEnter() {
    if (currentStep() === 'version' && state.type && state.type !== 'custom' && state.type !== 'url') loadVersions(state.type);
  }

  function selectJarFile(file) {
    const seq = ++state.jarInspectSeq;
    state.jarError = '';
    state.jarInfo = null;
    state.jarChecking = false;
    let candidate = null;
    if (!file) {
      candidate = null;
    } else if (!/\.jar$/i.test(file.name || '')) {
      state.jarError = tr('mcw.jar.badType');
    } else if (!file.size) {
      state.jarError = tr('mcw.jar.empty');
    } else if (file.size > JAR_MAX_BYTES) {
      state.jarError = tr('mcw.jar.tooBig');
    } else {
      candidate = file;
    }
    state.jarFile = candidate;
    if (!candidate) {
      if (currentStep() === 'jar') render();
      return;
    }
    state.jarChecking = true;
    if (currentStep() === 'jar') render();
    inspectJarFile(candidate).then(function (info) {
      if (seq !== state.jarInspectSeq) return;
      state.jarChecking = false;
      if (info && info.blocked) {
        state.jarInfo = null;
        state.jarError = tr(info.errorKey || 'mcw.jar.badZip');
      } else {
        state.jarInfo = info || { blocked: false, kind: 'unknown', version: '', java: null };
        state.jarError = '';
      }
      if (currentStep() === 'jar') render();
    }).catch(function () {
      if (seq !== state.jarInspectSeq) return;
      state.jarChecking = false;
      state.jarInfo = null;
      state.jarError = tr('mcw.jar.badZip');
      if (currentStep() === 'jar') render();
    });
  }

  function buildCreatePayload() {
    const payload = {
      agentId: state.deviceId,
      name: state.form.name,
      type: state.type,
      version: state.type === 'custom' ? 'custom' : state.type === 'url' ? 'url' : state.version,
      memoryMb: Number(state.form.memoryMb),
      port: Number(state.form.port),
      maxPlayers: Number(state.form.maxPlayers),
      difficulty: state.form.difficulty,
      gamemode: state.form.gamemode,
      motd: state.form.motd || state.form.name,
      onlineMode: !!state.form.onlineMode,
      whitelist: !!state.form.whitelist,
      whitelistPlayers: state.form.whitelist ? state.form.whitelistPlayers : '',
      ops: state.form.ops || '',
      optimize: state.form.perf === 'optimized',
      perf: state.form.perf
    };
    if (state.type === 'url') payload.url = state.url.trim();
    if (state.type === 'custom' && state.jarInfo && state.jarInfo.java) payload.javaVersion = state.jarInfo.java;
    return payload;
  }

  function postCreate(payload) {
    return fetch('/api/game-servers/wizard/create', {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload)
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (data) {
        if (!r.ok || !data.success) throw new Error(data.error || ('HTTP ' + r.status));
        return data;
      });
    });
  }

  function onCreated(inst, runId, data) {
    if (!state.open || runId !== state.runId || state.install !== inst) return;
    state.creating = false;
    state.created = data;
    inst.server = data.server || {
      name: state.form.name, type: inst.type, version: inst.version,
      memoryMb: inst.memoryMb, port: inst.port, jarName: state.jarFile ? state.jarFile.name : (inst.type === 'url' ? inst.label : '')
    };
    if (inst.type === 'custom') {
      inst.stage = 'start';
      inst.progress = Math.max(inst.progress || 0, 70);
    } else {
      inst.progress = Math.max(inst.progress || 0, 8);
    }
    inst.startedAt = Date.now();
    updateInstallDom(inst);
    startInstallPolling(inst);
  }

  function onCreateError(inst, runId, err) {
    if (!state.open || runId !== state.runId || state.install !== inst) return;
    state.creating = false;
    state.install = null;
    state.created = null;
    state.error = (tr('mcw.createError') + ' ' + (err.message || '')).trim();
    render();
  }

  function cancelCustomUpload(uploadId) {
    if (!uploadId) return;
    try {
      fetch('/api/game-servers/wizard/custom/' + encodeURIComponent(uploadId), {
        method: 'DELETE',
        headers: authHeaders(),
        keepalive: true
      }).catch(function () {});
    } catch (e) { /* sin red: expira solo en el panel */ }
  }

  function uploadCustomJar(inst, runId) {
    const file = state.jarFile;
    if (!file) {
      onCreateError(inst, runId, new Error(tr('mcw.jar.missing')));
      return;
    }
    const payloadBase = buildCreatePayload();
    fetch('/api/game-servers/wizard/custom/init', {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        agentId: state.deviceId,
        name: state.form.name,
        port: Number(state.form.port),
        jarName: file.name,
        jarSize: file.size
      })
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (data) {
        if (!r.ok || !data.success) throw new Error(data.error || ('HTTP ' + r.status));
        return data;
      });
    }).then(function (data) {
      if (!state.open || runId !== state.runId || state.install !== inst) return null;
      inst.uploadId = data.uploadId;
      const total = file.size;
      const chunkSize = Number(data.chunkBytes) > 0 ? Math.min(Number(data.chunkBytes), JAR_CHUNK_BYTES) : JAR_CHUNK_BYTES;
      let offset = 0;
      function nextChunk() {
        if (!state.open || runId !== state.runId || state.install !== inst) return Promise.resolve(null);
        if (offset >= total) return Promise.resolve({ uploadId: data.uploadId });
        const end = Math.min(total, offset + chunkSize);
        const blob = file.slice(offset, end);
        return fetch('/api/game-servers/wizard/custom/chunk?uploadId=' + encodeURIComponent(data.uploadId) + '&offset=' + offset, {
          method: 'POST',
          headers: authHeaders({ 'Content-Type': 'application/octet-stream' }),
          body: blob
        }).then(function (r) {
          return r.json().catch(function () { return {}; }).then(function (j) {
            if (!r.ok || !j.success) throw new Error(j.error || ('HTTP ' + r.status));
            offset = end;
            const pct = total ? Math.round((offset / total) * 100) : 100;
            inst.uploadPct = pct;
            inst.progress = 6 + (offset / (total || 1)) * 59;
            updateInstallDom(inst);
            return nextChunk();
          });
        });
      }
      return nextChunk();
    }).then(function (res) {
      if (!res) return null;
      if (!state.open || runId !== state.runId || state.install !== inst) return null;
      const payload = Object.assign({}, payloadBase, {
        type: 'custom',
        version: 'custom',
        uploadId: res.uploadId,
        jarName: file.name,
        jarSize: file.size
      });
      return postCreate(payload).then(function (created) {
        onCreated(inst, runId, created);
        return null;
      });
    }).catch(function (err) {
      if (inst.uploadId) cancelCustomUpload(inst.uploadId);
      onCreateError(inst, runId, err);
    });
  }

  function createServer() {
    if (state.creating || state.install) return;
    if (!validateConfig(true)) { render(); return; }
    const isCustom = state.type === 'custom';
    const isUrl = state.type === 'url';
    if (isCustom) {
      if (state.jarChecking) { state.error = tr('mcw.jar.analyzing'); render(); return; }
      if (!state.jarFile || state.jarError || !state.jarInfo) {
        state.error = state.jarError || tr('mcw.jar.missing');
        render();
        return;
      }
    }
    let urlInfo = null;
    if (isUrl) {
      urlInfo = parseDownloadUrl(state.url);
      if (urlInfo.error) { state.error = tr(urlInfo.error); render(); return; }
    }
    const runId = state.runId;
    const vInfo = state.versions && Array.isArray(state.versions.versions)
      ? state.versions.versions.find(function (v) { return v.id === state.version; }) : null;
    const customJava = isCustom && state.jarInfo && state.jarInfo.java ? Number(state.jarInfo.java) : 21;
    const inst = {
      server: null,
      type: state.type,
      version: isCustom ? 'custom' : isUrl ? 'url' : state.version,
      label: isCustom ? state.jarFile.name : isUrl ? (urlInfo.fileName || 'server.jar') : typeLabel(state.type) + ' ' + state.version,
      java: isCustom ? customJava : isUrl ? 21 : (vInfo && vInfo.java ? Number(vInfo.java) : null),
      memoryMb: Number(state.form.memoryMb),
      port: Number(state.form.port),
      stage: isCustom ? 'upload' : 'prep',
      progress: 6,
      downloadPct: null,
      uploadPct: isCustom ? 0 : null,
      uploadId: null,
      done: false,
      error: '',
      errorDetail: '',
      failures: 0,
      startedAt: Date.now(),
      timer: null
    };
    state.creating = true;
    state.error = '';
    state.created = null;
    state.install = inst;
    render();
    if (isCustom) {
      uploadCustomJar(inst, runId);
      return;
    }
    postCreate(buildCreatePayload()).then(function (data) {
      onCreated(inst, runId, data);
    }).catch(function (err) {
      onCreateError(inst, runId, err);
    });
  }

  function isLoaded(id) {
    return typeof activeGameServers !== 'undefined' && Array.isArray(activeGameServers) &&
      activeGameServers.some(function (s) { return s.id === id; });
  }

  function goToConsole() {
    const srv = state.created && state.created.server ? state.created.server : null;
    window.closeMcWizard();
    if (typeof window.showGameServersView === 'function') window.showGameServersView();
    if (!srv) return;
    let tries = 0;
    (function waitAndSelect() {
      if (isLoaded(srv.id) && typeof window.selectGameServerConsole === 'function') {
        window.selectGameServerConsole(srv.id);
        return;
      }
      if (tries++ < 15) setTimeout(waitAndSelect, 300);
    })();
  }

  window.openMcWizard = function () {
    const modal = byId('modal-mc-wizard');
    if (!modal) return;
    if (state.open && isInstallBusy()) return;
    if (typeof window.closeSidebar === 'function') window.closeSidebar();
    stopInstallTimer();
    state.runId = (state.runId || 0) + 1;
    const runId = state.runId;
    state.open = true;
    state.stepIndex = 0;
    state.needsDevice = true;
    state.steps = ['device', 'type', 'version', 'perf', 'config', 'summary'];
    state.devices = [];
    state.devicesLoaded = false;
    state.servers = [];
    state.serversLoaded = false;
    state.deviceId = '';
    state.type = '';
    state.version = '';
    state.versions = null;
    state.versionsType = '';
    state.versionsLoading = false;
    state.versionsError = '';
    state.jarFile = null;
    state.jarError = '';
    state.jarInfo = null;
    state.jarChecking = false;
    state.jarInspectSeq++;
    state.url = '';
    state.urlError = '';
    state.creating = false;
    state.error = '';
    state.created = null;
    state.install = null;
    state.form = { name: '', memoryMb: 1024, port: 25565, maxPlayers: 20, difficulty: 'normal', gamemode: 'survival', motd: '', onlineMode: true, whitelist: false, whitelistPlayers: '', ops: '', perf: 'optimized' };
    state.suggestedMb = 1024;
    state.memoryTouched = false;
    state.portTouched = false;
    render();
    fetch('/api/servers', { headers: authHeaders() })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (list) {
        if (!state.open || runId !== state.runId) return;
        const all = Array.isArray(list) ? list : (list && Array.isArray(list.servers) ? list.servers : []);
        state.devices = all.filter(function (d) { return d && d.online; });
        state.devicesLoaded = true;
        if (state.devices.length === 1) {
          state.deviceId = state.devices[0].id;
          state.suggestedMb = suggestMemory(state.devices[0]);
          if (!state.memoryTouched) state.form.memoryMb = state.suggestedMb;
          if (!state.portTouched) state.form.port = suggestPort(state.deviceId);
          state.needsDevice = false;
          state.steps = ['type', state.type === 'custom' ? 'jar' : state.type === 'url' ? 'url' : 'version', 'perf', 'config', 'summary'];
          state.stepIndex = 0;
        }
        render();
      })
      .catch(function () {
        if (!state.open || runId !== state.runId) return;
        state.devicesLoaded = true;
        state.devices = [];
        render();
      });
    fetch('/api/game-servers', { headers: authHeaders() })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (list) {
        if (!state.open || runId !== state.runId) return;
        state.servers = Array.isArray(list) ? list : (list && Array.isArray(list.servers) ? list.servers : []);
        state.serversLoaded = true;
        if (state.deviceId && !state.portTouched) {
          state.form.port = suggestPort(state.deviceId);
          const portEl = byId('mcw-port');
          if (portEl) portEl.value = state.form.port;
          if (currentStep() === 'config' && state.error) render();
        }
      })
      .catch(function () {
        if (!state.open || runId !== state.runId) return;
        state.serversLoaded = true;
        state.servers = [];
      });
  };

  window.closeMcWizard = function () {
    if (isInstallBusy()) {
      const ok = typeof window.confirm === 'function' ? window.confirm(tr('mcw.install.leaveConfirm')) : true;
      if (!ok) return;
    }
    const inst = state.install;
    if (inst && inst.type === 'custom' && inst.uploadId && !inst.server && !inst.done) {
      cancelCustomUpload(inst.uploadId);
    }
    stopInstallTimer();
    state.jarInspectSeq++;
    state.jarChecking = false;
    state.runId = (state.runId || 0) + 1;
    state.open = false;
    state.creating = false;
    state.install = null;
    state.created = null;
    const modal = byId('modal-mc-wizard');
    if (modal) modal.classList.add('hidden');
  };

  window.refreshMcWizardLanguage = function () {
    if (state.open) render();
  };

  function init() {
    const modal = byId('modal-mc-wizard');
    const openBtn = byId('btn-new-server');
    const closeBtn = byId('mcw-close');
    if (openBtn) openBtn.addEventListener('click', function () { window.openMcWizard(); });
    if (closeBtn) closeBtn.addEventListener('click', function () { window.closeMcWizard(); });
    if (modal) modal.addEventListener('click', function (e) {
      if (e.target === modal) window.closeMcWizard();
    });
    if (modal) modal.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' || state.install || state.created) return;
      const tag = e.target && e.target.tagName;
      if (tag !== 'INPUT' && tag !== 'SELECT') return;
      const nextBtn = document.querySelector('#mcw-foot [data-action="next"]');
      if (!nextBtn || nextBtn.disabled) return;
      e.preventDefault();
      nextBtn.click();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && state.open) window.closeMcWizard();
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
