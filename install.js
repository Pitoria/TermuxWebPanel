#!/usr/bin/env node
'use strict';

// TermuxWebPanel - instalador / actualizador automatico multiplataforma
// Funciona en Termux (F-Droid/GitHub), Linux, macOS y Windows.
// Requiere Node.js 18+, npm, Python 3.7+ y tar (tmux es opcional: si no esta, usa procesos en segundo plano).

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const http = require('http');
const { spawnSync } = require('child_process');

const IS_WIN = process.platform === 'win32';
const IS_MAC = process.platform === 'darwin';
const DEFAULT_TARBALL_URL = 'https://codeload.github.com/Pitoria/TermuxWebPanel/tar.gz/refs/heads/main';

function isTermux() {
  if (process.platform === 'android') return true;
  const prefix = process.env.PREFIX || '';
  if (prefix.includes('com.termux')) return true;
  try { return fs.existsSync('/data/data/com.termux/files/usr/bin/pkg'); } catch (e) { return false; }
}
const TERMUX = isTermux();
const PREFIX = process.env.PREFIX || (TERMUX ? '/data/data/com.termux/files/usr' : '');

const COLORS_ON = process.stdout.isTTY && !process.env.NO_COLOR && !IS_WIN;
const C = COLORS_ON
  ? { cyan: '\x1b[1;36m', green: '\x1b[1;32m', yellow: '\x1b[1;33m', red: '\x1b[1;31m', reset: '\x1b[0m' }
  : { cyan: '', green: '', yellow: '', red: '', reset: '' };

function log(msg)  { process.stdout.write(`${C.cyan}[twp]${C.reset} ${msg}\n`); }
function ok(msg)   { process.stdout.write(`${C.green}[twp]${C.reset} ${msg}\n`); }
function warn(msg) { process.stderr.write(`${C.yellow}[twp]${C.reset} ${msg}\n`); }
function fail(msg) { process.stderr.write(`${C.red}[twp] ERROR:${C.reset} ${msg}\n`); process.exit(1); }

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sleepSync(ms) {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch (e) {}
}

function cmdWorks(cmd, args) {
  const r = spawnSync(cmd, args || [], { stdio: 'ignore', timeout: 6000, windowsHide: true });
  return r.status === 0;
}

function whichSync(cmd) {
  if (IS_WIN) {
    const r = spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/c', `where ${cmd}`], { encoding: 'utf8', timeout: 6000, windowsHide: true });
    return r.status === 0 ? (r.stdout || '').split(/\r?\n/)[0].trim() : '';
  }
  const r = spawnSync('sh', ['-c', `command -v ${cmd}`], { encoding: 'utf8', timeout: 6000 });
  return r.status === 0 ? (r.stdout || '').trim() : '';
}

function fileSize(file) {
  try { return fs.statSync(file).size; } catch (e) { return 0; }
}

function readFrom(file, offset) {
  try {
    const buf = fs.readFileSync(file);
    const start = offset > buf.length ? 0 : offset;
    return buf.slice(start).toString('utf8');
  } catch (e) { return ''; }
}

function tailText(file, lines, maxBytes) {
  try {
    const fd = fs.openSync(file, 'r');
    const st = fs.fstatSync(fd);
    const max = maxBytes || 256 * 1024;
    const start = Math.max(0, st.size - max);
    const len = st.size - start;
    const buf = Buffer.alloc(len);
    if (len > 0) fs.readSync(fd, buf, 0, len, start);
    fs.closeSync(fd);
    const text = buf.toString('utf8').replace(/\r\n/g, '\n');
    const all = text.split('\n');
    if (all.length && all[all.length - 1] === '') all.pop();
    return all.slice(-lines).join('\n');
  } catch (e) { return ''; }
}

function writeSecure(file, content, mode) {
  fs.writeFileSync(file, content);
  try { fs.chmodSync(file, mode || 0o600); } catch (e) {}
}

function sha256File(file) {
  try { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); } catch (e) { return ''; }
}

function readEnvFile(file) {
  const out = {};
  try {
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
      if (m) out[m[1]] = m[2].trim();
    }
  } catch (e) {}
  return out;
}

function findPython() {
  const cands = IS_WIN
    ? [['python'], ['py', '-3'], ['python3']]
    : [['python'], ['python3'], ['python3.12'], ['python3.11'], ['python3.10']];
  const code = 'import sys; sys.exit(0 if sys.version_info >= (3, 7) else 1)';
  for (const c of cands) {
    const cmd = c[0];
    const pre = c.slice(1);
    const r = spawnSync(cmd, [...pre, '-c', code], { stdio: 'ignore', timeout: 6000, windowsHide: true });
    if (r.status === 0) return { cmd, pre };
  }
  return null;
}

function pythonVersion(py) {
  try {
    const r = spawnSync(py.cmd, [...py.pre, '--version'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
    return ((r.stdout || '') + (r.stderr || '')).trim().split(/\r?\n/)[0];
  } catch (e) { return ''; }
}

function findNpm() {
  if (IS_WIN) {
    const r = spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/c', 'npm --version'], { encoding: 'utf8', timeout: 8000, windowsHide: true });
    return r.status === 0 ? 'npm' : null;
  }
  return cmdWorks('npm', ['--version']) ? 'npm' : null;
}

function hasTmux() {
  return !IS_WIN && cmdWorks('tmux', ['-V']);
}

function hasPkg() {
  return TERMUX && !!whichSync('pkg');
}

function termuxChangeCmd() {
  return whichSync('termux-change-repo') ? 'termux-change-repo' : 'termux-change-mirror';
}

function printMirrorHelp() {
  const ch = termuxChangeCmd();
  warn('No se pudieron instalar las dependencias de Termux.');
  warn('Casi siempre es el mirror de Termux que no responde (ej: mirrors.hust.edu.cn).');
  warn('Solucion:');
  warn(`  1) Corre: ${ch}`);
  warn('     Elegi "Mirror group" (rotacion) o "Single mirror" -> packages-cf.termux.dev / packages.termux.dev');
  warn('  2) Corre: pkg update -y');
  warn('  3) Volve a correr el mismo comando de instalacion.');
  warn('No se modifico nada de tu instalacion; podes reintentar sin problema.');
}

function termuxInstall(pkgs) {
  if (!pkgs.length) return true;
  log(`Instalando dependencias: ${pkgs.join(' ')}`);
  spawnSync('pkg', ['update', '-y'], { stdio: 'ignore' });
  for (let i = 1; i <= 2; i++) {
    const r = spawnSync('pkg', ['install', '-y', ...pkgs], { stdio: 'inherit' });
    if (r.status === 0) return true;
    if (i === 1) {
      // Auto-reparacion: si no hay mirror elegido, seleccionar el oficial por defecto
      const ch = path.join(PREFIX, 'etc', 'termux', 'chosen_mirrors');
      const def = path.join(PREFIX, 'etc', 'termux', 'mirrors', 'default');
      if (!fs.existsSync(ch) && fs.existsSync(def)) {
        try {
          fs.symlinkSync(def, ch);
          warn('No habia mirror de Termux seleccionado; pruebo con el mirror oficial por defecto...');
        } catch (e) {}
      }
      warn(`Fallo la instalacion de dependencias (intento ${i}/2). Puede ser el mirror de Termux; reintentando...`);
      sleepSync(2000);
      spawnSync('pkg', ['update', '-y'], { stdio: 'ignore' });
    }
  }
  return false;
}

function platformDepsHelp(missing) {
  const lines = [`Faltan dependencias: ${missing.join(', ')}`];
  if (IS_WIN) {
    lines.push('En Windows instala Node.js LTS (https://nodejs.org o: winget install OpenJS.NodeJS.LTS)');
    lines.push('y Python 3 (https://www.python.org/downloads/ o: winget install Python.Python.3.12).');
    lines.push('Cerra y volve a abrir la terminal, y corre el instalador de nuevo.');
  } else if (IS_MAC) {
    lines.push('En macOS: brew install node python (y opcional: brew install tmux)');
  } else {
    lines.push('En Linux instala segun tu distribucion:');
    lines.push('  Debian/Ubuntu: sudo apt update && sudo apt install -y nodejs npm python3');
    lines.push('  Fedora: sudo dnf install -y nodejs npm python3');
    lines.push('  Arch: sudo pacman -S --needed nodejs npm python');
    lines.push('  openSUSE: sudo zypper install -y nodejs npm python3');
    lines.push('Hace falta Node.js 18+ (si el de tu distro es viejo: https://nodejs.org o nvm).');
    lines.push('Opcional recomendado: instalar tmux (sin tmux se usan procesos en segundo plano).');
  }
  return lines.join('\n');
}

function ensureDependencies() {
  const skipPkg = process.env.TWP_SKIP_PKG === '1';
  let npm = findNpm();
  let py = findPython();
  let tmuxOk = hasTmux();

  const need = [];
  if (!npm) need.push('nodejs-lts');
  if (!py) need.push('python');
  if (TERMUX && !tmuxOk) need.push('tmux');
  if (TERMUX && !cmdWorks('tar', ['--version'])) need.push('tar');

  if (need.length) {
    if (TERMUX && hasPkg() && !skipPkg) {
      if (!termuxInstall(need)) {
        npm = findNpm();
        py = findPython();
        tmuxOk = hasTmux();
        const still = [];
        if (!npm) still.push('npm (nodejs-lts)');
        if (!py) still.push('python');
        if (still.length) {
          printMirrorHelp();
          fail(`Faltan: ${still.join(', ')}`);
        }
        if (!tmuxOk) warn('tmux no se pudo instalar; se usaran procesos en segundo plano.');
      }
      npm = findNpm();
      py = findPython();
      tmuxOk = hasTmux();
    } else if (skipPkg) {
      warn(`Faltan dependencias (${need.join(' ')}) pero TWP_SKIP_PKG=1; continuo igual.`);
    }
  }

  const missing = [];
  if (!py) missing.push('Python 3.7+');
  if (!npm) missing.push('npm');
  if (missing.length) {
    if (TERMUX) { printMirrorHelp(); fail(`Faltan: ${missing.join(', ')}`); }
    fail(platformDepsHelp(missing));
  }
  if (!tmuxOk && !IS_WIN) warn('tmux no disponible: se usaran procesos en segundo plano (PID files).');
  return { py, npm, tmuxOk };
}

async function downloadTo(url, dest) {
  let lastErr;
  for (let i = 1; i <= 3; i++) {
    try {
      const opts = { headers: { 'User-Agent': 'Mozilla/5.0 (TermuxWebPanel installer)' }, redirect: 'follow' };
      if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) opts.signal = AbortSignal.timeout(180000);
      const res = await fetch(url, opts);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      fs.writeFileSync(dest, buf);
      return buf.length;
    } catch (e) {
      lastErr = e;
      if (i < 3) {
        warn(`Fallo la descarga (intento ${i}/3): ${e.message}; reintentando...`);
        await sleep(1500);
      }
    }
  }
  throw lastErr;
}

function httpStatus(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port: Number(port), path: '/', timeout: 1500 }, (res) => {
      res.resume();
      resolve(res.statusCode || 0);
    });
    req.on('timeout', () => { req.destroy(); resolve(0); });
    req.on('error', () => resolve(0));
  });
}

function detectLanIp() {
  const nets = os.networkInterfaces();
  const list = [];
  for (const [name, addrs] of Object.entries(nets)) {
    for (const a of addrs || []) {
      if (a.family !== 'IPv4' && a.family !== 4) continue;
      if (a.internal || /^127\./.test(a.address) || /^169\.254\./.test(a.address)) continue;
      if (/^(lo|tun|tap|rmnet|dummy|sit|ip6tnl|utun|docker|veth|virbr|vmnet|vboxnet|zt|tailscale|wsl|vethernet|hyper-v|br-)/i.test(name)) continue;
      list.push({ name, address: a.address });
    }
  }
  const pref = list.find((x) => /^(wlan|wi-?fi|eth|en\d|en[opsx]|ap\d|swlan|wifi|ethernet)/i.test(x.name)) || list[0];
  return pref ? pref.address : '127.0.0.1';
}

function defaultBinDir() {
  if (TERMUX) return path.join(PREFIX, 'bin');
  return path.join(os.homedir(), '.local', 'bin');
}

function writeFileSafe(file, content) {
  try {
    let cur = '';
    try { cur = fs.readFileSync(file, 'utf8'); } catch (e) {}
    if (cur === content) return true;
    const tmp = `${file}.tmp_${process.pid}`;
    fs.writeFileSync(tmp, content);
    try { fs.renameSync(tmp, file); }
    catch (e) { try { fs.rmSync(tmp, { force: true }); } catch (e2) {} throw e; }
    return true;
  } catch (e) {
    return false;
  }
}

function addWindowsUserPath(dir) {
  if (process.env.TWP_NO_PATH === '1') return true;
  const script = [
    "$entry = $env:TWP_PATH_ENTRY",
    "$p = [Environment]::GetEnvironmentVariable('Path','User')",
    "if ($null -eq $p) { $p = '' }",
    "$parts = @($p -split ';' | Where-Object { $_ -ne '' })",
    "if ($parts -notcontains $entry) {",
    "  $new = (@($parts) + $entry) -join ';'",
    "  [Environment]::SetEnvironmentVariable('Path', $new, 'User')",
    "}"
  ].join('; ');
  try {
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      env: { ...process.env, TWP_PATH_ENTRY: dir },
      stdio: 'ignore',
      timeout: 20000,
      windowsHide: true
    });
    return r.status === 0;
  } catch (e) { return false; }
}

function installCliShim(TWP_DIR, BIN_DIR) {
  const twpPath = path.join(TWP_DIR, 'twp');
  if (IS_WIN) {
    const shimLocal = `@echo off\r\nnode "${twpPath}" %*\r\n`;
    writeFileSafe(path.join(TWP_DIR, 'twp.cmd'), shimLocal);
    if (BIN_DIR) {
      try {
        fs.mkdirSync(BIN_DIR, { recursive: true });
        const shim = `@echo off\r\nnode "${twpPath}" %*\r\n`;
        if (writeFileSafe(path.join(BIN_DIR, 'twp.cmd'), shim)) {
          if (!addWindowsUserPath(BIN_DIR)) {
            warn(`No se pudo agregar ${BIN_DIR} al PATH del usuario; podes usar "twp.cmd" desde ${TWP_DIR}.`);
          }
        } else {
          warn(`No se pudo crear twp.cmd en ${BIN_DIR}.`);
        }
      } catch (e) { warn(`No se pudo crear twp.cmd en ${BIN_DIR}: ${e.message}`); }
    }
    return;
  }
  if (!BIN_DIR) return;
  try {
    fs.mkdirSync(BIN_DIR, { recursive: true });
    const link = path.join(BIN_DIR, 'twp');
    try { fs.rmSync(link, { force: true }); } catch (e) {}
    fs.symlinkSync(twpPath, link);
  } catch (e) {
    warn(`No se pudo crear el enlace twp en ${BIN_DIR}: ${e.message}`);
    warn(`Podes ejecutarlo directo con: node "${twpPath}"`);
  }
}

async function main() {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    console.log('TermuxWebPanel - instalador automatico multiplataforma');
    console.log('');
    console.log('Instala el panel + agente en el mismo dispositivo (Termux, Linux, macOS o Windows).');
    console.log('');
    console.log('Variables utiles:');
    console.log('  TWP_DIR=/ruta            carpeta de instalacion (default ~/TermuxWebPanel)');
    console.log('  TWP_HTTP_PORT=3000       puerto HTTP del panel');
    console.log('  TWP_TCP_PORT=3001        puerto TCP de agentes');
    console.log('  TWP_SKIP_PKG=1           no instalar dependencias con pkg (solo Termux)');
    console.log('  TWP_NO_WAKELOCK=1        no ejecutar termux-wake-lock (solo Termux)');
    console.log('  TWP_NO_BOOT=1            no crear script de Termux:Boot (solo Termux)');
    console.log('  TWP_NO_TMUX=1            usar procesos en segundo plano en vez de tmux');
    console.log('  TWP_NO_START=1           solo instalar archivos, no iniciar servicios');
    console.log('');
    console.log('Despues de instalar, usa: twp status | twp logs | twp update | twp doctor');
    return;
  }

  if (Number(process.versions.node.split('.')[0]) < 18) {
    fail(`Se requiere Node.js 18 o superior (instalado: ${process.version})`);
  }

  const TWP_DIR = process.env.TWP_DIR ? path.resolve(process.env.TWP_DIR) : path.join(os.homedir(), 'TermuxWebPanel');
  const existingEnv = readEnvFile(path.join(TWP_DIR, 'twp.env'));
  const HTTP_PORT = String(process.env.TWP_HTTP_PORT || existingEnv.HTTP_PORT || 3000);
  const TCP_PORT = String(process.env.TWP_TCP_PORT || existingEnv.TCP_PORT || 3001);
  const PANEL_SESSION = process.env.TWP_PANEL_SESSION || existingEnv.PANEL_SESSION || 'panel';
  const AGENT_SESSION = process.env.TWP_AGENT_SESSION || existingEnv.AGENT_SESSION || 'agent';
  const BIN_DIR = process.env.TWP_BIN_DIR ? path.resolve(process.env.TWP_BIN_DIR) : defaultBinDir();
  const NO_START = process.env.TWP_NO_START === '1';

  // ---------- Dependencias ----------
  const deps = ensureDependencies();
  const py = deps.py;

  // ---------- Descargar / extraer codigo fuente ----------
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'twp-install-'));
  const cleanupTmp = () => { try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) {} };
  let src;
  try {
    if (process.env.TWP_SOURCE_DIR) {
      src = path.resolve(process.env.TWP_SOURCE_DIR);
    } else {
      const extractDir = path.join(tmpRoot, 'src');
      fs.mkdirSync(extractDir, { recursive: true });
      let tarFile;
      if (process.env.TWP_TARBALL_FILE) {
        tarFile = path.resolve(process.env.TWP_TARBALL_FILE);
      } else {
        tarFile = path.join(tmpRoot, 'src.tar.gz');
        log('Descargando TermuxWebPanel...');
        try {
          await downloadTo(process.env.TWP_TARBALL_URL || DEFAULT_TARBALL_URL, tarFile);
        } catch (e) {
          fail(`No se pudo descargar el proyecto: ${e.message}`);
        }
      }
      const t = spawnSync('tar', ['-xzf', tarFile, '-C', extractDir], { encoding: 'utf8' });
      if (t.status !== 0) {
        fail(`No se pudo extraer el proyecto (hace falta "tar"): ${(t.stderr || (t.error && t.error.message) || '').trim()}`);
      }
      const dirs = fs.readdirSync(extractDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
      if (!dirs.length) fail('No se encontro el codigo fuente en el archivo descargado');
      src = path.join(extractDir, dirs[0]);
    }
  } catch (e) {
    cleanupTmp();
    throw e;
  }

  const releaseDir = path.join(src, 'TermuxWebPanel_Release');
  const checks = [
    ['server.js', path.join(src, 'server.js')],
    ['game_servers_api.js', path.join(releaseDir, 'server', 'game_servers_api.js')],
    ['package.json', path.join(releaseDir, 'server', 'package.json')],
    ['agent.py', path.join(releaseDir, 'agent', 'agent.py')],
    ['public/', path.join(releaseDir, 'server', 'public')],
    ['twp', path.join(src, 'twp')],
    ['install.js', path.join(src, 'install.js')]
  ];
  for (const [label, p] of checks) {
    if (!fs.existsSync(p)) { cleanupTmp(); fail(`Codigo fuente invalido: falta ${label}`); }
  }

  // ---------- Backup y copia ----------
  const srvDir = path.join(TWP_DIR, 'server');
  const hadData = ['server/users.json', 'server/servers.json', 'config.json', 'server/node_modules']
    .some((rel) => fs.existsSync(path.join(TWP_DIR, rel)));

  fs.mkdirSync(path.join(srvDir, 'public'), { recursive: true });

  if (hadData) {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const ts = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
    const bk = path.join(TWP_DIR, 'backups', `update_${ts}`);
    fs.mkdirSync(path.join(bk, 'server', 'public'), { recursive: true });
    const filesToBackup = [
      'server/server.js', 'server/game_servers_api.js', 'server/package.json',
      'server/users.json', 'server/servers.json', 'server/game_servers.json',
      'agent.py', 'config.json', 'twp'
    ];
    for (const rel of filesToBackup) {
      const from = path.join(TWP_DIR, rel);
      if (fs.existsSync(from)) {
        try { fs.copyFileSync(from, path.join(bk, rel)); } catch (e) {}
      }
    }
    for (const pubf of ['index.html', 'style.css', 'app.js', 'game_servers.js']) {
      const from = path.join(srvDir, 'public', pubf);
      if (fs.existsSync(from)) {
        try { fs.copyFileSync(from, path.join(bk, 'server', 'public', pubf)); } catch (e) {}
      }
    }
    // Conservar solo los ultimos 5 backups de codigo
    try {
      const bdir = path.join(TWP_DIR, 'backups');
      const updates = fs.readdirSync(bdir).filter((n) => n.startsWith('update_')).sort();
      for (const old of updates.slice(0, Math.max(0, updates.length - 5))) {
        try { fs.rmSync(path.join(bdir, old), { recursive: true, force: true }); } catch (e) {}
      }
    } catch (e) {}
    log(`Backup del codigo anterior en ${bk}`);
  }

  const oldPkgHash = sha256File(path.join(srvDir, 'package.json'));

  fs.copyFileSync(path.join(src, 'server.js'), path.join(srvDir, 'server.js'));
  fs.copyFileSync(path.join(releaseDir, 'server', 'game_servers_api.js'), path.join(srvDir, 'game_servers_api.js'));
  fs.copyFileSync(path.join(releaseDir, 'server', 'package.json'), path.join(srvDir, 'package.json'));
  const lockSrc = path.join(releaseDir, 'server', 'package-lock.json');
  if (fs.existsSync(lockSrc)) fs.copyFileSync(lockSrc, path.join(srvDir, 'package-lock.json'));
  fs.cpSync(path.join(releaseDir, 'server', 'public'), path.join(srvDir, 'public'), { recursive: true, force: true });
  fs.copyFileSync(path.join(releaseDir, 'agent', 'agent.py'), path.join(TWP_DIR, 'agent.py'));
  fs.copyFileSync(path.join(src, 'install.js'), path.join(TWP_DIR, 'install.js'));
  if (fs.existsSync(path.join(src, 'install.sh'))) fs.copyFileSync(path.join(src, 'install.sh'), path.join(TWP_DIR, 'install.sh'));
  if (fs.existsSync(path.join(src, 'install.ps1'))) fs.copyFileSync(path.join(src, 'install.ps1'), path.join(TWP_DIR, 'install.ps1'));
  fs.copyFileSync(path.join(src, 'twp'), path.join(TWP_DIR, 'twp'));
  for (const f of ['install.js', 'install.sh', 'twp']) {
    const p = path.join(TWP_DIR, f);
    if (fs.existsSync(p)) { try { fs.chmodSync(p, 0o755); } catch (e) {} }
  }
  installCliShim(TWP_DIR, BIN_DIR);

  // ---------- Dependencias de Node ----------
  const newPkgHash = sha256File(path.join(srvDir, 'package.json'));
  const needNpmInstall = !fs.existsSync(path.join(srvDir, 'node_modules', 'express')) ||
    !fs.existsSync(path.join(srvDir, 'node_modules', 'ws')) ||
    (oldPkgHash && oldPkgHash !== newPkgHash);
  if (needNpmInstall) {
    log('Instalando dependencias de Node (express, ws)...');
    let r;
    if (IS_WIN) {
      r = spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/c', 'npm install --omit=dev --no-audit --no-fund'], { cwd: srvDir, stdio: 'inherit' });
    } else {
      r = spawnSync('npm', ['install', '--omit=dev', '--no-audit', '--no-fund'], { cwd: srvDir, stdio: 'inherit' });
    }
    if (r.status !== 0) { cleanupTmp(); fail('Fallo npm install'); }
  }

  // ---------- Configuracion local ----------
  writeSecure(path.join(TWP_DIR, 'twp.env'),
    '# Configuracion local de TermuxWebPanel (generada por install.js)\n' +
    `HTTP_PORT=${HTTP_PORT}\nTCP_PORT=${TCP_PORT}\nPANEL_SESSION=${PANEL_SESSION}\nAGENT_SESSION=${AGENT_SESSION}\n`, 0o600);

  const serversFile = path.join(srvDir, 'servers.json');
  const configFile = path.join(TWP_DIR, 'config.json');
  let servers = null;
  let config = null;
  try { servers = JSON.parse(fs.readFileSync(serversFile, 'utf8')); } catch (e) {}
  try { config = JSON.parse(fs.readFileSync(configFile, 'utf8')); } catch (e) {}

  if (!config || typeof config !== 'object') {
    let id = 'agent_' + crypto.randomBytes(4).toString('hex');
    let token = crypto.randomBytes(16).toString('hex');
    if (servers && Array.isArray(servers.servers) && servers.servers.length > 0) {
      id = servers.servers[0].id || id;
      token = servers.servers[0].token || token;
    }
    config = { server_host: '127.0.0.1', server_port: Number(TCP_PORT), agent_id: id, auth_token: token };
    writeSecure(configFile, JSON.stringify(config, null, 2) + '\n', 0o600);
  }

  if (!servers || !Array.isArray(servers.servers)) {
    let name = 'Mi dispositivo';
    if (TERMUX) {
      const r = spawnSync('getprop', ['ro.product.model'], { encoding: 'utf8', timeout: 5000 });
      const m = ((r.stdout || '').replace(/\s+/g, ' ').trim());
      if (m) name = m.slice(0, 40);
    } else {
      name = ((os.hostname() || '').replace(/\s+/g, ' ').trim() || 'Mi dispositivo').slice(0, 40);
    }
    servers = {
      servers: [{
        id: config.agent_id,
        name: name,
        token: config.auth_token,
        addedAt: new Date().toISOString(),
        quickButtons: []
      }]
    };
    writeSecure(serversFile, JSON.stringify(servers, null, 2) + '\n', 0o600);
  }
  try { fs.chmodSync(configFile, 0o600); fs.chmodSync(serversFile, 0o600); } catch (e) {}

  // ---------- Termux: wake-lock y auto-inicio ----------
  if (TERMUX) {
    if (process.env.TWP_NO_WAKELOCK !== '1' && whichSync('termux-wake-lock')) {
      spawnSync('termux-wake-lock', [], { stdio: 'ignore', timeout: 5000 });
    }
    if (process.env.TWP_NO_BOOT !== '1') {
      try {
        const bootDir = path.join(os.homedir(), '.termux', 'boot');
        fs.mkdirSync(bootDir, { recursive: true });
        const twpPath = path.join(BIN_DIR || path.join(TWP_DIR), 'twp');
        const content = '#!/data/data/com.termux/files/usr/bin/sh\n' +
          `export PATH="${PREFIX}/bin:$PATH"\n` +
          'termux-wake-lock 2>/dev/null || true\n' +
          `"${twpPath}" start >> "${path.join(TWP_DIR, 'boot.log')}" 2>&1\n`;
        const bootFile = path.join(bootDir, 'twp-autostart.sh');
        fs.writeFileSync(bootFile, content);
        try { fs.chmodSync(bootFile, 0o755); } catch (e) {}
      } catch (e) {
        warn(`No se pudo crear el script de Termux:Boot: ${e.message}`);
      }
    }
  }

  // ---------- Iniciar / reiniciar servicios ----------
  const panelLog = path.join(TWP_DIR, 'panel.log');
  const agentLog = path.join(TWP_DIR, 'agent.log');
  const freshUsers = !fs.existsSync(path.join(srvDir, 'users.json'));
  let panelOk = false;
  let agentOk = false;

  if (!NO_START) {
    log('Iniciando panel y agente...');
    const agentLogBefore = fileSize(agentLog);
    const env = {
      ...process.env,
      TWP_DIR,
      HTTP_PORT,
      TCP_PORT,
      PANEL_SESSION,
      AGENT_SESSION
    };
    const r = spawnSync(process.execPath, [path.join(TWP_DIR, 'twp'), 'restart'], { stdio: 'inherit', env });
    if (r.status !== 0) warn('twp restart devolvio error; revisa los logs con: twp logs');

    for (let i = 0; i < 30; i++) {
      if ((await httpStatus(HTTP_PORT)) === 200) { panelOk = true; break; }
      await sleep(500);
    }
    for (let i = 0; i < 20; i++) {
      if (/Autenticado con/.test(readFrom(agentLog, agentLogBefore))) { agentOk = true; break; }
      await sleep(500);
    }
  }

  // ---------- Resumen ----------
  let adminPass = '';
  if (freshUsers) {
    try { adminPass = fs.readFileSync(path.join(srvDir, 'admin-initial-password.txt'), 'utf8').split(/\r?\n/)[0].trim(); } catch (e) {}
  }
  const lanIp = detectLanIp();
  let agentInfo = 'Agente local';
  try {
    const s = (servers.servers || [])[0] || {};
    agentInfo = `${s.name || 'Agente'} (${s.id || '?'})`;
  } catch (e) {}

  const title = hadData ? 'TermuxWebPanel actualizado' : 'TermuxWebPanel instalado';
  const line = '============================================';
  const out = [];
  out.push('');
  out.push(`${C.green}${line}${C.reset}`);
  out.push(`${C.green} ${title}${C.reset}`);
  out.push(`${C.green}${line}${C.reset}`);
  out.push(` Panel local:   http://localhost:${HTTP_PORT}`);
  out.push(` Panel en LAN:  http://${lanIp}:${HTTP_PORT}`);
  out.push(' Usuario:       admin');
  if (adminPass) {
    out.push(` Contraseña:    ${adminPass}`);
  } else if (hadData) {
    out.push(' Contraseña:    (la que ya usas en el panel)');
  } else {
    out.push(' Contraseña:    (no se pudo leer; revisa server/admin-initial-password.txt)');
  }
  out.push(` Agente:        ${agentInfo}`);
  if (!NO_START) {
    out.push(` Panel:         ${panelOk ? `${C.green}ONLINE${C.reset}` : `${C.yellow}NO RESPONDIO${C.reset} (revisa: twp logs panel)`}`);
    out.push(` Agente:        ${agentOk ? `${C.green}CONECTADO${C.reset}` : `${C.yellow}REVISAR${C.reset} (revisa: twp logs agent)`}`);
  }
  out.push(` Carpeta:       ${TWP_DIR}`);
  if (IS_WIN) {
    out.push(' Comandos:      twp status | twp logs | twp update | twp doctor');
    out.push(`                (en una terminal nueva, o: node "${path.join(TWP_DIR, 'twp')}" status)`);
  } else {
    out.push(' Comandos:      twp status | twp logs | twp update | twp doctor');
  }
  if (TERMUX) {
    out.push(' Auto-inicio:   script en ~/.termux/boot/twp-autostart.sh');
    out.push('                (instala Termux:Boot desde F-Droid y abrila una vez)');
  }
  out.push(`${C.green}${line}${C.reset}`);
  out.push(' Abri el link en el navegador del mismo equipo o de otro en la misma red.');
  out.push(' Para internet, configura un tunel (Cloudflare Tunnel para el panel).');
  process.stdout.write(out.join('\n') + '\n');

  if (!IS_WIN && BIN_DIR && !(process.env.PATH || '').split(path.delimiter).includes(BIN_DIR)) {
    console.log(` Nota: twp quedo en ${path.join(BIN_DIR, 'twp')} (agrega esa carpeta al PATH para usarlo directo).`);
  }
  if (!IS_WIN && !TERMUX && process.env.TWP_BIN_DIR) {
    // nada extra
  }
  if (!IS_WIN && panelOk && !NO_START && whichSync('qrencode')) {
    process.stdout.write('\n Escanea desde el celular o la PC:\n');
    spawnSync('qrencode', ['-t', 'ANSIUTF8', `http://${lanIp}:${HTTP_PORT}`], { stdio: 'inherit' });
  }

  cleanupTmp();
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : String(err));
  process.exit(1);
});
