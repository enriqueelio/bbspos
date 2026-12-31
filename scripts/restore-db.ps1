[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$Backup,
    [switch]$Start,
    [switch]$Force,
    [switch]$AllowMissingBase
)

$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$script:LogPath = Join-Path ($(if ($env:BBSPOS_LOG_DIR) { $env:BBSPOS_LOG_DIR } else { "C:\bbspos-data\logs" })) "restore.log"
$script:StatePath = $null
$script:State = $null
$script:ServicesStopped = $false
$script:BaseMoved = $false

function Write-RestoreLog {
    param([string]$Level, [string]$Message)
    $line = "[{0}] [{1}] {2}" -f ([DateTime]::UtcNow.ToString("o")), $Level, $Message
    try {
        $dir = Split-Path -Parent $script:LogPath
        if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
        Add-Content -LiteralPath $script:LogPath -Value $line -Encoding UTF8
    } catch { }
    if ($Level -eq "ERROR" -or $Level -eq "WARN") {
        Write-Host ("[restore] {0}: {1}" -f $Level, $Message)
    } else {
        Write-Host ("[restore] {0}" -f $Message)
    }
}

function Read-DotEnvValue([string]$Name) {
    $fromProcess = [Environment]::GetEnvironmentVariable($Name, "Process")
    if ($fromProcess) { return $fromProcess }
    $dataDirDefault = if ($env:BBSPOS_DATA_DIR) { $env:BBSPOS_DATA_DIR } else { "C:\bbspos-data" }
    $configDirDefault = if ($env:BBSPOS_CONFIG_DIR) { $env:BBSPOS_CONFIG_DIR } else { Join-Path $dataDirDefault "config" }
    $candidates = @()
    if ($env:BBSPOS_ENV_FILE) { $candidates += $env:BBSPOS_ENV_FILE }
    $candidates += (Join-Path $configDirDefault "bbspos.env")
    $candidates += (Join-Path $root ".env")
    $candidates += (Join-Path $root "apps\admin\.env")
    $candidates += (Join-Path $root "packages\db\prisma\.env")
    foreach ($file in $candidates) {
        if (-not $file -or -not (Test-Path -LiteralPath $file)) { continue }
        $lines = Get-Content -LiteralPath $file -ErrorAction SilentlyContinue
        foreach ($line in $lines) {
            if ($line -match ("^\s*(?:export\s+)?" + [regex]::Escape($Name) + "\s*=\s*(.*)$")) {
                $value = $Matches[1].Trim()
                if ($value.Length -ge 2 -and
                    (($value.StartsWith('"') -and $value.EndsWith('"')) -or ($value.StartsWith("'") -and $value.EndsWith("'")))) {
                    $value = $value.Substring(1, $value.Length - 2)
                }
                return $value
            }
        }
    }
    return $null
}

function Get-TargetDbPath {
    $url = Read-DotEnvValue "DATABASE_URL"
    if (-not $url) { $url = "file:C:/bbspos-data/bbspos.db" }
    if (-not $url.StartsWith("file:")) { throw "DATABASE_URL no es SQLite: $url" }
    $raw = $url.Substring(5)
    if ($raw.StartsWith("//")) { $raw = $raw.Substring(2) }
    if ($raw -match '^/[A-Za-z]:') { $raw = $raw.Substring(1) }
    $raw = $raw.Replace("/", "\")
    if (-not [System.IO.Path]::IsPathRooted($raw)) {
        $raw = Join-Path (Join-Path $root "packages\db\prisma") $raw
    }
    return [System.IO.Path]::GetFullPath($raw)
}

function Save-RestoreState {
    if (-not $script:StatePath -or -not $script:State) { return }
    $script:State.updatedAt = [DateTime]::UtcNow.ToString("o")
    $dir = Split-Path -Parent $script:StatePath
    if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    $json = ([pscustomobject]$script:State | ConvertTo-Json -Depth 10) + "`n"
    $temp = "$($script:StatePath).$PID.tmp"
    [System.IO.File]::WriteAllText($temp, $json, (New-Object System.Text.UTF8Encoding($false)))
    Move-Item -LiteralPath $temp -Destination $script:StatePath -Force
}

function Add-RestoreStep([string]$Text) {
    if ($script:State) {
        $script:State.steps = @($script:State.steps) + $Text
        Save-RestoreState
    }
    Write-RestoreLog "INFO" $Text
}

function Test-BackupFile([string]$File) {
    if (-not (Test-Path -LiteralPath $File -PathType Leaf)) { throw "No existe el backup: $File" }
    $info = Get-Item -LiteralPath $File
    if ($info.Length -le 0) { throw "El backup esta vacio: $File" }
    $fs = [System.IO.File]::Open($File, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
    try {
        $buf = New-Object byte[] 16
        $read = $fs.Read($buf, 0, 16)
    }
    finally { $fs.Close() }
    if ($read -lt 16 -or [System.Text.Encoding]::ASCII.GetString($buf, 0, 16) -ne "SQLite format 3`0") {
        throw "El archivo no tiene cabecera SQLite valida: $File"
    }
}

function Invoke-VerifyDb([string]$File, [string]$Node) {
    $verifyScript = Join-Path $root "packages\db\scripts\verify-db.mjs"
    $output = & $Node $verifyScript $File 2>&1
    $code = $LASTEXITCODE
    $text = ($output | Out-String).Trim()
    if ($code -ne 0) {
        throw "La verificacion SQLite/Prisma fallo para $File`: $text"
    }
    return $text
}

function Get-ListeningPorts {
    $ports = @()
    $cfgPath = Join-Path $root "server.config.json"
    if (Test-Path -LiteralPath $cfgPath) {
        try {
            $cfg = Get-Content -LiteralPath $cfgPath -Raw | ConvertFrom-Json
            foreach ($group in @($cfg.http, $cfg.https)) {
                if ($group) {
                    foreach ($p in $group.PSObject.Properties) { $ports += [int]$p.Value }
                }
            }
        } catch { }
    }
    $ports += @(3000, 3001, 3002, 3003, 8443, 8444, 8445, 8446)
    return @($ports | Sort-Object -Unique)
}

function Wait-ServicesStopped([string]$DbPath, [string]$WorkerStateDir, [int]$TimeoutSec = 25) {
    $watchedPorts = Get-ListeningPorts
    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    while ($true) {
        $busy = @()
        foreach ($ep in [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()) {
            if ($watchedPorts -contains $ep.Port) { $busy += ("puerto:" + $ep.Port) }
        }
        if (Test-Path -LiteralPath $WorkerStateDir) {
            foreach ($lockFile in Get-ChildItem -LiteralPath $WorkerStateDir -Filter "*.lock" -File -ErrorAction SilentlyContinue) {
                try {
                    $lock = Get-Content -LiteralPath $lockFile.FullName -Raw | ConvertFrom-Json
                    $procId = [int]$lock.pid
                    if ($procId -gt 0 -and (Get-Process -Id $procId -ErrorAction SilentlyContinue)) {
                        $busy += ("worker:" + $lockFile.BaseName)
                    }
                } catch { }
            }
        }
        $dbFiles = @($DbPath, "$DbPath-wal", "$DbPath-shm", "$DbPath-journal")
        foreach ($f in $dbFiles) {
            if (-not (Test-Path -LiteralPath $f)) { continue }
            try {
                $stream = [System.IO.File]::Open($f, [System.IO.FileMode]::Open, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)
                $stream.Close()
            }
            catch {
                $busy += ("archivo:" + [System.IO.Path]::GetFileName($f))
            }
        }
        if ($busy.Count -eq 0) { return }
        if ((Get-Date) -ge $deadline) {
            throw ("Servicios o archivos aun activos tras la parada: " + (($busy | Sort-Object -Unique) -join ", "))
        }
        Start-Sleep -Milliseconds 500
    }
}

function Move-PreviousToQuarantine([string]$DbPath, [string]$PreviousDir) {
    if (-not (Test-Path -LiteralPath $PreviousDir)) { New-Item -ItemType Directory -Path $PreviousDir -Force | Out-Null }
    foreach ($suffix in @("", "-wal", "-shm", "-journal")) {
        $src = "$DbPath$suffix"
        if (-not (Test-Path -LiteralPath $src)) { continue }
        $dest = Join-Path $PreviousDir ([System.IO.Path]::GetFileName($src))
        Move-Item -LiteralPath $src -Destination $dest -Force
        $script:BaseMoved = $true
        if ($script:State) { $script:State.quarantinedFiles = @($script:State.quarantinedFiles) + [System.IO.Path]::GetFileName($src) }
    }
}

function Invoke-RollbackRestore([string]$DbPath, [string]$PreviousDir, [string]$FailedDir, [bool]$HadBase) {
    if (-not (Test-Path -LiteralPath $FailedDir)) { New-Item -ItemType Directory -Path $FailedDir -Force | Out-Null }
    foreach ($suffix in @("", "-wal", "-shm", "-journal")) {
        $current = "$DbPath$suffix"
        if (Test-Path -LiteralPath $current) {
            Move-Item -LiteralPath $current -Destination (Join-Path $FailedDir ([System.IO.Path]::GetFileName($current))) -Force
        }
    }
    if (Test-Path -LiteralPath $PreviousDir) {
        foreach ($file in Get-ChildItem -LiteralPath $PreviousDir -File -ErrorAction SilentlyContinue) {
            Move-Item -LiteralPath $file.FullName -Destination (Join-Path (Split-Path -Parent $DbPath) $file.Name) -Force
        }
    }
    if ($HadBase) {
        if (-not (Test-Path -LiteralPath $DbPath)) { throw "Rollback incompleto: no se restauro $DbPath" }
        return (Get-Item -LiteralPath $DbPath).Length -gt 0
    }
    return $true
}

$node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $node) { throw "No se encontro node.exe en el PATH." }

$dbPath = Get-TargetDbPath
$targetDir = Split-Path -Parent $dbPath
$dataDir = $targetDir
$logDir = if ($env:BBSPOS_LOG_DIR) { [System.IO.Path]::GetFullPath($env:BBSPOS_LOG_DIR) } else { Join-Path $dataDir "logs" }
$script:LogPath = Join-Path $logDir "restore.log"
$script:StatePath = Join-Path $dataDir "state\restore-state.json"
$workerStateDir = if ($env:BBSPOS_WORKER_STATE_DIR) { $env:BBSPOS_WORKER_STATE_DIR } else { Join-Path $dataDir "run\workers" }
$requestPath = Join-Path $dataDir "restore-request.json"

if (-not (Test-Path -LiteralPath $Backup)) {
    Write-RestoreLog "ERROR" "No existe el backup: $Backup"
    throw "No existe el backup: $Backup"
}
$backupFile = (Resolve-Path -LiteralPath $Backup).Path
if ($backupFile.ToLowerInvariant() -eq $dbPath.ToLowerInvariant()) {
    throw "El backup y la base destino son el mismo archivo: $backupFile"
}

Write-RestoreLog "INFO" "Validando backup $backupFile ..."
Test-BackupFile $backupFile
$verifyOut = Invoke-VerifyDb $backupFile $node
Write-RestoreLog "INFO" "Backup verificado correctamente."

if (-not $Force) {
    if (-not [Environment]::UserInteractive) {
        throw "Restauracion no interactiva: vuelve a ejecutar con -Force para confirmar explicitamente."
    }
    $answer = Read-Host "Se reemplazara $dbPath con $backupFile. Escribe RESTAURAR para continuar"
    if ($answer -cne "RESTAURAR") {
        Write-RestoreLog "WARN" "Restauracion cancelada por el usuario."
        throw "Restauracion cancelada por el usuario."
    }
}

$hadBase = Test-Path -LiteralPath $dbPath
if (-not $hadBase -and -not $AllowMissingBase) {
    throw "No existe la base destino $dbPath. En una PC nueva usa -AllowMissingBase para importar la base inicial."
}

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$quarantineDir = Join-Path $dataDir "cuarentena\restore-$stamp"
$previousDir = Join-Path $quarantineDir "previous"
$failedDir = Join-Path $quarantineDir "failed"
$tempRestore = Join-Path $targetDir ("bbspos.restore-" + $stamp + ".tmp")
$swapped = $false
$restoreCommitted = $false

if (-not $hadBase -and -not (Test-Path -LiteralPath $targetDir)) {
    New-Item -ItemType Directory -Path $targetDir -Force | Out-Null
}

$script:State = [ordered]@{
    version            = 1
    status             = "preparing"
    startedAt          = [DateTime]::UtcNow.ToString("o")
    updatedAt          = [DateTime]::UtcNow.ToString("o")
    backup             = $backupFile
    backupSha256       = (Get-FileHash -LiteralPath $backupFile -Algorithm SHA256).Hash
    target             = $dbPath
    hadBase            = $hadBase
    servicesStopped    = $false
    swapped            = $false
    quarantineDir      = $quarantineDir
    previousDir        = $previousDir
    failedDir          = $failedDir
    quarantinedFiles   = @()
    rollbackPerformed  = $false
    rollbackOk         = $false
    startRequested     = [bool]$Start
    startOk            = $null
    error              = $null
    steps              = @()
}
Save-RestoreState
Write-RestoreLog "INFO" "Inicio de restauracion. Backup: $backupFile; destino: $dbPath; cuarentena: $quarantineDir"

try {
    Copy-Item -LiteralPath $backupFile -Destination $tempRestore -Force
    $srcHash = (Get-FileHash -LiteralPath $backupFile -Algorithm SHA256).Hash
    $tmpHash = (Get-FileHash -LiteralPath $tempRestore -Algorithm SHA256).Hash
    if ($srcHash -ne $tmpHash) { throw "La copia temporal no coincide con el backup (SHA256)." }
    $null = Invoke-VerifyDb $tempRestore $node
    Add-RestoreStep "Copia temporal verificada: $tempRestore"

    $script:State.status = "in-progress"
    Save-RestoreState

    Add-RestoreStep "Activando modo mantenimiento y deteniendo workers, proxy y apps..."
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot "stop-servers.ps1") -Quiet
    if ($LASTEXITCODE -ne 0) { throw "stop-servers.ps1 fallo con codigo $LASTEXITCODE." }
    $script:ServicesStopped = $true
    $script:State.servicesStopped = $true
    Save-RestoreState
    Add-RestoreStep "Servicios detenidos; verificando que no queden procesos ni archivos bloqueados..."
    Wait-ServicesStopped -DbPath $dbPath -WorkerStateDir $workerStateDir
    Add-RestoreStep "Archivos SQLite libres y procesos detenidos."

    Move-PreviousToQuarantine -DbPath $dbPath -PreviousDir $previousDir
    if ($script:State.quarantinedFiles.Count -gt 0) {
        Add-RestoreStep ("Archivos previos preservados en cuarentena: " + ($script:State.quarantinedFiles -join ", "))
    } else {
        Add-RestoreStep "No habia base ni archivos sidecar previos que preservar."
    }

    Move-Item -LiteralPath $tempRestore -Destination $dbPath -Force
    $swapped = $true
    $script:State.swapped = $true
    Save-RestoreState
    Add-RestoreStep "Backup colocado en la base destino."

    $verifyAfter = Invoke-VerifyDb $dbPath $node
    Add-RestoreStep "Base restaurada verificada (integridad SQLite y apertura Prisma correctas)."
    $script:State.restoredSha256 = (Get-FileHash -LiteralPath $dbPath -Algorithm SHA256).Hash

    if (Test-Path -LiteralPath $requestPath) {
        Remove-Item -LiteralPath $requestPath -Force -ErrorAction SilentlyContinue
        Add-RestoreStep "Solicitud pendiente restore-request.json consumida."
    }

    $script:State.status = "completed"
    $script:State.finishedAt = [DateTime]::UtcNow.ToString("o")
    $restoreCommitted = $true
    Save-RestoreState

    if ($Start) {
        Add-RestoreStep "Iniciando servicios con health checks mediante prod-start.ps1..."
        & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot "prod-start.ps1")
        $startCode = $LASTEXITCODE
        if ($startCode -eq 0) {
            $script:State.startOk = $true
            Save-RestoreState
            Add-RestoreStep "Servicios iniciados y saludables."
        }
        else {
            $script:State.startOk = $false
            $script:State.startError = "prod-start.ps1 salio con codigo $startCode"
            Save-RestoreState
            Write-RestoreLog "ERROR" "La base quedo restaurada pero el arranque fallo. Revisa $logDir\watchdog.log y $logDir\apps."
            exit 1
        }
    }
    else {
        Write-RestoreLog "INFO" "Restauracion completada. Los servicios quedan detenidos en modo mantenimiento."
        Write-RestoreLog "INFO" "Para arrancar: powershell -NoProfile -ExecutionPolicy Bypass -File `"$root\scripts\prod-start.ps1`""
    }
}
catch {
    $err = $_.Exception.Message
    Write-RestoreLog "ERROR" $err
    if ($script:State) {
        $script:State.error = $err
        $script:State.finishedAt = [DateTime]::UtcNow.ToString("o")
    }
    if (Test-Path -LiteralPath $tempRestore) {
        Remove-Item -LiteralPath $tempRestore -Force -ErrorAction SilentlyContinue
    }
    $rollbackNeeded = (-not $restoreCommitted) -and ($swapped -or $script:BaseMoved)
    if ($restoreCommitted) {
        $script:State.error = $err
        $script:State.startOk = $false
        $script:State.startError = $err
        Save-RestoreState
        Write-RestoreLog "ERROR" "La base quedo restaurada y verificada, pero fallo el arranque posterior: $err"
    }
    elseif ($rollbackNeeded) {
        Write-RestoreLog "WARN" "Intentando rollback con los archivos en cuarentena..."
        try {
            $null = Invoke-RollbackRestore -DbPath $dbPath -PreviousDir $previousDir -FailedDir $failedDir -HadBase $hadBase
            $script:State.rollbackPerformed = $true
            $script:State.rollbackOk = $true
            $script:State.status = "failed-rolled-back"
            Save-RestoreState
            Write-RestoreLog "WARN" "Rollback completado; la base anterior quedo restaurada. Servicios detenidos en mantenimiento."
        }
        catch {
            $rbErr = $_.Exception.Message
            $script:State.rollbackPerformed = $true
            $script:State.rollbackOk = $false
            $script:State.status = "failed-manual"
            $script:State.rollbackError = $rbErr
            Save-RestoreState
            Write-RestoreLog "ERROR" "Rollback fallo: $rbErr"
            Write-RestoreLog "ERROR" "Recuperacion manual: archivos previos en $previousDir; base fallida en $failedDir; base destino: $dbPath"
        }
    }
    else {
        $script:State.status = "failed"
        Save-RestoreState
        if ($script:ServicesStopped) {
            Write-RestoreLog "ERROR" "La base destino no fue reemplazada; servicios detenidos en mantenimiento. Corrige el error y ejecuta scripts\prod-start.ps1."
        }
        else {
            Write-RestoreLog "ERROR" "Fallo antes de detener servicios; no se modifico la base activa ni el estado de los servicios."
        }
    }
    exit 1
}
