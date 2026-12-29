// ==========================================
// MAGO: NUEVO SERVIDOR MINECRAFT
// ==========================================
(function () {
  'use strict';

  const MEMORY_OPTIONS = [512, 768, 1024, 1536, 2048, 3072, 4096, 6144, 8192];
  const state = {
    open: false,
    stepIndex: 0,
    steps: [],
    devices: [],
    devicesLoaded: false,
    deviceId: '',
    type: '',
    version: '',
    versions: null,
    versionsType: '',
    versionsLoading: false,
    versionsError: '',
    form: { name: '', memoryMb: 1024, port: 25565, maxPlayers: 20, difficulty: 'normal', gamemode: 'survival' },
    suggestedMb: 1024,
    memoryTouched: false,
    creating: false,
    error: '',
    created: null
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
  function deviceById(id) {
    return state.devices.find(function (d) { return d.id === id; }) || null;
  }
  function selectedDevice() { return deviceById(state.deviceId); }
  function currentStep() { return state.steps[state.stepIndex] || ''; }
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
    if (state.created) return '';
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
      { id: 'paper', icon: 'fa-bolt', desc: tr('mcw.type.paperDesc'), badge: tr('mcw.type.recommended') },
      { id: 'vanilla', icon: 'fa-cube', desc: tr('mcw.type.vanillaDesc'), badge: '' }
    ];
    opts.forEach(function (o) {
      const sel = state.type === o.id ? ' selected' : '';
      html += '<button type="button" class="mcw-type' + sel + '" data-type="' + o.id + '">' +
        '<span class="mcw-type-name"><i class="fa-solid ' + o.icon + ' mcw-type-icon"></i>' + esc(o.id === 'paper' ? 'Paper' : 'Vanilla') +
        (o.badge ? '<span class="mcw-tag">' + esc(o.badge) + '</span>' : '') + '</span>' +
        '<span class="mcw-type-desc">' + esc(o.desc) + '</span></button>';
    });
    html += '</div>';
    return html;
  }

  function renderVersions() {
    let html = '<h4 class="mcw-step-title">' + esc(tr('mcw.version.title')) + '</h4>';
    if (state.versionsLoading) return html + '<div class="mcw-empty">' + esc(tr('mcw.version.loading')) + '</div>';
    if (state.versionsError) return html + '<div class="mcw-empty mcw-error">' + esc(tr('mcw.version.error')) + '</div>';
    const list = state.versions && Array.isArray(state.versions.versions) ? state.versions.versions : [];
    if (list.length === 0) return html + '<div class="mcw-empty">' + esc(tr('mcw.version.error')) + '</div>';
    html += '<div class="mcw-versions">';
    list.forEach(function (v) {
      const sel = state.version === v.id ? ' selected' : '';
      const java = v.java ? '<span class="mcw-chip-java">' + esc(tr('mcw.version.java', { v: v.java })) + '</span>' : '';
      html += '<button type="button" class="mcw-chip' + sel + '" data-version="' + esc(v.id) + '"><span>' + esc(v.id) + '</span>' + java + '</button>';
    });
    html += '</div>';
    const cur = list.find(function (v) { return v.id === state.version; });
    if (cur && cur.java) {
      html += '<div class="mcw-version-meta">' + esc(tr('mcw.version.java', { v: cur.java })) + '</div>';
    }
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
    html += '<div class="mcw-field"><label for="mcw-memory">' + esc(tr('mcw.config.memory')) +
      '<span class="mcw-label-hint">' + esc(hint) + '</span></label><select id="mcw-memory" class="mcw-select">' + memOpts + '</select></div>';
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
    html += '</div>';
    if (state.error) html += '<div class="mcw-error-line">' + esc(state.error) + '</div>';
    return html;
  }

  function renderSummary() {
    const device = selectedDevice();
    const list = state.versions && Array.isArray(state.versions.versions) ? state.versions.versions : [];
    const vInfo = list.find(function (v) { return v.id === state.version; });
    const java = vInfo && vInfo.java ? Number(vInfo.java) : null;
    const optText = tr('mcw.summary.optimizationValue', { view: 6, sim: 4 }) + (java ? ' · ' + tr('mcw.version.java', { v: java }) : '');
    const rows = [
      [tr('mcw.summary.name'), state.form.name],
      [tr('mcw.summary.device'), device ? (device.name || device.id) : state.deviceId],
      [tr('mcw.summary.type'), (state.type === 'paper' ? 'Paper' : 'Vanilla') + ' ' + state.version],
      [tr('mcw.summary.memory'), fmtMemory(state.form.memoryMb)],
      [tr('mcw.summary.port'), String(state.form.port)],
      [tr('mcw.summary.players'), String(state.form.maxPlayers)],
      [tr('mcw.summary.optimization'), optText]
    ];
    let html = '<div class="mcw-summary">';
    rows.forEach(function (r) {
      html += '<div class="mcw-summary-row"><span>' + esc(r[0]) + '</span><strong>' + esc(r[1]) + '</strong></div>';
    });
    html += '</div>';
    html += '<div class="mcw-note">' + esc(tr('mcw.summary.note')) + '</div>';
    if (state.error) html += '<div class="mcw-error-line">' + esc(state.error) + '</div>';
    return html;
  }

  function renderDone() {
    const srv = state.created && state.created.server ? state.created.server : {};
    return '<div class="mcw-done">' +
      '<div class="mcw-done-icon"><i class="fa-solid fa-check"></i></div>' +
      '<h4 class="mcw-done-title">' + esc(tr('mcw.done.title')) + '</h4>' +
      '<div class="mcw-done-name">' + esc(srv.name || '') + '</div>' +
      '<div class="mcw-note">' + esc(tr('mcw.done.hint')) + '</div>' +
      '</div>';
  }

  function renderDoneFoot() {
    return '<div></div><div class="mcw-foot-right">' +
      '<button type="button" class="mcw-btn mcw-btn-ghost" data-action="close">' + esc(tr('mcw.close')) + '</button>' +
      '<button type="button" class="mcw-btn mcw-btn-primary" data-action="console"><i class="fa-solid fa-terminal"></i>' + esc(tr('mcw.done.console')) + '</button>' +
      '</div>';
  }

  function validateConfig(showError) {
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
    const f = state.form;
    const ok = !!f.name && Number.isFinite(f.port) && f.port >= 1024 && f.port <= 65535 &&
      Number.isFinite(f.maxPlayers) && f.maxPlayers >= 1 && f.maxPlayers <= 200;
    if (!ok && showError) state.error = tr('mcw.invalid');
    return ok;
  }

  function canContinue() {
    const step = currentStep();
    if (step === 'device') return !!state.deviceId;
    if (step === 'type') return !!state.type;
    if (step === 'version') return !!state.version;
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
    if (state.created) {
      content = renderDone();
    } else {
      const step = currentStep();
      if (step === 'device') content = renderDevices();
      else if (step === 'type') content = renderTypes();
      else if (step === 'version') content = renderVersions();
      else if (step === 'config') content = renderConfig();
      else if (step === 'summary') content = renderSummary();
    }
    if (body) body.innerHTML = content;
    if (foot) foot.innerHTML = state.created ? renderDoneFoot() : renderFoot();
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
          }
          render();
        });
      });
      body.querySelectorAll('[data-version]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          state.version = btn.getAttribute('data-version');
          render();
        });
      });
      if (currentStep() === 'config') {
        ['mcw-name', 'mcw-port', 'mcw-players', 'mcw-memory', 'mcw-difficulty', 'mcw-gamemode'].forEach(function (id) {
          const el = byId(id);
          if (!el) return;
          const handler = function () {
            if (id === 'mcw-memory') state.memoryTouched = true;
            validateConfig(false);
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
    if (currentStep() === 'version' && state.type) loadVersions(state.type);
  }

  function createServer() {
    if (state.creating) return;
    if (!validateConfig(true)) { render(); return; }
    state.creating = true;
    state.error = '';
    render();
    const payload = {
      agentId: state.deviceId,
      name: state.form.name,
      type: state.type,
      version: state.version,
      memoryMb: Number(state.form.memoryMb),
      port: Number(state.form.port),
      maxPlayers: Number(state.form.maxPlayers),
      difficulty: state.form.difficulty,
      gamemode: state.form.gamemode
    };
    fetch('/api/game-servers/wizard/create', {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload)
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (data) {
        if (!r.ok || !data.success) throw new Error(data.error || ('HTTP ' + r.status));
        return data;
      });
    }).then(function (data) {
      state.creating = false;
      state.created = data;
      render();
    }).catch(function (err) {
      state.creating = false;
      state.error = (tr('mcw.createError') + ' ' + (err.message || '')).trim();
      render();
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
    if (typeof window.closeSidebar === 'function') window.closeSidebar();
    state.open = true;
    state.stepIndex = 0;
    state.steps = ['device', 'type', 'version', 'config', 'summary'];
    state.devices = [];
    state.devicesLoaded = false;
    state.deviceId = '';
    state.type = '';
    state.version = '';
    state.versions = null;
    state.versionsType = '';
    state.versionsLoading = false;
    state.versionsError = '';
    state.creating = false;
    state.error = '';
    state.created = null;
    state.form = { name: '', memoryMb: 1024, port: 25565, maxPlayers: 20, difficulty: 'normal', gamemode: 'survival' };
    state.suggestedMb = 1024;
    state.memoryTouched = false;
    render();
    fetch('/api/servers', { headers: authHeaders() })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (list) {
        if (!state.open) return;
        const all = Array.isArray(list) ? list : (list && Array.isArray(list.servers) ? list.servers : []);
        state.devices = all.filter(function (d) { return d && d.online; });
        state.devicesLoaded = true;
        if (state.devices.length === 1) {
          state.deviceId = state.devices[0].id;
          state.suggestedMb = suggestMemory(state.devices[0]);
          if (!state.memoryTouched) state.form.memoryMb = state.suggestedMb;
          state.steps = ['type', 'version', 'config', 'summary'];
          state.stepIndex = 0;
        }
        render();
      })
      .catch(function () {
        if (!state.open) return;
        state.devicesLoaded = true;
        state.devices = [];
        render();
      });
  };

  window.closeMcWizard = function () {
    if (state.creating) return;
    state.open = false;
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
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && state.open && !state.creating) window.closeMcWizard();
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
