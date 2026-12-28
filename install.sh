#!/usr/bin/env bash
# TermuxWebPanel - instalador / actualizador automatico (Termux, Linux, macOS)
# Uso rapido en Termux / Linux / macOS:
#   curl -fsSL https://raw.githubusercontent.com/Pitoria/TermuxWebPanel/main/install.sh | bash
# En Windows (PowerShell):
#   irm https://raw.githubusercontent.com/Pitoria/TermuxWebPanel/main/install.ps1 | iex
#
# Este script es solo el arranque: verifica/instala dependencias (en Termux las
# instala solo con pkg) y ejecuta install.js (Node.js), que hace la instalacion
# real en cualquier sistema operativo de forma identica.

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

if [ "${1:-}" = "--help" ] || [ "${1:-}" = "-h" ]; then
  cat <<'EOF'
TermuxWebPanel - instalador automatico multiplataforma

Termux / Linux / macOS:
  curl -fsSL https://raw.githubusercontent.com/Pitoria/TermuxWebPanel/main/install.sh | bash

Windows (PowerShell 5.1+ o 7+):
  irm https://raw.githubusercontent.com/Pitoria/TermuxWebPanel/main/install.ps1 | iex

Instala el panel + agente en el mismo dispositivo, configura el primer agente
y deja los servicios corriendo (en tmux si esta disponible; si no, en segundo
plano). Requiere Node.js 18+, npm y Python 3.7+; en Termux se instalan solos.

Variables utiles:
  TWP_DIR=/ruta            carpeta de instalacion (default ~/TermuxWebPanel)
  TWP_HTTP_PORT=3000       puerto HTTP del panel
  TWP_TCP_PORT=3001        puerto TCP de agentes
  TWP_SKIP_PKG=1           no ejecutar pkg install (solo Termux)
  TWP_NO_WAKELOCK=1        no ejecutar termux-wake-lock (solo Termux)
  TWP_NO_BOOT=1            no crear script de Termux:Boot (solo Termux)
  TWP_NO_TMUX=1            usar procesos en segundo plano en vez de tmux
  TWP_NO_START=1           solo instalar archivos, no iniciar servicios
  TWP_NO_PATH=1            (Windows) no agregar twp.cmd al PATH del usuario

Despues de instalar, usa: twp status | twp logs | twp update | twp doctor
EOF
  exit 0
fi

# ---------- Detectar plataforma ----------
IS_TERMUX=0
if [ -n "${TERMUX_VERSION:-}" ] || [ -d /data/data/com.termux/files/usr ]; then
  IS_TERMUX=1
else
  case "${PREFIX:-}" in
    *com.termux*) IS_TERMUX=1 ;;
  esac
fi
OS_NAME="$(uname -s 2>/dev/null || echo desconocido)"
if [ "$IS_TERMUX" = "1" ]; then
  OS_LABEL="Termux (Android)"
else
  case "$OS_NAME" in
    Linux)  OS_LABEL="Linux" ;;
    Darwin) OS_LABEL="macOS" ;;
    *)      OS_LABEL="$OS_NAME" ;;
  esac
fi
log "Plataforma detectada: $OS_LABEL"

# ---------- Chequeo de dependencias ----------
core_missing() {
  local miss=""
  command -v node >/dev/null 2>&1 || miss="$miss node"
  command -v npm  >/dev/null 2>&1 || miss="$miss npm"
  if ! command -v python >/dev/null 2>&1 && ! command -v python3 >/dev/null 2>&1; then
    miss="$miss python"
  fi
  command -v tar  >/dev/null 2>&1 || miss="$miss tar"
  printf '%s' "$miss"
}

print_deps_help() {
  local miss="$1"
  warn "Faltan dependencias:${miss}"
  if [ "$IS_TERMUX" = "1" ]; then
    local ch="termux-change-mirror"
    command -v termux-change-repo >/dev/null 2>&1 && ch="termux-change-repo"
    warn ""
    warn "Casi siempre es el mirror de Termux que no responde (ej. mirrors.hust.edu.cn)."
    warn "Solucion:"
    warn "  1) Corre: $ch"
    warn "     Elegi \"Mirror group\" (rotacion) o un mirror que no sea de China (por ej. packages-cf.termux.dev)."
    warn "  2) Corre: pkg update -y"
    warn "  3) Volve a correr el mismo comando de instalacion."
    warn ""
    warn "No se modifico nada de tu instalacion; podes reintentar sin problema."
  elif [ "$OS_NAME" = "Darwin" ]; then
    warn ""
    warn "En macOS instala las dependencias con:"
    warn "  brew install node python"
    warn "Despues volve a correr el mismo comando de instalacion."
  else
    warn ""
    warn "En Linux instala las dependencias segun tu distribucion:"
    warn "  Debian/Ubuntu:  sudo apt update && sudo apt install -y nodejs npm python3"
    warn "  Fedora:         sudo dnf install -y nodejs npm python3"
    warn "  Arch:           sudo pacman -S --needed nodejs npm python"
    warn "  openSUSE:       sudo zypper install -y nodejs npm python3"
    warn "Hace falta Node.js 18 o superior (si el de tu distro es viejo: https://nodejs.org o nvm)."
    warn "Despues volve a correr el mismo comando de instalacion."
  fi
}

if [ "$IS_TERMUX" = "1" ]; then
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
  command -v tar  >/dev/null 2>&1 || add_pkg tar
  command -v tmux >/dev/null 2>&1 || add_pkg tmux

  if [ "${#PKGS[@]}" -gt 0 ]; then
    if command -v pkg >/dev/null 2>&1 && [ "${TWP_SKIP_PKG:-0}" != "1" ]; then
      log "Instalando dependencias: ${PKGS[*]}"
      pkg update -y >/dev/null 2>&1 || true
      PKG_OK=0
      for intento in 1 2; do
        if pkg install -y "${PKGS[@]}"; then
          PKG_OK=1
          break
        fi
        if [ "$intento" -lt 2 ]; then
          CH_MIRROR="${PREFIX:-/data/data/com.termux/files/usr}/etc/termux/chosen_mirrors"
          DEF_MIRROR="${PREFIX:-/data/data/com.termux/files/usr}/etc/termux/mirrors/default"
          if [ ! -e "$CH_MIRROR" ] && [ -e "$DEF_MIRROR" ]; then
            if ln -sfn "$DEF_MIRROR" "$CH_MIRROR" 2>/dev/null; then
              warn "No habia mirror de Termux seleccionado; pruebo con el mirror oficial por defecto..."
            fi
          fi
          warn "Fallo la instalacion de dependencias (intento $intento/2). Puede ser el mirror de Termux; reintentando..."
          sleep 2 2>/dev/null || true
          pkg update -y >/dev/null 2>&1 || true
        fi
      done
      if [ "$PKG_OK" != "1" ]; then
        MISS_CORE="$(core_missing)"
        if [ -z "$MISS_CORE" ]; then
          warn "pkg devolvio error pero las dependencias necesarias ya estan disponibles; continuo."
        else
          print_deps_help "$MISS_CORE"
          exit 1
        fi
      fi
    elif [ "${TWP_SKIP_PKG:-0}" = "1" ]; then
      warn "TWP_SKIP_PKG=1: no instalo paquetes con pkg."
    else
      fail "Faltan dependencias (${PKGS[*]}) y no se encontro 'pkg' (esto es Termux?)."
    fi
  fi
fi

MISS_CORE="$(core_missing)"
if [ -n "$MISS_CORE" ]; then
  print_deps_help "$MISS_CORE"
  exit 1
fi

if [ "$IS_TERMUX" = "1" ] && ! command -v tmux >/dev/null 2>&1; then
  warn "tmux no se pudo instalar; se usaran procesos en segundo plano (PID)."
fi

node -e 'const m=Number(process.versions.node.split(".")[0]); process.exit(m>=18?0:1)' \
  || fail "Se requiere Node.js 18 o superior (instalado: $(node --version 2>/dev/null || echo desconocido)). En Termux: pkg install nodejs-lts; en Linux/macOS: https://nodejs.org o nvm."

# ---------- Ejecutar el instalador comun (Node.js) ----------
BASE_TMP="${TMPDIR:-${HOME:-.}}"
[ -d "$BASE_TMP" ] || BASE_TMP="${HOME:-.}"
if [ -n "$BASE_TMP" ] && [ ! -w "$BASE_TMP" ]; then
  BASE_TMP="${HOME:-.}"
fi

INSTALL_JS=""
CLEANUP_JS=""
if [ -n "${TWP_SOURCE_DIR:-}" ] && [ -f "${TWP_SOURCE_DIR}/install.js" ]; then
  INSTALL_JS="${TWP_SOURCE_DIR}/install.js"
else
  INSTALL_JS="$(mktemp "$BASE_TMP/twp-install.XXXXXX")" || fail "No se pudo crear archivo temporal en $BASE_TMP"
  CLEANUP_JS="$INSTALL_JS"
  JS_URL="${TWP_INSTALL_JS_URL:-https://raw.githubusercontent.com/Pitoria/TermuxWebPanel/main/install.js}"
  log "Descargando instalador..."
  if ! node -e '
    const url = process.argv[1];
    const dest = process.argv[2];
    const fs = require("fs");
    (async () => {
      let lastErr;
      for (let i = 1; i <= 3; i++) {
        try {
          const opts = { headers: { "User-Agent": "TermuxWebPanel installer" } };
          if (typeof AbortSignal !== "undefined" && AbortSignal.timeout) opts.signal = AbortSignal.timeout(60000);
          const res = await fetch(url, opts);
          if (!res.ok) throw new Error("HTTP " + res.status);
          fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
          return;
        } catch (e) {
          lastErr = e;
          await new Promise((r) => setTimeout(r, 1500));
        }
      }
      console.error(lastErr && lastErr.message ? lastErr.message : String(lastErr));
      process.exit(1);
    })();
  ' "$JS_URL" "$INSTALL_JS"; then
    rm -f "$INSTALL_JS"
    fail "No se pudo descargar install.js desde $JS_URL"
  fi
fi

cleanup() { [ -n "$CLEANUP_JS" ] && rm -f "$CLEANUP_JS" || true; }
trap cleanup EXIT

TWP_DIR="${TWP_DIR:-$HOME/TermuxWebPanel}" node "$INSTALL_JS" "$@"
RC=$?
exit $RC
