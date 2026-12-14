[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$Backup,
    [switch]$Start
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$envFile = Join-Path $root "packages\db\prisma\.env"
$verify = Join-Path $root "packages\db\scripts\verify-db.mjs"

if (-not (Test-Path -LiteralPath $Backup)) {
    throw "No existe el backup: $Backup"
}
$backupFile = (Resolve-Path -LiteralPath $Backup).Path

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

Write-Host "[restore] verificando el backup..."
& node $verify $backupFile
if ($LASTEXITCODE -ne 0) { throw "El backup no paso la verificacion." }

Write-Host "[restore] deteniendo servidores..."
& "$root\scripts\stop-servers.ps1"

Write-Host "[restore] guardando la base actual antes de reemplazarla..."
& cmd.exe /c "`"$root\scripts\backup-db.bat`""
if ($LASTEXITCODE -ne 0) { throw "No se pudo respaldar la base actual. Restauracion cancelada." }

foreach ($suffix in "-wal", "-shm") {
    $side = "$dbPath$suffix"
    if (Test-Path -LiteralPath $side) {
        Remove-Item -LiteralPath $side -Force
    }
}

Copy-Item -LiteralPath $backupFile -Destination $dbPath -Force
Write-Host "[restore] base reemplazada por $backupFile"

Write-Host "[restore] verificando la base restaurada..."
& node $verify $dbPath
if ($LASTEXITCODE -ne 0) { throw "La base restaurada no paso la verificacion." }

$requestPath = Join-Path (Split-Path -Parent $dbPath) "restore-request.json"
if (Test-Path -LiteralPath $requestPath) {
    Remove-Item -LiteralPath $requestPath -Force
}

Write-Host "[restore] restauracion completada."

if ($Start) {
    Write-Host "[restore] iniciando servidores..."
    & powershell -NoProfile -ExecutionPolicy Bypass -File "$root\scripts\prod-start.ps1"
}
