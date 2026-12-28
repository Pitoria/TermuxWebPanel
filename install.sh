#!/usr/bin/env bash
# TermuxWebPanel - instalador / actualizador automatico para Termux
# Uso rapido:
#   pkg update -y && pkg install -y curl && curl -fsSL https://raw.githubusercontent.com/Pitoria/TermuxWebPanel/main/install.sh | bash

set -euo pipefail

if [ -t 1 ]; then
  C_CYAN='\033[1;36m'; C_GREEN='\033[1;32m'; C_YELLOW='\033[1;33m'; C_RED='\033[1;31m'; C_RESET='\033[0m'
else
  C_CYAN=''; C_GREEN=''; C_YELLOW=''; C_RED=''; C_RESET=''
fi

log()  { printf "${C_CYAN}[twp]${C_RESET} %s\n" "$*"; }
ok()   { printf "${C_GREEN}[twp]${C_RESET} %s\n" "$*"; }
warn() { printf "${C_YELLOW}[twp]${C_RESET} %s\n" "$*" >&2; }
fail() { printf "${C_RED}[twp] ERROR:${C_RESET} %s\n" "$*" >&2; exit 1; }

TWP_DIR="${TWP_DIR:-$HOME/TermuxWebPanel}"
# Si ya existe configuracion local, respetar sus puertos/sesiones (salvo override por env)
if [ -f "$TWP_DIR/twp.env" ]; then
  # shellcheck disable=SC1090
  . "$TWP_DIR/twp.env"
fi
HTTP_PORT="${TWP_HTTP_PORT:-${HTTP_PORT:-3000}}"
TCP_PORT="${TWP_TCP_PORT:-${TCP_PORT:-3001}}"
PANEL_SESSION="${TWP_PANEL_SESSION:-${PANEL_SESSION:-panel}}"
AGENT_SESSION="${TWP_AGENT_SESSION:-${AGENT_SESSION:-agent}}"
BIN_DIR="${TWP_BIN_DIR:-${PREFIX:-$HOME/.local}/bin}"
SKIP_PKG="${TWP_SKIP_PKG:-0}"
NO_WAKELOCK="${TWP_NO_WAKELOCK:-0}"
NO_BOOT="${TWP_NO_BOOT:-0}"
NO_START="${TWP_NO_START:-0}"

if [ "${1:-}" = "--help" ] || [ "${1:-}" = "-h" ]; then
  cat <<'EOF'
TermuxWebPanel - instalador automatico

Instala el panel + agente en el mismo dispositivo, configura el primer agente
y deja los servicios corriendo en tmux.

Variables utiles:
  TWP_DIR=/ruta            carpeta de instalacion (default ~/TermuxWebPanel)
  TWP_HTTP_PORT=3000       puerto HTTP del panel
  TWP_TCP_PORT=3001        puerto TCP de agentes
  TWP_SKIP_PKG=1           no ejecutar pkg install
  TWP_NO_WAKELOCK=1        no ejecutar termux-wake-lock
  TWP_NO_BOOT=1            no crear script de Termux:Boot
  TWP_NO_START=1           solo instalar archivos, no iniciar servicios

Despues de instalar, usa: twp status | twp logs | twp update | twp doctor
EOF
  exit 0
fi

# ---------- Dependencias ----------
PKGS=()
add_pkg() {
  local p="$1" existing
  for existing in "${PKGS[@]:-}"; do
    [ "$existing" = "$p" ] && return 0
  done
  PKGS+=("$p")
}

command -v node >/dev/null 2>&1 || add_pkg nodejs-lts
command -v npm  >/dev/null 2>&1 || add_pkg nodejs-lts
if ! command -v python >/dev/null 2>&1 && ! command -v python3 >/dev/null 2>&1; then
  add_pkg python
fi
command -v tmux >/dev/null 2>&1 || add_pkg tmux
command -v curl >/dev/null 2>&1 || add_pkg curl
command -v tar  >/dev/null 2>&1 || add_pkg tar

missing_cmds() {
  local miss=""
  command -v node >/dev/null 2>&1 || miss="$miss node"
  command -v npm  >/dev/null 2>&1 || miss="$miss npm"
  if ! command -v python >/dev/null 2>&1 && ! command -v python3 >/dev/null 2>&1; then
    miss="$miss python"
  fi
  command -v tmux >/dev/null 2>&1 || miss="$miss tmux"
  command -v curl >/dev/null 2>&1 || miss="$miss curl"
  command -v tar  >/dev/null 2>&1 || miss="$miss tar"
  printf '%s' "$miss"
}

if [ "${#PKGS[@]}" -gt 0 ]; then
  if command -v pkg >/dev/null 2>&1 && [ "$SKIP_PKG" != "1" ]; then
    log "Instalando dependencias: ${PKGS[*]}"
    pkg update -y >/dev/null 2>&1 || true
    PKG_OK=0
    for intento in 1 2; do
      if pkg install -y "${PKGS[@]}"; then
        PKG_OK=1
        break
      fi
      if [ "$intento" -lt 2 ]; then
        warn "Fallo la instalacion de dependencias (intento $intento/2). Puede ser el mirror de Termux; reintentando..."
        sleep 2 2>/dev/null || true
        pkg update -y >/dev/null 2>&1 || true
      fi
    done
    if [ "$PKG_OK" != "1" ]; then
      MISSING="$(missing_cmds)"
      if [ -z "$MISSING" ]; then
        warn "pkg devolvio error pero las dependencias ya estan disponibles; continuo."
      else
        warn "No se pudieron instalar las dependencias: ${PKGS[*]}"
        warn "Faltan:${MISSING}"
        warn ""
        warn "Casi siempre es el mirror de Termux que no responde (ej. mirrors.hust.edu.cn)."
        warn "Solucion:"
        warn "  1) Corre: termux-change-mirror"
        warn "     Elegi un mirror que no sea de China (por ej. Termux/Cloudflare o Grimler)."
        warn "  2) Corre: pkg update -y"
        warn "  3) Volve a correr el mismo comando de instalacion."
        warn ""
        warn "No se modifico nada de tu instalacion; podes reintentar sin problema."
        exit 1
      fi
    fi
  elif [ "$SKIP_PKG" = "1" ]; then
    warn "Faltan dependencias (${PKGS[*]}) pero TWP_SKIP_PKG=1; continuo igual."
  else
    fail "Faltan dependencias (${PKGS[*]}) y no se encontro 'pkg' (esto esta pensado para Termux)."
  fi
fi

MISSING="$(missing_cmds)"
if [ -n "$MISSING" ]; then
  fail "Faltan comandos:${MISSING}. Instalalos con pkg (si falla, corre termux-change-mirror y pkg update -y)."
fi
PYTHON_BIN="$(command -v python 2>/dev/null || command -v python3 2>/dev/null || true)"

node -e 'const m=Number(process.versions.node.split(".")[0]); process.exit(m>=18?0:1)' \
  || fail "Se requiere Node.js 18 o superior (instalado: $(node --version 2>/dev/null || echo desconocido))"

# ---------- Descargar codigo fuente ----------
BASE_TMP="${TMPDIR:-$HOME}"
[ -d "$BASE_TMP" ] || BASE_TMP="$HOME"
TMP_ROOT="$(mktemp -d "$BASE_TMP/twp_install.XXXXXX")"
cleanup_tmp() { rm -rf "$TMP_ROOT"; }
trap cleanup_tmp EXIT

SRC=""
if [ -n "${TWP_SOURCE_DIR:-}" ]; then
  SRC="$TWP_SOURCE_DIR"
elif [ -n "${TWP_TARBALL_FILE:-}" ]; then
  SRC_DIR="$TMP_ROOT/src"
  mkdir -p "$SRC_DIR"
  tar -xzf "$TWP_TARBALL_FILE" -C "$SRC_DIR" || fail "No se pudo extraer $TWP_TARBALL_FILE"
  SRC="$(find "$SRC_DIR" -mindepth 1 -maxdepth 1 -type d | head -n 1)"
else
  SRC_DIR="$TMP_ROOT/src"
  mkdir -p "$SRC_DIR"
  TARBALL="$TMP_ROOT/src.tar.gz"
  TARBALL_URL="${TWP_TARBALL_URL:-https://codeload.github.com/Pitoria/TermuxWebPanel/tar.gz/refs/heads/main}"
  log "Descargando TermuxWebPanel..."
  curl -fsSL --retry 3 --connect-timeout 20 -o "$TARBALL" "$TARBALL_URL" || fail "No se pudo descargar el proyecto"
  tar -xzf "$TARBALL" -C "$SRC_DIR" || fail "No se pudo extraer el proyecto"
  SRC="$(find "$SRC_DIR" -mindepth 1 -maxdepth 1 -type d | head -n 1)"
fi

[ -n "$SRC" ] && [ -d "$SRC" ] || fail "No se encontro el codigo fuente"
[ -f "$SRC/server.js" ] || fail "Codigo fuente invalido: falta server.js"
[ -f "$SRC/TermuxWebPanel_Release/server/game_servers_api.js" ] || fail "Codigo fuente invalido: falta game_servers_api.js"
[ -f "$SRC/TermuxWebPanel_Release/agent/agent.py" ] || fail "Codigo fuente invalido: falta agent.py"
[ -f "$SRC/twp" ] || fail "Codigo fuente invalido: falta twp"
[ -d "$SRC/TermuxWebPanel_Release/server/public" ] || fail "Codigo fuente invalido: falta public/"

# ---------- Detectar si es instalacion nueva o actualizacion ----------
HAD_DATA=0
if [ -f "$TWP_DIR/server/users.json" ] || [ -f "$TWP_DIR/server/servers.json" ] || [ -f "$TWP_DIR/config.json" ] || [ -d "$TWP_DIR/server/node_modules" ]; then
  HAD_DATA=1
fi

mkdir -p "$TWP_DIR/server/public" "$TWP_DIR/backups"

if [ "$HAD_DATA" = "1" ]; then
  BK="$TWP_DIR/backups/update_$(date +%Y%m%d_%H%M%S)"
  mkdir -p "$BK/server/public"
  for rel in server/server.js server/game_servers_api.js server/package.json server/users.json server/servers.json server/game_servers.json agent.py config.json; do
    if [ -f "$TWP_DIR/$rel" ]; then
      mkdir -p "$BK/$(dirname "$rel")"
      cp -p "$TWP_DIR/$rel" "$BK/$rel" 2>/dev/null || true
    fi
  done
  for pubf in index.html style.css app.js game_servers.js; do
    if [ -f "$TWP_DIR/server/public/$pubf" ]; then
      cp -p "$TWP_DIR/server/public/$pubf" "$BK/server/public/$pubf" 2>/dev/null || true
    fi
  done
  # Conservar solo los ultimos 5 backups de codigo
  ls -1dt "$TWP_DIR/backups"/update_* 2>/dev/null | tail -n +6 | while IFS= read -r oldbk; do rm -rf "$oldbk"; done
  log "Backup del codigo anterior en $BK"
fi

# ---------- Copiar codigo ----------
OLD_PKG_HASH=""
if [ -f "$TWP_DIR/server/package.json" ]; then
  OLD_PKG_HASH="$(sha256sum "$TWP_DIR/server/package.json" 2>/dev/null | awk '{print $1}')"
fi

cp "$SRC/server.js" "$TWP_DIR/server/server.js"
cp "$SRC/TermuxWebPanel_Release/server/game_servers_api.js" "$TWP_DIR/server/game_servers_api.js"
cp "$SRC/TermuxWebPanel_Release/server/package.json" "$TWP_DIR/server/package.json"
if [ -f "$SRC/TermuxWebPanel_Release/server/package-lock.json" ]; then
  cp "$SRC/TermuxWebPanel_Release/server/package-lock.json" "$TWP_DIR/server/package-lock.json"
fi
cp -a "$SRC/TermuxWebPanel_Release/server/public/." "$TWP_DIR/server/public/"
cp "$SRC/TermuxWebPanel_Release/agent/agent.py" "$TWP_DIR/agent.py"
cp "$SRC/install.sh" "$TWP_DIR/install.sh"
chmod 755 "$TWP_DIR/install.sh"

# twp con shebang del bash real de este sistema
BASH_BIN="$(command -v bash)"
{
  printf '#!%s\n' "$BASH_BIN"
  tail -n +2 "$SRC/twp"
} > "$TWP_DIR/twp"
chmod 755 "$TWP_DIR/twp"
mkdir -p "$BIN_DIR"
ln -sf "$TWP_DIR/twp" "$BIN_DIR/twp"

NEW_PKG_HASH="$(sha256sum "$TWP_DIR/server/package.json" 2>/dev/null | awk '{print $1}')"
if [ ! -d "$TWP_DIR/server/node_modules/express" ] || [ ! -d "$TWP_DIR/server/node_modules/ws" ] || [ "$OLD_PKG_HASH" != "$NEW_PKG_HASH" ]; then
  log "Instalando dependencias de Node (express, ws)..."
  (cd "$TWP_DIR/server" && npm install --omit=dev --no-audit --no-fund) || fail "Fallo npm install"
fi

# ---------- Configuracion local ----------
cat > "$TWP_DIR/twp.env" <<EOF
# Configuracion local de TermuxWebPanel (generada por install.sh)
HTTP_PORT=$HTTP_PORT
TCP_PORT=$TCP_PORT
PANEL_SESSION=$PANEL_SESSION
AGENT_SESSION=$AGENT_SESSION
EOF
chmod 600 "$TWP_DIR/twp.env"

# Genera/repare config.json del agente y servers.json del panel (todo-en-uno)
AGENT_ID="agent_$(node -e 'process.stdout.write(require("crypto").randomBytes(4).toString("hex"))')"
AGENT_TOKEN="$(node -e 'process.stdout.write(require("crypto").randomBytes(16).toString("hex"))')"
AGENT_NAME="$(getprop ro.product.model 2>/dev/null | tr -d '\r\n' || true)"
if [ -z "$AGENT_NAME" ]; then
  AGENT_NAME="$(hostname 2>/dev/null || echo 'Mi dispositivo')"
fi

AGENT_ID="$AGENT_ID" AGENT_TOKEN="$AGENT_TOKEN" AGENT_NAME="$AGENT_NAME" TCP_PORT="$TCP_PORT" \
SERVERS_FILE="$TWP_DIR/server/servers.json" AGENT_CONFIG="$TWP_DIR/config.json" node <<'NODE'
const fs = require('fs');
const now = new Date().toISOString();
const serversFile = process.env.SERVERS_FILE;
const configFile = process.env.AGENT_CONFIG;
let servers = null;
let config = null;
try { servers = JSON.parse(fs.readFileSync(serversFile, 'utf8')); } catch (e) {}
try { config = JSON.parse(fs.readFileSync(configFile, 'utf8')); } catch (e) {}

if (!config) {
  let id = process.env.AGENT_ID;
  let token = process.env.AGENT_TOKEN;
  if (servers && Array.isArray(servers.servers) && servers.servers.length > 0) {
    id = servers.servers[0].id || id;
    token = servers.servers[0].token || token;
  }
  config = {
    server_host: '127.0.0.1',
    server_port: Number(process.env.TCP_PORT),
    agent_id: id,
    auth_token: token
  };
  fs.writeFileSync(configFile, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
  try { fs.chmodSync(configFile, 0o600); } catch (e) {}
}

if (!servers || !Array.isArray(servers.servers)) {
  const name = String(process.env.AGENT_NAME || '').replace(/\s+/g, ' ').trim().slice(0, 40) || 'Mi dispositivo';
  servers = {
    servers: [{
      id: config.agent_id,
      name: name,
      token: config.auth_token,
      addedAt: now,
      quickButtons: []
    }]
  };
  fs.writeFileSync(serversFile, JSON.stringify(servers, null, 2) + '\n', { mode: 0o600 });
  try { fs.chmodSync(serversFile, 0o600); } catch (e) {}
}
NODE

chmod 600 "$TWP_DIR/config.json" "$TWP_DIR/server/servers.json" 2>/dev/null || true

# ---------- Termux: wake-lock y auto-inicio ----------
if [ "$NO_WAKELOCK" != "1" ] && command -v termux-wake-lock >/dev/null 2>&1; then
  termux-wake-lock 2>/dev/null || true
fi

if [ "$NO_BOOT" != "1" ]; then
  mkdir -p "$HOME/.termux/boot"
  SH_BIN="$(command -v sh || echo /bin/sh)"
  cat > "$HOME/.termux/boot/twp-autostart.sh" <<EOF
#!$SH_BIN
termux-wake-lock 2>/dev/null || true
"$BIN_DIR/twp" start >> "$TWP_DIR/boot.log" 2>&1
EOF
  chmod 755 "$HOME/.termux/boot/twp-autostart.sh"
fi

# ---------- Iniciar / reiniciar servicios ----------
FRESH_USERS=0
[ -f "$TWP_DIR/server/users.json" ] || FRESH_USERS=1

PANEL_OK=0
AGENT_OK=0
if [ "$NO_START" != "1" ]; then
  log "Iniciando panel y agente..."
  TWP_DIR="$TWP_DIR" HTTP_PORT="$HTTP_PORT" TCP_PORT="$TCP_PORT" \
  PANEL_SESSION="$PANEL_SESSION" AGENT_SESSION="$AGENT_SESSION" \
  "$BIN_DIR/twp" restart || warn "twp restart devolvio error; revisa los logs con: twp logs"

  for _ in $(seq 1 30); do
    if curl -fsS -o /dev/null --max-time 2 "http://127.0.0.1:$HTTP_PORT/" 2>/dev/null; then
      PANEL_OK=1
      break
    fi
    sleep 0.5 2>/dev/null || sleep 1
  done
  for _ in $(seq 1 20); do
    if tail -n 10 "$TWP_DIR/agent.log" 2>/dev/null | grep -q "Autenticado con"; then
      AGENT_OK=1
      break
    fi
    sleep 0.5 2>/dev/null || sleep 1
  done
fi

# ---------- Datos para el resumen ----------
if [ -f "$TWP_DIR/server/admin-initial-password.txt" ] && [ "$FRESH_USERS" = "1" ]; then
  ADMIN_PASS="$(head -n 1 "$TWP_DIR/server/admin-initial-password.txt" | tr -d '\r\n')"
else
  ADMIN_PASS=""
fi

detect_lan_ip() {
  local ip=""
  # Node es mas confiable que ip/ifconfig en Termux (Android bloquea netlink)
  ip="$(node -e '
const os = require("os");
const ifs = os.networkInterfaces();
const list = [];
for (const [name, addrs] of Object.entries(ifs)) {
  for (const a of addrs || []) {
    if (a.family !== "IPv4" && a.family !== 4) continue;
    if (a.internal || /^127\./.test(a.address)) continue;
    if (/^(lo|tun|tap|rmnet|dummy|sit|ip6tnl)/i.test(name)) continue;
    list.push({ name, address: a.address });
  }
}
const pref = list.find(x => /^(wlan|eth|ap|swlan|wifi)/i.test(x.name)) || list[0];
process.stdout.write(pref ? pref.address : "");
' 2>/dev/null || true)"
  if [ -z "$ip" ] && command -v ifconfig >/dev/null 2>&1; then
    ip="$(ifconfig 2>/dev/null | awk '
      /^[A-Za-z0-9_.:-]+:?[ \t]/ { iface=$1; sub(/:$/,"",iface) }
      /inet / { for(i=1;i<=NF;i++) if($i=="inet") { a=$(i+1); if (a !~ /^127\./ && iface !~ /^(lo|tun|tap|rmnet)/) { print a; exit } } }
    ' || true)"
  fi
  [ -n "$ip" ] || ip="127.0.0.1"
  printf '%s' "$ip"
}
LAN_IP="$(detect_lan_ip)"

AGENT_INFO="$(node -e '
const fs=require("fs");
try {
  const d=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));
  const s=(d.servers||[])[0]||{};
  process.stdout.write((s.name||"Agente")+" ("+(s.id||"?")+")");
} catch(e) { process.stdout.write("Agente local"); }
' "$TWP_DIR/server/servers.json" 2>/dev/null || echo "Agente local")"

if [ "$HAD_DATA" = "1" ]; then
  TITLE="TermuxWebPanel actualizado"
else
  TITLE="TermuxWebPanel instalado"
fi

printf '\n'
printf "${C_GREEN}============================================${C_RESET}\n"
printf "${C_GREEN} %s${C_RESET}\n" "$TITLE"
printf "${C_GREEN}============================================${C_RESET}\n"
printf " Panel local:   http://localhost:%s\n" "$HTTP_PORT"
printf " Panel en LAN:  http://%s:%s\n" "$LAN_IP" "$HTTP_PORT"
printf " Usuario:       admin\n"
if [ -n "$ADMIN_PASS" ]; then
  printf " Contraseña:    %s\n" "$ADMIN_PASS"
elif [ "$HAD_DATA" = "1" ]; then
  printf " Contraseña:    (la que ya usas en el panel)\n"
else
  printf " Contraseña:    (no se pudo leer; revisa server/admin-initial-password.txt)\n"
fi
printf " Agente:        %s\n" "$AGENT_INFO"
if [ "$NO_START" != "1" ]; then
  if [ "$PANEL_OK" = "1" ]; then
    printf " Panel:         ${C_GREEN}ONLINE${C_RESET}\n"
  else
    printf " Panel:         ${C_YELLOW}NO RESPONDIO${C_RESET} (revisa: twp logs panel)\n"
  fi
  if [ "$AGENT_OK" = "1" ]; then
    printf " Agente:        ${C_GREEN}CONECTADO${C_RESET}\n"
  else
    printf " Agente:        ${C_YELLOW}REVISAR${C_RESET} (revisa: twp logs agent)\n"
  fi
fi
printf " Carpeta:       %s\n" "$TWP_DIR"
printf " Comandos:      twp status | twp logs | twp update | twp doctor\n"
printf " Auto-inicio:   script en ~/.termux/boot/twp-autostart.sh\n"
printf "                (instala Termux:Boot desde F-Droid y abrila una vez)\n"
printf "${C_GREEN}============================================${C_RESET}\n"
printf " Abri el link en el navegador del mismo celular o de una PC en la misma WiFi.\n"
printf " Para internet, configura un tunel (Cloudflare Tunnel para el panel).\n"

if [ -n "${TWP_BIN_DIR:-}" ] && [ "$TWP_BIN_DIR" != "${PREFIX:-$HOME/.local}/bin" ]; then
  printf " Nota: twp quedo en %s/twp (agrega esa carpeta al PATH para usarlo directo).\n" "$BIN_DIR"
fi
if command -v qrencode >/dev/null 2>&1 && [ "$NO_START" != "1" ] && [ "$PANEL_OK" = "1" ]; then
  printf "\n Escanea desde el celular o la PC:\n"
  qrencode -t ANSIUTF8 "http://$LAN_IP:$HTTP_PORT" || true
fi
