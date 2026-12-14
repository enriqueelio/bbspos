[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"
$script = Join-Path $PSScriptRoot "restart-prod.ps1"
$arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$script`""

# Se lanza un proceso intermedio que arranca el reinicio y termina de inmediato.
# Asi el reinicio queda fuera del arbol de procesos del servidor admin:
# stop-servers.ps1 usa taskkill /T y mataria a un hijo directo.
Start-Process -FilePath "powershell.exe" -ArgumentList $arguments -WindowStyle Hidden
