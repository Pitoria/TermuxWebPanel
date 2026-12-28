# TermuxWebPanel - instalador / actualizador automatico para Windows
# Uso rapido (PowerShell 5.1+ o 7+):
#   irm https://raw.githubusercontent.com/Pitoria/TermuxWebPanel/main/install.ps1 | iex
#
# Verifica Node.js 18+, npm y Python 3.7+ y ejecuta install.js (el instalador
# comun multiplataforma). No requiere permisos de administrador.

$ErrorActionPreference = 'Stop'

function Write-Twp($msg) { Write-Host "[twp] $msg" -ForegroundColor Cyan }

function Test-PythonRuntime($exe, [string[]]$pre) {
  $old = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    & $exe @pre -c "import sys; sys.exit(0 if sys.version_info >= (3, 7) else 1)" 2>$null | Out-Null
    return ($LASTEXITCODE -eq 0)
  } catch {
    return $false
  } finally {
    $ErrorActionPreference = $old
  }
}

try {
  $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
  if (-not $nodeCmd) {
    throw "Falta Node.js 18 o superior. Instalalo con: winget install OpenJS.NodeJS.LTS (o desde https://nodejs.org marcando 'Add to PATH') y volve a abrir PowerShell."
  }

  $nodeMajor = 0
  $old = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try { $nodeMajor = [int]((& node -p "process.versions.node.split('.')[0]" 2>$null).Trim()) } catch { $nodeMajor = 0 } finally { $ErrorActionPreference = $old }
  if ($nodeMajor -lt 18) {
    $nodeVer = ''
    $ErrorActionPreference = 'Continue'
    try { $nodeVer = (& node --version 2>$null) } catch {} finally { $ErrorActionPreference = $old }
    throw "Se requiere Node.js 18 o superior (instalado: $nodeVer). Actualizalo con: winget upgrade OpenJS.NodeJS.LTS"
  }

  $npmOk = (Get-Command npm.cmd -ErrorAction SilentlyContinue) -or (Get-Command npm -ErrorAction SilentlyContinue)
  if (-not $npmOk) {
    throw "Falta npm (viene incluido con Node.js). Reinstala Node.js LTS con: winget install OpenJS.NodeJS.LTS"
  }

  $pyOk = $false
  if (Get-Command python -ErrorAction SilentlyContinue) {
    if (Test-PythonRuntime 'python' @()) { $pyOk = $true }
  }
  if (-not $pyOk -and (Get-Command py -ErrorAction SilentlyContinue)) {
    if (Test-PythonRuntime 'py' @('-3')) { $pyOk = $true }
  }
  if (-not $pyOk) {
    throw "Falta Python 3.7 o superior. Instalalo con: winget install Python.Python.3.12 (o desde https://www.python.org/downloads/ marcando 'Add python.exe to PATH') y volve a abrir PowerShell. Nota: si 'python' abre la Microsoft Store, desactiva el alias en Configuracion > Aplicaciones > Alias de ejecucion de aplicaciones."
  }

  $tmp = Join-Path ([IO.Path]::GetTempPath()) ("twp-install-" + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $tmp -Force | Out-Null
  $js = Join-Path $tmp 'install.js'
  $url = if ($env:TWP_INSTALL_JS_URL) { $env:TWP_INSTALL_JS_URL } else { 'https://raw.githubusercontent.com/Pitoria/TermuxWebPanel/main/install.js' }

  if ($env:TWP_SOURCE_DIR -and (Test-Path (Join-Path $env:TWP_SOURCE_DIR 'install.js'))) {
    $js = Join-Path $env:TWP_SOURCE_DIR 'install.js'
  } else {
    Write-Twp "Descargando instalador..."
    $downloaded = $false
    $lastErr = $null
    for ($i = 1; $i -le 3 -and -not $downloaded; $i++) {
      try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        $wc = New-Object Net.WebClient
        $wc.Headers.Add('User-Agent', 'TermuxWebPanel installer')
        $wc.DownloadFile($url, $js)
        $downloaded = $true
      } catch {
        $lastErr = $_.Exception.Message
        Start-Sleep -Milliseconds 1500
      }
    }
    if (-not $downloaded) {
      throw "No se pudo descargar install.js desde ${url}: $lastErr"
    }
  }

  $code = 1
  $old = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    & node $js
    $code = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $old
    Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
  }
  if ($code -ne 0) {
    throw "El instalador termino con codigo $code"
  }
} catch {
  Write-Host "[twp] ERROR: $($_.Exception.Message)" -ForegroundColor Red
  if ($PSCommandPath) { exit 1 }
  throw
}
