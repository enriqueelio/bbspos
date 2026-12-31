[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $node) { throw "No se encontro node.exe en el PATH." }
$backupScript = Join-Path $root "packages\db\scripts\backup-db.mjs"

$info = (& $node $backupScript --print-config | Out-String) | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or -not $info) { throw "No se pudo resolver la configuracion de respaldo." }
$dbPath = [string]$info.dbPath
$dataDir = Split-Path -Parent $dbPath
$backupDir = [string]$info.config.dir
$requestPath = Join-Path $dataDir "restore-request.json"

if (-not (Test-Path -LiteralPath $requestPath)) {
    exit 0
}

$request = Get-Content -LiteralPath $requestPath -Raw -Encoding UTF8 | ConvertFrom-Json
$name = [string]$request.name
if ($name -notmatch '^bbspos-\d{8}-\d{6}\.db$') {
    Write-Warning "[pending-restore] solicitud invalida; se ignora."
    Move-Item -LiteralPath $requestPath -Destination "$requestPath.invalid" -Force
    exit 0
}

$backupPath = [System.IO.Path]::GetFullPath((Join-Path $backupDir $name))
$backupRoot = [System.IO.Path]::GetFullPath($backupDir)
if (-not $backupPath.StartsWith($backupRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
    Write-Warning "[pending-restore] ruta fuera de la carpeta de backups; se ignora."
    Move-Item -LiteralPath $requestPath -Destination "$requestPath.invalid" -Force
    exit 0
}

if (-not (Test-Path -LiteralPath $backupPath)) {
    Write-Warning "[pending-restore] el backup $name ya no existe; se ignora."
    Move-Item -LiteralPath $requestPath -Destination "$requestPath.missing" -Force
    exit 0
}

Write-Host "[pending-restore] aplicando $name..."
try {
    & "$PSScriptRoot\restore-db.ps1" -Backup $backupPath -Force
    if ($LASTEXITCODE -ne 0) { throw "restore-db.ps1 salio con codigo $LASTEXITCODE" }
}
catch {
    Move-Item -LiteralPath $requestPath -Destination "$requestPath.failed" -Force -ErrorAction SilentlyContinue
    throw
}
if (Test-Path -LiteralPath $requestPath) {
    Remove-Item -LiteralPath $requestPath -Force -ErrorAction SilentlyContinue
}
Write-Host "[pending-restore] restauracion aplicada."
