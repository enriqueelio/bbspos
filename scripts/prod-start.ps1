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

function Test-Port([int]$Port, [int]$TimeoutMs = 800) {
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $iar = $client.BeginConnect("127.0.0.1", $Port, $null, $null)
        if (-not $iar.AsyncWaitHandle.WaitOne($TimeoutMs)) { return $false }
        $client.EndConnect($iar)
        return $true
    }
    catch { return $false }
    finally { $client.Close() }
}

function Wait-Port([int]$Port, [int]$Seconds = 45) {
    $deadline = (Get-Date).AddSeconds($Seconds)
    while ((Get-Date) -lt $deadline) {
        if (Test-Port $Port) { return $true }
        Start-Sleep -Milliseconds 500
    }
    return $false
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

if (-not $SkipProxy) {
    if (Test-Port ([int]$cfg.https.store)) {
        Write-Host "[prod-start] proxy HTTPS ya estaba activo."
    }
    else {
        Write-Host "[prod-start] iniciando proxy HTTPS..."
        $out = Join-Path $env:TEMP "bbspos-proxy-prod.log"
        $err = Join-Path $env:TEMP "bbspos-proxy-prod.err.log"
        Start-Process -FilePath "node" `
            -ArgumentList @("`"$root\scripts\https-proxy\proxy.mjs`"") `
            -WorkingDirectory $root `
            -WindowStyle Hidden `
            -RedirectStandardOutput $out `
            -RedirectStandardError $err | Out-Null
    }
}

foreach ($app in $apps) {
    $url = "https://${hostIp}:$($app.Https)"
    Write-Host "[prod-start] iniciando $($app.Name) en $($app.Port) ($url)..."
    & cmd.exe /c "`"$root\scripts\_prod-launch.bat`" $($app.Name) @bbspos/$($app.Name) $($app.Port) $url"
    if ($LASTEXITCODE -ne 0) { throw "No se pudo iniciar $($app.Name)." }
}

$failed = @()

foreach ($app in $apps) {
    if (Wait-Port $app.Port 45) {
        Write-Host "[prod-start] OK $($app.Name) escucha en HTTP $($app.Port)."
    }
    else {
        $failed += "$($app.Name):$($app.Port)"
        Write-Host "[prod-start] ERROR $($app.Name) no escucha en HTTP $($app.Port)."
    }
}

if (-not $SkipProxy) {
    if (Wait-Port ([int]$cfg.https.store) 20) {
        Write-Host "[prod-start] OK proxy HTTPS en $($cfg.https.store)-$($cfg.https.mesero)."
    }
    else {
        $failed += "proxy:$($cfg.https.store)"
        Write-Host "[prod-start] ERROR el proxy HTTPS no escucha en $($cfg.https.store)."
    }
}

foreach ($app in $apps) {
    try {
        $resp = Invoke-WebRequest -Uri "http://127.0.0.1:$($app.Port)/" -UseBasicParsing -TimeoutSec 10 -ErrorAction Stop
        Write-Host "[prod-start] $($app.Name) responde HTTP $($resp.StatusCode)."
    }
    catch {
        $code = $null
        if ($_.Exception.Response) {
            try { $code = [int]$_.Exception.Response.StatusCode } catch { }
        }
        if ($code -and $code -lt 500) {
            Write-Host "[prod-start] $($app.Name) responde HTTP $code."
        }
        else {
            $failed += "$($app.Name):http"
            Write-Host "[prod-start] ERROR $($app.Name) no responde en HTTP $($app.Port)."
        }
    }
}

if ($failed.Count -gt 0) {
    Write-Host "[prod-start] Fallos: $($failed -join ', ')"
    Write-Host "[prod-start] Revisa $env:TEMP\bbspos-<app>-prod.log y bbspos-proxy-prod.log / .err.log"
    exit 1
}

Write-Host ""
Write-Host "[prod-start] Todo arriba:"
foreach ($app in $apps) {
    Write-Host ("  {0,-7} https://{1}:{2}" -f $app.Name, $hostIp, $app.Https)
}
exit 0
