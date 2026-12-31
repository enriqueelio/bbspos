[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [string]$TaskName = "BBSPOS Watchdog",
    [string]$Account = "bbspos",
    [string]$NodePath,
    [string]$Root,
    [PSCredential]$Credential
)

$ErrorActionPreference = "Stop"

if (-not $Root) {
    $Root = Split-Path -Parent $PSScriptRoot
}
$rootFull = [System.IO.Path]::GetFullPath($Root)
$watchdog = Join-Path $rootFull "scripts\watchdog.mjs"
if (-not (Test-Path -LiteralPath $watchdog)) {
    throw "No se encontro $watchdog"
}

if (-not $NodePath) {
    $cmd = Get-Command node.exe -ErrorAction SilentlyContinue
    if (-not $cmd) { throw "No se encontro node.exe en el PATH. Pasa -NodePath." }
    $NodePath = $cmd.Source
}
$NodePath = [System.IO.Path]::GetFullPath($NodePath)
if (-not (Test-Path -LiteralPath $NodePath)) {
    throw "No existe Node en $NodePath"
}

$action = New-ScheduledTaskAction -Execute $NodePath -Argument ('"' + $watchdog + '"') -WorkingDirectory $rootFull
$trigger = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet `
    -StartWhenAvailable `
    -MultipleInstances IgnoreNew `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -RestartCount 999 `
    -RestartInterval (New-TimeSpan -Minutes 1)

$registerParams = @{
    TaskName  = $TaskName
    Action    = $action
    Trigger   = $trigger
    Settings  = $settings
    Description = "Watchdog de apps, proxy HTTPS y workers de BBSPOS"
    Force     = $true
}

if ($Credential) {
    $registerParams.User = $Credential.UserName
    $registerParams.Password = $Credential.GetNetworkCredential().Password
    $registerParams.RunLevel = "Limited"
}
else {
    $registerParams.Principal = New-ScheduledTaskPrincipal -UserId $Account -LogonType S4U -RunLevel Limited
}

$exists = $null -ne (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue)
$verb = if ($exists) { "Actualizar" } else { "Registrar" }
if ($PSCmdlet.ShouldProcess("$TaskName ($Account)", "$verb tarea al inicio")) {
    Register-ScheduledTask @registerParams | Out-Null
    Write-Host "Tarea '$TaskName' registrada."
    Write-Host "  Cuenta : $(if ($Credential) { $Credential.UserName } else { "$Account (S4U, sin guardar contrasena)" })"
    Write-Host "  Accion : `"$NodePath`" `"$watchdog`""
    Write-Host "  Inicio : al iniciar Windows"
    Write-Host "  Log    : C:\bbspos-data\logs\watchdog.log (o BBSPOS_DATA_DIR\logs)"
}
else {
    Write-Host "Simulacion (-WhatIf): se registraria '$TaskName' al inicio."
    Write-Host "  Cuenta : $(if ($Credential) { $Credential.UserName } else { "$Account (S4U)" })"
    Write-Host "  Accion : `"$NodePath`" `"$watchdog`""
}
