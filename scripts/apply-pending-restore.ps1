[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$envFile = Join-Path $root "packages\db\prisma\.env"

$line = Get-Content -LiteralPath $envFile |
    Where-Object { $_ -match '^\s*DATABASE_URL\s*=' } |
    Select-Object -First 1
if (-not $line) { throw "Falta DATABASE_URL en $envFile" }
$dbUrl = ($line -split "=", 2)[1].Trim().Trim('"')
if (-not $dbUrl.StartsWith("file:")) { throw "DATABASE_URL no es SQLite: $dbUrl" }
$dbPath = $dbUrl.Substring(5).Replace("/", "\")
if (-not [System.IO.Path]::IsPathRooted($dbPath)) {
    $dbPath = Join-Path (Join-Path $root "packages\db\prisma") $dbPath
}
$dbPath = [System.IO.Path]::GetFullPath($dbPath)

$dataDir = Split-Path -Parent $dbPath
$backupDir = if ($env:BBSPOS_BACKUP_DIR) {
    [System.IO.Path]::GetFullPath($env:BBSPOS_BACKUP_DIR)
} else {
    Join-Path $dataDir "backups"
}
$requestPath = Join-Path $dataDir "restore-request.json"

if (-not (Test-Path -LiteralPath $requestPath)) {
    exit 0
}

$request = Get-Content -LiteralPath $requestPath -Raw | ConvertFrom-Json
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
    & "$PSScriptRoot\restore-db.ps1" -Backup $backupPath
}
catch {
    Move-Item -LiteralPath $requestPath -Destination "$requestPath.failed" -Force
    throw
}
Write-Host "[pending-restore] restauracion aplicada."
