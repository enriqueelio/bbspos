[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [string]$Dir,
    [string]$Time,
    [int]$RetentionDays,
    [double]$MinFreeMb,
    [string]$ExternalDir,
    [switch]$ClearExternalDir,
    [switch]$DisableAlerts,
    [switch]$EnableAlerts,
    [switch]$Disable,
    [switch]$Enable,
    [switch]$Reset
)

$ErrorActionPreference = "Stop"

$dataDir = if ($env:BBSPOS_DATA_DIR) { [System.IO.Path]::GetFullPath($env:BBSPOS_DATA_DIR) } else { "C:\bbspos-data" }
$configDir = if ($env:BBSPOS_CONFIG_DIR) { [System.IO.Path]::GetFullPath($env:BBSPOS_CONFIG_DIR) } else { Join-Path $dataDir "config" }
$configPath = if ($env:BBSPOS_BACKUP_CONFIG) { [System.IO.Path]::GetFullPath($env:BBSPOS_BACKUP_CONFIG) } else { Join-Path $configDir "backup.json" }
$statePath = Join-Path $dataDir "state\backup-state.json"

$defaults = [ordered]@{
    enabled        = $true
    dir            = (Join-Path $dataDir "backups")
    time           = "02:00"
    retentionDays  = 14
    minFreeMb      = 500
    verify         = $true
    externalDir    = $null
    alertOnFailure = $true
}

$cfg = [ordered]@{}
foreach ($key in $defaults.Keys) { $cfg[$key] = $defaults[$key] }

if (-not $Reset -and (Test-Path -LiteralPath $configPath)) {
    try {
        $existing = Get-Content -LiteralPath $configPath -Raw -Encoding UTF8 | ConvertFrom-Json
    }
    catch {
        throw "backup.json invalido ($configPath): $($_.Exception.Message)"
    }
    foreach ($prop in $existing.PSObject.Properties) {
        if ($cfg.Contains($prop.Name)) { $cfg[$prop.Name] = $prop.Value }
    }
}

$hasUpdate = $false
if ($PSBoundParameters.ContainsKey("Dir")) { $cfg["dir"] = $Dir; $hasUpdate = $true }
if ($PSBoundParameters.ContainsKey("Time")) { $cfg["time"] = $Time; $hasUpdate = $true }
if ($PSBoundParameters.ContainsKey("RetentionDays")) { $cfg["retentionDays"] = $RetentionDays; $hasUpdate = $true }
if ($PSBoundParameters.ContainsKey("MinFreeMb")) { $cfg["minFreeMb"] = $MinFreeMb; $hasUpdate = $true }
if ($PSBoundParameters.ContainsKey("ExternalDir")) { $cfg["externalDir"] = $ExternalDir; $hasUpdate = $true }
if ($ClearExternalDir) { $cfg["externalDir"] = $null; $hasUpdate = $true }
if ($DisableAlerts) { $cfg["alertOnFailure"] = $false; $hasUpdate = $true }
if ($EnableAlerts) { $cfg["alertOnFailure"] = $true; $hasUpdate = $true }
if ($Disable) { $cfg["enabled"] = $false; $hasUpdate = $true }
if ($Enable) { $cfg["enabled"] = $true; $hasUpdate = $true }
if ($Reset) { $hasUpdate = $true }

if ($cfg["dir"] -and -not [System.IO.Path]::IsPathRooted([string]$cfg["dir"])) {
    throw "dir debe ser una ruta absoluta."
}
if ($cfg["externalDir"] -and -not [System.IO.Path]::IsPathRooted([string]$cfg["externalDir"])) {
    throw "externalDir debe ser una ruta absoluta."
}
if (-not ([string]$cfg["time"] -match '^([01]\d|2[0-3]):[0-5]\d$')) {
    throw "time debe tener formato HH:mm (00:00 a 23:59)."
}
if ([int]$cfg["retentionDays"] -lt 1) { throw "retentionDays debe ser un entero >= 1." }
if ([double]$cfg["minFreeMb"] -lt 0) { throw "minFreeMb debe ser >= 0." }

if ($cfg["dir"]) { $cfg["dir"] = [System.IO.Path]::GetFullPath([string]$cfg["dir"]) }
if ($cfg["externalDir"]) { $cfg["externalDir"] = [System.IO.Path]::GetFullPath([string]$cfg["externalDir"]) }

if ($hasUpdate) {
    $configDirForWrite = Split-Path -Parent $configPath
    if (-not (Test-Path -LiteralPath $configDirForWrite)) {
        New-Item -ItemType Directory -Path $configDirForWrite -Force | Out-Null
    }
    if ($PSCmdlet.ShouldProcess($configPath, "guardar configuracion de respaldo")) {
        $json = ([pscustomobject]$cfg | ConvertTo-Json -Depth 5) + "`n"
        $temp = "$configPath.$PID.tmp"
        [System.IO.File]::WriteAllText($temp, $json, (New-Object System.Text.UTF8Encoding($false)))
        Move-Item -LiteralPath $temp -Destination $configPath -Force
        Write-Host "Configuracion guardada en $configPath"
    }
}

Write-Host "[backup-config] Archivo: $configPath"
Write-Host (([pscustomobject]$cfg | ConvertTo-Json -Depth 5))
if (Test-Path -LiteralPath $statePath) {
    Write-Host "[backup-config] Ultimo estado:"
    try {
        $state = Get-Content -LiteralPath $statePath -Raw -Encoding UTF8 | ConvertFrom-Json
        Write-Host ("  resultado={0}  ultimoExito={1}  ultimoFallo={2}" -f $state.lastResult, $state.lastSuccessAt, $state.lastFailureAt)
        if ($state.lastError) { Write-Host ("  ultimoError={0}" -f $state.lastError) }
    }
    catch {
        Write-Host "  (no se pudo leer backup-state.json)"
    }
}
