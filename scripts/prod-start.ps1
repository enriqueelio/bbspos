[CmdletBinding()]
param(
    [switch]$Build,
    [switch]$SkipProxy
)

$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$cfgPath = Join-Path $root "server.config.json"
if (-not (Test-Path -LiteralPath $cfgPath)) {
    throw "Falta server.config.json en $root"
}

$cfg = Get-Content -LiteralPath $cfgPath -Raw | ConvertFrom-Json
$hostIp = $cfg.host
$apps = @(
    @{ Name = "store";  Port = [int]$cfg.http.store;  Https = [int]$cfg.https.store },
    @{ Name = "admin";  Port = [int]$cfg.http.admin;  Https = [int]$cfg.https.admin },
    @{ Name = "cajero"; Port = [int]$cfg.http.cajero; Https = [int]$cfg.https.cajero },
    @{ Name = "mesero"; Port = [int]$cfg.http.mesero; Https = [int]$cfg.https.mesero }
)

$dataDir = if ($env:BBSPOS_DATA_DIR) { $env:BBSPOS_DATA_DIR } else { "C:\bbspos-data" }
$logDir = if ($env:BBSPOS_LOG_DIR) { $env:BBSPOS_LOG_DIR } else { Join-Path $dataDir "logs" }
$watchdog = Join-Path $PSScriptRoot "watchdog.mjs"
$node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $node) { throw "No se encontro node.exe en el PATH." }

function Invoke-Watchdog {
    param([string[]]$Arguments)
    & $node $watchdog @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "watchdog fallo con codigo $LASTEXITCODE ($($Arguments -join ' ')). Revisa $(Join-Path $logDir 'watchdog.log')."
    }
}

function Test-Http([string]$Url) {
    try {
        $resp = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 10 -ErrorAction Stop
        return $resp.StatusCode
    }
    catch {
        if ($_.Exception.Response) {
            try { return [int]$_.Exception.Response.StatusCode } catch { }
        }
        return $null
    }
}

if ($Build) {
    foreach ($app in $apps) {
        Write-Host "[prod-start] compilando $($app.Name)..."
        & cmd.exe /c "corepack pnpm --filter @bbspos/$($app.Name) build"
        if ($LASTEXITCODE -ne 0) { throw "Fallo el build de $($app.Name)." }
    }
}

foreach ($app in $apps) {
    $buildId = Join-Path $root "apps\$($app.Name)\.next\BUILD_ID"
    if (-not (Test-Path -LiteralPath $buildId)) {
        throw "Falta compilar $($app.Name). Corre scripts\build-all-prod.bat o usa prod-start.bat -Build."
    }
}

$pendingRestore = Join-Path $root "scripts\apply-pending-restore.ps1"
if (Test-Path -LiteralPath $pendingRestore) {
    & $pendingRestore
}

if ($SkipProxy) {
    $env:BBSPOS_WATCHDOG_SKIP_PROXY = "1"
    Write-Host "[prod-start] -SkipProxy: el proxy HTTPS no se inicia en este arranque."
}
else {
    Remove-Item Env:\BBSPOS_WATCHDOG_SKIP_PROXY -ErrorAction SilentlyContinue
}

Write-Host "[prod-start] activando arranque controlado por watchdog..."
Invoke-Watchdog @("--maintenance-off")
Invoke-Watchdog @("--daemon")

Write-Host "[prod-start] esperando apps, proxy y workers..."
& $node $watchdog --wait-ready --timeout=120
if ($LASTEXITCODE -ne 0) {
    Write-Host "[prod-start] ERROR: los servicios no quedaron listos."
    Write-Host "[prod-start] Revisa $(Join-Path $logDir 'watchdog.log'), $(Join-Path $logDir 'apps'), $(Join-Path $logDir 'workers') y proxy.log."
    exit 1
}

$failed = @()
foreach ($app in $apps) {
    $code = Test-Http "http://127.0.0.1:$($app.Port)/"
    if ($code -and $code -lt 500) {
        Write-Host "[prod-start] OK $($app.Name) responde HTTP $code en $($app.Port)."
    }
    else {
        $failed += "$($app.Name):$($app.Port)"
        Write-Host "[prod-start] ERROR $($app.Name) no responde en HTTP $($app.Port)."
    }
}

if (-not $SkipProxy) {
    $proxyOk = $false
    if (Test-Path -LiteralPath $cfgPath) {
        $proxyOk = [bool](Get-NetTCPConnection -LocalPort ([int]$cfg.https.store) -State Listen -ErrorAction SilentlyContinue)
    }
    if ($proxyOk) {
        Write-Host "[prod-start] OK proxy HTTPS en $($cfg.https.store)-$($cfg.https.mesero)."
    }
    else {
        $failed += "proxy:$($cfg.https.store)"
        Write-Host "[prod-start] ERROR el proxy HTTPS no escucha en $($cfg.https.store)."
    }
}

if ($failed.Count -gt 0) {
    Write-Host "[prod-start] Fallos: $($failed -join ', ')"
    Write-Host "[prod-start] Revisa $(Join-Path $logDir 'watchdog.log') y los logs en $logDir."
    exit 1
}

Write-Host ""
Write-Host "[prod-start] Todo arriba:"
foreach ($app in $apps) {
    Write-Host ("  {0,-7} https://{1}:{2}" -f $app.Name, $hostIp, $app.Https)
}
Write-Host "[prod-start] Logs: $logDir"
Write-Host "[prod-start] Estado: node scripts\watchdog.mjs --status"
exit 0
