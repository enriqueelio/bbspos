[CmdletBinding()]
param(
    [switch]$SkipProxy
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$dataDir = if ($env:BBSPOS_DATA_DIR) { $env:BBSPOS_DATA_DIR } else { "C:\bbspos-data" }
$logDir = if ($env:BBSPOS_LOG_DIR) { $env:BBSPOS_LOG_DIR } else { Join-Path $dataDir "logs" }
New-Item -ItemType Directory -Path $logDir -Force | Out-Null
$log = Join-Path $logDir "restart-prod.log"
$node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $node) { throw "No se encontro node.exe en el PATH." }
$watchdog = Join-Path $PSScriptRoot "watchdog.mjs"

Start-Sleep -Seconds 3
"=== $(Get-Date -Format o) :: reinicio solicitado ===" |
    Out-File -LiteralPath $log -Append -Encoding utf8

& $node $watchdog --maintenance-on --reason="reinicio manual programado" *>> $log
if ($LASTEXITCODE -ne 0) { throw "No se pudo activar modo mantenimiento." }
& $node $watchdog --stop-all *>> $log
if ($LASTEXITCODE -ne 0) { throw "No se pudo detener los servicios." }
& $node $watchdog --maintenance-off *>> $log
if ($LASTEXITCODE -ne 0) { throw "No se pudo desactivar modo mantenimiento." }

$argsList = @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", (Join-Path $PSScriptRoot "prod-start.ps1"))
if ($SkipProxy) { $argsList += "-SkipProxy" }
& powershell.exe @argsList *>> $log
$rc = $LASTEXITCODE
if ($rc -ne 0) {
    Write-Host "[restart-prod] Fallo el rearranque. Revisa $log"
}
exit $rc
