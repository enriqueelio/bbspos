[CmdletBinding()]
param(
    [switch]$NoAlert
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $node) {
    Write-Error "No se encontro node.exe en el PATH."
    exit 1
}

$backupScript = Join-Path $root "packages\db\scripts\backup-db.mjs"
$dataDir = if ($env:BBSPOS_DATA_DIR) { $env:BBSPOS_DATA_DIR } else { "C:\bbspos-data" }
$logDir = if ($env:BBSPOS_LOG_DIR) { $env:BBSPOS_LOG_DIR } else { Join-Path $dataDir "logs" }

$output = & $node $backupScript 2>&1
$rc = $LASTEXITCODE
if ($output) {
    $output | ForEach-Object { Write-Output $_ }
}

if ($rc -ne 0 -and -not $NoAlert) {
    $statePath = Join-Path $dataDir "state\backup-failure.json"
    $message = "BBSPOS: el respaldo automatico fallo. Revisa $logDir\backup.log y $statePath"
    try {
        $msg = Join-Path $env:WINDIR "System32\msg.exe"
        if (Test-Path -LiteralPath $msg) {
            & $msg * /TIME:600 $message 2>&1 | Out-Null
        }
    }
    catch { }
    try {
        & eventcreate /T ERROR /ID 9001 /L APPLICATION /SO "BBSPOS Backup" /D $message 2>&1 | Out-Null
    }
    catch { }
}

exit $rc
