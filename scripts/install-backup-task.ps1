[CmdletBinding()]
param(
    [string]$Time = "02:00",
    [int]$RetentionDays = 14,
    [string]$BackupDir = "C:\bbspos-data\backups"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$bat = Join-Path $root "scripts\backup-db.bat"
$script = Join-Path $root "packages\db\scripts\backup-db.mjs"

if (-not (Test-Path -LiteralPath $bat)) { throw "Falta $bat" }
if (-not (Test-Path -LiteralPath $script)) { throw "Falta $script" }

$taskName = "BBSPOS Backup DB"
$action = New-ScheduledTaskAction -Execute $bat -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -Daily -At $Time
$settings = New-ScheduledTaskSettingsSet `
    -StartWhenAvailable `
    -MultipleInstances IgnoreNew `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 30)

Register-ScheduledTask `
    -TaskName $taskName `
    -Action $action `
    -Trigger $trigger `
    -Settings $settings `
    -Description "Backup diario de la base SQLite de BBSPOS con retencion de $RetentionDays dias." `
    -Force | Out-Null

$env:BBSPOS_BACKUP_DIR = $BackupDir
$env:BBSPOS_BACKUP_RETENTION_DAYS = "$RetentionDays"

Write-Host "[backup-task] Tarea '$taskName' registrada a las $Time."
Write-Host "[backup-task] Backup dir: $BackupDir (retencion $RetentionDays dias)."
Write-Host "[backup-task] Probar ahora: scripts\backup-db.bat"
