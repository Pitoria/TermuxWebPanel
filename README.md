<img width="1353" height="609" alt="image" src="https://github.com/user-attachments/assets/f93e408f-ac20-450a-9e66-85e93691bf3d" />
<img width="1366" height="609" alt="image" src="https://github.com/user-attachments/assets/74b810a3-b854-464a-8986-b239414e3818" />
# Remote Agent Panel (Universal Orchestrator)

¡Bienvenido a **Remote Agent Panel**! 
Un orquestador web moderno y liviano diseñado para administrar dispositivos de forma remota. Fue concebido originalmente para celulares con Termux, pero su arquitectura lo hace **100% compatible con cualquier dispositivo que pueda ejecutar Python y Node.js**.

Ideal para montar granjas de servidores, orquestar bots, administrar servidores de juegos (como Minecraft) o dar nueva vida a hardware viejo (PCs antiguas, Raspberry Pis, TV Boxes, celulares Android).

## ✨ Características Principales

- **Multiplataforma:** El agente funciona de forma nativa en Linux, Windows, macOS y entornos Android (Termux). Detecta el sistema operativo y adapta la terminal automáticamente (`cmd.exe`, `/bin/bash`, etc.).
- **Consola Interactiva Remota (PTY):** Terminal 100% funcional desde el navegador.
- **Botones Rápidos (Quick Actions):** Creá macros y botones personalizados (ej. Iniciar/Detener servidor, ejecutar scripts) inyectables directamente en la terminal con un clic.
- **Explorador de Archivos:** Navegá, editá, subí y eliminá archivos de tus dispositivos cómodamente desde la web. Las subidas y descargas se hacen a través del propio agente (`file_op`), sin exponer endpoints HTTP extra.
- **Métricas en Tiempo Real:** Monitoreo en vivo del uso de CPU, Memoria RAM, almacenamiento y **temperatura** de cada agente (con fallback de uptime y keepalive TCP para detectar cortes de red).
- **Multiusuario y Permisos:** Sistema de roles (Admin/Viewer) y permisos granulares (incluido `control:console`) para que puedas dar acceso restringido a tu equipo de trabajo sin comprometer el control total de los servidores.
- **API Keys con vencimiento:** Creá API Keys con nombre, duración opcional y permiso de consola. Se guardan hasheadas (SHA-256), se pueden ver/copiar desde un modal propio y revocar en cualquier momento.
- **Servicios tmux / Red de juegos:** Vista dedicada para descubrir sesiones de `tmux` en cada agente y administrar servidores de juegos (Minecraft, etc.): iniciar, detener, reiniciar (con apagado limpio), enviar comandos a la consola y ver su salida en vivo.
- **Seguridad reforzada:** Contraseñas con PBKDF2 (210.000 iteraciones) y comparación en tiempo constante, contraseña inicial de `admin` aleatoria, sesiones con vencimiento (12 h), límite de intentos de login por IP y tokens de agente ocultos en el listado (consultables solo por un admin).
- **PWA instalable:** `manifest.json`, ícono (`icon.jpg`) y service worker (`sw.js` / `service-worker.js`), con limpieza automática de service workers y cachés viejos.
- **Liviano y Eficiente:** El agente cliente está escrito en Python puro (sin dependencias pesadas extrañas).

---

## 🚀 Guía de Instalación

El sistema se compone de dos partes: El **Panel Web** (Node.js) y el **Agente** (Python).

### ⚡ Instalación automática en Termux (todo-en-uno)

La forma más rápida de dejar un celular/PC con Termux como panel + agente a la vez. Un solo comando instala dependencias, descarga el proyecto, genera la configuración, crea el primer agente, activa el acceso LAN y arranca todo en `tmux`:

```bash
pkg update -y && pkg install -y curl && curl -fsSL https://raw.githubusercontent.com/Pitoria/TermuxWebPanel/main/install.sh | bash
```

Al terminar muestra el link local, el link de la red WiFi (LAN), el usuario `admin` y la contraseña inicial generada (también queda en `server/admin-initial-password.txt`).

Después queda disponible el comando `twp`:

```bash
twp status            # estado del panel, agente y links
twp logs [panel|agent] [-f]
twp restart [panel|agent]
twp update            # actualiza al último main conservando datos y configs
twp doctor            # diagnóstico completo
twp password          # contraseña inicial de admin (si no la cambiaste)
twp add-agent <host_panel> <agent_id> <token> [puerto_tcp]
twp uninstall         # detiene y mueve la instalación a un backup
```

Notas:
- Es idempotente: volver a correrlo actualiza el código y conserva usuarios, servidores y configs (backup del código anterior en `backups/update_*`, se guardan los últimos 5).
- Activa `termux-wake-lock` y crea `~/.termux/boot/twp-autostart.sh` para reiniciar solo al prender el celular (requiere instalar **Termux:Boot** desde F-Droid y abrirlo una vez).
- Usa los puertos `3000` (panel) y `3001` (agentes TCP) por defecto; se pueden cambiar con `TWP_HTTP_PORT` / `TWP_TCP_PORT` antes de instalar.
- **Si falla la instalación de dependencias** (típico error `Failed to fetch ...` o timeout contra `mirrors.hust.edu.cn`), es el mirror de Termux. Corré `termux-change-mirror`, elegí un mirror que no sea de China (por ej. el de Termux/Cloudflare o Grimler), después `pkg update -y` y volvé a correr el mismo comando de instalación. El instalador reintenta una vez y no toca nada si falla.

Requisitos y recomendaciones Android:
- **Android 7.0 o superior** (es lo que soporta Termux actual desde F-Droid/GitHub; Android 5/6 está discontinuado).
- Instalá Termux y Termux:Boot **desde F-Droid o GitHub**, nunca desde Play Store.
- Desactivá la optimización de batería / "Uso en segundo plano: sin restricciones" para Termux y Termux:Boot (y permití auto-inicio en marcas como Xiaomi, Motorola, Samsung o Huawei).
- **Android 12+**: desactivá el *phantom process killer* o vas a ver cortes con `Process completed (signal 9)`:
  - Android 14+: Ajustes → Sistema → Opciones de desarrollador → *Deshabilitar restricciones de procesos hijos*.
  - Android 12L/13: `adb shell settings put global settings_enable_monitor_phantom_procs false`.
  - Android 12: `adb shell device_config put activity_manager max_phantom_processes 2147483647`.
  - Android 11 o anterior: no hace falta.
- Con 1 GB de RAM alcanza para panel + agente; para Minecraft moderno en el mismo equipo se recomienda 64 bits y al menos 1–2 GB libres.

### 1. El Panel Web (Servidor Central)
Necesitás tener instalado [Node.js](https://nodejs.org/) en la máquina que va a actuar de cerebro (puede ser tu PC local o un VPS en la nube).

```bash
# 1. Entrar a la carpeta del servidor
cd server/

# 2. Instalar dependencias
npm install

# 3. Iniciar el panel
node server.js
```
El panel estará disponible en `http://localhost:3000`. 
**Primer inicio (usuario `admin`):**
- Usuario: `admin`
- Contraseña: se genera aleatoriamente en el primer arranque y se guarda en `server/admin-initial-password.txt` (archivo local, ignorado por git).

*(¡Recordá cambiar la contraseña apenas inicies sesión desde la pestaña de Configuración de Usuarios!)*

En Termux también podés usar `restart-panel.sh` (en la raíz del proyecto) para reiniciar solo el panel dentro de la sesión `tmux` llamada `panel`, sin tocar los demás servicios.

### 2. El Agente (Tus equipos a controlar)
En cada máquina (PC con Windows, servidor Linux, o celular Android) que quieras controlar, necesitás correr el agente. Solo requiere tener Python instalado.

```bash
# 1. Copiá el archivo agent.py al dispositivo y ejecutalo por primera vez
python agent.py

# 2. Se generará automáticamente un archivo config.json
# Editalo para poner la IP y Puerto de tu Panel Web, y elegí un nombre (Agent ID).
nano config.json # (o bloc de notas en Windows)

# 3. Volvé a correr el agente
python agent.py
```
¡Listo! Verás que el dispositivo aparece automáticamente en tu Panel Web, listo para ser orquestado.

> En Termux, el agente también reporta la temperatura del dispositivo (vía `termux-battery-status` o `/sys/class/hwmon`) y sabe controlar sesiones de `tmux` (listar, capturar salida, enviar comandos, iniciar, detener, reiniciar y cerrar) para la vista de servicios.

---

## 🔒 Licencia y Seguridad
Este proyecto se distribuye bajo la licencia **MIT**, por lo que es libre de uso comercial, personal y modificaciones (ver archivo `LICENSE`).

**Aviso de Seguridad:** Nunca expongas directamente los puertos de la base de datos o de los agentes al público sin un Proxy Inverso (como Nginx o Cloudflare) y certificados SSL si planeás usarlo fuera de tu red local o VPN. Tampoco subas al repositorio `config.json`, `server/servers.json`, `server/users.json`, `server/game_servers.json` ni `server/admin-initial-password.txt`.

---

**¡Hecho con ❤️ para la comunidad!**
