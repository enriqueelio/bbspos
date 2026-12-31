[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [string]$Time = "02:00",
    [int]$RetentionDays = 14,
    [string]$BackupDir = "C:\bbspos-data\backups",
    [double]$MinFreeMb = 500,
    [string]$ExternalDir,
    [string]$Account = "bbspos",
    [PSCredential]$Credential
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$job = Join-Path $root "scripts\backup-job.ps1"
$configScript = Join-Path $root "scripts\backup-config.ps1"
if (-not (Test-Path -LiteralPath $job)) { throw "Falta $job" }
if (-not (Test-Path -LiteralPath $configScript)) { throw "Falta $configScript" }
if ($Time -notmatch '^([01]\d|2[0-3]):[0-5]\d$') { throw "Time debe tener formato HH:mm." }
if ($RetentionDays -lt 1) { throw "RetentionDays debe ser >= 1." }
if (-not [System.IO.Path]::IsPathRooted($BackupDir)) { throw "BackupDir debe ser una ruta absoluta." }
if ($MinFreeMb -lt 0) { throw "MinFreeMb debe ser >= 0." }
if ($ExternalDir -and -not [System.IO.Path]::IsPathRooted($ExternalDir)) { throw "ExternalDir debe ser una ruta absoluta." }

$taskName = "BBSPOS Backup DB"
$action = New-ScheduledTaskAction `
    -Execute "powershell.exe" `
    -Argument ("-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$job`"") `
    -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -Daily -At $Time
$settings = New-ScheduledTaskSettingsSet `
    -StartWhenAvailable `
    -MultipleInstances IgnoreNew `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 30) `
    -RestartCount 3 `
    -RestartInterval (New-TimeSpan -Minutes 5)

$registerParams = @{
    TaskName    = $taskName
    Action      = $action
    Trigger     = $trigger
    Settings    = $settings
    Description = "Respaldo diario de la base SQLite de BBSPOS (config en backup.json), retencion $RetentionDays dias."
    Force       = $true
}
if ($Credential) {
    $registerParams.User = $Credential.UserName
    $registerParams.Password = $Credential.GetNetworkCredential().Password
    $registerParams.RunLevel = "Limited"
}
else {
    $registerParams.Principal = New-ScheduledTaskPrincipal -UserId $Account -LogonType S4U -RunLevel Limited
}

$exists = $null -ne (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue)
$verb = if ($exists) { "Actualizar" } else { "Registrar" }
if ($PSCmdlet.ShouldProcess("$taskName ($Account)", "$verb tarea diaria $Time")) {
    $cfgArgs = @{
        Dir           = $BackupDir
        Time          = $Time
        RetentionDays = $RetentionDays
        MinFreeMb     = $MinFreeMb
    }
    if ($PSBoundParameters.ContainsKey("ExternalDir")) { $cfgArgs["ExternalDir"] = $ExternalDir }
    & $configScript @cfgArgs | Out-Null
    Register-ScheduledTask @registerParams | Out-Null
    Write-Host "[backup-task] Tarea '$taskName' registrada a las $Time."
    Write-Host "[backup-task] Cuenta: $(if ($Credential) { $Credential.UserName } else { "$Account (S4U, sin guardar contrasena)" })"
    Write-Host "[backup-task] Config persistida: C:\bbspos-data\config\backup.json (o BBSPOS_CONFIG_DIR\backup.json)."
    Write-Host "[backup-task] Backup dir: $BackupDir (retencion $RetentionDays dias, minimo libre $MinFreeMb MB)."
    Write-Host "[backup-task] Probar ahora: scripts\backup-job.ps1"
}
else {
    Write-Host "[backup-task] Simulacion (-WhatIf): se registraria '$taskName' diariamente a las $Time."
    Write-Host "[backup-task] Cuenta: $(if ($Credential) { $Credential.UserName } else { "$Account (S4U)" })"
    Write-Host "[backup-task] Backup dir: $BackupDir (retencion $RetentionDays dias)."
}
