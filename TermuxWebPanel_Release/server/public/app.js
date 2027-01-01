// Global App State
let ws = null;
let servers = [];
let selectedServerId = null;
let currentTab = 'console';
let currentPath = '.';
let activeTerminal = null;
let terminalFitAddon = null;
let termBuffers = {};
let chartInstance = null;
let chartLabels = [];
let chartCpuData = [];
let chartRamData = [];

// DOM Elements
const loginContainer = document.getElementById('login-container');
const appContainer = document.getElementById('app-container');
const loginForm = document.getElementById('login-form');
const loginUsername = document.getElementById('username');
const loginPassword = document.getElementById('password');
const loginError = document.getElementById('login-error');

const serverList = document.getElementById('server-list');
const dashboardGrid = document.getElementById('dashboard-grid');
const currentServerTitle = document.getElementById('current-server-title');
const serverStatusBadge = document.getElementById('server-status-badge');
const btnServerConfig = document.getElementById('btn-server-config');
const btnDeleteServer = document.getElementById('btn-delete-server');

const viewDashboard = document.getElementById('view-dashboard');
const viewServer = document.getElementById('view-server');
const tabButtons = document.querySelectorAll('.tab-btn');
const tabPanes = document.querySelectorAll('.tab-pane');

const btnAddServer = document.getElementById('btn-add-server');
const btnLogout = document.getElementById('btn-logout');

// Modals
const modalAdd = document.getElementById('modal-add');
const modalConfig = document.getElementById('modal-config');
const modalEditor = document.getElementById('modal-editor');
const modalUsers = document.getElementById('modal-users');
const btnManageUsers = document.getElementById('btn-manage-users');
const btnUpdateAll = document.getElementById('btn-update-all');
const btnCloseUsers = document.getElementById('btn-close-users');
const usersListTbody = document.getElementById('users-list-tbody');
const userDetailForm = document.getElementById('user-detail-form');
const editUsernameInput = document.getElementById('edit-username');
const editPasswordInput = document.getElementById('edit-password');
const editRoleSelect = document.getElementById('edit-role');
const userFormError = document.getElementById('user-form-error');
const userFormTitle = document.getElementById('user-form-title');
const btnCancelEdit = document.getElementById('btn-cancel-edit');
const btnDeleteUser = document.getElementById('btn-delete-user');
const btnSubmitUser = document.getElementById('btn-submit-user');
const labelEditPassword = document.getElementById('label-edit-password');
const permissionsSection = document.getElementById('permissions-section');
const serversPermissionsList = document.getElementById('servers-permissions-list');
const formAddServer = document.getElementById('form-add-server');
const newServerName = document.getElementById('new-server-name');
const credentialsOutput = document.getElementById('credentials-output');
const configJsonOutput = document.getElementById('config-json-output');
const configAgentJson = document.getElementById('config-agent-json');
const btnCloseCredentials = document.getElementById('btn-close-credentials');
const editorTextarea = document.getElementById('editor-textarea');
const editorTitle = document.getElementById('editor-title');
const btnEditorSave = document.getElementById('btn-editor-save');
const btnEditorCancel = document.getElementById('btn-editor-cancel');
const btnCloseEditor = document.getElementById('btn-close-editor');

// File Explorer Elements
const fileBreadcrumbs = document.getElementById('file-breadcrumbs');
const filesList = document.getElementById('files-list');
const btnNewFile = document.getElementById('btn-new-file');
const btnNewFolder = document.getElementById('btn-new-folder');
const btnUploadFile = document.getElementById('btn-upload-file');
const fileUploader = document.getElementById('file-uploader');

// Metrics DOM
const mCpuVal = document.getElementById('metrics-cpu-val');
const mCpuProgress = document.getElementById('metrics-cpu-progress');
const mRamVal = document.getElementById('metrics-ram-val');
const mRamProgress = document.getElementById('metrics-ram-progress');
const mDiskVal = document.getElementById('metrics-disk-val');
const mDiskProgress = document.getElementById('metrics-disk-progress');
const mInfoIp = document.getElementById('info-ip');
const mInfoBattery = document.getElementById('info-battery');
const mInfoTemperature = document.getElementById('info-temperature');
const mInfoUptime = document.getElementById('info-uptime');
const mInfoVersion = document.getElementById('info-version');

// Mobile Sidebar Toggle elements
const btnHamburger = document.getElementById('btn-hamburger');
const sidebarOverlay = document.getElementById('sidebar-overlay');
const sidebar = document.querySelector('.sidebar');

function closeSidebar() {
  if (sidebar && sidebarOverlay) {
    sidebar.classList.remove('sidebar-open');
    sidebarOverlay.classList.add('hidden');
  }
}

if (btnHamburger && sidebarOverlay && sidebar) {
  btnHamburger.addEventListener('click', () => {
    sidebar.classList.add('sidebar-open');
    sidebarOverlay.classList.remove('hidden');
  });

  sidebarOverlay.addEventListener('click', () => {
    closeSidebar();
  });
}

// API Fetch Helper with Authorization
async function apiFetch(url, options = {}) {
  const token = localStorage.getItem('token');
  options.headers = options.headers || {};
  if (token) {
    options.headers['Authorization'] = `Bearer ${token}`;
  }
  const res = await fetch(url, options);
  if (res.status === 401) {
    localStorage.removeItem('token');
    localStorage.removeItem('username');
    localStorage.removeItem('role');
    location.reload();
    throw new Error('Unauthorized');
  }
  return res;
}

// ==========================================
// I18N (Español / English) & PREFERENCIAS ESTETICAS
// ==========================================
const PREFS_STORAGE_KEY = 'twp_preferences';
const DEFAULT_PREFERENCES = { theme: 'dark', serversView: 'cards', language: 'es' };
let userPreferences = { ...DEFAULT_PREFERENCES };

const I18N = {
  es: {
    'app.title': 'Termux Hub - Panel de Control',
    'common.user': 'Usuario',
    'common.password': 'Contraseña',
    'common.cancel': 'Cancelar',
    'common.save': 'Guardar',
    'common.saveChanges': 'Guardar Cambios',
    'common.close': 'Cerrar',
    'common.done': 'Listo',
    'common.delete': 'Eliminar',
    'common.online': 'Online',
    'common.offline': 'Offline',
    'common.disconnected': 'Desconectado',
    'common.loading': 'Cargando...',
    'common.saving': 'Guardando...',
    'common.saved': 'Guardado',
    'common.name': 'Nombre',
    'common.connectionError': 'Error al conectar con el servidor',

    'login.subtitle': 'Inicia sesión para administrar tus servidores localmente',
    'login.userPlaceholder': 'Ingresa tu usuario...',
    'login.passPlaceholder': 'Ingresa tu contraseña...',
    'login.submit': 'Ingresar',
    'login.invalid': 'Usuario o contraseña incorrectos',
    'login.required': 'Usuario y contraseña son requeridos',
    'login.tooMany': 'Demasiados intentos. Esperá unos minutos.',
    'login.connectionError': 'Error al conectar con el servidor',

    'nav.consolas': 'CONSOLAS',
    'nav.services': 'Servicios',
    'nav.servers': 'SERVIDORES',
    'nav.newServer': 'Servidor Minecraft',
    'nav.settings': 'Configuraciones',
    'nav.appearance': 'Apariencia',
    'nav.users': 'Usuarios',
    'nav.updateAgents': 'Actualizar Agentes',
    'nav.logout': 'Salir',

    'dashboard.title': 'Dashboard General',
    'dashboard.welcomeTitle': 'Bienvenido al Panel de Gestión',
    'dashboard.welcomeSubtitle': 'Maneja todos tus servidores basados en Termux desde un solo lugar de forma centralizada.',
    'dashboard.empty': 'No tienes ningún servidor registrado.',
    'dashboard.emptyHint': 'Agregá un dispositivo desde Configuraciones → Agregar dispositivo.',
    'dashboard.added': 'Agregado:',

    'topbar.buttons': 'Botones',
    'topbar.agentConfig': 'Config Agente',

    'tabs.console': 'Consola',
    'tabs.files': 'Archivos',
    'tabs.metrics': 'Recursos',

    'console.tip': 'Ctrl/Alt se activan para la próxima tecla. Botones útiles si estás desde el celular.',
    'console.agentOffline': 'El servidor está desconectado. Ejecuta el agente en tu Termux para abrir la consola.',
    'console.disconnected': '[Agente desconectado de la red local]',

    'files.newFile': 'Nuevo Archivo',
    'files.newFolder': 'Nueva Carpeta',
    'files.upload': 'Subir Archivo',
    'files.name': 'Nombre',
    'files.size': 'Tamaño',
    'files.modified': 'Modificado',
    'files.actions': 'Acciones',
    'files.loading': 'Cargando archivos...',
    'files.loadError': 'Error al cargar directorio:',
    'files.empty': 'Directorio vacío.',
    'files.download': 'Descargar',
    'files.edit': 'Editar',
    'files.delete': 'Eliminar',
    'files.newFolderPrompt': 'Nombre de la nueva carpeta:',
    'files.mkdirError': 'Error al crear carpeta: ',
    'files.newFilePrompt': 'Nombre del nuevo archivo (ej. script.sh):',
    'files.createError': 'Error al crear archivo: ',
    'files.deleteConfirm': '¿Estás seguro de que deseas eliminar {type} "{name}"?',
    'files.deleteConfirmFolder': 'la carpeta',
    'files.deleteConfirmFile': 'el archivo',
    'files.deleteError': 'Error al eliminar: ',
    'files.uploading': 'Subiendo {progress}%',
    'files.uploadError': 'Error al subir archivo: ',
    'files.uploadNetworkError': 'Error de red al subir archivo',
    'files.downloadError': 'Error al iniciar la descarga: ',

    'editor.title': 'Editar Archivo',
    'editor.loading': 'Cargando contenido...',
    'editor.editTitle': 'Editar: {name}',
    'editor.readError': 'Error al leer archivo: ',
    'editor.saveError': 'Error al guardar el archivo: ',

    'metrics.cpu': 'Uso de CPU',
    'metrics.ram': 'Memoria RAM',
    'metrics.disk': 'Almacenamiento',
    'metrics.info': 'Información',
    'metrics.ip': 'IP Celular:',
    'metrics.battery': 'Batería:',
    'metrics.temperature': 'Temperatura:',
    'metrics.uptime': 'Tiempo Activo:',
    'metrics.agentVersion': 'Versión Agente:',
    'metrics.chartTitle': 'Historial de Recursos',

    'stats.cpu': 'CPU',
    'stats.ram': 'RAM',
    'stats.temp': 'Temp',
    'stats.disk': 'Disco',

    'gs.title': 'Servicios',
    'gs.subtitle': 'Consolas y control de los servicios activos',
    'gs.configure': 'Configurar',
    'gs.refresh': 'Actualizar',
    'gs.selectServer': '[Selecciona un servidor arriba...]',
    'gs.commandPlaceholder': 'Comando (ej. /say Hola)...',
    'gs.commandHint': 'Historial: ↑/↓ · Autocompletar: Tab',
    'gs.send': 'Enviar',
    'gs.modalTitle': 'Configurar Servidor de Juegos',
    'gs.detectTitle': 'DETECTAR SERVICIOS ACTIVOS',
    'gs.search': 'Buscar',
    'gs.detectHint': 'Elegí un equipo y tocá "Buscar" para ver sus sesiones de tmux.',
    'gs.directory': 'Directorio',
    'gs.startCmd': 'Start Cmd',
    'gs.stopCmd': 'Stop Cmd',
    'gs.start': 'Iniciar',
    'gs.stop': 'Detener',
    'gs.restart': 'Reiniciar',
    'gs.online': 'ONLINE',
    'gs.offline': 'OFFLINE',
    'gs.memoryTitle': 'Consumo de RAM',
    'gs.deleteTitle': 'Eliminar servidor',
    'gs.deleteConfirm': '¿Estás seguro de eliminar el servidor "{name}"?',
    'gs.deleteError': 'No se pudo eliminar',
    'gs.deleteFailed': 'Error al eliminar: ',
    'gs.stopConfirm': '¿Estás seguro de detener el servidor {name}?',
    'gs.commandError': 'Error al enviar comando: ',
    'gs.actionError': 'Error al ejecutar acción: ',
    'gs.saveError': 'Error al guardar configuración: ',
    'gs.noAgents': 'No hay equipos registrados.',
    'gs.searching': 'Buscando sesiones...',
    'gs.noSessions': 'No hay sesiones de tmux activas en ese equipo.',
    'gs.alreadyAdded': 'YA AGREGADO',
    'gs.add': 'Agregar',
    'gs.addError': 'Error al agregar: ',
    'gs.searchError': 'No se pudo buscar',
    'gs.saveFailed': 'No se pudo guardar',
    'gs.addService': 'Agregar servicio',
    'gs.addModalTitle': 'Agregar servicio nuevo',
    'gs.settingsModalTitle': 'Configurar servidor',
    'gs.serviceData': 'Datos del servicio (nombre, tmux, comandos)',
    'gs.existingService': 'Servicio existente',
    'gs.newService': '— Nuevo servicio —',
    'gs.settingsTitle': 'Ajustes del servidor',
    'gs.settingsRestartHint': 'Se aplica al reiniciar',
    'gs.settingsLoading': 'Cargando ajustes...',
    'gs.settingsLoadError': 'No se pudieron leer los ajustes: ',
    'gs.onlineMode': 'Online mode',
    'gs.onlineYes': 'Sí — solo cuentas premium',
    'gs.onlineNo': 'No — permite cuentas no premium',
    'gs.performance': 'Rendimiento',
    'gs.perfDefault': 'Predeterminado — estándar',
    'gs.perfOptimized': 'Optimizado — 6/4, menos mobs',
    'gs.motd': 'MOTD',
    'gs.motdHint': 'Mensaje en la lista de servidores',
    'gs.whitelist': 'Whitelist',
    'gs.whitelistNo': 'No',
    'gs.whitelistYes': 'Sí — solo la lista',
    'gs.whitelistPlayers': 'Jugadores en whitelist',
    'gs.playersPlaceholder': 'Ej: Notch, Steve',
    'gs.ops': 'Ops (administradores)',
    'gs.opsHint': 'Nivel 4 · separados por coma',
    'gs.applyRestart': 'Los cambios se aplican al reiniciar el servidor.',
    'gs.invalidWhitelist': 'Agregá al menos un jugador a la whitelist.',
    'gs.settingsSavedRestart': 'Ajustes guardados. Reiniciá el servidor para que se apliquen.',
    'gs.settingsSavedBaseError': 'Se guardaron los ajustes del servidor, pero falló el resto de la configuración: ',

    'addServer.title': 'Registrar Nuevo Servidor Termux',
    'addServer.nameLabel': 'Nombre del Servidor',
    'addServer.namePlaceholder': 'Ej. Minecraft Celular',
    'addServer.generate': 'Generar Credenciales',
    'addServer.successTitle': '¡Servidor Registrado Exitosamente!',
    'addServer.successSteps': 'Para conectar tu celular, sigue estos pasos:',
    'addServer.step1': 'Copia el archivo del agente en la carpeta principal de tu Termux:',
    'addServer.step2a': 'Crea el archivo de configuración',
    'addServer.step2b': 'con los siguientes datos:',
    'addServer.step3': 'Ejecuta el agente en segundo plano en tu Termux:',
    'addServer.done': 'Completado',
    'addServer.registerError': 'Error al registrar el servidor en el panel.',

    'agentConfig.title': 'Configuración del Agente',
    'agentConfig.desc': 'Crea un archivo llamado <code>config.json</code> en el mismo directorio de tu agente de Termux con este contenido:',

    'qb.title': 'Configurar Botones Rápidos',
    'qb.help': 'Crea botones para ejecutar comandos frecuentes. Agrega <code>\\n</code> al final para simular Enter.',
    'qb.add': 'Agregar Botón',
    'qb.labelPlaceholder': 'Nombre (Ej: Iniciar)',
    'qb.cmdPlaceholder': 'Comando (Ej: ./start.sh\\n)',
    'qb.colorGray': 'Gris',
    'qb.colorGreen': 'Verde',
    'qb.colorRed': 'Rojo',
    'qb.saveError': 'Error al guardar',
    'qb.connectionError': 'Error de conexión',

    'users.title': 'Administrar Usuarios',
    'users.registered': 'Usuarios Registrados',
    'users.user': 'Usuario',
    'users.role': 'Rol',
    'users.api': 'API',
    'users.newUser': 'Nuevo Usuario',
    'users.createNew': 'Crear Nuevo',
    'users.username': 'Nombre de Usuario',
    'users.namePlaceholder': 'Ej: fido',
    'users.passwordPlaceholder': 'Contraseña...',
    'users.roleLabel': 'Rol',
    'users.permissionsTitle': 'Asignación y Permisos de Servidores',
    'users.create': 'Crear Usuario',
    'users.delete': 'Eliminar Usuario',
    'users.editTitle': 'Editar: {name}',
    'users.passwordLeaveBlank': 'Dejar en blanco para no cambiar...',
    'users.newPassword': 'Nueva Contraseña',
    'users.noServers': 'No hay servidores registrados.',
    'users.deleteConfirm': '¿Estás seguro de que deseas eliminar al usuario "{name}"?',
    'users.deleteError': 'Error al eliminar usuario',
    'users.processError': 'Error al procesar usuario',
    'roles.admin': 'Administrador',
    'roles.user': 'Usuario Regular',
    'perms.access': 'Habilitar Acceso',
    'perms.console': 'Consola',
    'perms.fileRead': 'Ver Archivos',
    'perms.fileWrite': 'Editar Archivos',
    'perms.fileDelete': 'Borrar Archivos',

    'updateAll.confirm': '¿Estás seguro de que deseas forzar la actualización de todos los agentes conectados? Se descargará el último script y se reiniciarán.',
    'updateAll.updating': 'Actualizando...',
    'updateAll.done': 'Orden de actualización enviada con éxito a {count} agentes.',
    'updateAll.error': 'Error al actualizar agentes: ',

    'settings.title': 'Configuraciones',
    'settings.addDevice': 'Agregar dispositivo',

    'mcw.title': 'Nuevo servidor de Minecraft',
    'mcw.back': 'Atrás',
    'mcw.next': 'Siguiente',
    'mcw.create': 'Crear servidor',
    'mcw.creating': 'Creando...',
    'mcw.close': 'Cerrar',
    'mcw.device.title': '¿En qué dispositivo?',
    'mcw.device.none': 'No hay dispositivos conectados. Agregá uno desde Configuraciones → Agregar dispositivo.',
    'mcw.device.free': '{ram} libres · {disk} disco',
    'mcw.type.title': '¿Qué tipo de servidor?',
    'mcw.type.paperDesc': 'Rendimiento y plugins',
    'mcw.type.vanillaDesc': 'Minecraft original',
    'mcw.type.pumpkinDesc': 'Nativo en Rust · liviano',
    'mcw.type.customName': 'Subir tu jar',
    'mcw.type.customDesc': 'Usá tu propio .jar (Paper, Forge, Fabric…)',
    'mcw.type.customShort': 'Tu jar',
    'mcw.type.urlName': 'Descargar desde URL',
    'mcw.type.urlDesc': 'Pegá un link directo a un .jar (Paper, Purpur, Fabric…)',
    'mcw.type.urlShort': 'URL',
    'mcw.type.recommended': 'Recomendado',
    'mcw.type.new': 'Nuevo',
    'mcw.jar.title': 'Subí tu archivo .jar',
    'mcw.jar.choose': 'Tocá para elegir un archivo .jar',
    'mcw.jar.hint': 'Máximo 100 MB',
    'mcw.jar.note': 'El jar se sube al dispositivo y se inicia automáticamente. El EULA, server.properties y start.sh se generan solos.',
    'mcw.jar.badType': 'El archivo tiene que ser .jar.',
    'mcw.jar.empty': 'El archivo está vacío.',
    'mcw.jar.tooBig': 'El jar supera el máximo de 100 MB.',
    'mcw.jar.missing': 'Elegí el archivo .jar.',
    'mcw.jar.analyzing': 'Analizando el jar…',
    'mcw.jar.detected': 'Detectado: {label}',
    'mcw.jar.badZip': 'El archivo no parece un .jar válido (ZIP corrupto o incompleto).',
    'mcw.jar.isPlugin': 'Esto parece un plugin (tiene plugin.yml), no un servidor. Subí el jar del servidor (Paper, Purpur, Spigot, Forge, Fabric…).',
    'mcw.jar.isMod': 'Esto parece un mod, no un servidor. Subí el jar del servidor o usá Descargar desde URL.',
    'mcw.jar.isInstaller': 'Este jar es un instalador (Forge/NeoForge) y necesita pasos extra. Usá el jar del servidor ya armado o Descargar desde URL.',
    'mcw.jar.kind.paper': 'Paper/Spigot',
    'mcw.jar.kind.vanilla': 'Vanilla',
    'mcw.jar.kind.fabric': 'Fabric',
    'mcw.jar.kind.quilt': 'Quilt',
    'mcw.jar.kind.forge': 'Forge',
    'mcw.jar.kind.neoforge': 'NeoForge',
    'mcw.jar.kind.server': 'Servidor Java',
    'mcw.jar.kind.unknown': 'Jar desconocido',
    'mcw.url.title': 'Pegá la URL de descarga',
    'mcw.url.label': 'URL directa al .jar del servidor',
    'mcw.url.placeholder': 'https://ejemplo.com/server.jar',
    'mcw.url.note': 'El dispositivo descarga el archivo al iniciar el servidor y lo ejecuta con Java 21+. Sirve para links directos de Paper, Purpur, Fabric, Vanilla y más.',
    'mcw.url.empty': 'Pegá la URL del servidor.',
    'mcw.url.invalid': 'La URL no es válida.',
    'mcw.url.protocol': 'La URL tiene que empezar con http:// o https://.',
    'mcw.url.tooLong': 'La URL es demasiado larga.',
    'mcw.version.title': 'Elegí la versión',
    'mcw.version.loading': 'Cargando versiones...',
    'mcw.version.error': 'No se pudieron cargar las versiones.',
    'mcw.version.retry': 'Reintentar',
    'mcw.version.java': 'Java {v}+',
    'mcw.version.pumpkin': 'Pumpkin {v}',
    'mcw.perf.title': '¿Servidor predeterminado u optimizado?',
    'mcw.perf.defaultName': 'Predeterminado',
    'mcw.perf.defaultDesc': 'Ajustes estándar: distancia 10 · simulación 10 y spawns normales',
    'mcw.perf.optimizedName': 'Optimizado',
    'mcw.perf.optimizedDesc': 'Para celular: distancia 6 · simulación 4 y menos mobs',
    'mcw.config.title': 'Ajustes del servidor',
    'mcw.config.name': 'Nombre',
    'mcw.config.namePlaceholder': 'Mi servidor',
    'mcw.config.memory': 'Memoria',
    'mcw.config.suggested': 'Sugerido: {ram}',
    'mcw.config.port': 'Puerto',
    'mcw.config.players': 'Jugadores máx.',
    'mcw.config.difficulty': 'Dificultad',
    'mcw.config.gamemode': 'Modo de juego',
    'mcw.config.onlineMode': 'Online mode',
    'mcw.config.onlineModeYes': 'Sí — solo cuentas premium',
    'mcw.config.onlineModeNo': 'No — permite cuentas no premium',
    'mcw.config.whitelist': 'Whitelist',
    'mcw.config.whitelistNo': 'No',
    'mcw.config.whitelistYes': 'Sí — solo la lista',
    'mcw.config.whitelistPlayers': 'Jugadores en whitelist',
    'mcw.config.playersPlaceholder': 'Ej: Notch, Steve',
    'mcw.config.motd': 'MOTD',
    'mcw.config.motdHint': 'Mensaje en la lista de servidores',
    'mcw.config.motdPlaceholder': 'Por defecto: {name}',
    'mcw.config.ops': 'Ops (administradores)',
    'mcw.config.opsHint': 'Nivel 4 · separados por coma',
    'mcw.diff.peaceful': 'Pacífico',
    'mcw.diff.easy': 'Fácil',
    'mcw.diff.normal': 'Normal',
    'mcw.diff.hard': 'Difícil',
    'mcw.mode.survival': 'Supervivencia',
    'mcw.mode.creative': 'Creativo',
    'mcw.mode.adventure': 'Aventura',
    'mcw.mode.spectator': 'Espectador',
    'mcw.summary.name': 'Nombre',
    'mcw.summary.device': 'Dispositivo',
    'mcw.summary.type': 'Tipo',
    'mcw.summary.memory': 'Memoria',
    'mcw.summary.port': 'Puerto',
    'mcw.summary.players': 'Jugadores',
    'mcw.summary.motd': 'MOTD',
    'mcw.summary.onlineMode': 'Online mode',
    'mcw.summary.whitelist': 'Whitelist',
    'mcw.summary.ops': 'Ops',
    'mcw.summary.performance': 'Rendimiento',
    'mcw.summary.optimizedValue': 'Optimizado · distancia 6 · simulación 4 · menos mobs',
    'mcw.summary.defaultValue': 'Predeterminado',
    'mcw.summary.yes': 'Sí',
    'mcw.summary.no': 'No',
    'mcw.summary.nativeRust': 'nativo en Rust',
    'mcw.summary.note': 'Se descarga y se inicia automáticamente.',
    'mcw.summary.noteCustom': 'Se sube tu jar y se inicia automáticamente.',
    'mcw.summary.url': 'URL',
    'mcw.summary.noteUrl': 'Se descarga la URL en el dispositivo y se inicia automáticamente.',
    'mcw.invalid': 'Completá nombre, puerto y jugadores.',
    'mcw.portUsed': 'El puerto {port} ya lo usa "{name}". Probá con otro o usá el sugerido.',
    'mcw.invalidWhitelist': 'Agregá al menos un jugador a la whitelist.',
    'mcw.invalidPlayerName': 'Nombre de jugador inválido: {name}',
    'mcw.createError': 'No se pudo crear el servidor.',
    'mcw.install.title': 'Creando servidor de Minecraft',
    'mcw.install.subtitle': 'Instalando todo lo necesario. La primera vez puede tardar un par de minutos.',
    'mcw.install.step.preparing': 'Preparando archivos',
    'mcw.install.step.downloading': 'Descargando {label}',
    'mcw.install.step.installing': 'Instalando Minecraft {version}',
    'mcw.install.step.uploading': 'Subiendo {label}',
    'mcw.install.step.starting': 'Iniciando servidor',
    'mcw.install.detail.preparing': 'Preparando archivos…',
    'mcw.install.detail.uploading': 'Subiendo {label}…',
    'mcw.install.detail.uploadingPct': 'Subiendo {label}… {pct}%',
    'mcw.install.detail.downloading': 'Descargando {label}…',
    'mcw.install.detail.downloadingPct': 'Descargando {label}… {pct}%',
    'mcw.install.detail.installing': 'Instalando Minecraft {version}…',
    'mcw.install.detail.starting': 'Iniciando servidor…',
    'mcw.install.errorTitle': 'No se pudo iniciar el servidor',
    'mcw.install.errorDetected': 'El servidor reportó un error al iniciar. Revisá la consola.',
    'mcw.install.javaMissing': 'Falta Java {v}+ en el dispositivo. Instalalo con: pkg install openjdk-{v}',
    'mcw.install.downloadFailed': 'No se pudo descargar {label}. Revisá la conexión del dispositivo.',
    'mcw.install.noDownloader': 'Falta curl o wget en el dispositivo.',
    'mcw.install.jarMissing': 'No se encontró server.jar en el servidor.',
    'mcw.install.portInUse': 'El puerto {port} ya está en uso en el dispositivo.',
    'mcw.install.outOfMemory': 'No hay memoria suficiente en el dispositivo para {ram}.',
    'mcw.install.disconnected': 'El dispositivo se desconectó durante la creación.',
    'mcw.install.consoleUnavailable': 'No se pudo leer el progreso del servidor.',
    'mcw.install.timeout': 'El servidor está tardando más de lo esperado. Revisá la consola o los Servicios.',
    'mcw.install.leaveConfirm': 'El servidor se está creando en segundo plano. ¿Cerrar igual? Lo podés seguir en Servicios.',
    'mcw.done.title': '¡Servidor listo!',
    'mcw.done.hint': 'Ya está iniciado y listo para jugar.',
    'mcw.done.console': 'Ver consola',

    'server.deleteConfirm': '¿Estás seguro de que deseas eliminar permanentemente el servidor "{name}"? Se revocará el acceso y se desconectará el celular de inmediato.',
    'server.deleteError': 'Error al eliminar servidor',

    'apikeys.sectionTitle': 'API Keys',
    'apikeys.empty': 'No hay API keys generadas.',
    'apikeys.generate': 'Generar API Key',
    'apikeys.newTitle': 'Nueva API Key',
    'apikeys.name': 'Nombre',
    'apikeys.duration': 'Duracion',
    'apikeys.namePlaceholder': 'ej: opencode-agent',
    'apikeys.keyNameError': 'Ponele un nombre a la key.',
    'apikeys.hour1': '1 hora',
    'apikeys.day1': '1 dia',
    'apikeys.days7': '7 dias',
    'apikeys.days30': '30 dias',
    'apikeys.days90': '90 dias',
    'apikeys.never': 'Sin vencimiento',
    'apikeys.generateBtn': 'Generar',
    'apikeys.titleWithName': 'API Key: {name}',
    'apikeys.noKeyValue': 'Esta key se creó antes de que el panel guardara el valor completo. Solo queda el prefijo <code style="color:var(--text-main);">{prefix}</code>, así que no se puede volver a mostrar.',
    'apikeys.noKeyHint': 'Si la necesitás, revocala con el tacho de basura y generá una nueva.',
    'apikeys.usage': 'Usala como <code>Authorization: Bearer &lt;key&gt;</code>.',
    'apikeys.copy': 'Copiar',
    'apikeys.copied': 'Copiada',
    'apikeys.copyError': 'Error',
    'apikeys.expiredOn': 'Vencida el {date}',
    'apikeys.expiresOn': 'Vence el {date}',
    'apikeys.createdOn': 'Creada el {date}',
    'apikeys.copyFailedTitle': 'No se pudo copiar',
    'apikeys.copyFailedMsg': 'El navegador bloqueó el portapapeles. Abrí el ojo para ver la key y copiala a mano.',
    'apikeys.revokeTitle': 'Revocar API Key',
    'apikeys.revokeConfirm': '¿Seguro que querés revocar <strong style="color:var(--text-main);">{name}</strong>?',
    'apikeys.revokeHint': 'Los agentes que la estén usando pierden el acceso al instante. No se puede deshacer.',
    'apikeys.revoke': 'Revocar',
    'apikeys.revokeFailedTitle': 'No se pudo revocar',
    'apikeys.unknownError': 'Error desconocido del panel.',
    'apikeys.connectionErrorTitle': 'Error de conexion',
    'apikeys.connectionErrorMsg': 'No se pudo hablar con el panel.',
    'apikeys.connectionErrorRetry': 'No se pudo hablar con el panel. Revisá la conexión y probá de nuevo.',
    'apikeys.generateFailedTitle': 'No se pudo generar',
    'apikeys.thisKey': 'esta key',

    'appearance.title': 'Configuración estética',
    'appearance.theme': 'Tema',
    'appearance.dark': 'Oscuro',
    'appearance.light': 'Claro',
    'appearance.serversView': 'Vista de servidores',
    'appearance.cards': 'Tarjetas',
    'appearance.list': 'Lista',
    'appearance.language': 'Idioma',
    'appearance.note': 'Tus preferencias se guardan en tu usuario y se aplican en cualquier dispositivo donde inicies sesión.',
    'appearance.serverError': 'Se aplicó en este dispositivo, pero no se pudo guardar en tu usuario.',

    'presence.fabTitle': 'Usuarios activos e historial',
    'presence.title': 'Usuarios activos',
    'presence.tabActive': 'Activos',
    'presence.tabHistory': 'Historial',
    'presence.refresh': 'Actualizar',
    'presence.allActions': 'Todas las acciones',
    'presence.searchPlaceholder': 'Buscar usuario, detalle o IP...',
    'presence.loading': 'Cargando...',
    'presence.noSessions': 'No hay sesiones activas.',
    'presence.noAudit': 'No hay registros para estos filtros.',
    'presence.online': 'En línea',
    'presence.offline': 'Sin conexión',
    'presence.current': 'Vos',
    'presence.connectedSince': 'Conectado {time}',
    'presence.lastSeen': 'Última actividad: {time}',
    'presence.sessionsCount': '{count} sesiones activas',
    'presence.ip': 'IP: {ip}',
    'presence.revoke': 'Cerrar sesión',
    'presence.revokeConfirm': '¿Cerrar la sesión de {name}? Se va a desconectar al instante.',
    'presence.revokeError': 'No se pudo cerrar la sesión: ',
    'presence.loadError': 'No se pudo cargar: ',
    'presence.justNow': 'recién',
    'presence.minutesAgo': 'hace {n} min',
    'presence.hoursAgo': 'hace {n} h',
    'presence.daysAgo': 'hace {n} días',

    'audit.action.login': 'Inicio de sesión',
    'audit.action.login_failed': 'Intento fallido',
    'audit.action.logout': 'Cierre de sesión',
    'audit.action.session_revoked': 'Sesión cerrada',
    'audit.action.console_command': 'Comando de consola',
    'audit.action.file_edit': 'Archivo editado',
    'audit.action.file_mkdir': 'Carpeta creada',
    'audit.action.file_delete': 'Archivo eliminado',
    'audit.action.file_download': 'Archivo descargado',
    'audit.action.file_upload': 'Archivo subido',
    'audit.action.agent_added': 'Servidor agregado',
    'audit.action.agent_deleted': 'Servidor eliminado',
    'audit.action.agents_update_all': 'Actualizar agentes',
    'audit.action.quick_buttons_updated': 'Botones rápidos',
    'audit.action.preferences_updated': 'Preferencias',
    'audit.action.user_created': 'Usuario creado',
    'audit.action.user_updated': 'Usuario editado',
    'audit.action.user_deleted': 'Usuario eliminado',
    'audit.action.apikey_created': 'API key creada',
    'audit.action.apikey_revoked': 'API key revocada',
    'audit.action.tmux_send': 'Comando tmux',
    'audit.action.tmux_start': 'Iniciar tmux',
    'audit.action.tmux_stop': 'Detener tmux',
    'audit.action.tmux_restart': 'Reiniciar tmux',
    'audit.action.tmux_kill': 'Cerrar tmux',
    'audit.action.game_servers_updated': 'Servicios configurados',
    'audit.action.game_server_action': 'Acción en servicio',
    'audit.action.game_server_deleted': 'Servicio eliminado'
  },
  en: {
    'app.title': 'Termux Hub - Control Panel',
    'common.user': 'Username',
    'common.password': 'Password',
    'common.cancel': 'Cancel',
    'common.save': 'Save',
    'common.saveChanges': 'Save Changes',
    'common.close': 'Close',
    'common.done': 'Done',
    'common.delete': 'Delete',
    'common.online': 'Online',
    'common.offline': 'Offline',
    'common.disconnected': 'Disconnected',
    'common.loading': 'Loading...',
    'common.saving': 'Saving...',
    'common.saved': 'Saved',
    'common.name': 'Name',
    'common.connectionError': 'Could not connect to the server',

    'login.subtitle': 'Sign in to manage your servers locally',
    'login.userPlaceholder': 'Enter your username...',
    'login.passPlaceholder': 'Enter your password...',
    'login.submit': 'Sign In',
    'login.invalid': 'Incorrect username or password',
    'login.required': 'Username and password are required',
    'login.tooMany': 'Too many attempts. Please wait a few minutes.',
    'login.connectionError': 'Could not connect to the server',

    'nav.consolas': 'CONSOLES',
    'nav.services': 'Services',
    'nav.servers': 'SERVERS',
    'nav.newServer': 'Minecraft server',
    'nav.settings': 'Settings',
    'nav.appearance': 'Appearance',
    'nav.users': 'Users',
    'nav.updateAgents': 'Update Agents',
    'nav.logout': 'Log Out',

    'dashboard.title': 'General Dashboard',
    'dashboard.welcomeTitle': 'Welcome to the Management Panel',
    'dashboard.welcomeSubtitle': 'Manage all your Termux-based servers from one centralized place.',
    'dashboard.empty': 'You have no servers registered yet.',
    'dashboard.emptyHint': 'Add a device from Settings → Add device.',
    'dashboard.added': 'Added:',

    'topbar.buttons': 'Buttons',
    'topbar.agentConfig': 'Agent Config',

    'tabs.console': 'Console',
    'tabs.files': 'Files',
    'tabs.metrics': 'Resources',

    'console.tip': 'Ctrl/Alt apply to the next key. Useful buttons when using your phone.',
    'console.agentOffline': 'The server is offline. Run the agent on your Termux to open the console.',
    'console.disconnected': '[Agent disconnected from the local network]',

    'files.newFile': 'New File',
    'files.newFolder': 'New Folder',
    'files.upload': 'Upload File',
    'files.name': 'Name',
    'files.size': 'Size',
    'files.modified': 'Modified',
    'files.actions': 'Actions',
    'files.loading': 'Loading files...',
    'files.loadError': 'Error loading directory:',
    'files.empty': 'Empty directory.',
    'files.download': 'Download',
    'files.edit': 'Edit',
    'files.delete': 'Delete',
    'files.newFolderPrompt': 'New folder name:',
    'files.mkdirError': 'Error creating folder: ',
    'files.newFilePrompt': 'New file name (e.g. script.sh):',
    'files.createError': 'Error creating file: ',
    'files.deleteConfirm': 'Are you sure you want to delete {type} "{name}"?',
    'files.deleteConfirmFolder': 'the folder',
    'files.deleteConfirmFile': 'the file',
    'files.deleteError': 'Error deleting: ',
    'files.uploading': 'Uploading {progress}%',
    'files.uploadError': 'Error uploading file: ',
    'files.uploadNetworkError': 'Network error while uploading file',
    'files.downloadError': 'Error starting download: ',

    'editor.title': 'Edit File',
    'editor.loading': 'Loading content...',
    'editor.editTitle': 'Edit: {name}',
    'editor.readError': 'Error reading file: ',
    'editor.saveError': 'Error saving file: ',

    'metrics.cpu': 'CPU Usage',
    'metrics.ram': 'Memory (RAM)',
    'metrics.disk': 'Storage',
    'metrics.info': 'Information',
    'metrics.ip': 'Phone IP:',
    'metrics.battery': 'Battery:',
    'metrics.temperature': 'Temperature:',
    'metrics.uptime': 'Uptime:',
    'metrics.agentVersion': 'Agent Version:',
    'metrics.chartTitle': 'Resource History',

    'stats.cpu': 'CPU',
    'stats.ram': 'RAM',
    'stats.temp': 'Temp',
    'stats.disk': 'Disk',

    'gs.title': 'Services',
    'gs.subtitle': 'Consoles and control of active services',
    'gs.configure': 'Configure',
    'gs.refresh': 'Refresh',
    'gs.selectServer': '[Select a server above...]',
    'gs.commandPlaceholder': 'Command (e.g. /say Hello)...',
    'gs.commandHint': 'History: ↑/↓ · Autocomplete: Tab',
    'gs.send': 'Send',
    'gs.modalTitle': 'Configure Game Server',
    'gs.detectTitle': 'DETECT ACTIVE SERVICES',
    'gs.search': 'Search',
    'gs.detectHint': 'Pick a device and tap "Search" to see its tmux sessions.',
    'gs.directory': 'Directory',
    'gs.startCmd': 'Start Cmd',
    'gs.stopCmd': 'Stop Cmd',
    'gs.start': 'Start',
    'gs.stop': 'Stop',
    'gs.restart': 'Restart',
    'gs.online': 'ONLINE',
    'gs.offline': 'OFFLINE',
    'gs.memoryTitle': 'RAM usage',
    'gs.deleteTitle': 'Delete server',
    'gs.deleteConfirm': 'Are you sure you want to delete the server "{name}"?',
    'gs.deleteError': 'Could not delete',
    'gs.deleteFailed': 'Error deleting: ',
    'gs.stopConfirm': 'Are you sure you want to stop the server {name}?',
    'gs.commandError': 'Error sending command: ',
    'gs.actionError': 'Error running action: ',
    'gs.saveError': 'Error saving configuration: ',
    'gs.noAgents': 'There are no registered devices.',
    'gs.searching': 'Searching sessions...',
    'gs.noSessions': 'There are no active tmux sessions on that device.',
    'gs.alreadyAdded': 'ALREADY ADDED',
    'gs.add': 'Add',
    'gs.addError': 'Error adding: ',
    'gs.searchError': 'Could not search',
    'gs.saveFailed': 'Could not save',
    'gs.addService': 'Add service',
    'gs.addModalTitle': 'Add new service',
    'gs.settingsModalTitle': 'Configure server',
    'gs.serviceData': 'Service data (name, tmux, commands)',
    'gs.existingService': 'Existing service',
    'gs.newService': '— New service —',
    'gs.settingsTitle': 'Server settings',
    'gs.settingsRestartHint': 'Applies on restart',
    'gs.settingsLoading': 'Loading settings...',
    'gs.settingsLoadError': 'Could not read settings: ',
    'gs.onlineMode': 'Online mode',
    'gs.onlineYes': 'Yes — premium accounts only',
    'gs.onlineNo': 'No — allow non-premium accounts',
    'gs.performance': 'Performance',
    'gs.perfDefault': 'Default — standard',
    'gs.perfOptimized': 'Optimized — 6/4, fewer mobs',
    'gs.motd': 'MOTD',
    'gs.motdHint': 'Message in the server list',
    'gs.whitelist': 'Whitelist',
    'gs.whitelistNo': 'No',
    'gs.whitelistYes': 'Yes — list only',
    'gs.whitelistPlayers': 'Whitelisted players',
    'gs.playersPlaceholder': 'E.g. Notch, Steve',
    'gs.ops': 'Ops (admins)',
    'gs.opsHint': 'Level 4 · comma separated',
    'gs.applyRestart': 'Changes apply when the server restarts.',
    'gs.invalidWhitelist': 'Add at least one player to the whitelist.',
    'gs.settingsSavedRestart': 'Settings saved. Restart the server to apply them.',
    'gs.settingsSavedBaseError': 'Server settings were saved, but the rest of the configuration failed: ',

    'addServer.title': 'Register New Termux Server',
    'addServer.nameLabel': 'Server Name',
    'addServer.namePlaceholder': 'e.g. Minecraft Phone',
    'addServer.generate': 'Generate Credentials',
    'addServer.successTitle': 'Server Registered Successfully!',
    'addServer.successSteps': 'To connect your phone, follow these steps:',
    'addServer.step1': 'Copy the agent file to your Termux home folder:',
    'addServer.step2a': 'Create the configuration file',
    'addServer.step2b': 'with the following data:',
    'addServer.step3': 'Run the agent in the background on your Termux:',
    'addServer.done': 'Done',
    'addServer.registerError': 'Error registering the server in the panel.',

    'agentConfig.title': 'Agent Configuration',
    'agentConfig.desc': 'Create a file named <code>config.json</code> in the same directory as your Termux agent with this content:',

    'qb.title': 'Configure Quick Buttons',
    'qb.help': 'Create buttons to run frequent commands. Add <code>\\n</code> at the end to simulate Enter.',
    'qb.add': 'Add Button',
    'qb.labelPlaceholder': 'Name (e.g. Start)',
    'qb.cmdPlaceholder': 'Command (e.g. ./start.sh\\n)',
    'qb.colorGray': 'Gray',
    'qb.colorGreen': 'Green',
    'qb.colorRed': 'Red',
    'qb.saveError': 'Error saving',
    'qb.connectionError': 'Connection error',

    'users.title': 'Manage Users',
    'users.registered': 'Registered Users',
    'users.user': 'User',
    'users.role': 'Role',
    'users.api': 'API',
    'users.newUser': 'New User',
    'users.createNew': 'Create New',
    'users.username': 'Username',
    'users.namePlaceholder': 'e.g. fido',
    'users.passwordPlaceholder': 'Password...',
    'users.roleLabel': 'Role',
    'users.permissionsTitle': 'Server Assignment and Permissions',
    'users.create': 'Create User',
    'users.delete': 'Delete User',
    'users.editTitle': 'Edit: {name}',
    'users.passwordLeaveBlank': 'Leave blank to keep current...',
    'users.newPassword': 'New Password',
    'users.noServers': 'There are no registered servers.',
    'users.deleteConfirm': 'Are you sure you want to delete the user "{name}"?',
    'users.deleteError': 'Error deleting user',
    'users.processError': 'Error processing user',
    'roles.admin': 'Administrator',
    'roles.user': 'Regular User',
    'perms.access': 'Enable Access',
    'perms.console': 'Console',
    'perms.fileRead': 'View Files',
    'perms.fileWrite': 'Edit Files',
    'perms.fileDelete': 'Delete Files',

    'updateAll.confirm': 'Are you sure you want to force an update of all connected agents? The latest script will be downloaded and they will restart.',
    'updateAll.updating': 'Updating...',
    'updateAll.done': 'Update order successfully sent to {count} agents.',
    'updateAll.error': 'Error updating agents: ',

    'settings.title': 'Settings',
    'settings.addDevice': 'Add device',

    'mcw.title': 'New Minecraft server',
    'mcw.back': 'Back',
    'mcw.next': 'Next',
    'mcw.create': 'Create server',
    'mcw.creating': 'Creating...',
    'mcw.close': 'Close',
    'mcw.device.title': 'Which device?',
    'mcw.device.none': 'No devices are online. Add one from Settings → Add device.',
    'mcw.device.free': '{ram} free · {disk} disk',
    'mcw.type.title': 'Server type',
    'mcw.type.paperDesc': 'Performance and plugins',
    'mcw.type.vanillaDesc': 'Vanilla Minecraft',
    'mcw.type.pumpkinDesc': 'Native Rust · lightweight',
    'mcw.type.customName': 'Upload your jar',
    'mcw.type.customDesc': 'Use your own .jar (Paper, Forge, Fabric…)',
    'mcw.type.customShort': 'Your jar',
    'mcw.type.urlName': 'Download from URL',
    'mcw.type.urlDesc': 'Paste a direct .jar link (Paper, Purpur, Fabric…)',
    'mcw.type.urlShort': 'URL',
    'mcw.type.recommended': 'Recommended',
    'mcw.type.new': 'New',
    'mcw.jar.title': 'Upload your .jar file',
    'mcw.jar.choose': 'Tap to choose a .jar file',
    'mcw.jar.hint': 'Up to 100 MB',
    'mcw.jar.note': 'The jar is uploaded to the device and started automatically. EULA, server.properties and start.sh are generated for you.',
    'mcw.jar.badType': 'The file must be a .jar.',
    'mcw.jar.empty': 'The file is empty.',
    'mcw.jar.tooBig': 'The jar exceeds the 100 MB limit.',
    'mcw.jar.missing': 'Choose the .jar file.',
    'mcw.jar.analyzing': 'Analyzing the jar…',
    'mcw.jar.detected': 'Detected: {label}',
    'mcw.jar.badZip': 'The file does not look like a valid .jar (corrupt or incomplete ZIP).',
    'mcw.jar.isPlugin': 'This looks like a plugin (it has plugin.yml), not a server. Upload the server jar (Paper, Purpur, Spigot, Forge, Fabric…).',
    'mcw.jar.isMod': 'This looks like a mod, not a server. Upload the server jar or use Download from URL.',
    'mcw.jar.isInstaller': 'This jar is an installer (Forge/NeoForge) and needs extra steps. Use the ready-made server jar or Download from URL.',
    'mcw.jar.kind.paper': 'Paper/Spigot',
    'mcw.jar.kind.vanilla': 'Vanilla',
    'mcw.jar.kind.fabric': 'Fabric',
    'mcw.jar.kind.quilt': 'Quilt',
    'mcw.jar.kind.forge': 'Forge',
    'mcw.jar.kind.neoforge': 'NeoForge',
    'mcw.jar.kind.server': 'Java server',
    'mcw.jar.kind.unknown': 'Unknown jar',
    'mcw.url.title': 'Paste the download URL',
    'mcw.url.label': 'Direct URL to the server .jar',
    'mcw.url.placeholder': 'https://example.com/server.jar',
    'mcw.url.note': 'The device downloads the file when starting the server and runs it with Java 21+. Works with direct links from Paper, Purpur, Fabric, Vanilla and more.',
    'mcw.url.empty': 'Paste the server URL.',
    'mcw.url.invalid': 'The URL is not valid.',
    'mcw.url.protocol': 'The URL must start with http:// or https://.',
    'mcw.url.tooLong': 'The URL is too long.',
    'mcw.version.title': 'Choose a version',
    'mcw.version.loading': 'Loading versions...',
    'mcw.version.error': 'Could not load versions.',
    'mcw.version.retry': 'Retry',
    'mcw.version.java': 'Java {v}+',
    'mcw.version.pumpkin': 'Pumpkin {v}',
    'mcw.perf.title': 'Default or optimized server?',
    'mcw.perf.defaultName': 'Default',
    'mcw.perf.defaultDesc': 'Standard settings: distance 10 · simulation 10 and normal spawns',
    'mcw.perf.optimizedName': 'Optimized',
    'mcw.perf.optimizedDesc': 'For phones: distance 6 · simulation 4 and fewer mobs',
    'mcw.config.title': 'Server setup',
    'mcw.config.name': 'Name',
    'mcw.config.namePlaceholder': 'My server',
    'mcw.config.memory': 'Memory',
    'mcw.config.suggested': 'Suggested: {ram}',
    'mcw.config.port': 'Port',
    'mcw.config.players': 'Max players',
    'mcw.config.difficulty': 'Difficulty',
    'mcw.config.gamemode': 'Game mode',
    'mcw.config.onlineMode': 'Online mode',
    'mcw.config.onlineModeYes': 'Yes — premium accounts only',
    'mcw.config.onlineModeNo': 'No — allow non-premium accounts',
    'mcw.config.whitelist': 'Whitelist',
    'mcw.config.whitelistNo': 'No',
    'mcw.config.whitelistYes': 'Yes — list only',
    'mcw.config.whitelistPlayers': 'Whitelisted players',
    'mcw.config.playersPlaceholder': 'E.g. Notch, Steve',
    'mcw.config.motd': 'MOTD',
    'mcw.config.motdHint': 'Message in the server list',
    'mcw.config.motdPlaceholder': 'Default: {name}',
    'mcw.config.ops': 'Ops (admins)',
    'mcw.config.opsHint': 'Level 4 · comma separated',
    'mcw.diff.peaceful': 'Peaceful',
    'mcw.diff.easy': 'Easy',
    'mcw.diff.normal': 'Normal',
    'mcw.diff.hard': 'Hard',
    'mcw.mode.survival': 'Survival',
    'mcw.mode.creative': 'Creative',
    'mcw.mode.adventure': 'Adventure',
    'mcw.mode.spectator': 'Spectator',
    'mcw.summary.name': 'Name',
    'mcw.summary.device': 'Device',
    'mcw.summary.type': 'Type',
    'mcw.summary.memory': 'Memory',
    'mcw.summary.port': 'Port',
    'mcw.summary.players': 'Players',
    'mcw.summary.motd': 'MOTD',
    'mcw.summary.onlineMode': 'Online mode',
    'mcw.summary.whitelist': 'Whitelist',
    'mcw.summary.ops': 'Ops',
    'mcw.summary.performance': 'Performance',
    'mcw.summary.optimizedValue': 'Optimized · distance 6 · simulation 4 · fewer mobs',
    'mcw.summary.defaultValue': 'Default',
    'mcw.summary.yes': 'Yes',
    'mcw.summary.no': 'No',
    'mcw.summary.nativeRust': 'native Rust',
    'mcw.summary.note': 'It downloads and starts automatically.',
    'mcw.summary.noteCustom': 'Your jar is uploaded and starts automatically.',
    'mcw.summary.url': 'URL',
    'mcw.summary.noteUrl': 'The URL is downloaded on the device and starts automatically.',
    'mcw.invalid': 'Fill in name, port and players.',
    'mcw.portUsed': 'Port {port} is already used by "{name}". Try another one or use the suggested port.',
    'mcw.invalidWhitelist': 'Add at least one player to the whitelist.',
    'mcw.invalidPlayerName': 'Invalid player name: {name}',
    'mcw.createError': 'Could not create the server.',
    'mcw.install.title': 'Creating Minecraft server',
    'mcw.install.subtitle': 'Installing everything it needs. The first time it can take a couple of minutes.',
    'mcw.install.step.preparing': 'Preparing files',
    'mcw.install.step.downloading': 'Downloading {label}',
    'mcw.install.step.installing': 'Installing Minecraft {version}',
    'mcw.install.step.uploading': 'Uploading {label}',
    'mcw.install.step.starting': 'Starting server',
    'mcw.install.detail.preparing': 'Preparing files…',
    'mcw.install.detail.uploading': 'Uploading {label}…',
    'mcw.install.detail.uploadingPct': 'Uploading {label}… {pct}%',
    'mcw.install.detail.downloading': 'Downloading {label}…',
    'mcw.install.detail.downloadingPct': 'Downloading {label}… {pct}%',
    'mcw.install.detail.installing': 'Installing Minecraft {version}…',
    'mcw.install.detail.starting': 'Starting server…',
    'mcw.install.errorTitle': 'Could not start the server',
    'mcw.install.errorDetected': 'The server reported an error while starting. Check the console.',
    'mcw.install.javaMissing': 'Java {v}+ is missing on the device. Install it with: pkg install openjdk-{v}',
    'mcw.install.downloadFailed': 'Could not download {label}. Check the device connection.',
    'mcw.install.noDownloader': 'curl or wget is missing on the device.',
    'mcw.install.jarMissing': 'server.jar was not found on the server.',
    'mcw.install.portInUse': 'Port {port} is already in use on the device.',
    'mcw.install.outOfMemory': 'Not enough memory on the device for {ram}.',
    'mcw.install.disconnected': 'The device disconnected during creation.',
    'mcw.install.consoleUnavailable': 'Could not read the server progress.',
    'mcw.install.timeout': 'The server is taking longer than expected. Check the console or Services.',
    'mcw.install.leaveConfirm': 'The server is being created in the background. Close anyway? You can follow it in Services.',
    'mcw.done.title': 'Server ready!',
    'mcw.done.hint': 'It is running and ready to play.',
    'mcw.done.console': 'Open console',

    'server.deleteConfirm': 'Are you sure you want to permanently delete the server "{name}"? Access will be revoked and the phone will be disconnected immediately.',
    'server.deleteError': 'Error deleting server',

    'apikeys.sectionTitle': 'API Keys',
    'apikeys.empty': 'No API keys generated.',
    'apikeys.generate': 'Generate API Key',
    'apikeys.newTitle': 'New API Key',
    'apikeys.name': 'Name',
    'apikeys.duration': 'Duration',
    'apikeys.namePlaceholder': 'e.g. opencode-agent',
    'apikeys.keyNameError': 'Give the key a name.',
    'apikeys.hour1': '1 hour',
    'apikeys.day1': '1 day',
    'apikeys.days7': '7 days',
    'apikeys.days30': '30 days',
    'apikeys.days90': '90 days',
    'apikeys.never': 'Never expires',
    'apikeys.generateBtn': 'Generate',
    'apikeys.titleWithName': 'API Key: {name}',
    'apikeys.noKeyValue': 'This key was created before the panel stored the full value. Only the prefix <code style="color:var(--text-main);">{prefix}</code> remains, so it cannot be shown again.',
    'apikeys.noKeyHint': 'If you need it, revoke it with the trash icon and generate a new one.',
    'apikeys.usage': 'Use it as <code>Authorization: Bearer &lt;key&gt;</code>.',
    'apikeys.copy': 'Copy',
    'apikeys.copied': 'Copied',
    'apikeys.copyError': 'Error',
    'apikeys.expiredOn': 'Expired on {date}',
    'apikeys.expiresOn': 'Expires on {date}',
    'apikeys.createdOn': 'Created on {date}',
    'apikeys.copyFailedTitle': 'Could not copy',
    'apikeys.copyFailedMsg': 'The browser blocked the clipboard. Click the eye to view the key and copy it manually.',
    'apikeys.revokeTitle': 'Revoke API Key',
    'apikeys.revokeConfirm': 'Are you sure you want to revoke <strong style="color:var(--text-main);">{name}</strong>?',
    'apikeys.revokeHint': 'Agents using it lose access immediately. This cannot be undone.',
    'apikeys.revoke': 'Revoke',
    'apikeys.revokeFailedTitle': 'Could not revoke',
    'apikeys.unknownError': 'Unknown panel error.',
    'apikeys.connectionErrorTitle': 'Connection error',
    'apikeys.connectionErrorMsg': 'Could not reach the panel.',
    'apikeys.connectionErrorRetry': 'Could not reach the panel. Check your connection and try again.',
    'apikeys.generateFailedTitle': 'Could not generate',
    'apikeys.thisKey': 'this key',

    'appearance.title': 'Appearance Settings',
    'appearance.theme': 'Theme',
    'appearance.dark': 'Dark',
    'appearance.light': 'Light',
    'appearance.serversView': 'Servers view',
    'appearance.cards': 'Cards',
    'appearance.list': 'List',
    'appearance.language': 'Language',
    'appearance.note': 'Your preferences are saved to your user and applied on any device where you sign in.',
    'appearance.serverError': 'Applied on this device, but it could not be saved to your user.',

    'presence.fabTitle': 'Active users and history',
    'presence.title': 'Active users',
    'presence.tabActive': 'Active',
    'presence.tabHistory': 'History',
    'presence.refresh': 'Refresh',
    'presence.allActions': 'All actions',
    'presence.searchPlaceholder': 'Search user, detail or IP...',
    'presence.loading': 'Loading...',
    'presence.noSessions': 'No active sessions.',
    'presence.noAudit': 'No entries match these filters.',
    'presence.online': 'Online',
    'presence.offline': 'Offline',
    'presence.current': 'You',
    'presence.connectedSince': 'Connected {time}',
    'presence.lastSeen': 'Last activity: {time}',
    'presence.sessionsCount': '{count} active sessions',
    'presence.ip': 'IP: {ip}',
    'presence.revoke': 'End session',
    'presence.revokeConfirm': 'End {name}\'s session? They will be disconnected immediately.',
    'presence.revokeError': 'Could not end the session: ',
    'presence.loadError': 'Could not load: ',
    'presence.justNow': 'just now',
    'presence.minutesAgo': '{n} min ago',
    'presence.hoursAgo': '{n} h ago',
    'presence.daysAgo': '{n} days ago',

    'audit.action.login': 'Sign in',
    'audit.action.login_failed': 'Failed sign in',
    'audit.action.logout': 'Sign out',
    'audit.action.session_revoked': 'Session ended',
    'audit.action.console_command': 'Console command',
    'audit.action.file_edit': 'File edited',
    'audit.action.file_mkdir': 'Folder created',
    'audit.action.file_delete': 'File deleted',
    'audit.action.file_download': 'File downloaded',
    'audit.action.file_upload': 'File uploaded',
    'audit.action.agent_added': 'Server added',
    'audit.action.agent_deleted': 'Server deleted',
    'audit.action.agents_update_all': 'Update agents',
    'audit.action.quick_buttons_updated': 'Quick buttons',
    'audit.action.preferences_updated': 'Preferences',
    'audit.action.user_created': 'User created',
    'audit.action.user_updated': 'User updated',
    'audit.action.user_deleted': 'User deleted',
    'audit.action.apikey_created': 'API key created',
    'audit.action.apikey_revoked': 'API key revoked',
    'audit.action.tmux_send': 'Tmux command',
    'audit.action.tmux_start': 'Tmux start',
    'audit.action.tmux_stop': 'Tmux stop',
    'audit.action.tmux_restart': 'Tmux restart',
    'audit.action.tmux_kill': 'Tmux kill',
    'audit.action.game_servers_updated': 'Services configured',
    'audit.action.game_server_action': 'Service action',
    'audit.action.game_server_deleted': 'Service deleted'
  }
};

function t(key, vars) {
  const lang = userPreferences.language === 'en' ? 'en' : 'es';
  let str = I18N[lang] && I18N[lang][key];
  if (str === undefined) str = I18N.es[key];
  if (str === undefined) str = key;
  if (vars && typeof str === 'string') {
    str = str.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : m));
  }
  return str;
}
window.t = t;

function normalizePreferences(prefs) {
  const p = (prefs && typeof prefs === 'object') ? prefs : {};
  return {
    theme: p.theme === 'light' ? 'light' : 'dark',
    serversView: p.serversView === 'list' ? 'list' : 'cards',
    language: p.language === 'en' ? 'en' : 'es'
  };
}

function readStoredPreferences() {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PREFERENCES };
    return normalizePreferences(JSON.parse(raw));
  } catch (e) {
    return { ...DEFAULT_PREFERENCES };
  }
}

function syncAppearanceControls() {
  document.querySelectorAll('.pref-option[data-pref]').forEach(btn => {
    const pref = btn.getAttribute('data-pref');
    const value = btn.getAttribute('data-value');
    const active = userPreferences[pref] === value;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
}

function updateDynamicLanguage() {
  if (!appContainer || appContainer.classList.contains('hidden')) return;
  renderServerList();
  renderDashboardGrid();

  const gsView = document.getElementById('view-game-servers');
  const inGameServers = gsView && !gsView.classList.contains('hidden');
  if (inGameServers) {
    currentServerTitle.textContent = t('gs.title');
  } else if (selectedServerId) {
    const srv = servers.find(s => s.id === selectedServerId);
    if (srv) currentServerTitle.textContent = srv.name;
    const badgeText = serverStatusBadge && serverStatusBadge.querySelector('.status-text');
    if (badgeText && !serverStatusBadge.classList.contains('hidden')) {
      badgeText.textContent = serverStatusBadge.classList.contains('online') ? t('common.online') : t('common.offline');
    }
  } else {
    currentServerTitle.textContent = t('dashboard.title');
  }
}

function applyTranslations() {
  const lang = userPreferences.language === 'en' ? 'en' : 'es';
  document.documentElement.lang = lang;
  document.title = t('app.title');

  document.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.getAttribute('data-i18n');
    if (key) el.textContent = t(key);
  });
  document.querySelectorAll('[data-i18n-html]').forEach(el => {
    const key = el.getAttribute('data-i18n-html');
    if (key) el.innerHTML = t(key);
  });
  document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
    const key = el.getAttribute('data-i18n-placeholder');
    if (key) el.setAttribute('placeholder', t(key));
  });
  document.querySelectorAll('[data-i18n-title]').forEach(el => {
    const key = el.getAttribute('data-i18n-title');
    if (key) el.setAttribute('title', t(key));
  });

  updateDynamicLanguage();
  if (typeof window.refreshGameServersLanguage === 'function') {
    window.refreshGameServersLanguage();
  }
  if (typeof window.refreshMcWizardLanguage === 'function') {
    window.refreshMcWizardLanguage();
  }
  if (typeof refreshActiveUsersLanguage === 'function') {
    refreshActiveUsersLanguage();
  }
}

function applyPreferences(prefs) {
  userPreferences = normalizePreferences(prefs);
  const root = document.documentElement;
  root.setAttribute('data-theme', userPreferences.theme);
  root.setAttribute('data-servers-view', userPreferences.serversView);
  root.setAttribute('lang', userPreferences.language);
  try {
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(userPreferences));
  } catch (e) { /* sin almacenamiento disponible */ }

  syncAppearanceControls();
  applyTranslations();

  if (chartInstance && currentTab === 'metrics') {
    initChart();
  }
}

async function syncPreferencesFromServer() {
  if (!localStorage.getItem('token')) return;
  try {
    const res = await apiFetch('/api/me/preferences');
    if (!res.ok) return;
    const data = await res.json();
    if (data && data.preferences) applyPreferences(data.preferences);
  } catch (err) {
    console.warn('No se pudieron cargar las preferencias:', err);
  }
}

async function savePreferences(patch) {
  const next = normalizePreferences({ ...userPreferences, ...patch });
  applyPreferences(next);

  const statusEl = document.getElementById('appearance-status');
  if (!localStorage.getItem('token')) return;
  try {
    const res = await apiFetch('/api/me/preferences', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(next)
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    if (data && data.preferences) applyPreferences(data.preferences);
    if (statusEl) {
      statusEl.textContent = t('common.saved');
      statusEl.className = 'pref-status ok';
    }
  } catch (err) {
    console.error('Error al guardar preferencias:', err);
    if (statusEl) {
      statusEl.textContent = t('appearance.serverError');
      statusEl.className = 'pref-status error';
    }
  }
}

function openAppearanceModal() {
  const modal = document.getElementById('modal-appearance');
  if (!modal) return;
  syncAppearanceControls();
  const statusEl = document.getElementById('appearance-status');
  if (statusEl) {
    statusEl.textContent = '';
    statusEl.className = 'pref-status';
  }
  modal.classList.remove('hidden');
}

function closeAppearanceModal() {
  const modal = document.getElementById('modal-appearance');
  if (modal) modal.classList.add('hidden');
}

(function initAppearanceModalEvents() {
  const modal = document.getElementById('modal-appearance');
  if (!modal) return;
  const btnOpen = document.getElementById('btn-appearance');
  const btnClose = document.getElementById('btn-close-appearance');
  const btnDone = document.getElementById('btn-appearance-done');
  if (btnOpen) btnOpen.addEventListener('click', openAppearanceModal);
  if (btnClose) btnClose.addEventListener('click', closeAppearanceModal);
  if (btnDone) btnDone.addEventListener('click', closeAppearanceModal);
  modal.addEventListener('click', (e) => {
    if (e.target === modal) { closeAppearanceModal(); return; }
    const opt = e.target.closest('.pref-option[data-pref]');
    if (!opt) return;
    const pref = opt.getAttribute('data-pref');
    const value = opt.getAttribute('data-value');
    if (!pref || !value || userPreferences[pref] === value) return;
    savePreferences({ [pref]: value });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modal.classList.contains('hidden')) closeAppearanceModal();
  });
let topProcSortBy = 'ram';
let lastTopProcs = [];
let lastRamTotalMb = 0;

function renderTopProcesses(procs, ramTotalMb) {
  if (Array.isArray(procs)) lastTopProcs = procs;
  if (typeof ramTotalMb === 'number' && ramTotalMb > 0) lastRamTotalMb = ramTotalMb;
  const el = document.getElementById('top-processes-list');
  if (!el) return;
  if (!lastTopProcs.length) {
    el.innerHTML = '<div class="top-proc-empty">Esperando datos del agente...</div>';
    return;
  }
  const sorted = [...lastTopProcs].sort((a, b) =>
    topProcSortBy === 'cpu' ? (b.cpu - a.cpu) : (b.ram_mb - a.ram_mb)
  );
  el.innerHTML = sorted.map(p => {
    const cpuPct = Math.min(100, Math.max(0, Number(p.cpu) || 0));
    const ramPct = lastRamTotalMb > 0 ? Math.min(100, Math.round((p.ram_mb / lastRamTotalMb) * 100)) : 0;
    const safeName = String(p.name || '').replace(/[<>&"]/g, c => ({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;'}[c]));
    return `<div class="top-proc-row">
      <div class="top-proc-name" title="${safeName}">${safeName} <span class="top-proc-pid">#${p.pid}</span></div>
      <div class="top-proc-metric">
        <span class="top-proc-val">CPU ${cpuPct.toFixed(1)}%</span>
        <div class="top-proc-bar cpu"><span style="width:${cpuPct}%"></span></div>
      </div>
      <div class="top-proc-metric">
        <span class="top-proc-val">RAM ${p.ram_mb} MB${lastRamTotalMb > 0 ? ` (${ramPct}%)` : ''}</span>
        <div class="top-proc-bar ram"><span style="width:${ramPct}%"></span></div>
      </div>
    </div>`;
  }).join('');
}

document.querySelectorAll('.top-proc-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    topProcSortBy = btn.dataset.sort === 'cpu' ? 'cpu' : 'ram';
    document.querySelectorAll('.top-proc-btn').forEach(b => b.classList.toggle('active', b === btn));
    renderTopProcesses();
  });
});

})();

// ==========================================
// USUARIOS ACTIVOS E HISTORIAL (drawer derecho)
// ==========================================
const btnActiveUsers = document.getElementById('btn-active-users');
const activeUsersBadge = document.getElementById('active-users-badge');
const activeUsersOverlay = document.getElementById('active-users-overlay');
const activeUsersDrawer = document.getElementById('active-users-drawer');
const btnCloseActiveUsers = document.getElementById('btn-close-active-users');
const auTabButtons = document.querySelectorAll('.au-tab[data-au-tab]');
const auTabHistory = document.getElementById('au-tab-history');
const auPaneActive = document.getElementById('au-pane-active');
const auPaneHistory = document.getElementById('au-pane-history');
const auSessionsList = document.getElementById('au-sessions-list');
const auAuditList = document.getElementById('au-audit-list');
const auActiveCount = document.getElementById('au-active-count');
const auFilterAction = document.getElementById('au-filter-action');
const auFilterText = document.getElementById('au-filter-text');
const btnRefreshSessions = document.getElementById('btn-refresh-sessions');
const btnRefreshAudit = document.getElementById('btn-refresh-audit');

const AU_KNOWN_ACTIONS = [
  'login', 'login_failed', 'logout', 'session_revoked',
  'console_command', 'file_edit', 'file_mkdir', 'file_delete', 'file_download', 'file_upload',
  'agent_added', 'agent_deleted', 'agents_update_all', 'quick_buttons_updated', 'preferences_updated',
  'user_created', 'user_updated', 'user_deleted', 'apikey_created', 'apikey_revoked',
  'tmux_send', 'tmux_start', 'tmux_stop', 'tmux_restart', 'tmux_kill',
  'game_servers_updated', 'game_server_action', 'game_server_deleted'
];

let activeUsersDrawerOpen = false;
let auCurrentTab = 'active';
let auRefreshTimer = null;
let auSessionsData = [];
let auSessionsLoaded = false;
let auAuditEntries = [];
let auAuditLoaded = false;
let auAuditDebounce = null;

function auIsAdmin() {
  return localStorage.getItem('role') === 'admin';
}

function auLangLocale() {
  return userPreferences.language === 'en' ? 'en-US' : 'es-AR';
}

function auFormatDateTime(iso) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '-';
  try {
    return d.toLocaleString(auLangLocale(), { dateStyle: 'short', timeStyle: 'medium' });
  } catch (e) {
    return d.toLocaleString();
  }
}

function auFormatTime(iso) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '-';
  const diffMs = Date.now() - d.getTime();
  if (diffMs < 60000) return t('presence.justNow');
  const min = Math.floor(diffMs / 60000);
  if (min < 60) return t('presence.minutesAgo', { n: min });
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return t('presence.hoursAgo', { n: hrs });
  const days = Math.floor(hrs / 24);
  if (days < 7) return t('presence.daysAgo', { n: days });
  return auFormatDateTime(iso);
}

function auditActionLabel(action) {
  const key = 'audit.action.' + action;
  const label = t(key);
  return label === key ? (action || '') : label;
}

function setActiveUsersBadge(count) {
  if (!activeUsersBadge) return;
  if (count > 0) {
    activeUsersBadge.textContent = count > 99 ? '99+' : String(count);
    activeUsersBadge.classList.remove('hidden');
  } else {
    activeUsersBadge.classList.add('hidden');
  }
}

function renderActiveSessions() {
  if (!auSessionsList) return;
  if (auActiveCount) auActiveCount.textContent = t('presence.sessionsCount', { count: auSessionsData.length });
  if (!auSessionsData.length) {
    auSessionsList.innerHTML = `<div class="au-empty">${escapeHtmlText(t('presence.noSessions'))}</div>`;
    return;
  }
  const isAdmin = auIsAdmin();
  const myUsername = String(localStorage.getItem('username') || '').toLowerCase();
  auSessionsList.innerHTML = '';
  auSessionsData.forEach(s => {
    const card = document.createElement('div');
    card.className = 'au-session-card' + (s.online ? ' is-online' : '') + (s.current ? ' is-current' : '');
    const sameUser = String(s.username || '').toLowerCase() === myUsername;
    const canRevoke = (isAdmin || sameUser) && !s.current;
    const roleLabel = s.role === 'admin' ? t('roles.admin') : (s.role === 'user' ? t('roles.user') : (s.role || ''));
    const createdTitle = escapeHtmlText(auFormatDateTime(s.createdAt));
    const seenTitle = escapeHtmlText(auFormatDateTime(s.lastSeen));
    card.innerHTML = `
      <div class="au-session-top">
        <div class="au-session-user">
          <span class="au-dot ${s.online ? 'online' : ''}"></span>
          <strong>${escapeHtmlText(s.username)}</strong>
          <span class="au-role-chip ${s.role === 'admin' ? 'admin' : ''}">${escapeHtmlText(roleLabel)}</span>
          ${s.current ? `<span class="au-you-chip">${escapeHtmlText(t('presence.current'))}</span>` : ''}
        </div>
        <span class="au-session-status">${escapeHtmlText(s.online ? t('presence.online') : t('presence.offline'))}</span>
      </div>
      <div class="au-session-meta">
        <span title="${createdTitle}">${escapeHtmlText(t('presence.connectedSince', { time: auFormatTime(s.createdAt) }))}</span>
        <span title="${seenTitle}">${escapeHtmlText(t('presence.lastSeen', { time: auFormatTime(s.lastSeen) }))}</span>
        ${isAdmin && s.ip ? `<span>${escapeHtmlText(t('presence.ip', { ip: s.ip }))}</span>` : ''}
      </div>
      ${canRevoke ? `<div class="au-session-actions"><button class="btn-small btn-danger au-revoke-btn" type="button"><i class="fa-solid fa-power-off"></i> ${escapeHtmlText(t('presence.revoke'))}</button></div>` : ''}
    `;
    const revokeBtn = card.querySelector('.au-revoke-btn');
    if (revokeBtn) {
      revokeBtn.addEventListener('click', async () => {
        if (!confirm(t('presence.revokeConfirm', { name: s.username }))) return;
        revokeBtn.disabled = true;
        try {
          const res = await apiFetch('/api/sessions/' + encodeURIComponent(s.id), { method: 'DELETE' });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || data.success === false) throw new Error(data.error || ('HTTP ' + res.status));
          await loadActiveSessions({ silent: true });
        } catch (err) {
          alert(t('presence.revokeError') + err.message);
          revokeBtn.disabled = false;
        }
      });
    }
    auSessionsList.appendChild(card);
  });
}

async function loadActiveSessions(opts = {}) {
  if (!localStorage.getItem('token')) return;
  if (auSessionsList && (!auSessionsLoaded || !opts.silent)) {
    auSessionsList.innerHTML = `<div class="au-empty"><i class="fa-solid fa-spinner fa-spin"></i> ${escapeHtmlText(t('presence.loading'))}</div>`;
  }
  try {
    const res = await apiFetch('/api/sessions/active');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    auSessionsData = Array.isArray(data.sessions) ? data.sessions : [];
    auSessionsLoaded = true;
    setActiveUsersBadge(auSessionsData.length);
    renderActiveSessions();
  } catch (err) {
    if (auSessionsList && !auSessionsLoaded) {
      auSessionsList.innerHTML = `<div class="au-empty au-error">${escapeHtmlText(t('presence.loadError'))}${escapeHtmlText(err.message)}</div>`;
    }
  }
}

function renderAuditActionsFilter(extraActions, selected) {
  if (!auFilterAction) return;
  const current = selected !== undefined ? selected : auFilterAction.value;
  const set = new Set(AU_KNOWN_ACTIONS);
  (extraActions || []).forEach(a => { if (a) set.add(a); });
  if (current) set.add(current);
  const actions = Array.from(set).sort((a, b) => auditActionLabel(a).localeCompare(auditActionLabel(b)));
  auFilterAction.innerHTML = '';
  const allOpt = document.createElement('option');
  allOpt.value = '';
  allOpt.textContent = t('presence.allActions');
  auFilterAction.appendChild(allOpt);
  actions.forEach(a => {
    const opt = document.createElement('option');
    opt.value = a;
    opt.textContent = auditActionLabel(a);
    auFilterAction.appendChild(opt);
  });
  auFilterAction.value = current || '';
}

function renderAuditLog() {
  if (!auAuditList) return;
  if (!auAuditEntries.length) {
    auAuditList.innerHTML = `<div class="au-empty">${escapeHtmlText(t('presence.noAudit'))}</div>`;
    return;
  }
  auAuditList.innerHTML = '';
  auAuditEntries.forEach(e => {
    const item = document.createElement('div');
    item.className = 'au-audit-item';
    const whoParts = [];
    if (e.username) whoParts.push(e.username);
    if (e.role) whoParts.push(e.role);
    if (e.agent) whoParts.push('→ ' + e.agent);
    if (e.ip) whoParts.push(e.ip);
    const detailParts = [];
    if (e.target) detailParts.push(e.target);
    if (e.detail) detailParts.push(e.detail);
    item.innerHTML = `
      <div class="au-audit-top">
        <span class="au-audit-action">${escapeHtmlText(auditActionLabel(e.action))}</span>
        <span class="au-audit-time" title="${escapeHtmlText(auFormatDateTime(e.ts))}">${escapeHtmlText(auFormatTime(e.ts))}</span>
      </div>
      <div class="au-audit-who">${escapeHtmlText(whoParts.join(' · '))}</div>
      ${detailParts.length ? `<div class="au-audit-detail">${escapeHtmlText(detailParts.join(' — '))}</div>` : ''}
    `;
    auAuditList.appendChild(item);
  });
}

async function loadAuditLog(opts = {}) {
  if (!auIsAdmin() || !localStorage.getItem('token')) return;
  if (auAuditList && (!auAuditLoaded || !opts.silent)) {
    auAuditList.innerHTML = `<div class="au-empty"><i class="fa-solid fa-spinner fa-spin"></i> ${escapeHtmlText(t('presence.loading'))}</div>`;
  }
  try {
    const params = new URLSearchParams();
    params.set('limit', '150');
    const action = auFilterAction ? auFilterAction.value : '';
    const q = auFilterText ? auFilterText.value.trim() : '';
    if (action) params.set('action', action);
    if (q) params.set('q', q);
    const res = await apiFetch('/api/audit?' + params.toString());
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    auAuditEntries = Array.isArray(data.entries) ? data.entries : [];
    auAuditLoaded = true;
    renderAuditActionsFilter(Array.isArray(data.actions) ? data.actions : [], action);
    renderAuditLog();
  } catch (err) {
    if (auAuditList) {
      auAuditList.innerHTML = `<div class="au-empty au-error">${escapeHtmlText(t('presence.loadError'))}${escapeHtmlText(err.message)}</div>`;
    }
  }
}

function setActiveUsersTab(tab) {
  if (tab === 'history' && !auIsAdmin()) tab = 'active';
  auCurrentTab = tab === 'history' ? 'history' : 'active';
  auTabButtons.forEach(btn => {
    const on = btn.getAttribute('data-au-tab') === auCurrentTab;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  if (auPaneActive) auPaneActive.classList.toggle('active', auCurrentTab === 'active');
  if (auPaneHistory) auPaneHistory.classList.toggle('active', auCurrentTab === 'history');
  loadActiveSessions({ silent: true });
  if (auCurrentTab === 'history') loadAuditLog();
}

function openActiveUsersDrawer(tab) {
  if (!localStorage.getItem('token')) return;
  activeUsersDrawerOpen = true;
  if (activeUsersDrawer) {
    activeUsersDrawer.classList.add('open');
    activeUsersDrawer.setAttribute('aria-hidden', 'false');
  }
  if (activeUsersOverlay) activeUsersOverlay.classList.remove('hidden');
  if (btnActiveUsers) btnActiveUsers.classList.add('active');
  setActiveUsersTab(tab || auCurrentTab || 'active');
  if (auRefreshTimer) clearInterval(auRefreshTimer);
  auRefreshTimer = setInterval(() => {
    if (!activeUsersDrawerOpen || !localStorage.getItem('token')) return;
    loadActiveSessions({ silent: true });
    if (auCurrentTab === 'history' && auIsAdmin()) {
      const ae = document.activeElement;
      if (!(ae && (ae.id === 'au-filter-text' || ae.id === 'au-filter-action'))) {
        loadAuditLog({ silent: true });
      }
    }
  }, 10000);
}

function closeActiveUsersDrawer() {
  activeUsersDrawerOpen = false;
  if (activeUsersDrawer) {
    activeUsersDrawer.classList.remove('open');
    activeUsersDrawer.setAttribute('aria-hidden', 'true');
  }
  if (activeUsersOverlay) activeUsersOverlay.classList.add('hidden');
  if (btnActiveUsers) btnActiveUsers.classList.remove('active');
  if (auRefreshTimer) {
    clearInterval(auRefreshTimer);
    auRefreshTimer = null;
  }
}

function refreshActiveUsersLanguage() {
  if (auSessionsLoaded) renderActiveSessions();
  if (auFilterAction) {
    Array.from(auFilterAction.options).forEach(opt => {
      opt.textContent = opt.value ? auditActionLabel(opt.value) : t('presence.allActions');
    });
  }
  if (auAuditLoaded) renderAuditLog();
}

if (btnActiveUsers) {
  btnActiveUsers.addEventListener('click', () => {
    if (activeUsersDrawerOpen) closeActiveUsersDrawer();
    else openActiveUsersDrawer();
  });
}
if (btnCloseActiveUsers) btnCloseActiveUsers.addEventListener('click', closeActiveUsersDrawer);
if (activeUsersOverlay) activeUsersOverlay.addEventListener('click', closeActiveUsersDrawer);
auTabButtons.forEach(btn => {
  btn.addEventListener('click', () => setActiveUsersTab(btn.getAttribute('data-au-tab')));
});
if (btnRefreshSessions) btnRefreshSessions.addEventListener('click', () => loadActiveSessions());
if (btnRefreshAudit) btnRefreshAudit.addEventListener('click', () => loadAuditLog());
if (auFilterAction) auFilterAction.addEventListener('change', () => loadAuditLog());
if (auFilterText) {
  auFilterText.addEventListener('input', () => {
    if (auAuditDebounce) clearTimeout(auAuditDebounce);
    auAuditDebounce = setTimeout(() => {
      auAuditDebounce = null;
      loadAuditLog();
    }, 350);
  });
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && activeUsersDrawerOpen) closeActiveUsersDrawer();
});

// Aplicar preferencias locales (cache) apenas arranca la app
applyPreferences(readStoredPreferences());

// Check Login Session
const sessionToken = localStorage.getItem('token');
if (sessionToken) {
  showApp();
}

loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const username = loginUsername.value;
  const password = loginPassword.value;
  try {
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    const data = await res.json();
    if (data.success) {
      localStorage.setItem('token', data.token);
      localStorage.setItem('username', data.username);
      localStorage.setItem('role', data.role);
      if (data.preferences) applyPreferences(data.preferences);
      loginPassword.value = '';
      showApp();
    } else {
      let errMsg = data.message || t('login.invalid');
      if (userPreferences.language === 'en') {
        if (/Demasiados intentos/.test(errMsg)) errMsg = t('login.tooMany');
        else if (res.status === 400) errMsg = t('login.required');
        else if (res.status === 401 || /incorrectos/.test(errMsg)) errMsg = t('login.invalid');
      }
      showLoginError(errMsg);
    }
  } catch (err) {
    showLoginError(t('login.connectionError'));
  }
});

btnLogout.addEventListener('click', async () => {
  const token = localStorage.getItem('token');
  if (token) {
    try {
      await fetch('/api/logout', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` }
      });
    } catch (e) { /* el logout local sigue igual */ }
  }
  localStorage.removeItem('token');
  localStorage.removeItem('username');
  localStorage.removeItem('role');
  location.reload();
});

function showLoginError(msg) {
  loginError.textContent = msg;
  loginError.classList.remove('hidden');
}

function showApp() {
  loginContainer.classList.add('hidden');
  appContainer.classList.remove('hidden');
  if (btnActiveUsers) btnActiveUsers.classList.remove('hidden');
  applyRoleRestrictions();
  initWebSocket();
  loadServers();
  syncPreferencesFromServer();
  loadActiveSessions({ silent: true });
}

function applyRoleRestrictions() {
  const role = localStorage.getItem('role');
  const isAdmin = role === 'admin';
  
  if (btnManageUsers) {
    if (isAdmin) btnManageUsers.classList.remove('hidden');
    else btnManageUsers.classList.add('hidden');
  }
  if (btnUpdateAll) {
    if (isAdmin) btnUpdateAll.classList.remove('hidden');
    else btnUpdateAll.classList.add('hidden');
  }
  if (btnActiveUsers) btnActiveUsers.classList.remove('hidden');
  if (auTabHistory) {
    if (isAdmin) {
      auTabHistory.classList.remove('hidden');
    } else {
      auTabHistory.classList.add('hidden');
      if (auCurrentTab === 'history') setActiveUsersTab('active');
    }
  }

  const btnNewServer = document.getElementById('btn-new-server');
  if (role === 'viewer') {
    if (btnAddServer) btnAddServer.classList.add('hidden');
    if (btnNewServer) btnNewServer.classList.add('hidden');
    if (btnDeleteServer) btnDeleteServer.classList.add('hidden');
    
    const fileActions = document.querySelector('.file-actions');
    if (fileActions) fileActions.classList.add('hidden');
    
    // Add CSS rule to hide action buttons in table dynamically
    let style = document.getElementById('role-viewer-styles');
    if (!style) {
      style = document.createElement('style');
      style.id = 'role-viewer-styles';
      style.innerHTML = `
        .actions-col, .actions-cell { display: none !important; }
        .file-actions { display: none !important; }
      `;
      document.head.appendChild(style);
    }
  } else {
    const style = document.getElementById('role-viewer-styles');
    if (style) style.remove();
    
    if (btnAddServer) btnAddServer.classList.remove('hidden');
    if (btnNewServer) btnNewServer.classList.remove('hidden');
  }
}

// WebSocket Setup
function initWebSocket() {
  if (!localStorage.getItem('token')) return;
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const token = localStorage.getItem('token');
  const wsUrl = `${protocol}//${window.location.host}/ws?token=${encodeURIComponent(token || '')}`;
  ws = new WebSocket(wsUrl);

  ws.onopen = () => {
    console.log('WebSocket connection established');
    if (selectedServerId) {
      subscribeToAgent(selectedServerId);
    }
  };

  ws.onmessage = (event) => {
    try {
      const msg = JSON.parse(event.data);

      if (msg.type === 'status') {
        updateServerOnlineStatus(msg.agentId, msg.online);
      }

      else if (msg.type === 'stats') {
        updateServerStats(msg.agentId, msg.stats);
      }

      else if (msg.type === 'term_data') {
        if (selectedServerId === msg.agentId && activeTerminal) {
          activeTerminal.write(msg.data);
        }
        if (!termBuffers[msg.agentId]) termBuffers[msg.agentId] = [];
        termBuffers[msg.agentId].push(msg.data);
        if (termBuffers[msg.agentId].length > 200) {
          termBuffers[msg.agentId].splice(0, termBuffers[msg.agentId].length - 200);
        }
      }

      else if (msg.type === 'file_op_res') {
        handleFileOpResult(msg);
      }

      else if (msg.type === 'server_deleted') {
        if (selectedServerId === msg.id) {
          showDashboardView();
        }
        loadServers();
      }

      else if (msg.type === 'server_updated') {
        const idx = servers.findIndex(s => s.id === msg.server.id);
        if (idx !== -1) servers[idx] = msg.server;
        if (selectedServerId === msg.server.id) {
          renderQuickButtons(selectedServerId);
        }
      }

      else if (msg.type === 'sessions_update') {
        if (localStorage.getItem('token')) loadActiveSessions({ silent: true });
      }

    } catch (err) {
      console.error('Error handling WebSocket message:', err);
    }
  };

  ws.onclose = (ev) => {
    if (ev && (ev.code === 4401 || ev.code === 4403)) {
      localStorage.removeItem('token');
      localStorage.removeItem('username');
      localStorage.removeItem('role');
      location.reload();
      return;
    }
    if (!localStorage.getItem('token')) return;
    console.log('WebSocket connection closed, reconnecting...');
    setTimeout(initWebSocket, 2000);
  };
}

// Load Servers REST
async function loadServers() {
  try {
    const res = await apiFetch('/api/servers');
    servers = await res.json();
    renderServerList();
    renderDashboardGrid();
    if (selectedServerId) {
      const srv = servers.find(s => s.id === selectedServerId);
      if (srv) {
        applyActiveServerPermissions(srv);
      }
    }
  } catch (err) {
    console.error('Error loading servers:', err);
  }
}

// Sidebar Render
function renderServerList() {
  serverList.innerHTML = '';
  
  // Dashboard item
  const dashBtn = document.createElement('button');
  dashBtn.className = `server-item ${!selectedServerId ? 'active' : ''}`;
  dashBtn.innerHTML = `<i class="fa-solid fa-gauge"></i> <span>${t('dashboard.title')}</span>`;
  dashBtn.onclick = () => showDashboardView();
  serverList.appendChild(dashBtn);

  // Individual Server items
  servers.forEach(srv => {
    const btn = document.createElement('button');
    btn.className = `server-item ${srv.online ? 'online' : 'offline'} ${selectedServerId === srv.id ? 'active' : ''}`;
    btn.innerHTML = `<span class="status-dot"></span> <span>${srv.name}</span>`;
    btn.onclick = () => selectServer(srv.id);
    serverList.appendChild(btn);
  });
}

// Dashboard Grid Render
function renderDashboardGrid() {
  dashboardGrid.innerHTML = '';
  if (servers.length === 0) {
    dashboardGrid.innerHTML = `
      <div style="grid-column: 1/-1; text-align: center; padding: 40px; color: var(--text-muted);">
        <i class="fa-solid fa-server" style="font-size: 3rem; margin-bottom: 15px; display: block;"></i>
        <p>${t('dashboard.empty')}</p>
        <p style="font-size: 0.85rem; margin-top: 5px;">${t('dashboard.emptyHint')}</p>
      </div>
    `;
    return;
  }

  servers.forEach(srv => {
    const card = document.createElement('div');
    card.className = `server-card`;
    
    const cpuVal = srv.stats?.cpu !== undefined ? `${srv.stats.cpu}%` : '-';
    const ramVal = srv.stats ? `${formatBytes(srv.stats.ram_used)} / ${formatBytes(srv.stats.ram_total)}` : '-';
    const diskVal = srv.stats ? `${formatBytes(srv.stats.disk_used)} / ${formatBytes(srv.stats.disk_total)}` : '-';
    const tempVal = srv.stats?.temperature !== undefined && srv.stats?.temperature !== null ? `${srv.stats.temperature}°C` : '-';
    
    card.innerHTML = `
      <div class="card-header">
        <span class="card-title">${srv.name}</span>
        <span class="status-badge ${srv.online ? 'online' : 'offline'}">
          <span class="status-dot"></span> ${srv.online ? t('common.online') : t('common.offline')}
        </span>
      </div>
      <div class="card-meta">
        <div>ID: <code>${srv.id}</code></div>
        <div>${t('dashboard.added')} ${new Date(srv.addedAt).toLocaleDateString()}</div>
      </div>
      <div class="card-stats">
        <div class="card-stat-item">
          <span>${t('stats.cpu')}</span>
          <strong>${cpuVal}</strong>
        </div>
        <div class="card-stat-item">
          <span>${t('stats.ram')}</span>
          <strong>${ramVal}</strong>
        </div>
        <div class="card-stat-item">
          <span>${t('stats.temp')}</span>
          <strong>${tempVal}</strong>
        </div>
        <div class="card-stat-item">
          <span>${t('stats.disk')}</span>
          <strong>${diskVal}</strong>
        </div>
      </div>
    `;
    
    card.onclick = () => selectServer(srv.id);
    dashboardGrid.appendChild(card);
  });
}

function showDashboardView() {
  if (typeof hideGameServersView === 'function') hideGameServersView();
  
  selectedServerId = null;
  currentServerTitle.textContent = t('dashboard.title');
  serverStatusBadge.classList.add('hidden');
  btnServerConfig.classList.add('hidden');
  btnDeleteServer.classList.add('hidden');
  if (typeof btnQuickButtons !== 'undefined' && btnQuickButtons) btnQuickButtons.classList.add('hidden');
  if (typeof quickButtonsContainer !== 'undefined' && quickButtonsContainer) quickButtonsContainer.innerHTML = '';
  
  viewServer.classList.add('hidden');
  viewDashboard.classList.remove('hidden');
  
  renderServerList();
  closeSidebar();
}

function applyActiveServerPermissions(srv) {
  const userPerms = srv.userPermissions || [];
  const isConsoleAllowed = userPerms.includes('control:console');
  const isFilesAllowed = userPerms.includes('file:read');
  const isWriteAllowed = userPerms.includes('file:write');
  const isDeleteAllowed = userPerms.includes('file:delete');

  // 1. Tab buttons visibility
  const consoleTabBtn = document.querySelector('.tab-btn[data-tab="console"]');
  const filesTabBtn = document.querySelector('.tab-btn[data-tab="files"]');
  
  if (consoleTabBtn) {
    if (isConsoleAllowed) {
      consoleTabBtn.classList.remove('hidden');
    } else {
      consoleTabBtn.classList.add('hidden');
    }
  }
  
  if (filesTabBtn) {
    if (isFilesAllowed) {
      filesTabBtn.classList.remove('hidden');
    } else {
      filesTabBtn.classList.add('hidden');
    }
  }

  // 2. If the active tab is hidden, switch to the first visible tab
  if (currentTab === 'console' && !isConsoleAllowed) {
    if (isFilesAllowed) {
      switchTab('files');
    } else {
      switchTab('metrics');
    }
  } else if (currentTab === 'files' && !isFilesAllowed) {
    if (isConsoleAllowed) {
      switchTab('console');
    } else {
      switchTab('metrics');
    }
  }

  // 3. File actions controls
  const btnNewFile = document.getElementById('btn-new-file');
  const btnNewFolder = document.getElementById('btn-new-folder');
  const btnUploadFile = document.getElementById('btn-upload-file');
  
  if (btnNewFile) btnNewFile.style.display = isWriteAllowed ? '' : 'none';
  if (btnNewFolder) btnNewFolder.style.display = isWriteAllowed ? '' : 'none';
  if (btnUploadFile) btnUploadFile.style.display = isWriteAllowed ? '' : 'none';

  // Save button in file editor
  const btnEditorSave = document.getElementById('btn-editor-save');
  if (btnEditorSave) btnEditorSave.style.display = isWriteAllowed ? '' : 'none';

  // Trash/delete actions column and buttons in table
  let styleEl = document.getElementById('permissions-delete-styles');
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = 'permissions-delete-styles';
    document.head.appendChild(styleEl);
  }
  
  if (!isDeleteAllowed) {
    styleEl.innerHTML = `
      .btn-icon-danger { display: none !important; }
    `;
  } else {
    styleEl.innerHTML = ``;
  }
}

function selectServer(serverId) {
  if (typeof hideGameServersView === 'function') hideGameServersView();
  
  selectedServerId = serverId;
  const srv = servers.find(s => s.id === serverId);
  if (!srv) return;

  currentServerTitle.textContent = srv.name;
  serverStatusBadge.classList.remove('hidden');
  
  // Hide delete button for non-admins
  const role = localStorage.getItem('role');
  if (role === 'admin') {
    btnServerConfig.classList.remove('hidden');
    btnDeleteServer.classList.remove('hidden');
    if (typeof btnQuickButtons !== 'undefined' && btnQuickButtons) btnQuickButtons.classList.remove('hidden');
  } else {
    btnServerConfig.classList.add('hidden');
    btnDeleteServer.classList.add('hidden');
    if (typeof btnQuickButtons !== 'undefined' && btnQuickButtons) btnQuickButtons.classList.add('hidden');
  }
  
  updateServerOnlineStatus(srv.id, srv.online);

  viewDashboard.classList.add('hidden');
  viewServer.classList.remove('hidden');

  renderServerList();
  subscribeToAgent(serverId);
  
  // Apply per-server permissions
  applyActiveServerPermissions(srv);
  
  // Switch to default permitted tab
  const userPerms = srv.userPermissions || [];
  if (userPerms.includes('control:console')) {
    switchTab('console');
  } else if (userPerms.includes('file:read')) {
    switchTab('files');
  } else {
    switchTab('metrics');
  }
  
  if (typeof renderQuickButtons === 'function') {
    renderQuickButtons(serverId);
  }
  
  closeSidebar();
}

function subscribeToAgent(agentId) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'subscribe', agentId }));
  }
}

function updateServerOnlineStatus(agentId, online) {
  // Update in array
  const srv = servers.find(s => s.id === agentId);
  if (srv) srv.online = online;

  // Refresh current server view if selected
  if (selectedServerId === agentId) {
    serverStatusBadge.className = `status-badge ${online ? 'online' : 'offline'}`;
    const textNode = serverStatusBadge.querySelector('.status-text');
    if (textNode) textNode.textContent = online ? t('common.online') : t('common.offline');

    if (online) {
      // Re-enable console PTY init
      if (currentTab === 'console') {
        initTerminal();
      } else if (currentTab === 'files') {
        loadDirectory(currentPath);
      }
    } else {
      if (activeTerminal) {
        activeTerminal.write(`\r\n\x1b[31m${t('console.disconnected')}\x1b[0m\r\n`);
      }
      clearStatsView();
    }
  }

  // Refresh items in sidebar and grid
  const sidebarBtn = Array.from(serverList.querySelectorAll('.server-item'))
    .find(btn => btn.querySelector('span')?.textContent === srv?.name);
  if (sidebarBtn) {
    sidebarBtn.className = `server-item ${online ? 'online' : 'offline'} ${selectedServerId === agentId ? 'active' : ''}`;
  }

  // Update general cards if visible
  if (!selectedServerId) {
    renderDashboardGrid();
  }
}

// Live Resource Metrics Parsing
function updateServerStats(agentId, stats) {
  const srv = servers.find(s => s.id === agentId);
  if (srv) srv.stats = stats;
  if (selectedServerId === agentId && typeof renderTopProcesses === 'function') {
    renderTopProcesses(stats && stats.top_processes, stats && stats.ram_total);
  }

  if (selectedServerId === agentId) {
    // 1. CPU
    mCpuVal.textContent = `${stats.cpu}%`;
    mCpuProgress.style.width = `${stats.cpu}%`;

    // 2. RAM
    const ramPct = ((stats.ram_used / stats.ram_total) * 100).toFixed(0);
    mRamVal.textContent = `${formatBytes(stats.ram_used)} / ${formatBytes(stats.ram_total)} (${ramPct}%)`;
    mRamProgress.style.width = `${ramPct}%`;

    // 3. Disk
    const diskPct = ((stats.disk_used / stats.disk_total) * 100).toFixed(0);
    mDiskVal.textContent = `${formatBytes(stats.disk_used)} / ${formatBytes(stats.disk_total)} (${diskPct}%)`;
    mDiskProgress.style.width = `${diskPct}%`;

    // 4. Other stats
    mInfoIp.textContent = activeAgentsIP(agentId) || '-';
    mInfoBattery.textContent = stats.battery !== null ? `${stats.battery}%` : 'N/A';
    mInfoTemperature.textContent = stats.temperature !== undefined && stats.temperature !== null ? `${stats.temperature}°C` : 'N/A';
    mInfoUptime.textContent = formatUptime(stats.uptime);
    mInfoVersion.textContent = stats.version || 'N/A';

    // Update real-time Chart
    if (currentTab === 'metrics' && chartInstance) {
      const now = new Date().toLocaleTimeString();
      chartLabels.push(now);
      chartCpuData.push(stats.cpu);
      chartRamData.push(ramPct);

      if (chartLabels.length > 20) {
        chartLabels.shift();
        chartCpuData.shift();
        chartRamData.shift();
      }

      chartInstance.update();
    }
  }

  if (!selectedServerId) {
    renderDashboardGrid();
  }
}

function activeAgentsIP(agentId) {
  // Try to find if IP info is available
  const srvObj = servers.find(s => s.id === agentId);
  return srvObj?.stats?.ip || '192.168.x.x'; // Fallback
}

function clearStatsView() {
  mCpuVal.textContent = '0%';
  mCpuProgress.style.width = '0%';
  mRamVal.textContent = '0 MB / 0 MB';
  mRamProgress.style.width = '0%';
  mDiskVal.textContent = '0 GB / 0 GB';
  mDiskProgress.style.width = '0%';
  mInfoIp.textContent = '-';
  mInfoBattery.textContent = '-';
  mInfoTemperature.textContent = '-';
  mInfoUptime.textContent = '-';
  mInfoVersion.textContent = '-';
  
  if (chartInstance) {
    chartLabels = [];
    chartCpuData = [];
    chartRamData = [];
    chartInstance.data.labels = chartLabels;
    chartInstance.data.datasets[0].data = chartCpuData;
    chartInstance.data.datasets[1].data = chartRamData;
    chartInstance.update();
  }
  if (typeof renderTopProcesses === 'function') renderTopProcesses([], 0);
}

// TABS SWITCHING
tabButtons.forEach(btn => {
  btn.addEventListener('click', () => {
    tabButtons.forEach(b => b.classList.remove('active'));
    tabPanes.forEach(p => p.classList.remove('active'));

    btn.classList.add('active');
    const tabName = btn.getAttribute('data-tab');
    document.getElementById(`tab-${tabName}`).classList.add('active');
    currentTab = tabName;

    if (tabName === 'console') {
      initTerminal();
    } else if (tabName === 'files') {
      loadDirectory(currentPath);
    } else if (tabName === 'metrics') {
      initChart();
    }
  });
});

function switchTab(tabName) {
  tabButtons.forEach(btn => {
    if (btn.getAttribute('data-tab') === tabName) {
      btn.click();
    }
  });
}

// TERMINAL CONSOLE LOGIC
function initTerminal() {
  const container = document.getElementById('terminal-container');
  
  // Clean previous terminal
  container.innerHTML = '';
  activeTerminal = null;

  const srv = servers.find(s => s.id === selectedServerId);
  if (!srv || !srv.online) {
    container.innerHTML = `<div style="padding: 20px; color: var(--accent-rose); text-align: center;">${t('console.agentOffline')}</div>`;
    return;
  }

  const role = localStorage.getItem('role');
  const isReadOnly = role === 'viewer';

  // Instantiate xterm
  activeTerminal = new Terminal({
    cursorBlink: !isReadOnly,
    disableStdin: isReadOnly,
    fontSize: 14,
    fontFamily: 'Fira Code, monospace',
    theme: {
      background: '#000000',
      foreground: '#a7f3d0', // mint green
      cursor: isReadOnly ? 'transparent' : '#06b6d4',
      black: '#000000',
      red: '#ef4444',
      green: '#22c55e',
      yellow: '#eab308',
      blue: '#3b82f6',
      magenta: '#a855f7',
      cyan: '#06b6d4',
      white: '#f8fafc'
    }
  });

  terminalFitAddon = new FitAddon.FitAddon();
  activeTerminal.loadAddon(terminalFitAddon);
  activeTerminal.open(container);

  // Replay buffered terminal output for this agent
  const buf = termBuffers[selectedServerId];
  if (buf && buf.length > 0) {
    activeTerminal.write(buf.join(''));
  }

  // Fit size
  setTimeout(() => {
    try {
      terminalFitAddon.fit();
      const dims = { cols: activeTerminal.cols, rows: activeTerminal.rows };
      // Send size init to backend
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'term_resize', agentId: selectedServerId, cols: dims.cols, rows: dims.rows }));
      }
    } catch (err) {
      console.warn("Failed to fit terminal layout:", err);
    }
  }, 100);

  // Resize listener
  window.addEventListener('resize', fitTerminalSize);

  // Input listener
  activeTerminal.onData(data => {
    if (isReadOnly) return;
    if (pendingMod === 'ctrl' && /^[a-zA-Z]$/.test(data)) {
      data = String.fromCharCode(data.toLowerCase().charCodeAt(0) - 96);
      pendingMod = null;
      document.querySelectorAll('.mod-btn.active').forEach(b => b.classList.remove('active'));
    } else if (pendingMod === 'alt' && data.length === 1) {
      data = '\x1b' + data;
      pendingMod = null;
      document.querySelectorAll('.mod-btn.active').forEach(b => b.classList.remove('active'));
    }
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'term_data', agentId: selectedServerId, data }));
    }
  });
}

function fitTerminalSize() {
  if (activeTerminal && terminalFitAddon && currentTab === 'console') {
    try {
      terminalFitAddon.fit();
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({
          type: 'term_resize',
          agentId: selectedServerId,
          cols: activeTerminal.cols,
          rows: activeTerminal.rows
        }));
      }
    } catch (err) {}
  }
}

// REALTIME CHART
function initChart() {
  const canvas = document.getElementById('resource-chart');
  if (!canvas) return;

  if (chartInstance) {
    chartInstance.destroy();
  }

  // Clear older arrays
  chartLabels = [];
  chartCpuData = [];
  chartRamData = [];

  const isLightTheme = userPreferences.theme === 'light';
  const chartGridColor = isLightTheme ? 'rgba(15, 23, 42, 0.08)' : 'rgba(255, 255, 255, 0.04)';
  const chartTickColor = isLightTheme ? '#475569' : '#64748b';
  const chartLegendColor = isLightTheme ? '#0f172a' : '#f1f5f9';

  const ctx = canvas.getContext('2d');
  chartInstance = new Chart(ctx, {
    type: 'line',
    data: {
      labels: chartLabels,
      datasets: [
        {
          label: 'CPU (%)',
          borderColor: '#06b6d4',
          backgroundColor: 'rgba(6, 182, 212, 0.05)',
          data: chartCpuData,
          fill: true,
          tension: 0.35,
          borderWidth: 2,
          pointRadius: 2
        },
        {
          label: 'RAM (%)',
          borderColor: '#8b5cf6',
          backgroundColor: 'rgba(139, 92, 246, 0.05)',
          data: chartRamData,
          fill: true,
          tension: 0.35,
          borderWidth: 2,
          pointRadius: 2
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        y: {
          min: 0,
          max: 100,
          grid: { color: chartGridColor },
          ticks: { color: chartTickColor, font: { family: 'Outfit' } }
        },
        x: {
          grid: { color: chartGridColor },
          ticks: { color: chartTickColor, font: { family: 'Outfit' } }
        }
      },
      plugins: {
        legend: {
          labels: { color: chartLegendColor, font: { family: 'Outfit', size: 12 } }
        }
      }
    }
  });
}

// FILE EXPLORER LOGIC
let fileCallbacks = {}; // Map of reqId -> callback

function sendFileOp(op, path, extra = {}) {
  return new Promise((resolve, reject) => {
    const reqId = 'req_' + Math.random().toString(36).substr(2, 9);
    fileCallbacks[reqId] = { resolve, reject };
    
    // Set a timeout to clear hanging operations
    setTimeout(() => {
      if (fileCallbacks[reqId]) {
        fileCallbacks[reqId].reject(new Error('Operation timeout'));
        delete fileCallbacks[reqId];
      }
    }, 15000);

    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({
        type: 'file_op',
        agentId: selectedServerId,
        op,
        path,
        reqId,
        ...extra
      }));
    } else {
      reject(new Error('WebSocket is not connected'));
    }
  });
}

function handleFileOpResult(msg) {
  const cb = fileCallbacks[msg.reqId];
  if (cb) {
    if (msg.success) {
      cb.resolve(msg);
    } else {
      cb.reject(new Error(msg.error || 'Unknown file error'));
    }
    delete fileCallbacks[msg.reqId];
  }
}

async function loadDirectory(path) {
  currentPath = path;
  renderBreadcrumbs(path);
  
  filesList.innerHTML = `<tr><td colspan="4" style="text-align: center; padding: 20px; color: var(--text-muted);"><i class="fa-solid fa-spinner fa-spin"></i> ${t('files.loading')}</td></tr>`;

  try {
    const res = await sendFileOp('list', path);
    renderFilesTable(res.files);
  } catch (err) {
    filesList.innerHTML = `<tr><td colspan="4" style="text-align: center; padding: 20px; color: var(--accent-rose);"><i class="fa-solid fa-circle-exclamation"></i> ${t('files.loadError')} ${err.message}</td></tr>`;
  }
}

function renderBreadcrumbs(path) {
  fileBreadcrumbs.innerHTML = '';
  
  // Home Root Button
  const homeBtn = document.createElement('a');
  homeBtn.href = '#';
  homeBtn.innerHTML = '<i class="fa-solid fa-house"></i> Termux Home';
  homeBtn.onclick = (e) => {
    e.preventDefault();
    loadDirectory('.');
  };
  fileBreadcrumbs.appendChild(homeBtn);

  if (path === '.' || path === './' || path === '') return;

  const parts = path.split('/').filter(p => p && p !== '.');
  let accumulatedPath = '.';

  parts.forEach((part, index) => {
    const sep = document.createElement('span');
    sep.innerHTML = ' <i class="fa-solid fa-chevron-right" style="font-size: 0.7rem;"></i> ';
    fileBreadcrumbs.appendChild(sep);

    accumulatedPath += '/' + part;
    const finalPath = accumulatedPath; // bind closure scope

    const link = document.createElement('a');
    link.href = '#';
    link.textContent = part;
    link.onclick = (e) => {
      e.preventDefault();
      loadDirectory(finalPath);
    };
    fileBreadcrumbs.appendChild(link);
  });
}

function renderFilesTable(files) {
  filesList.innerHTML = '';
  
  if (files.length === 0) {
    filesList.innerHTML = `<tr><td colspan="4" style="text-align: center; padding: 30px; color: var(--text-muted);">${t('files.empty')}</td></tr>`;
    return;
  }

  // Sort: folders first, then files alphabetically
  files.sort((a, b) => {
    if (a.is_dir && !b.is_dir) return -1;
    if (!a.is_dir && b.is_dir) return 1;
    return a.name.localeCompare(b.name);
  });

  files.forEach(file => {
    const tr = document.createElement('tr');
    
    // Icon & Name cell
    const nameTd = document.createElement('td');
    const nameSpan = document.createElement('span');
    nameSpan.className = 'file-item-name';
    nameSpan.innerHTML = file.is_dir 
      ? `<i class="fa-solid fa-folder"></i> ${file.name}` 
      : `<i class="fa-solid fa-file"></i> ${file.name}`;
    
    if (file.is_dir) {
      nameSpan.onclick = () => loadDirectory(`${currentPath}/${file.name}`);
    } else {
      nameSpan.onclick = () => openFileInEditor(`${currentPath}/${file.name}`);
    }
    nameTd.appendChild(nameSpan);
    tr.appendChild(nameTd);

    // Size Cell
    const sizeTd = document.createElement('td');
    sizeTd.textContent = file.is_dir ? '-' : formatBytes(file.size);
    tr.appendChild(sizeTd);

    // Modified Cell
    const modTd = document.createElement('td');
    modTd.textContent = formatModTime(file.mtime);
    tr.appendChild(modTd);

    // Actions Cell
    const actTd = document.createElement('td');
    actTd.className = 'actions-col';
    
    let actionsHtml = '';
    if (!file.is_dir) {
      actionsHtml += `
        <button class="btn-icon" title="${t('files.download')}" onclick="downloadFile('${currentPath}/${file.name}')">
          <i class="fa-solid fa-download"></i>
        </button>
        <button class="btn-icon" title="${t('files.edit')}" onclick="openFileInEditor('${currentPath}/${file.name}')">
          <i class="fa-solid fa-edit"></i>
        </button>
      `;
    }
    actionsHtml += `
      <button class="btn-icon btn-icon-danger" title="${t('files.delete')}" onclick="deleteFileOrFolder('${currentPath}/${file.name}', ${file.is_dir})">
        <i class="fa-solid fa-trash-can"></i>
      </button>
    `;
    
    actTd.innerHTML = `<div class="file-row-actions">${actionsHtml}</div>`;
    tr.appendChild(actTd);

    filesList.appendChild(tr);
  });
}

// Download File in Browser
async function downloadFile(path) {
  try {
    const token = localStorage.getItem('token') || '';
    // Open in a new tab to trigger native browser download
    const downloadUrl = `/api/servers/${selectedServerId}/download?path=${encodeURIComponent(path)}&token=${encodeURIComponent(token)}`;
    window.open(downloadUrl, '_blank');
  } catch (err) {
    alert(t('files.downloadError') + err.message);
  }
}

// Edit File Modal flow
let editorCurrentFilePath = null;
async function openFileInEditor(path) {
  editorCurrentFilePath = path;
  editorTitle.textContent = t('editor.editTitle', { name: path.split('/').pop() });
  editorTextarea.value = t('editor.loading');
  modalEditor.classList.remove('hidden');

  try {
    const res = await sendFileOp('read_text', path);
    editorTextarea.value = res.content;
  } catch (err) {
    editorTextarea.value = `${t('editor.readError')}${err.message}`;
  }
}

btnEditorSave.onclick = async () => {
  if (!editorCurrentFilePath) return;
  const content = editorTextarea.value;
  btnEditorSave.disabled = true;
  btnEditorSave.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> ${t('common.saving')}`;

  try {
    await sendFileOp('write_text', editorCurrentFilePath, { content });
    modalEditor.classList.add('hidden');
    loadDirectory(currentPath);
  } catch (err) {
    alert(t('editor.saveError') + err.message);
  } finally {
    btnEditorSave.disabled = false;
    btnEditorSave.innerHTML = `<i class="fa-solid fa-save"></i> ${t('common.saveChanges')}`;
  }
};

btnEditorCancel.onclick = btnCloseEditor.onclick = () => {
  modalEditor.classList.add('hidden');
  editorCurrentFilePath = null;
};

// Create Folder
btnNewFolder.onclick = async () => {
  const name = prompt(t('files.newFolderPrompt'));
  if (!name) return;
  try {
    await sendFileOp('mkdir', `${currentPath}/${name}`);
    loadDirectory(currentPath);
  } catch (err) {
    alert(t('files.mkdirError') + err.message);
  }
};

// Create File
btnNewFile.onclick = async () => {
  const name = prompt(t('files.newFilePrompt'));
  if (!name) return;
  try {
    await sendFileOp('write_text', `${currentPath}/${name}`, { content: '' });
    loadDirectory(currentPath);
    // Open in editor immediately
    openFileInEditor(`${currentPath}/${name}`);
  } catch (err) {
    alert(t('files.createError') + err.message);
  }
};

// Delete File / Folder
async function deleteFileOrFolder(path, isDir) {
  const confirmMsg = t('files.deleteConfirm', {
    type: isDir ? t('files.deleteConfirmFolder') : t('files.deleteConfirmFile'),
    name: path.split('/').pop()
  });
  if (!confirm(confirmMsg)) return;

  try {
    await sendFileOp('delete', path);
    loadDirectory(currentPath);
  } catch (err) {
    alert(t('files.deleteError') + err.message);
  }
}

// Upload File (chunked transfer)
btnUploadFile.onclick = () => fileUploader.click();

fileUploader.onchange = async () => {
  if (fileUploader.files.length === 0) return;
  const file = fileUploader.files[0];
  const targetPath = `${currentPath}/${file.name}`;
  
  const originalLabel = btnUploadFile.innerHTML;
  btnUploadFile.disabled = true;
  btnUploadFile.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> ${t('files.uploading', { progress: 0 })}`;

  const token = localStorage.getItem('token') || '';
  
  const xhr = new XMLHttpRequest();
  xhr.open('POST', `/api/servers/${selectedServerId}/upload?path=${encodeURIComponent(targetPath)}`);
  xhr.setRequestHeader('Authorization', `Bearer ${token}`);
  
  xhr.upload.onprogress = (e) => {
    if (e.lengthComputable) {
      const progress = ((e.loaded / e.total) * 100).toFixed(0);
      btnUploadFile.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> ${t('files.uploading', { progress })}`;
    }
  };
  
  xhr.onload = () => {
    if (xhr.status === 200) {
      loadDirectory(currentPath);
    } else {
      let errMsg = t('apikeys.unknownError');
      try {
        const resObj = JSON.parse(xhr.responseText);
        errMsg = resObj.error || errMsg;
      } catch(e) {}
      alert(t('files.uploadError') + errMsg);
    }
    btnUploadFile.disabled = false;
    btnUploadFile.innerHTML = originalLabel;
    fileUploader.value = '';
  };
  
  xhr.onerror = () => {
    alert(t('files.uploadNetworkError'));
    btnUploadFile.disabled = false;
    btnUploadFile.innerHTML = originalLabel;
    fileUploader.value = '';
  };
  
  xhr.send(file);
};

// ADD NEW SERVER FLOW
btnAddServer.onclick = () => {
  newServerName.value = '';
  credentialsOutput.classList.add('hidden');
  formAddServer.classList.remove('hidden');
  modalAdd.classList.remove('hidden');
};

formAddServer.onsubmit = async (e) => {
  e.preventDefault();
  const name = newServerName.value;
  
  try {
    const res = await apiFetch('/api/servers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name })
    });
    const data = await res.json();
    if (data.success) {
      const host = window.location.hostname;
      const tcpPort = 3001; // DefaultTCP Port
      
      const configJson = {
        server_host: host,
        server_port: tcpPort,
        agent_id: data.server.id,
        auth_token: data.server.token
      };

      configJsonOutput.textContent = JSON.stringify(configJson, null, 2);
      
      // Update download instructions dynamically
      const hostSpan = modalAdd.querySelector('.server-host-placeholder');
      if (hostSpan) hostSpan.textContent = window.location.host;

      formAddServer.classList.add('hidden');
      credentialsOutput.classList.remove('hidden');
      loadServers();
    }
  } catch (err) {
    alert(t('addServer.registerError'));
  }
};

btnCloseCredentials.onclick = () => {
  modalAdd.classList.add('hidden');
};

// SERVER CONFIG MODAL FLOW
btnServerConfig.onclick = async () => {
  const srv = servers.find(s => s.id === selectedServerId);
  if (!srv) return;

  let authToken = '';
  try {
    // El token completo solo se entrega bajo pedido y solo a admin
    const res = await apiFetch(`/api/servers/${srv.id}/token`);
    const data = await res.json();
    if (data.token) authToken = data.token;
  } catch (e) {
    // Si no es admin o falla, se deja vacío y el agente no queda configurado
    authToken = '';
  }

  const configJson = {
    server_host: window.location.hostname,
    server_port: 3001,
    agent_id: srv.id,
    auth_token: authToken
  };

  configAgentJson.textContent = JSON.stringify(configJson, null, 2);
  modalConfig.classList.remove('hidden');
};

// DELETE SERVER FLOW
btnDeleteServer.onclick = async () => {
  const srv = servers.find(s => s.id === selectedServerId);
  if (!srv) return;

  const confirmMsg = t('server.deleteConfirm', { name: srv.name });
  if (!confirm(confirmMsg)) return;

  try {
    const res = await apiFetch(`/api/servers/${srv.id}`, { method: 'DELETE' });
    const data = await res.json();
    if (data.success) {
      showDashboardView();
      loadServers();
    }
  } catch (err) {
    alert(t('server.deleteError'));
  }
};

// Close all modal buttons
document.querySelectorAll('.btn-close-modal, .btn-close-modal-btn').forEach(btn => {
  btn.onclick = () => {
    modalAdd.classList.add('hidden');
    modalConfig.classList.add('hidden');
    modalEditor.classList.add('hidden');
    modalUsers.classList.add('hidden');
  };
});

// UTILITY FUNCTIONS
function formatBytes(bytes, decimals = 2) {
  if (!bytes || bytes === 0) return '0 Bytes';
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
}

function formatModTime(timestamp) {
  if (!timestamp) return '-';
  const d = new Date(timestamp * 1000);
  return `${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

function formatUptime(seconds) {
  if (!seconds) return '-';
  const d = Math.floor(seconds / (3600 * 24));
  const h = Math.floor((seconds % (3600 * 24)) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  
  let parts = [];
  if (d > 0) parts.push(`${d}d`);
  if (h > 0) parts.push(`${h}h`);
  parts.push(`${m}m`);
  return parts.join(' ');
}

// ==========================================
// USER MANAGEMENT MODAL LOGIC
// ==========================================
let selectedEditUsername = null;
let currentUsersListData = [];

if (btnManageUsers) {
  btnManageUsers.onclick = () => {
    modalUsers.classList.remove('hidden');
    loadUsersList();
    resetUserForm();
  };
}

if (btnUpdateAll) {
  btnUpdateAll.onclick = async () => {
    if (!confirm(t('updateAll.confirm'))) return;
    
    const originalText = btnUpdateAll.innerHTML;
    btnUpdateAll.disabled = true;
    btnUpdateAll.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> ${t('updateAll.updating')}`;
    
    try {
      const res = await apiFetch('/api/servers/update-all', { method: 'POST' });
      alert(t('updateAll.done', { count: res.updatedCount }));
    } catch (err) {
      alert(t('updateAll.error') + err.message);
    } finally {
      btnUpdateAll.disabled = false;
      btnUpdateAll.innerHTML = originalText;
    }
  };
}

if (btnCloseUsers) {
  btnCloseUsers.onclick = () => {
    modalUsers.classList.add('hidden');
    userFormError.classList.add('hidden');
    resetUserForm();
  };
}

async function loadUsersList() {
  try {
    const res = await apiFetch('/api/users');
    currentUsersListData = await res.json();
    renderUsersList(currentUsersListData);
  } catch (err) {
    console.error('Error al cargar usuarios:', err);
  }
}

function renderUsersList(users) {
  usersListTbody.innerHTML = '';
  users.forEach(u => {
    const tr = document.createElement('tr');
    if (selectedEditUsername && u.username.toLowerCase() === selectedEditUsername.toLowerCase()) {
      tr.className = 'active-user-row';
    }
    
    const roleText = u.role === 'admin' ? t('roles.admin') : t('roles.user');
    
    tr.innerHTML = `
      <td><strong>${u.username}</strong></td>
      <td>${roleText}</td>
      <td>${u.hasApiKeys ? '<span style="color:var(--accent-emerald);font-size:0.8rem;">Key</span>' : '<span style="color:var(--text-muted);font-size:0.8rem;">—</span>'}</td>
    `;
    
    tr.onclick = () => selectUserForEdit(u);
    usersListTbody.appendChild(tr);
  });
}

function renderPermissionsList(userPerms = {}) {
  serversPermissionsList.innerHTML = '';
  if (servers.length === 0) {
    serversPermissionsList.innerHTML = `<div style="color: var(--text-muted); font-size: 0.85rem; padding: 10px 0;">${t('users.noServers')}</div>`;
    return;
  }

  servers.forEach(srv => {
    const srvPerms = userPerms[srv.id];
    const isAssigned = !!srvPerms;
    const activePerms = srvPerms || [];

    const item = document.createElement('div');
    item.className = `server-perm-item`;
    
    item.innerHTML = `
      <div class="server-perm-header">
        <span class="server-perm-name"><i class="fa-solid fa-server"></i> ${srv.name}</span>
        <label class="perm-checkbox-label">
          <input type="checkbox" class="server-access-checkbox" data-server-id="${srv.id}" ${isAssigned ? 'checked' : ''}>
          ${t('perms.access')}
        </label>
      </div>
      <div class="server-perm-checkboxes ${isAssigned ? '' : 'disabled'}">
        <label class="perm-checkbox-label">
          <input type="checkbox" class="sub-perm-checkbox" data-perm="control:console" ${activePerms.includes('control:console') ? 'checked' : ''}>
          ${t('perms.console')}
        </label>
        <label class="perm-checkbox-label">
          <input type="checkbox" class="sub-perm-checkbox" data-perm="file:read" ${activePerms.includes('file:read') ? 'checked' : ''}>
          ${t('perms.fileRead')}
        </label>
        <label class="perm-checkbox-label">
          <input type="checkbox" class="sub-perm-checkbox" data-perm="file:write" ${activePerms.includes('file:write') ? 'checked' : ''}>
          ${t('perms.fileWrite')}
        </label>
        <label class="perm-checkbox-label">
          <input type="checkbox" class="sub-perm-checkbox" data-perm="file:delete" ${activePerms.includes('file:delete') ? 'checked' : ''}>
          ${t('perms.fileDelete')}
        </label>
      </div>
    `;

    // Access toggle listener
    const accessCheckbox = item.querySelector('.server-access-checkbox');
    const checkboxesDiv = item.querySelector('.server-perm-checkboxes');
    accessCheckbox.onchange = () => {
      if (accessCheckbox.checked) {
        checkboxesDiv.classList.remove('disabled');
        // Auto-check "Ver Archivos" and "Consola" by default when enabling access
        checkboxesDiv.querySelectorAll('.sub-perm-checkbox').forEach(cb => {
          const perm = cb.getAttribute('data-perm');
          if (perm === 'file:read' || perm === 'control:console') {
            cb.checked = true;
          }
        });
      } else {
        checkboxesDiv.classList.add('disabled');
        checkboxesDiv.querySelectorAll('.sub-perm-checkbox').forEach(cb => cb.checked = false);
      }
    };

    serversPermissionsList.appendChild(item);
  });
}

// ── API Keys Management ──
const apikeysSection = document.getElementById('apikeys-section');
const apikeysList = document.getElementById('apikeys-list');
const btnGenApikey = document.getElementById('btn-gen-apikey');
let currentApiKeys = [];

function escapeHtmlText(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Copiar al portapapeles con fallback (el panel tambien puede abrirse por http/IP,
// donde navigator.clipboard no existe por no ser contexto seguro)
async function copyToClipboard(text) {
  if (!text) return false;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (err) { /* cae al fallback */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.left = '-1000px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, ta.value.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch (err) {
    return false;
  }
}

// ── Modal propio para API Keys (reemplaza los alert/prompt del navegador) ──
let apiKeyModalResolve = null;

function getApiKeyModalEl() {
  let el = document.getElementById('modal-apikey');
  if (el) return el;
  el = document.createElement('div');
  el.id = 'modal-apikey';
  el.className = 'modal hidden';
  el.style.zIndex = '99999';
  el.innerHTML = `
    <div class="modal-content" style="max-width: 520px;">
      <div class="modal-header">
        <h3 id="apikey-modal-title">API Key</h3>
        <button class="btn-close-modal" type="button"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <div class="modal-body" id="apikey-modal-body"></div>
      <div class="modal-footer" id="apikey-modal-footer" style="display:flex; gap:10px; justify-content:flex-end; padding:16px 24px; border-top:1px solid var(--border-color);"></div>
    </div>`;
  document.body.appendChild(el);
  el.querySelector('.btn-close-modal').addEventListener('click', () => closeApiKeyModal(null));
  el.addEventListener('mousedown', (e) => { if (e.target === el) closeApiKeyModal(null); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !el.classList.contains('hidden')) closeApiKeyModal(null);
  });
  return el;
}

function closeApiKeyModal(result) {
  const el = document.getElementById('modal-apikey');
  if (el) el.classList.add('hidden');
  const resolve = apiKeyModalResolve;
  apiKeyModalResolve = null;
  if (resolve) resolve(result);
}

function formatKeyDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleString();
}

function apiKeyStatus(k) {
  if (!k || !k.expiresAt) return { text: t('apikeys.never'), color: 'var(--text-muted)' };
  const expTime = Date.parse(k.expiresAt);
  if (!isNaN(expTime) && expTime <= Date.now()) return { text: t('apikeys.expiredOn', { date: formatKeyDate(k.expiresAt) }), color: 'var(--accent-rose)' };
  return { text: t('apikeys.expiresOn', { date: formatKeyDate(k.expiresAt) }), color: 'var(--accent-emerald)' };
}

// Pide nombre + duracion. Devuelve { name, expiresInHours } o null si se cancela.
function askApiKeyData() {
  return new Promise((resolve) => {
    const el = getApiKeyModalEl();
    apiKeyModalResolve = resolve;
    el.querySelector('#apikey-modal-title').textContent = t('apikeys.newTitle');
    el.querySelector('#apikey-modal-body').innerHTML = `
      <label style="display:block; font-size:0.75rem; color:var(--text-muted); text-transform:uppercase; letter-spacing:0.04em; margin-bottom:6px;">${t('apikeys.name')}</label>
      <input type="text" id="apikey-name-input" placeholder="${t('apikeys.namePlaceholder')}" maxlength="60" autocomplete="off" style="width:100%; padding:10px 12px; border-radius:10px; border:1px solid var(--border-color); background:var(--bg-primary); color:var(--text-main); margin-bottom:16px;">
      <label style="display:block; font-size:0.75rem; color:var(--text-muted); text-transform:uppercase; letter-spacing:0.04em; margin-bottom:6px;">${t('apikeys.duration')}</label>
      <select id="apikey-duration-input" style="width:100%; padding:10px 12px; border-radius:10px; border:1px solid var(--border-color); background:var(--bg-primary); color:var(--text-main);">
        <option value="1">${t('apikeys.hour1')}</option>
        <option value="24">${t('apikeys.day1')}</option>
        <option value="168" selected>${t('apikeys.days7')}</option>
        <option value="720">${t('apikeys.days30')}</option>
        <option value="2160">${t('apikeys.days90')}</option>
        <option value="0">${t('apikeys.never')}</option>
      </select>
      <p id="apikey-modal-error" style="color:var(--accent-rose); font-size:0.8rem; margin-top:12px; display:none;"></p>`;
    const footer = el.querySelector('#apikey-modal-footer');
    footer.innerHTML = `
      <button class="btn-outline btn-small" type="button" data-act="cancel" style="padding:10px 18px;">${t('common.cancel')}</button>
      <button class="btn-primary btn-small" type="button" data-act="create" style="padding:10px 18px;"><i class="fa-solid fa-key"></i> ${t('apikeys.generateBtn')}</button>`;
    const nameInput = el.querySelector('#apikey-name-input');
    const durInput = el.querySelector('#apikey-duration-input');
    const errEl = el.querySelector('#apikey-modal-error');
    const submit = () => {
      const name = nameInput.value.trim();
      if (!name) {
        errEl.textContent = t('apikeys.keyNameError');
        errEl.style.display = 'block';
        nameInput.focus();
        return;
      }
      closeApiKeyModal({ name, expiresInHours: Number(durInput.value) || 0 });
    };
    footer.querySelector('[data-act="cancel"]').onclick = () => closeApiKeyModal(null);
    footer.querySelector('[data-act="create"]').onclick = submit;
    nameInput.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } };
    el.classList.remove('hidden');
    setTimeout(() => nameInput.focus(), 50);
  });
}

// Muestra la key completa con boton de copiar. Si k.key no existe, explica por que.
function showApiKeyDetails(k) {
  return new Promise((resolve) => {
    const el = getApiKeyModalEl();
    apiKeyModalResolve = resolve;
    el.querySelector('#apikey-modal-title').textContent = k && k.name ? t('apikeys.titleWithName', { name: k.name }) : 'API Key';
    const body = el.querySelector('#apikey-modal-body');
    const status = apiKeyStatus(k);

    if (!k || !k.key) {
      body.innerHTML = `
        <p style="font-size:0.88rem; color:var(--text-muted); line-height:1.5;">
          ${t('apikeys.noKeyValue', { prefix: escapeHtmlText((k && (k.keyPrefix || k.prefix)) || '...') })}
        </p>
        <p style="font-size:0.85rem; color:var(--text-muted); margin-top:10px;">
          ${t('apikeys.noKeyHint')}
        </p>`;
    } else {
      body.innerHTML = `
        <p style="font-size:0.85rem; color:var(--text-muted); margin-bottom:12px;">
          ${t('apikeys.usage')}
        </p>
        <div style="display:flex; gap:8px; align-items:center;">
          <input type="text" id="apikey-value-input" readonly style="flex:1; min-width:0; padding:10px 12px; border-radius:10px; border:1px solid var(--border-color); background:var(--bg-primary); color:var(--text-main); font-family:monospace; font-size:0.8rem;">
          <button class="btn-primary btn-small" type="button" id="apikey-value-copy" style="padding:10px 14px; white-space:nowrap;"><i class="fa-solid fa-copy"></i> ${t('apikeys.copy')}</button>
        </div>
        <p style="font-size:0.75rem; color:${status.color}; margin-top:12px;">${escapeHtmlText(status.text)}</p>`;
      body.querySelector('#apikey-value-input').value = k.key;
      const copyBtn = body.querySelector('#apikey-value-copy');
      copyBtn.onclick = async () => {
        const ok = await copyToClipboard(k.key);
        copyBtn.innerHTML = ok
          ? `<i class="fa-solid fa-check"></i> ${t('apikeys.copied')}`
          : `<i class="fa-solid fa-xmark"></i> ${t('apikeys.copyError')}`;
        setTimeout(() => { copyBtn.innerHTML = `<i class="fa-solid fa-copy"></i> ${t('apikeys.copy')}`; }, 1800);
      };
    }

    const footer = el.querySelector('#apikey-modal-footer');
    footer.innerHTML = `<button class="btn-primary btn-small" type="button" style="padding:10px 18px;">${t('common.done')}</button>`;
    footer.querySelector('button').onclick = () => closeApiKeyModal(null);
    el.classList.remove('hidden');
  });
}

function showApiKeyMessage(title, message) {
  return new Promise((resolve) => {
    const el = getApiKeyModalEl();
    apiKeyModalResolve = resolve;
    el.querySelector('#apikey-modal-title').textContent = title;
    el.querySelector('#apikey-modal-body').innerHTML =
      `<p style="font-size:0.88rem; color:var(--text-muted); line-height:1.5;">${escapeHtmlText(message)}</p>`;
    const footer = el.querySelector('#apikey-modal-footer');
    footer.innerHTML = `<button class="btn-primary btn-small" type="button" style="padding:10px 18px;">${t('common.done')}</button>`;
    footer.querySelector('button').onclick = () => closeApiKeyModal(null);
    el.classList.remove('hidden');
  });
}

function confirmApiKeyRevoke(name) {
  return new Promise((resolve) => {
    const el = getApiKeyModalEl();
    apiKeyModalResolve = resolve;
    el.querySelector('#apikey-modal-title').textContent = t('apikeys.revokeTitle');
    el.querySelector('#apikey-modal-body').innerHTML = `
      <p style="font-size:0.88rem; color:var(--text-muted); line-height:1.5;">
        ${t('apikeys.revokeConfirm', { name: escapeHtmlText(name || t('apikeys.thisKey')) })}
      </p>
      <p style="font-size:0.85rem; color:var(--text-muted); margin-top:10px;">
        ${t('apikeys.revokeHint')}
      </p>`;
    const footer = el.querySelector('#apikey-modal-footer');
    footer.innerHTML = `
      <button class="btn-outline btn-small" type="button" data-act="cancel" style="padding:10px 18px;">${t('common.cancel')}</button>
      <button class="btn-danger btn-small" type="button" data-act="ok" style="padding:10px 18px;"><i class="fa-solid fa-trash-can"></i> ${t('apikeys.revoke')}</button>`;
    footer.querySelector('[data-act="cancel"]').onclick = () => closeApiKeyModal(false);
    footer.querySelector('[data-act="ok"]').onclick = () => closeApiKeyModal(true);
    el.classList.remove('hidden');
  });
}

function renderApiKeys(keys) {
  currentApiKeys = keys || [];
  apikeysList.innerHTML = '';
  if (!keys || keys.length === 0) {
    apikeysList.innerHTML = `<div style="color: var(--text-muted); font-size: 0.85rem;">${t('apikeys.empty')}</div>`;
    return;
  }
  keys.forEach((k, i) => {
    const div = document.createElement('div');
    div.className = 'server-perm-item';
    div.style.borderBottom = '1px solid var(--border-color)';
    const status = apiKeyStatus(k);
    div.innerHTML = `
      <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; padding:4px 0;">
        <div style="flex:1; min-width:0;">
          <div style="font-size:0.85rem; color:var(--text-main);">${escapeHtmlText(k.name)}</div>
          <code style="font-size:0.75rem; color:var(--text-muted); word-break:break-all;">${escapeHtmlText(k.keyPrefix || (k.key ? k.key.substring(0, 12) + '...' : '...'))}</code>
          <div style="font-size:0.7rem; color:var(--text-muted); margin-top:2px;">
            ${t('apikeys.createdOn', { date: new Date(k.createdAt).toLocaleDateString() })} &middot; <span style="color:${status.color};">${escapeHtmlText(status.text)}</span>
          </div>
        </div>
        <button class="btn-small btn-outline view-key-btn" data-idx="${i}" title="Ver API Key" style="flex-shrink:0;"><i class="fa-solid fa-eye"></i></button>
        <button class="btn-small btn-outline copy-key-btn" data-idx="${i}" title="${t('apikeys.copy')}" style="flex-shrink:0;"><i class="fa-solid fa-copy"></i></button>
        <button class="btn-small btn-danger revoke-key-btn" data-id="${escapeHtmlText(k.id || '')}" title="${t('apikeys.revoke')}" style="flex-shrink:0;"><i class="fa-solid fa-trash-can"></i></button>
      </div>
    `;
    apikeysList.appendChild(div);
  });
  
  // Ver key completa
  apikeysList.querySelectorAll('.view-key-btn').forEach(btn => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const k = currentApiKeys[Number(btn.getAttribute('data-idx'))];
      if (k) showApiKeyDetails(k);
    };
  });

  // Copy buttons
  apikeysList.querySelectorAll('.copy-key-btn').forEach(btn => {
    btn.onclick = async (e) => {
      e.stopPropagation();
      const k = currentApiKeys[Number(btn.getAttribute('data-idx'))];
      if (!k) return;
      if (!k.key) {
        showApiKeyDetails(k);
        return;
      }
      const ok = await copyToClipboard(k.key);
      if (ok) {
        btn.innerHTML = '<i class="fa-solid fa-check"></i>';
        setTimeout(() => { btn.innerHTML = '<i class="fa-solid fa-copy"></i>'; }, 2000);
      } else {
        showApiKeyMessage(t('apikeys.copyFailedTitle'), t('apikeys.copyFailedMsg'));
      }
    };
  });
  
  // Revoke buttons
  apikeysList.querySelectorAll('.revoke-key-btn').forEach(btn => {
    btn.onclick = async (e) => {
      e.stopPropagation();
      const keyId = btn.getAttribute('data-id');
      if (!keyId) return;
      const idx = Number(btn.closest('.server-perm-item')?.querySelector('.view-key-btn')?.getAttribute('data-idx'));
      const keyName = currentApiKeys[idx] ? currentApiKeys[idx].name : '';
      const ok = await confirmApiKeyRevoke(keyName);
      if (!ok) return;
      try {
        const user = currentUsersListData.find(u => u.username.toLowerCase() === selectedEditUsername?.toLowerCase());
        if (!user) return;
        const res = await apiFetch(`/api/api-keys/${user.username}/${keyId}`, { method: 'DELETE' });
        const data = await res.json();
        if (data.success) {
          renderApiKeys(currentApiKeys.filter(k => k.id !== keyId));
        } else {
          showApiKeyMessage(t('apikeys.revokeFailedTitle'), data.error || t('apikeys.unknownError'));
        }
      } catch (err) {
        console.error('Error revoking key:', err);
        showApiKeyMessage(t('apikeys.connectionErrorTitle'), t('apikeys.connectionErrorMsg'));
      }
    };
  });
}

if (btnGenApikey) {
  btnGenApikey.onclick = async () => {
    if (!selectedEditUsername) return;
    const form = await askApiKeyData();
    if (!form) return;
    try {
      const res = await apiFetch('/api/api-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: selectedEditUsername, name: form.name, expiresInHours: form.expiresInHours })
      });
      const data = await res.json();
      if (data.success) {
        await loadUserApiKeys(selectedEditUsername);
        await showApiKeyDetails({ name: data.name, key: data.key, expiresAt: data.expiresAt });
      } else {
        await showApiKeyMessage(t('apikeys.generateFailedTitle'), data.error || t('apikeys.unknownError'));
      }
    } catch (err) {
      await showApiKeyMessage(t('apikeys.connectionErrorTitle'), t('apikeys.connectionErrorRetry'));
    }
  };
}

function selectUserForEdit(user) {
  selectedEditUsername = user.username;
  
  // Highlight row in list
  Array.from(usersListTbody.children).forEach(tr => {
    if (tr.querySelector('strong')?.textContent.toLowerCase() === user.username.toLowerCase()) {
      tr.className = 'active-user-row';
    } else {
      tr.className = '';
    }
  });

  userFormTitle.textContent = t('users.editTitle', { name: user.username });
  editUsernameInput.value = user.username;
  editUsernameInput.disabled = true;
  editPasswordInput.value = '';
  editPasswordInput.required = false;
  editPasswordInput.placeholder = t('users.passwordLeaveBlank');
  labelEditPassword.innerHTML = `<i class="fa-solid fa-lock"></i> ${t('users.newPassword')}`;
  editRoleSelect.value = user.role;

  // Toggle permissions section based on role
  if (user.role === 'admin') {
    permissionsSection.style.display = 'none';
  } else {
    permissionsSection.style.display = 'block';
    renderPermissionsList(user.permissions || {});
  }

  btnCancelEdit.classList.remove('hidden');
  
  // Prevent deleting current logged-in user
  const currentUsername = localStorage.getItem('username') || '';
  if (user.username.toLowerCase() === currentUsername.toLowerCase()) {
    btnDeleteUser.classList.add('hidden');
  } else {
    btnDeleteUser.classList.remove('hidden');
  }

  // Show API keys section
  if (apikeysSection) {
    apikeysSection.style.display = 'block';
  }
  if (user.hasApiKeys) {
    // Load actual keys from the server
    loadUserApiKeys(user.username);
  } else {
    renderApiKeys([]);
  }

  btnSubmitUser.innerHTML = `<i class="fa-solid fa-save"></i> ${t('common.saveChanges')}`;
  userFormError.classList.add('hidden');
}

async function loadUserApiKeys(username) {
  try {
    const res = await apiFetch('/api/api-keys');
    const allKeys = await res.json();
    const userKeys = allKeys.filter(k => k.username.toLowerCase() === username.toLowerCase());
    renderApiKeys(userKeys);
  } catch (err) {
    console.error('Error loading API keys:', err);
    renderApiKeys([]);
  }
}

function resetUserForm() {
  selectedEditUsername = null;
  
  // Unhighlight rows
  if (usersListTbody) {
    Array.from(usersListTbody.children).forEach(tr => tr.className = '');
  }

  userFormTitle.textContent = t('users.newUser');
  editUsernameInput.value = '';
  editUsernameInput.disabled = false;
  editPasswordInput.value = '';
  editPasswordInput.required = true;
  editPasswordInput.placeholder = t('users.passwordPlaceholder');
  labelEditPassword.innerHTML = `<i class="fa-solid fa-lock"></i> ${t('common.password')}`;
  editRoleSelect.value = 'user';
  
  permissionsSection.style.display = 'block';
  renderPermissionsList({});

  btnCancelEdit.classList.add('hidden');
  btnDeleteUser.classList.add('hidden');
  btnSubmitUser.innerHTML = `<i class="fa-solid fa-user-plus"></i> ${t('users.create')}`;
  userFormError.classList.add('hidden');
  if (apikeysSection) apikeysSection.style.display = 'none';
  renderApiKeys([]);
}

if (btnCancelEdit) {
  btnCancelEdit.onclick = () => resetUserForm();
}

if (editRoleSelect) {
  editRoleSelect.onchange = () => {
    if (editRoleSelect.value === 'admin') {
      permissionsSection.style.display = 'none';
    } else {
      permissionsSection.style.display = 'block';
    }
  };
}

if (btnDeleteUser) {
  btnDeleteUser.onclick = async () => {
    if (!selectedEditUsername) return;
    if (!confirm(t('users.deleteConfirm', { name: selectedEditUsername }))) return;
    
    try {
      const res = await apiFetch(`/api/users/${selectedEditUsername}`, { method: 'DELETE' });
      const data = await res.json();
      if (data.success) {
        resetUserForm();
        loadUsersList();
      } else {
        userFormError.textContent = data.error || t('users.deleteError');
        userFormError.classList.remove('hidden');
      }
    } catch (err) {
      userFormError.textContent = t('common.connectionError');
      userFormError.classList.remove('hidden');
    }
  };
}

if (userDetailForm) {
  userDetailForm.onsubmit = async (e) => {
    e.preventDefault();
    const username = editUsernameInput.value.trim();
    const password = editPasswordInput.value;
    const role = editRoleSelect.value;
    
    // Gather permissions
    const permissions = {};
    if (role === 'user') {
      serversPermissionsList.querySelectorAll('.server-perm-item').forEach(item => {
        const accessCb = item.querySelector('.server-access-checkbox');
        if (accessCb && accessCb.checked) {
          const srvId = accessCb.getAttribute('data-server-id');
          const perms = [];
          item.querySelectorAll('.sub-perm-checkbox').forEach(subCb => {
            if (subCb.checked) {
              perms.push(subCb.getAttribute('data-perm'));
            }
          });
          permissions[srvId] = perms;
        }
      });
    }

    try {
      let res;
      if (selectedEditUsername) {
        // Edit Mode
        res = await apiFetch(`/api/users/${selectedEditUsername}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ role, permissions, password })
        });
      } else {
        // Create Mode
        res = await apiFetch('/api/users', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, password, role })
        });
      }
      
      const data = await res.json();
      if (data.success) {
        // If edit was self, role or permissions might have changed, reload app
        const currentUsername = localStorage.getItem('username') || '';
        if (selectedEditUsername && selectedEditUsername.toLowerCase() === currentUsername.toLowerCase()) {
          localStorage.setItem('role', data.user.role);
          applyRoleRestrictions();
        }
        
        resetUserForm();
        loadUsersList();
        loadServers();
      } else {
      userFormError.textContent = data.error || t('users.processError');
      userFormError.classList.remove('hidden');
    }
  } catch (err) {
    userFormError.textContent = t('common.connectionError');
    userFormError.classList.remove('hidden');
  }
};
}

// ── Terminal Mobile Controls ──
let pendingMod = null;

function parseCtrlSeq(s) {
  return s
    .replace(/\\x([0-9a-fA-F]{2})/g, (m, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\t/g, '\t')
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r');
}

function termSend(data) {
  if (!ws || ws.readyState !== WebSocket.OPEN || !selectedServerId) return;
  ws.send(JSON.stringify({ type: 'term_data', agentId: selectedServerId, data }));
}

document.getElementById('term-controls')?.addEventListener('click', e => {
  const btn = e.target.closest('.ctrl-btn');
  if (!btn) return;

  if (btn.classList.contains('mod-btn')) {
    const mod = btn.dataset.mod;
    if (pendingMod === mod) {
      pendingMod = null;
      btn.classList.remove('active');
    } else {
      document.querySelectorAll('.mod-btn.active').forEach(b => b.classList.remove('active'));
      pendingMod = mod;
      btn.classList.add('active');
    }
    e.preventDefault();
    return;
  }

  const raw = btn.dataset.char;
  let msg = parseCtrlSeq(raw);

  if (pendingMod === 'ctrl' && /^[a-zA-Z]$/.test(msg)) {
    const code = msg.toLowerCase().charCodeAt(0) - 96;
    msg = String.fromCharCode(code);
  } else if (pendingMod === 'alt' && msg.length === 1) {
    msg = '\x1b' + msg;
  }
  pendingMod = null;
  document.querySelectorAll('.mod-btn.active').forEach(b => b.classList.remove('active'));

  termSend(msg);
  e.preventDefault();
  if (activeTerminal) {
    activeTerminal.focus();
    const termTextarea = activeTerminal.element?.querySelector('textarea');
    if (termTextarea) termTextarea.focus();
  }
});

// ── Mobile: keep controls visible when keyboard opens ──
let kbOpen = false;
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', () => {
    const controls = document.getElementById('term-controls');
    if (!controls) return;
    const kbHeight = window.innerHeight - window.visualViewport.height;
    kbOpen = kbHeight > 80;
    if (kbOpen) {
      controls.style.position = 'fixed';
      controls.style.bottom = kbHeight + 'px';
      controls.style.left = '0';
      controls.style.right = '0';
      controls.style.zIndex = '999';
      controls.style.backgroundColor = 'rgba(15,15,30,0.97)';
      controls.style.borderTop = '1px solid rgba(255,255,255,0.1)';
    } else {
      controls.style.position = '';
      controls.style.bottom = '';
      controls.style.left = '';
      controls.style.right = '';
      controls.style.zIndex = '';
      controls.style.backgroundColor = '';
      controls.style.borderTop = '';
    }
  });
}
// Prevent focus loss on button taps
document.getElementById('term-controls')?.addEventListener('pointerdown', e => {
  if (e.target.closest('.ctrl-btn')) e.preventDefault();
});

// ==========================================
// QUICK BUTTONS LOGIC
// ==========================================
const btnQuickButtons = document.getElementById('btn-quick-buttons');
const modalQuickButtonsConfig = document.getElementById('modal-quick-buttons-config');
const quickButtonsContainer = document.getElementById('quick-buttons-container');
const qbList = document.getElementById('qb-list');
const btnAddQb = document.getElementById('btn-add-qb');
const btnSaveQb = document.getElementById('btn-save-qb');

function renderQuickButtons(serverId) {
  if (!quickButtonsContainer) return;
  quickButtonsContainer.innerHTML = '';
  
  const srv = servers.find(s => s.id === serverId);
  if (!srv || !srv.quickButtons) return;

  srv.quickButtons.forEach(btnConfig => {
    const btn = document.createElement('button');
    btn.className = `quick-btn quick-btn-${btnConfig.color || 'default'}`;
    btn.innerHTML = `<span>${btnConfig.label}</span>`;
    btn.onclick = () => {
      const role = localStorage.getItem('role');
      if (role === 'viewer') return;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'term_data', agentId: serverId, data: btnConfig.command }));
      }
    };
    quickButtonsContainer.appendChild(btn);
  });
}

btnQuickButtons?.addEventListener('click', () => {
  const srv = servers.find(s => s.id === selectedServerId);
  if (!srv) return;
  
  qbList.innerHTML = '';
  const currentButtons = srv.quickButtons || [];
  
  currentButtons.forEach(btn => addQbRow(btn.label, btn.command, btn.color));
  
  modalQuickButtonsConfig.classList.remove('hidden');
});

modalQuickButtonsConfig?.querySelector('.btn-close-modal')?.addEventListener('click', () => {
  modalQuickButtonsConfig.classList.add('hidden');
});

function addQbRow(label = '', cmd = '', color = 'default') {
  const row = document.createElement('div');
  row.className = 'qb-row';
  row.innerHTML = `
    <input type="text" class="qb-label" placeholder="${t('qb.labelPlaceholder')}" value="${label}">
    <input type="text" class="qb-cmd" placeholder="${t('qb.cmdPlaceholder')}" value="${cmd.replace(/\n/g, '\\n')}">
    <select class="qb-color">
      <option value="default" ${color==='default'?'selected':''}>${t('qb.colorGray')}</option>
      <option value="success" ${color==='success'?'selected':''}>${t('qb.colorGreen')}</option>
      <option value="danger" ${color==='danger'?'selected':''}>${t('qb.colorRed')}</option>
    </select>
    <button class="btn-icon btn-icon-danger qb-del" title="${t('common.delete')}"><i class="fa-solid fa-trash"></i></button>
  `;
  row.querySelector('.qb-del').onclick = () => row.remove();
  qbList.appendChild(row);
}

btnAddQb?.addEventListener('click', () => addQbRow());

btnSaveQb?.addEventListener('click', async () => {
  const srv = servers.find(s => s.id === selectedServerId);
  if (!srv) return;
  
  const rows = qbList.querySelectorAll('.qb-row');
  const quickButtons = Array.from(rows).map(row => ({
    label: row.querySelector('.qb-label').value,
    command: row.querySelector('.qb-cmd').value.replace(/\\n/g, '\n'),
    color: row.querySelector('.qb-color').value
  }));
  
  try {
    const res = await apiFetch('/api/servers/' + selectedServerId + '/buttons', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ quickButtons })
    });
    
    if (res.ok) {
      srv.quickButtons = quickButtons;
      renderQuickButtons(selectedServerId);
      modalQuickButtonsConfig.classList.add('hidden');
    } else {
      const data = await res.json();
      alert(data.error || t('qb.saveError'));
    }
  } catch (err) {
    alert(t('qb.connectionError'));
  }
});

// ==========================================
// CONFIGURACIONES (modal)
// ==========================================
(function initSettingsModal() {
  const modal = document.getElementById('modal-settings');
  const openBtn = document.getElementById('btn-settings');
  const closeBtn = document.getElementById('btn-close-settings');
  if (!modal || !openBtn) return;

  function openSettings() {
    modal.classList.remove('hidden');
  }
  function closeSettings() {
    modal.classList.add('hidden');
  }

  window.openSettingsModal = openSettings;
  window.closeSettingsModal = closeSettings;

  openBtn.addEventListener('click', () => {
    if (typeof window.closeSidebar === 'function') window.closeSidebar();
    openSettings();
  });
  if (closeBtn) closeBtn.addEventListener('click', closeSettings);
  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeSettings();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modal.classList.contains('hidden')) closeSettings();
  });
  ['btn-add-server', 'btn-manage-users', 'btn-appearance', 'btn-update-all'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('click', closeSettings);
  });
let topProcSortBy = 'ram';
let lastTopProcs = [];
let lastRamTotalMb = 0;

function renderTopProcesses(procs, ramTotalMb) {
  if (Array.isArray(procs)) lastTopProcs = procs;
  if (typeof ramTotalMb === 'number' && ramTotalMb > 0) lastRamTotalMb = ramTotalMb;
  const el = document.getElementById('top-processes-list');
  if (!el) return;
  if (!lastTopProcs.length) {
    el.innerHTML = '<div class="top-proc-empty">Esperando datos del agente...</div>';
    return;
  }
  const sorted = [...lastTopProcs].sort((a, b) =>
    topProcSortBy === 'cpu' ? (b.cpu - a.cpu) : (b.ram_mb - a.ram_mb)
  );
  el.innerHTML = sorted.map(p => {
    const cpuPct = Math.min(100, Math.max(0, Number(p.cpu) || 0));
    const ramPct = lastRamTotalMb > 0 ? Math.min(100, Math.round((p.ram_mb / lastRamTotalMb) * 100)) : 0;
    const safeName = String(p.name || '').replace(/[<>&"]/g, c => ({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;'}[c]));
    return `<div class="top-proc-row">
      <div class="top-proc-name" title="${safeName}">${safeName} <span class="top-proc-pid">#${p.pid}</span></div>
      <div class="top-proc-metric">
        <span class="top-proc-val">CPU ${cpuPct.toFixed(1)}%</span>
        <div class="top-proc-bar cpu"><span style="width:${cpuPct}%"></span></div>
      </div>
      <div class="top-proc-metric">
        <span class="top-proc-val">RAM ${p.ram_mb} MB${lastRamTotalMb > 0 ? ` (${ramPct}%)` : ''}</span>
        <div class="top-proc-bar ram"><span style="width:${ramPct}%"></span></div>
      </div>
    </div>`;
  }).join('');
}

document.querySelectorAll('.top-proc-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    topProcSortBy = btn.dataset.sort === 'cpu' ? 'cpu' : 'ram';
    document.querySelectorAll('.top-proc-btn').forEach(b => b.classList.toggle('active', b === btn));
    renderTopProcesses();
  });
});

})();
