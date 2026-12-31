[CmdletBinding()]
param(
    [ValidateSet("store", "admin", "cajero", "mesero")]
    [string]$App,
    [switch]$Quiet
)

$ErrorActionPreference = "SilentlyContinue"

$ports = @{
    store  = 3000
    admin  = 3001
    cajero = 3002
    mesero = 3003
}

$stateDir = Join-Path $env:LOCALAPPDATA "bbspos"
$targets = if ($App) { @($App) } else { @("store", "admin", "cajero", "mesero") }
$watchdog = Join-Path $PSScriptRoot "watchdog.mjs"

function Write-Info([string]$Message) {
    if (-not $Quiet) { Write-Host $Message }
}

if (-not $App) {
    $node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
    if (-not $node) {
        if (-not $Quiet) { Write-Host "ERROR: no se encontro node.exe en el PATH." }
        exit 1
    }
    & $node $watchdog --maintenance-on --reason="stop-servers manual" | Out-Null
    if ($LASTEXITCODE -ne 0) {
        if (-not $Quiet) { Write-Host "ERROR: no se pudo activar modo mantenimiento." }
        exit 1
    }
    & $node $watchdog --stop-all | Out-Null
    if ($LASTEXITCODE -ne 0) {
        if (-not $Quiet) { Write-Host "ERROR: no se pudieron detener los servicios." }
        exit 1
    }
    Write-Info "Servicios detenidos (workers, proxy y apps). Modo mantenimiento activado."
    if (-not $Quiet) { Write-Host "Listo." }
    exit 0
}

function Stop-OwnedTree([int]$ProcessId) {
    $proc = Get-CimInstance Win32_Process -Filter ("ProcessId = " + $ProcessId) -ErrorAction SilentlyContinue
    if (-not $proc -or -not $proc.CommandLine) { return $false }
    if ($proc.CommandLine -notlike "*bbspos*") { return $false }
    & taskkill.exe /PID $ProcessId /T /F 2>&1 | Out-Null
    return $true
}

foreach ($name in $targets) {
    $port = $ports[$name]
    $stopped = $false
    $filterPattern = "*--filter @bbspos/" + $name + "*"
    $appPattern = "*\apps\" + $name + "\*next*"

    $procs = Get-CimInstance Win32_Process -Filter "Name='cmd.exe' OR Name='node.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -and ($_.CommandLine -like $filterPattern -or $_.CommandLine -like $appPattern) }
    foreach ($proc in $procs) {
        $procId = [int]$proc.ProcessId
        if ($procId -le 0) { continue }
        if (Stop-OwnedTree $procId) { $stopped = $true }
    }

    $conns = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
    foreach ($conn in $conns) {
        $owner = [int]$conn.OwningProcess
        if ($owner -le 0) { continue }
        if (Stop-OwnedTree $owner) {
            $stopped = $true
        } else {
            Write-Info ("[{0}] puerto {1} ocupado por PID {2} ajeno; no se toca." -f $name, $port, $owner)
        }
    }

    Remove-Item -LiteralPath (Join-Path $stateDir ($name + ".pid")) -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath (Join-Path $stateDir ($name + ".start.json")) -Force -ErrorAction SilentlyContinue

    if ($stopped) { Write-Info ("[{0}] detenido." -f $name) }
}

if (-not $Quiet) { Write-Host "Listo." }
