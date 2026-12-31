[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$HostName,

    [Parameter(Mandatory = $true)]
    [string]$CatalogBundle,

    [string]$DataDir = "C:\bbspos-data",
    [string]$ServiceAccount = "bbspos",
    [switch]$CreateAccount,
    [SecureString]$AccountPassword,

    [string]$BackupTime = "02:00",
    [int]$RetentionDays = 14,
    [double]$MinFreeMb = 500,
    [string]$ExternalBackupDir,

    [string]$TelegramBotToken,
    [string]$TelegramChatId,

    [string[]]$TlsDnsName = @("bubba.local", "localhost"),
    [string[]]$LanIpAddress = @(),
    [switch]$InstallLocalCA,

    [switch]$SkipPrerequisiteInstall,
    [switch]$SkipWindowsTuning,
    [switch]$SkipFirewall,
    [switch]$SkipRestoreDrill,
    [switch]$SkipStart,
    [switch]$AllowDirtyRepo,
    [switch]$PlanOnly
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$Root = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path -LiteralPath (Join-Path $Root "package.json"))) {
    throw "No se encontro la raiz del repo BBSPOS desde $PSScriptRoot"
}
if (-not (Test-Path -LiteralPath (Join-Path $Root "scripts\watchdog.mjs"))) {
    throw "Repositorio incompleto: falta scripts\watchdog.mjs"
}

if (-not [System.IO.Path]::IsPathRooted($DataDir)) { throw "DataDir debe ser una ruta absoluta." }
$DataDir = [System.IO.Path]::GetFullPath($DataDir).TrimEnd("\")
$defaultDataDir = [System.IO.Path]::GetFullPath("C:\bbspos-data").TrimEnd("\")
if ($DataDir.ToLowerInvariant() -ne $defaultDataDir.ToLowerInvariant()) {
    throw "El instalador automatico solo admite DataDir $defaultDataDir para que las tareas S4U encuentren la configuracion. Para otra ruta usa el procedimiento manual."
}
$BackupDir = Join-Path $DataDir "backups"
$DbPath = Join-Path $DataDir "bbspos.db"
$DbUrlPath = $DbPath.Replace("\", "/")
$DatabaseUrl = "file:$DbUrlPath"

if (-not [System.IO.Path]::IsPathRooted($CatalogBundle)) { throw "CatalogBundle debe ser una ruta absoluta." }
$CatalogBundle = [System.IO.Path]::GetFullPath($CatalogBundle)
if (-not (Test-Path -LiteralPath $CatalogBundle -PathType Container)) {
    throw "No existe la carpeta del bundle: $CatalogBundle"
}
foreach ($required in @("manifest.json", "catalog.json")) {
    if (-not (Test-Path -LiteralPath (Join-Path $CatalogBundle $required) -PathType Leaf)) {
        throw "Bundle invalido: falta $required en $CatalogBundle"
    }
}
if (-not (Test-Path -LiteralPath (Join-Path $CatalogBundle "media") -PathType Container)) {
    throw "Bundle invalido: falta la carpeta media en $CatalogBundle"
}

$HostName = $HostName.Trim()
if (-not $HostName -or $HostName -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]*$') {
    throw "HostName invalido: '$HostName'. Usa una IP o un nombre de host sin esquema ni ruta."
}
if ($BackupTime -notmatch '^([01]\d|2[0-3]):[0-5]\d$') { throw "BackupTime debe tener formato HH:mm." }
if ($RetentionDays -lt 1) { throw "RetentionDays debe ser >= 1." }
if ($MinFreeMb -lt 0) { throw "MinFreeMb debe ser >= 0." }
if (-not $ServiceAccount -or $ServiceAccount -notmatch '^[A-Za-z0-9._-]+$') {
    throw "ServiceAccount invalido: '$ServiceAccount'."
}
if ($ExternalBackupDir) {
    if (-not [System.IO.Path]::IsPathRooted($ExternalBackupDir)) {
        throw "ExternalBackupDir debe ser una ruta absoluta."
    }
    $ExternalBackupDir = [System.IO.Path]::GetFullPath($ExternalBackupDir)
    if ($ExternalBackupDir.TrimEnd("\").ToLowerInvariant() -eq $BackupDir.TrimEnd("\").ToLowerInvariant()) {
        throw "ExternalBackupDir no puede ser igual a la carpeta local de respaldos."
    }
}

$env:BBSPOS_DATA_DIR = $DataDir
$env:BBSPOS_CONFIG_DIR = Join-Path $DataDir "config"
$env:BBSPOS_LOG_DIR = Join-Path $DataDir "logs"
$env:BBSPOS_BACKUP_DIR = $BackupDir
$env:BBSPOS_TLS_DIR = Join-Path $DataDir "config\tls"
$env:DATABASE_URL = $DatabaseUrl

$script:LogFile = $null
$script:TranscriptStarted = $false
$script:NodeExe = $null
$script:CorepackExe = $null
$script:GitExe = $null

function Write-Log {
    param(
        [string]$Message,
        [ValidateSet("INFO", "WARN", "ERROR")]
        [string]$Level = "INFO"
    )
    $line = "[{0}] [{1}] {2}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $Level, $Message
    if ($Level -eq "ERROR") {
        Write-Host $line -ForegroundColor Red
    }
    elseif ($Level -eq "WARN") {
        Write-Host $line -ForegroundColor Yellow
    }
    else {
        Write-Host $line
    }
    if ($script:LogFile) {
        try { Add-Content -LiteralPath $script:LogFile -Value $line -Encoding UTF8 } catch { }
    }
}

function Test-IsAdmin {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($identity)
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Update-ProcessPath {
    $machine = [Environment]::GetEnvironmentVariable("Path", "Machine")
    $user = [Environment]::GetEnvironmentVariable("Path", "User")
    $parts = @()
    if ($machine) { $parts += $machine }
    if ($user) { $parts += $user }
    $env:Path = ($parts -join ";")
}

function Get-CommandPath {
    param([string]$Name)
    $cmd = Get-Command $Name -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cmd) { return $cmd.Source }
    return $null
}

function Invoke-Native {
    param(
        [Parameter(Mandatory = $true)][string]$FilePath,
        [string[]]$Arguments = @(),
        [Parameter(Mandatory = $true)][string]$Description,
        [string]$WorkingDirectory = $Root,
        [switch]$AllowFailure
    )
    Write-Log "Ejecutando: $Description"
    $oldEap = $ErrorActionPreference
    $code = 1
    Push-Location -LiteralPath $WorkingDirectory
    try {
        $ErrorActionPreference = "Continue"
        & $FilePath @Arguments
        $code = $LASTEXITCODE
    }
    finally {
        $ErrorActionPreference = $oldEap
        Pop-Location
    }
    if ($code -ne 0 -and -not $AllowFailure) {
        throw "$Description fallo con codigo $code."
    }
    return $code
}

function Invoke-Captured {
    param(
        [Parameter(Mandatory = $true)][string]$FilePath,
        [string[]]$Arguments = @(),
        [string]$WorkingDirectory = $Root
    )
    $oldEap = $ErrorActionPreference
    $code = 1
    $text = ""
    Push-Location -LiteralPath $WorkingDirectory
    try {
        $ErrorActionPreference = "Continue"
        $raw = & $FilePath @Arguments 2>&1
        $code = $LASTEXITCODE
        $text = (@($raw) | ForEach-Object { "$_" }) -join "`n"
    }
    finally {
        $ErrorActionPreference = $oldEap
        Pop-Location
    }
    return [pscustomobject]@{ ExitCode = $code; Output = $text }
}

function ConvertFrom-LastJson {
    param([string]$Text)
    $start = $Text.IndexOf("{")
    $end = $Text.LastIndexOf("}")
    if ($start -lt 0 -or $end -le $start) {
        throw "La salida no contiene JSON valido."
    }
    return ($Text.Substring($start, $end - $start + 1) | ConvertFrom-Json)
}

function Invoke-NodeJson {
    param(
        [string[]]$ScriptArguments,
        [string]$Description
    )
    $res = Invoke-Captured -FilePath $script:NodeExe -Arguments $ScriptArguments -WorkingDirectory $Root
    if ($res.ExitCode -ne 0) {
        throw "$Description fallo con codigo $($res.ExitCode): $($res.Output)"
    }
    try { return (ConvertFrom-LastJson $res.Output) }
    catch { throw "$Description devolvio salida no JSON: $($res.Output)" }
}

function Invoke-VerifyDb {
    param([string]$Path)
    $verifyScript = Join-Path $Root "packages\db\scripts\verify-db.mjs"
    $result = Invoke-NodeJson -ScriptArguments @($verifyScript, $Path) -Description "Verificando base $Path"
    if (-not $result.ok) {
        throw "verify-db reporto integridad invalida para $Path ($($result.integrity))."
    }
    return $result
}

function Assert-NoOperationalData {
    param($VerifyResult, [string]$Context)
    $operational = [int]$VerifyResult.users + [int]$VerifyResult.customers + [int]$VerifyResult.accounts + [int]$VerifyResult.orders + [int]$VerifyResult.ledger
    if ($operational -gt 0) {
        throw "$Context contiene datos operativos (users=$($VerifyResult.users), customers=$($VerifyResult.customers), accounts=$($VerifyResult.accounts), orders=$($VerifyResult.orders), ledger=$($VerifyResult.ledger)). Este instalador es solo para PC nueva; usa restauracion para datos existentes."
    }
}

function Get-ServerConfigInfo {
    $cfgPath = Join-Path $Root "server.config.json"
    $http = [ordered]@{ store = 3000; admin = 3001; cajero = 3002; mesero = 3003 }
    $https = [ordered]@{ store = 8443; admin = 8444; cajero = 8445; mesero = 8446 }
    if (Test-Path -LiteralPath $cfgPath) {
        try {
            $raw = Get-Content -LiteralPath $cfgPath -Raw -Encoding UTF8 | ConvertFrom-Json
            foreach ($name in @("store", "admin", "cajero", "mesero")) {
                if ($raw.http -and $null -ne $raw.http.$name) { $http[$name] = [int]$raw.http.$name }
                if ($raw.https -and $null -ne $raw.https.$name) { $https[$name] = [int]$raw.https.$name }
            }
        }
        catch {
            Write-Log "No se pudo leer server.config.json; se usan puertos por defecto: $($_.Exception.Message)" "WARN"
        }
    }
    return [pscustomobject]@{ Http = $http; Https = $https }
}

function Get-BusyPorts {
    param($ServerInfo)
    $ports = @(3000, 3001, 3002, 3003, 8443, 8444, 8445, 8446)
    $ports += @($ServerInfo.Http.Values)
    $ports += @($ServerInfo.Https.Values)
    $ports = @($ports | ForEach-Object { [int]$_ } | Sort-Object -Unique)
    $listeners = Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
        Where-Object { $ports -contains [int]$_.LocalPort }
    return @($listeners)
}

function Format-BusyPorts {
    param($Listeners)
    return (@($Listeners | ForEach-Object { "$($_.LocalAddress):$($_.LocalPort) PID $($_.OwningProcess)" }) -join "; ")
}

function Read-DotEnvValue {
    param([string]$Path, [string]$Name)
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $null }
    foreach ($line in [System.IO.File]::ReadAllLines($Path)) {
        if ($line -match ('^\s*' + [regex]::Escape($Name) + '\s*=\s*(.*)$')) {
            $value = $Matches[1].Trim()
            if ($value.Length -ge 2 -and (
                ($value.StartsWith('"') -and $value.EndsWith('"')) -or
                ($value.StartsWith("'") -and $value.EndsWith("'")))) {
                $value = $value.Substring(1, $value.Length - 2)
            }
            return $value
        }
    }
    return $null
}

function Set-DotEnvValues {
    param([string]$Path, [System.Collections.Specialized.OrderedDictionary]$Values)
    $template = "$Path.example"
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        if (Test-Path -LiteralPath $template -PathType Leaf) {
            $text = [System.IO.File]::ReadAllText($template, [System.Text.Encoding]::UTF8)
        }
        else {
            $text = ""
        }
    }
    else {
        $text = [System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::UTF8)
    }
    $text = $text.TrimStart([char]0xFEFF)
    $lines = New-Object System.Collections.Generic.List[string]
    if ($text) {
        foreach ($line in ($text -split "`r?`n")) { $lines.Add($line) }
    }
    foreach ($key in $Values.Keys) {
        $value = [string]$Values[$key]
        if ($null -eq $value) { continue }
        if ($value -match '[\r\n"]') { throw "Valor invalido para $key en $Path" }
        $newLine = $key + '="' + $value + '"'
        $found = $false
        for ($i = 0; $i -lt $lines.Count; $i++) {
            if ($lines[$i] -match ('^\s*' + [regex]::Escape($key) + '\s*=')) {
                $lines[$i] = $newLine
                $found = $true
                break
            }
        }
        if (-not $found) { $lines.Add($newLine) }
    }
    $out = (($lines -join "`n").TrimEnd() + "`n")
    [System.IO.File]::WriteAllText($Path, $out, (New-Object System.Text.UTF8Encoding($false)))
}

function New-RandomSecret {
    $bytes = New-Object byte[] 32
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    return [Convert]::ToBase64String($bytes)
}

function Test-ValidSecret {
    param([string]$Value)
    if (-not $Value) { return $false }
    if ($Value -eq "change-me-en-produccion" -or $Value -eq "change-me") { return $false }
    return $true
}

function Write-ServerConfig {
    param([string]$NewHost, $ServerInfo)
    $cfg = [ordered]@{
        host  = $NewHost
        https = [ordered]@{
            store  = [int]$ServerInfo.Https.store
            admin  = [int]$ServerInfo.Https.admin
            cajero = [int]$ServerInfo.Https.cajero
            mesero = [int]$ServerInfo.Https.mesero
        }
        http  = [ordered]@{
            store  = [int]$ServerInfo.Http.store
            admin  = [int]$ServerInfo.Http.admin
            cajero = [int]$ServerInfo.Http.cajero
            mesero = [int]$ServerInfo.Http.mesero
        }
    }
    $json = ($cfg | ConvertTo-Json -Depth 5) + "`n"
    [System.IO.File]::WriteAllText((Join-Path $Root "server.config.json"), $json, (New-Object System.Text.UTF8Encoding($false)))
}

function New-BbsposEnvFiles {
    param([string]$NewHost, $ServerInfo)
    $adminEnv = Join-Path $Root "apps\admin\.env"
    $secret = Read-DotEnvValue $adminEnv "NEXTAUTH_SECRET"
    if (-not (Test-ValidSecret $secret)) {
        foreach ($app in @("admin", "cajero", "mesero")) {
            $candidate = Read-DotEnvValue (Join-Path $Root "apps\$app\.env") "NEXTAUTH_SECRET"
            if (Test-ValidSecret $candidate) { $secret = $candidate; break }
        }
    }
    if (-not (Test-ValidSecret $secret)) { $secret = New-RandomSecret }

    $token = $TelegramBotToken
    if (-not $token) {
        foreach ($app in @("admin", "cajero", "mesero")) {
            $candidate = Read-DotEnvValue (Join-Path $Root "apps\$app\.env") "TELEGRAM_BOT_TOKEN"
            if ($candidate) { $token = $candidate; break }
        }
    }
    if (-not $token) { $token = "" }

    $chatId = $TelegramChatId
    if (-not $chatId) {
        foreach ($app in @("admin", "cajero", "mesero")) {
            $candidate = Read-DotEnvValue (Join-Path $Root "apps\$app\.env") "TELEGRAM_CHAT_ID"
            if ($candidate) { $chatId = $candidate; break }
        }
    }
    if (-not $chatId) { $chatId = "" }

    $baseValues = [ordered]@{ DATABASE_URL = $DatabaseUrl }
    Set-DotEnvValues -Path (Join-Path $Root "apps\store\.env") -Values $baseValues
    Set-DotEnvValues -Path (Join-Path $Root "apps\admin\.env") -Values ([ordered]@{
        DATABASE_URL        = $DatabaseUrl
        NEXTAUTH_URL        = "https://$NewHost`:$($ServerInfo.Https.admin)"
        NEXTAUTH_SECRET     = $secret
        TELEGRAM_BOT_TOKEN  = $token
        TELEGRAM_CHAT_ID    = $chatId
    })
    Set-DotEnvValues -Path (Join-Path $Root "apps\cajero\.env") -Values ([ordered]@{
        DATABASE_URL        = $DatabaseUrl
        NEXTAUTH_URL        = "https://$NewHost`:$($ServerInfo.Https.cajero)"
        NEXTAUTH_SECRET     = $secret
        TELEGRAM_BOT_TOKEN  = $token
        TELEGRAM_CHAT_ID    = $chatId
    })
    Set-DotEnvValues -Path (Join-Path $Root "apps\mesero\.env") -Values ([ordered]@{
        DATABASE_URL        = $DatabaseUrl
        NEXTAUTH_URL        = "https://$NewHost`:$($ServerInfo.Https.mesero)"
        NEXTAUTH_SECRET     = $secret
        TELEGRAM_BOT_TOKEN  = $token
        TELEGRAM_CHAT_ID    = $chatId
    })
    Set-DotEnvValues -Path (Join-Path $Root "packages\db\prisma\.env") -Values $baseValues
    Set-DotEnvValues -Path (Join-Path $DataDir "config\bbspos.env") -Values ([ordered]@{
        DATABASE_URL             = $DatabaseUrl
        BBSPOS_DATA_DIR          = $DataDir
        BBSPOS_CONFIG_DIR        = (Join-Path $DataDir "config")
        BBSPOS_LOG_DIR           = (Join-Path $DataDir "logs")
        BBSPOS_BACKUP_DIR        = $BackupDir
        BBSPOS_TLS_DIR           = (Join-Path $DataDir "config\tls")
        BBSPOS_WORKER_STATE_DIR  = (Join-Path $DataDir "run\workers")
    })
    Write-Log "Archivos .env actualizados con DATABASE_URL, URLs y secreto de sesion (sin mostrar secretos)."
}

function Ensure-ServiceAccount {
    $existing = Get-LocalUser -Name $ServiceAccount -ErrorAction SilentlyContinue
    if ($existing) {
        if (-not $existing.Enabled) {
            throw "La cuenta local '$ServiceAccount' existe pero esta deshabilitada. Habilitala y vuelve a ejecutar."
        }
        Write-Log "Cuenta de servicio existente: $ServiceAccount"
        return
    }
    if (-not $CreateAccount) {
        throw "No existe la cuenta local '$ServiceAccount'. Creala antes o vuelve a ejecutar con -CreateAccount."
    }
    if (-not $AccountPassword) {
        $first = Read-Host "Contrasena para la cuenta local $ServiceAccount" -AsSecureString
        $second = Read-Host "Confirma la contrasena de $ServiceAccount" -AsSecureString
        $plain1 = [Runtime.InteropServices.Marshal]::PtrToStringUni([Runtime.InteropServices.Marshal]::SecureStringToBSTR($first))
        $plain2 = [Runtime.InteropServices.Marshal]::PtrToStringUni([Runtime.InteropServices.Marshal]::SecureStringToBSTR($second))
        try {
            if ($plain1 -ne $plain2) { throw "Las contrasenas no coinciden." }
            if ($plain1.Length -lt 8) { throw "La contrasena debe tener al menos 8 caracteres." }
        }
        finally {
            $plain1 = $null
            $plain2 = $null
        }
        $AccountPassword = $first
    }
    else {
        $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($AccountPassword)
        try { $plain = [Runtime.InteropServices.Marshal]::PtrToStringUni($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
        if (-not $plain -or $plain.Length -lt 8) { throw "La contrasena de la cuenta debe tener al menos 8 caracteres." }
        $plain = $null
    }
    Write-Log "Creando cuenta local $ServiceAccount..."
    New-LocalUser -Name $ServiceAccount -Password $AccountPassword -FullName "BBSPOS Service" -Description "Cuenta de servicio BBSPOS" -PasswordNeverExpires -AccountNeverExpires | Out-Null
    try {
        $usersGroup = Get-LocalGroup -SID "S-1-5-32-545" -ErrorAction Stop
        Add-LocalGroupMember -Group $usersGroup -Member "$env:COMPUTERNAME\$ServiceAccount" -ErrorAction Stop
    }
    catch {
        Write-Log "No se pudo agregar $ServiceAccount al grupo Users (puede que ya pertenezca): $($_.Exception.Message)" "WARN"
    }
    Write-Log "Cuenta local $ServiceAccount creada."
}

function Ensure-Prerequisites {
    Update-ProcessPath
    $need = @()
    if (-not (Get-CommandPath "git.exe")) { $need += @{ Name = "Git"; Id = "Git.Git" } }
    if (-not (Get-CommandPath "node.exe")) { $need += @{ Name = "Node.js LTS"; Id = "OpenJS.NodeJS.LTS" } }
    if ($need.Count -gt 0) {
        if ($SkipPrerequisiteInstall) {
            throw "Faltan prerequisitos: $((($need | ForEach-Object { $_.Name }) -join ', ')). Instalalos o ejecuta sin -SkipPrerequisiteInstall."
        }
        $winget = Get-CommandPath "winget.exe"
        if (-not $winget) { $winget = Get-CommandPath "winget" }
        if (-not $winget) {
            throw "Falta winget y faltan prerequisitos ($((($need | ForEach-Object { $_.Name }) -join ', '))). Instala Git y Node.js 24 LTS manualmente."
        }
        foreach ($item in $need) {
            Invoke-Native -FilePath $winget -Arguments @(
                "install", "--id", $item.Id, "-e", "--source", "winget",
                "--accept-package-agreements", "--accept-source-agreements",
                "--silent", "--disable-interactivity"
            ) -Description "Instalando $($item.Name) con winget" -AllowFailure | Out-Null
        }
        Update-ProcessPath
    }
    $script:GitExe = Get-CommandPath "git.exe"
    $script:NodeExe = Get-CommandPath "node.exe"
    if (-not $script:GitExe) { throw "Git no quedo disponible en PATH." }
    if (-not $script:NodeExe) { throw "Node.js no quedo disponible en PATH. Cierra y abre la consola si se acaba de instalar." }

    $nodeVersion = (& $script:NodeExe --version 2>&1 | Out-String).Trim()
    if ($nodeVersion -notmatch '^v(\d+)\.(\d+)\.') { throw "No se pudo interpretar la version de Node: $nodeVersion" }
    $major = [int]$Matches[1]
    $minor = [int]$Matches[2]
    if ($major -lt 20 -or ($major -eq 20 -and $minor -lt 9)) {
        throw "Node $nodeVersion no cumple >=20.9.0."
    }
    Write-Log "Node $nodeVersion, Git disponible."

    $corepack = Get-CommandPath "corepack.cmd"
    if (-not $corepack) { $corepack = Get-CommandPath "corepack" }
    if (-not $corepack) {
        $npm = Get-CommandPath "npm.cmd"
        if (-not $npm) { $npm = Get-CommandPath "npm" }
        if (-not $npm) { throw "Falta corepack y npm para instalarlo." }
        Invoke-Native -FilePath $npm -Arguments @("install", "-g", "corepack@latest") -Description "Instalando corepack globalmente" | Out-Null
        Update-ProcessPath
        $corepack = Get-CommandPath "corepack.cmd"
        if (-not $corepack) { $corepack = Get-CommandPath "corepack" }
    }
    if (-not $corepack) { throw "Corepack no quedo disponible." }
    $script:CorepackExe = $corepack

    Invoke-Native -FilePath $script:CorepackExe -Arguments @("enable") -Description "Habilitando corepack" | Out-Null

    $packageJson = Get-Content -LiteralPath (Join-Path $Root "package.json") -Raw -Encoding UTF8 | ConvertFrom-Json
    $pnpmVersion = "11.21.0"
    if ($packageJson.packageManager -and $packageJson.packageManager -match '^pnpm@(.+)$') {
        $pnpmVersion = $Matches[1]
    }
    Invoke-Native -FilePath $script:CorepackExe -Arguments @("prepare", "pnpm@$pnpmVersion", "--activate") -Description "Activando pnpm $pnpmVersion" | Out-Null
    Invoke-Native -FilePath $script:CorepackExe -Arguments @("pnpm", "--version") -Description "Verificando pnpm" | Out-Null
}

function Get-UnexpectedRepoChanges {
    param([string]$PorcelainOutput)
    $unexpected = @()
    foreach ($line in ($PorcelainOutput -split "`r?`n")) {
        $trim = $line.TrimEnd()
        if (-not $trim) { continue }
        if ($trim.Length -lt 4) { $unexpected += $trim; continue }
        $pathText = $trim.Substring(3).Trim()
        if ($pathText.StartsWith('"') -and $pathText.EndsWith('"')) {
            $pathText = $pathText.Substring(1, $pathText.Length - 2)
        }
        if ($pathText -eq "server.config.json" -or $pathText -eq "apps/store/public" -or $pathText -like "apps/store/public/*") {
            continue
        }
        $unexpected += $pathText
    }
    return @($unexpected)
}

function Assert-CleanRepo {
    if (-not (Test-Path -LiteralPath (Join-Path $Root ".git"))) {
        Write-Log "El repo no tiene carpeta .git; se omite verificacion de cambios locales." "WARN"
        return
    }
    $res = Invoke-Captured -FilePath $script:GitExe -Arguments @("-C", $Root, "status", "--porcelain") -WorkingDirectory $Root
    if ($res.ExitCode -ne 0) { throw "git status fallo: $($res.Output)" }
    if ($res.Output.Trim()) {
        if ($AllowDirtyRepo) {
            Write-Log "Repo con cambios locales; se continua porque se paso -AllowDirtyRepo." "WARN"
            return
        }
        $unexpected = @(Get-UnexpectedRepoChanges -PorcelainOutput $res.Output)
        if ($unexpected.Count -gt 0) {
            throw "El repo tiene cambios locales sin confirmar: $($unexpected -join ', '). Usa un commit limpio en la PC nueva o pasa -AllowDirtyRepo para pruebas."
        }
        Write-Log "Repo con cambios generados por el instalador (server.config.json / apps/store/public); se continua." "WARN"
    }
}

function Ensure-DataDirectories {
    foreach ($dir in @(
        $DataDir,
        (Join-Path $DataDir "config"),
        (Join-Path $DataDir "config\tls"),
        (Join-Path $DataDir "backups"),
        (Join-Path $DataDir "logs"),
        (Join-Path $DataDir "logs\workers"),
        (Join-Path $DataDir "state"),
        (Join-Path $DataDir "run"),
        (Join-Path $DataDir "run\workers"),
        (Join-Path $DataDir "quarantine")
    )) {
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
    }
    if ($ExternalBackupDir) {
        New-Item -ItemType Directory -Path $ExternalBackupDir -Force | Out-Null
    }
}

function Set-BbsposAcl {
    $principal = "$env:COMPUTERNAME\$ServiceAccount"
    $icacls = Get-CommandPath "icacls.exe"
    if (-not $icacls) { throw "No se encontro icacls.exe." }
    $targets = @($DataDir)
    if ($ExternalBackupDir) { $targets += $ExternalBackupDir }
    $targets += $Root
    foreach ($target in $targets) {
        Write-Log "Asignando permisos de Modificacion a $principal en $target..."
        & $icacls $target /grant "${principal}:(OI)(CI)M" /T /C /Q | Out-Null
        if ($LASTEXITCODE -ne 0) {
            throw "icacls fallo sobre $target con codigo $LASTEXITCODE."
        }
    }
}

function Read-TargetCommit {
    if (-not $script:GitExe -or -not (Test-Path -LiteralPath (Join-Path $Root ".git"))) { return $null }
    $res = Invoke-Captured -FilePath $script:GitExe -Arguments @("-C", $Root, "rev-parse", "--short=12", "HEAD") -WorkingDirectory $Root
    if ($res.ExitCode -eq 0) { return $res.Output.Trim() }
    return $null
}

function Install-Catalog {
    if (Test-Path -LiteralPath $DbPath -PathType Leaf) {
        $len = (Get-Item -LiteralPath $DbPath).Length
        if ($len -gt 0) {
            Write-Log "Ya existe base en $DbPath; verificando que no tenga datos operativos..."
            $pre = $null
            try { $pre = Invoke-VerifyDb $DbPath }
            catch { throw "Ya existe una base en $DbPath que no se pudo verificar ($($_.Exception.Message)). Movela a cuarentena antes de reinstalar." }
            Assert-NoOperationalData -VerifyResult $pre -Context "La base existente $DbPath"
        }
    }

    Write-Log "Aplicando migraciones Prisma sobre base nueva..."
    Invoke-Native -FilePath $script:CorepackExe -Arguments @("pnpm", "--filter", "@bbspos/db", "exec", "prisma", "migrate", "deploy") -Description "prisma migrate deploy" | Out-Null

    if (-not (Test-Path -LiteralPath $DbPath -PathType Leaf)) {
        throw "No se creo la base esperada en $DbPath."
    }
    $afterMigrate = Invoke-VerifyDb $DbPath
    Assert-NoOperationalData -VerifyResult $afterMigrate -Context "La base recien migrada"

    $publicDir = Join-Path $Root "apps\store\public"
    $importScript = Join-Path $Root "packages\db\scripts\import-catalog.mjs"
    $verifyScript = Join-Path $Root "packages\db\scripts\verify-catalog-transfer.mjs"
    Invoke-Native -FilePath $script:NodeExe -Arguments @(
        $importScript,
        "--bundle=$CatalogBundle",
        "--db=$DbPath",
        "--public-dir=$publicDir",
        "--backup-dir=$BackupDir",
        "--replace",
        "--confirm-replace=REEMPLAZAR"
    ) -Description "Importando catalogo" | Out-Null

    $afterImport = Invoke-VerifyDb $DbPath
    Assert-NoOperationalData -VerifyResult $afterImport -Context "La base despues de importar catalogo"
    Invoke-Native -FilePath $script:NodeExe -Arguments @(
        $verifyScript,
        "--bundle=$CatalogBundle",
        "--db=$DbPath",
        "--public-dir=$publicDir"
    ) -Description "Verificando transferencia de catalogo" | Out-Null
}

function Ensure-Tls {
    $tlsDir = Join-Path $DataDir "config\tls"
    $cert = Join-Path $tlsDir "server.pem"
    $key = Join-Path $tlsDir "server-key.pem"
    $ca = Join-Path $tlsDir "rootCA.pem"
    $checkTls = Join-Path $Root "scripts\check-tls.mjs"
    $setupTls = Join-Path $Root "scripts\setup-tls.ps1"
    $mkcert = Join-Path $Root "scripts\https-proxy\mkcert.exe"
    if (-not (Test-Path -LiteralPath $mkcert)) {
        $mkcert = Get-CommandPath "mkcert.exe"
        if (-not $mkcert) { $mkcert = Get-CommandPath "mkcert" }
    }
    if (-not $mkcert) { throw "No se encontro mkcert.exe. Instala mkcert o coloca mkcert.exe en scripts\https-proxy." }

    $ipList = New-Object System.Collections.Generic.List[string]
    foreach ($candidate in @("127.0.0.1") + $LanIpAddress + @($HostName)) {
        $v = ([string]$candidate).Trim()
        if ($v -and -not $ipList.Contains($v)) { $ipList.Add($v) }
    }
    $dnsList = New-Object System.Collections.Generic.List[string]
    foreach ($candidate in $TlsDnsName) {
        $v = ([string]$candidate).Trim()
        if ($v -and -not $dnsList.Contains($v)) { $dnsList.Add($v) }
    }

    $valid = $false
    if ((Test-Path $cert) -and (Test-Path $key) -and (Test-Path $ca)) {
        $res = Invoke-Captured -FilePath $script:NodeExe -Arguments @($checkTls, "--tls-dir=$tlsDir", "--host=$HostName") -WorkingDirectory $Root
        if ($res.ExitCode -eq 0) {
            $valid = $true
            Write-Log "TLS existente valido para $HostName; se conserva."
        }
    }
    if (-not $valid) {
        $installCA = [bool]$InstallLocalCA
        if (-not $installCA) {
            $caRootRes = Invoke-Captured -FilePath $mkcert -Arguments @("-CAROOT") -WorkingDirectory $Root
            if ($caRootRes.ExitCode -ne 0 -or -not $caRootRes.Output.Trim()) {
                $installCA = $true
            }
            else {
                $caRoot = $caRootRes.Output.Trim()
                if (-not (Test-Path -LiteralPath (Join-Path $caRoot "rootCA.pem") -PathType Leaf)) {
                    $installCA = $true
                    Write-Log "No existe CA local de mkcert; se creara e instalara para el usuario actual." "WARN"
                }
            }
        }
        $tlsParams = @{
            HostName       = $HostName
            DnsName        = @($dnsList)
            IpAddress      = @($ipList)
            TlsDir         = $tlsDir
            MkcertPath     = $mkcert
            ServiceAccount = $ServiceAccount
            Force          = $true
        }
        if ($installCA) { $tlsParams["InstallCA"] = $true }
        Write-Log "Generando certificados TLS nuevos..."
        & $setupTls @tlsParams
    }
    Invoke-Native -FilePath $script:NodeExe -Arguments @($checkTls, "--tls-dir=$tlsDir", "--host=$HostName") -Description "Validando TLS final" | Out-Null
}

function Ensure-WindowsTuning {
    if ($SkipWindowsTuning) {
        Write-Log "Omision de ajustes de Windows (-SkipWindowsTuning)." "WARN"
        return
    }
    try {
        $tz = Get-TimeZone -ErrorAction Stop
        if ($tz.Id -ne "SA Western Standard Time") {
            Set-TimeZone -Id "SA Western Standard Time" -ErrorAction Stop
            Write-Log "Zona horaria configurada en SA Western Standard Time."
        }
        else {
            Write-Log "Zona horaria ya es SA Western Standard Time."
        }
    }
    catch {
        Write-Log "No se pudo configurar la zona horaria: $($_.Exception.Message)" "WARN"
    }
    $power = Get-CommandPath "powercfg.exe"
    if ($power) {
        & $power /change standby-timeout-ac 0 | Out-Null
        if ($LASTEXITCODE -ne 0) { Write-Log "powercfg standby-timeout-ac devolvio $LASTEXITCODE." "WARN" }
        & $power /change hibernate-timeout-ac 0 | Out-Null
        if ($LASTEXITCODE -ne 0) { Write-Log "powercfg hibernate-timeout-ac devolvio $LASTEXITCODE." "WARN" }
        Write-Log "Suspension/hibernacion en AC desactivadas."
    }
}

function Ensure-Firewall {
    if ($SkipFirewall) {
        Write-Log "Omision de reglas de firewall (-SkipFirewall)." "WARN"
        return
    }
    $ports = @($script:ServerInfo.Https.Values | ForEach-Object { [int]$_ } | Sort-Object -Unique)
    foreach ($port in $ports) {
        $displayName = "BBSPOS HTTPS $port"
        Get-NetFirewallRule -DisplayName $displayName -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue
        New-NetFirewallRule -DisplayName $displayName -Direction Inbound -Action Allow -Protocol TCP -LocalPort $port -Profile Private,Domain -Enabled True | Out-Null
        Write-Log "Firewall: permitido TCP $port desde perfiles Private/Domain."
    }
    try {
        $profiles = @(Get-NetConnectionProfile -ErrorAction Stop)
        foreach ($p in $profiles) {
            if ($p.NetworkCategory -eq "Public") {
                Write-Log "La red '$($p.Name)' esta como Publica. Cambiala manualmente a Privada para que apliquen las reglas." "WARN"
            }
        }
    }
    catch { }
}

function Get-ManualBackup {
    Write-Log "Creando respaldo inicial..."
    $backupScript = Join-Path $Root "packages\db\scripts\backup-db.mjs"
    $result = Invoke-NodeJson -ScriptArguments @($backupScript) -Description "Respaldo manual inicial"
    if ($result.skipped) { throw "El respaldo inicial fue omitido: $($result.reason)" }
    if (-not $result.ok) { throw "El respaldo inicial no devolvio ok=true." }
    if (-not $result.backup -or -not (Test-Path -LiteralPath $result.backup -PathType Leaf)) {
        throw "El respaldo inicial no genero un archivo valido."
    }
    Write-Log "Respaldo inicial OK: $($result.backup) (integridad $($result.integrity))."
    return $result
}

function Invoke-RestoreDrill {
    param([string]$BackupFile)
    if ($SkipRestoreDrill) {
        Write-Log "Prueba de restauracion omitida (-SkipRestoreDrill). Debe completarse antes de abrir." "WARN"
        return $false
    }
    Write-Log "Ejecutando prueba de restauracion sobre base nueva (sin abrir al publico)..."
    $restoreScript = Join-Path $Root "scripts\restore-db.ps1"
    Invoke-Native -FilePath "powershell.exe" -Arguments @(
        "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", $restoreScript,
        "-Backup", $BackupFile, "-Force"
    ) -Description "restore-db.ps1 -Force (prueba)" | Out-Null

    if (-not (Test-Path -LiteralPath $DbPath -PathType Leaf)) { throw "La base no existe tras la prueba de restauracion." }
    $verifyRestored = Invoke-VerifyDb $DbPath
    Assert-NoOperationalData -VerifyResult $verifyRestored -Context "La base restaurada en la prueba"
    $publicDir = Join-Path $Root "apps\store\public"
    $verifyScript = Join-Path $Root "packages\db\scripts\verify-catalog-transfer.mjs"
    Invoke-Native -FilePath $script:NodeExe -Arguments @(
        $verifyScript,
        "--bundle=$CatalogBundle",
        "--db=$DbPath",
        "--public-dir=$publicDir"
    ) -Description "Verificando catalogo tras restauracion" | Out-Null

    $sourceHash = (Get-FileHash -LiteralPath $BackupFile -Algorithm SHA256).Hash
    $restoredHash = (Get-FileHash -LiteralPath $DbPath -Algorithm SHA256).Hash
    if ($sourceHash -ne $restoredHash) { throw "La base restaurada no coincide en SHA-256 con el respaldo de prueba." }
    Write-Log "Prueba de restauracion OK: base y catalogo verificados."
    return $true
}

function Install-ScheduledTasks {
    $backupTask = Join-Path $Root "scripts\install-backup-task.ps1"
    $watchdogTask = Join-Path $Root "scripts\install-watchdog-task.ps1"
    $backupParams = @{
        Time          = $BackupTime
        RetentionDays = $RetentionDays
        BackupDir     = $BackupDir
        MinFreeMb     = $MinFreeMb
        Account       = $ServiceAccount
    }
    if ($ExternalBackupDir) { $backupParams["ExternalDir"] = $ExternalBackupDir }
    Write-Log "Registrando tarea de respaldo..."
    & $backupTask @backupParams | Out-Null
    Write-Log "Registrando tarea del watchdog..."
    & $watchdogTask -Account $ServiceAccount -Root $Root -NodePath $script:NodeExe | Out-Null
    foreach ($taskName in @("BBSPOS Backup DB", "BBSPOS Watchdog")) {
        if (-not (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue)) {
            throw "No se encontro la tarea programada '$taskName' despues de registrarla."
        }
    }
    Write-Log "Tareas programadas registradas: BBSPOS Backup DB, BBSPOS Watchdog."
}

function Start-BbsposServices {
    if ($SkipStart) {
        Write-Log "Arranque de servicios omitido (-SkipStart)." "WARN"
        return $false
    }
    $prodStart = Join-Path $Root "scripts\prod-start.ps1"
    Invoke-Native -FilePath "powershell.exe" -Arguments @(
        "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", $prodStart
    ) -Description "Arrancando BBSPOS con prod-start.ps1" | Out-Null

    $statusRes = Invoke-Captured -FilePath $script:NodeExe -Arguments @((Join-Path $Root "scripts\watchdog.mjs"), "--status") -WorkingDirectory $Root
    if ($statusRes.ExitCode -ne 0) { throw "No se pudo consultar estado del watchdog tras el arranque." }
    try { $status = ConvertFrom-LastJson $statusRes.Output } catch { throw "Estado del watchdog invalido: $($statusRes.Output)" }
    if (-not $status.watchdogRunning) {
        throw "El watchdog no quedo marcado como running tras el arranque. Revisa $DataDir\logs\watchdog.log."
    }
    Write-Log "Servicios arrancados y verificados por prod-start.ps1."
    return $true
}

function Write-InstallSummary {
    param([bool]$DrillDone, [bool]$ServicesStarted, [string]$BackupFile, [string]$Commit)
    Write-Log "================ INSTALACION COMPLETADA ================"
    Write-Log "Host: $HostName"
    Write-Log "Repo: $Root"
    if ($Commit) { Write-Log "Commit: $Commit" }
    Write-Log "Datos: $DataDir"
    Write-Log "Base: $DbPath"
    Write-Log "Bundle: $CatalogBundle"
    Write-Log "Respaldos: $BackupDir"
    if ($ExternalBackupDir) { Write-Log "Respaldo externo: $ExternalBackupDir" }
    Write-Log "TLS: $(Join-Path $DataDir 'config\tls')"
    Write-Log "Tarea watchdog: $(if (Get-ScheduledTask -TaskName 'BBSPOS Watchdog' -ErrorAction SilentlyContinue) { 'registrada' } else { 'NO registrada' })"
    Write-Log "Tarea respaldo: $(if (Get-ScheduledTask -TaskName 'BBSPOS Backup DB' -ErrorAction SilentlyContinue) { 'registrada' } else { 'NO registrada' })"
    if ($BackupFile) { Write-Log "Respaldo inicial: $BackupFile" }
    Write-Log "Prueba de restauracion: $(if ($DrillDone) { 'REALIZADA' } else { 'OMITIDA - PENDIENTE ANTES DE ABRIR' })"
    Write-Log "Rollback controlado: PENDIENTE DE PRUEBA EN ENTORNO AISLADO/PC NUEVA"
    Write-Log "Servicios: $(if ($ServicesStarted) { 'arrancados' } else { 'no arrancados (-SkipStart)' })"
    Write-Log "Pendientes manuales obligatorios antes de abrir:"
    Write-Log "  1. Configurar BitLocker/TPM y guardar la clave de recuperacion."
    Write-Log "  2. Configurar auto-login de Windows con la cuenta $ServiceAccount si corresponde."
    Write-Log "  3. Iniciar sesion una vez como $ServiceAccount para crear el perfil de usuario."
    Write-Log "  4. Instalar rootCA.pem en tablets/celulares y probar HTTPS en cada dispositivo."
    Write-Log "  5. Instalar la impresora y probar comanda/ticket."
    Write-Log "  6. Confirmar perfil de red Privada y reglas de firewall."
    Write-Log "  7. Completar docs\CHECKLIST_PUESTA_EN_MARCHA.md y aceptar RPO/RTO por escrito."
    Write-Log "  8. Si se omitio la prueba de restauracion o falta probar rollback, hacerlo antes de abrir."
    Write-Log "  9. Opcional: instalar bandeja iniciando sesion como $ServiceAccount y ejecutando scripts\instalar-tray.bat."
    Write-Log "========================================================"
}

# -------------------- Preflight / PlanOnly --------------------

$isAdmin = Test-IsAdmin
if (-not $isAdmin -and -not $PlanOnly) {
    throw "Este instalador requiere PowerShell como Administrador. Usa scripts\instalar-nueva-pc.bat o abre PowerShell como administrador."
}
if ($Root -match '^[A-Za-z]:\\Users\\') {
    Write-Log "ADVERTENCIA: el repo esta dentro de un perfil de usuario ($Root). La cuenta $ServiceAccount puede no tener acceso; se recomienda clonar en C:\bbspos." "WARN"
}

$serverInfo = Get-ServerConfigInfo
$busy = Get-BusyPorts -ServerInfo $serverInfo
if ($busy.Count -gt 0) {
    $busyText = Format-BusyPorts $busy
    if ($PlanOnly) {
        Write-Log "ADVERTENCIA: puertos ocupados: $busyText. La instalacion real se detendra." "WARN"
    }
    else {
        throw "Hay puertos de BBSPOS ocupados antes de instalar: $busyText. Deten los servicios existentes antes de continuar."
    }
}

$account = Get-LocalUser -Name $ServiceAccount -ErrorAction SilentlyContinue
if (-not $account -and -not $CreateAccount) {
    if ($PlanOnly) {
        Write-Log "ADVERTENCIA: la cuenta local '$ServiceAccount' no existe; la instalacion real fallara salvo que uses -CreateAccount." "WARN"
    }
    else {
        throw "No existe la cuenta local '$ServiceAccount'. Usa -CreateAccount o creala antes de instalar."
    }
}

Update-ProcessPath
$gitForPlan = Get-CommandPath "git.exe"
$script:GitExe = $gitForPlan
if (-not (Get-CommandPath "node.exe")) {
    if ($PlanOnly) { Write-Log "ADVERTENCIA: Node.js no esta en PATH; se instalaria con winget si no se usa -SkipPrerequisiteInstall." "WARN" }
}
if ($gitForPlan -and (Test-Path -LiteralPath (Join-Path $Root ".git"))) {
    $dirty = Invoke-Captured -FilePath $gitForPlan -Arguments @("-C", $Root, "status", "--porcelain") -WorkingDirectory $Root
    if ($dirty.ExitCode -eq 0 -and $dirty.Output.Trim()) {
        $unexpectedPlan = @(Get-UnexpectedRepoChanges -PorcelainOutput $dirty.Output)
        if ($unexpectedPlan.Count -gt 0) {
            if ($PlanOnly -or $AllowDirtyRepo) {
                Write-Log "ADVERTENCIA: el repo tiene cambios locales sin confirmar: $($unexpectedPlan -join ', ')." "WARN"
            }
            else {
                throw "El repo tiene cambios locales sin confirmar: $($unexpectedPlan -join ', '). Usa un commit limpio en la PC nueva o pasa -AllowDirtyRepo para pruebas."
            }
        }
        else {
            Write-Log "ADVERTENCIA: el repo solo tiene cambios generados por el instalador (server.config.json / apps/store/public)." "WARN"
        }
    }
}

if ($PlanOnly) {
    $commitPlan = Read-TargetCommit
    Write-Log "================ PLAN DE INSTALACION (sin ejecutar cambios) ================"
    Write-Log "Admin actual: $isAdmin"
    Write-Log "Host: $HostName"
    Write-Log "DataDir: $DataDir"
    Write-Log "Base destino: $DbPath"
    Write-Log "Cuenta de servicio: $ServiceAccount (existe=$([bool]$account), crear=$([bool]$CreateAccount))"
    Write-Log "Bundle: $CatalogBundle"
    Write-Log "Backup: dir=$BackupDir, time=$BackupTime, retentionDays=$RetentionDays, minFreeMb=$MinFreeMb, external=$ExternalBackupDir"
    if ($commitPlan) { Write-Log "Commit actual: $commitPlan" }
    Write-Log "TLS: host=$HostName, dns=$($TlsDnsName -join ','), ips=$(($LanIpAddress -join ','))"
    Write-Log "Etapas que se ejecutarian: prerequisitos, cuenta si aplica, carpetas/ACL, .env/server.config, dependencias, prisma generate/migrate deploy, importacion y verificacion de catalogo, TLS, typecheck, build, ajustes Windows, firewall, respaldo inicial, prueba de restauracion, tareas S4U, arranque y verificacion."
    if ($SkipPrerequisiteInstall) { Write-Log "Omitir instalacion de prerequisitos: SI" }
    if ($SkipWindowsTuning) { Write-Log "Omitir ajustes Windows: SI" }
    if ($SkipFirewall) { Write-Log "Omitir firewall: SI" }
    if ($SkipRestoreDrill) { Write-Log "Omitir prueba de restauracion: SI" }
    if ($SkipStart) { Write-Log "Omitir arranque: SI" }
    Write-Log "============================================================================"
    exit 0
}

if (-not $isAdmin) { throw "Se requieren privilegios de administrador." }

# -------------------- Ejecucion real --------------------

New-Item -ItemType Directory -Path (Join-Path $DataDir "logs") -Force | Out-Null
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$script:LogFile = Join-Path $DataDir ("logs\install-new-pc-{0}.log" -f $stamp)
try { Start-Transcript -Path $script:LogFile -Append | Out-Null; $script:TranscriptStarted = $true } catch { }

$drillDone = $false
$servicesStarted = $false
$backupFileFinal = $null
$commit = $null

try {
    Write-Log "Inicio de instalacion de BBSPOS en PC nueva. Log: $($script:LogFile)"

    Ensure-ServiceAccount
    Ensure-Prerequisites
    Assert-CleanRepo

    Ensure-DataDirectories
    Set-BbsposAcl

    $serverInfo = Get-ServerConfigInfo
    Write-ServerConfig -NewHost $HostName -ServerInfo $serverInfo
    $script:ServerInfo = $serverInfo
    New-BbsposEnvFiles -NewHost $HostName -ServerInfo $serverInfo
    Write-Log "server.config.json y .env listos para $HostName."

    Invoke-Native -FilePath $script:CorepackExe -Arguments @("pnpm", "install", "--frozen-lockfile") -Description "Instalando dependencias con pnpm" | Out-Null
    Invoke-Native -FilePath $script:CorepackExe -Arguments @("pnpm", "--filter", "@bbspos/db", "generate") -Description "Generando Prisma Client" | Out-Null

    $commit = Read-TargetCommit
    if ($commit) { Write-Log "Commit instalado: $commit" }

    Install-Catalog
    Ensure-Tls

    Write-Log "Ejecutando typecheck de todos los proyectos..."
    Invoke-Native -FilePath $script:CorepackExe -Arguments @("pnpm", "-r", "typecheck") -Description "Typecheck" | Out-Null

    Write-Log "Compilando las cuatro aplicaciones..."
    Invoke-Native -FilePath $script:CorepackExe -Arguments @("pnpm", "-r", "build") -Description "Build de produccion" | Out-Null

    Ensure-WindowsTuning
    Ensure-Firewall

    $backupConfigScript = Join-Path $Root "scripts\backup-config.ps1"
    $backupCfgParams = @{
        Dir           = $BackupDir
        Time          = $BackupTime
        RetentionDays = $RetentionDays
        MinFreeMb     = $MinFreeMb
    }
    if ($ExternalBackupDir) { $backupCfgParams["ExternalDir"] = $ExternalBackupDir }
    & $backupConfigScript @backupCfgParams | Out-Null

    $backupResult = Get-ManualBackup
    $backupFileFinal = [string]$backupResult.backup
    $drillDone = Invoke-RestoreDrill -BackupFile $backupFileFinal

    Install-ScheduledTasks

    $servicesStarted = Start-BbsposServices

    $stateDir = Join-Path $DataDir "state"
    New-Item -ItemType Directory -Path $stateDir -Force | Out-Null
    $installState = [ordered]@{
        installedAt       = (Get-Date).ToString("o")
        host              = $HostName
        repoRoot          = $Root
        commit            = $commit
        dataDir           = $DataDir
        dbPath            = $DbPath
        bundle            = $CatalogBundle
        backupDir         = $BackupDir
        externalBackupDir = $ExternalBackupDir
        initialBackup     = $backupFileFinal
        tlsDir            = (Join-Path $DataDir "config\tls")
        serviceAccount    = $ServiceAccount
        restoreDrillDone  = $drillDone
        servicesStarted   = $servicesStarted
        skipped           = [ordered]@{
            prerequisites  = [bool]$SkipPrerequisiteInstall
            windowsTuning  = [bool]$SkipWindowsTuning
            firewall       = [bool]$SkipFirewall
            restoreDrill   = [bool]$SkipRestoreDrill
            start          = [bool]$SkipStart
        }
    }
    $stateJson = ($installState | ConvertTo-Json -Depth 6) + "`n"
    $manifest = Get-Content -LiteralPath (Join-Path $CatalogBundle "manifest.json") -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($manifest.catalogSha256) {
        $installState["catalogSha256"] = [string]$manifest.catalogSha256
        $stateJson = ($installState | ConvertTo-Json -Depth 6) + "`n"
    }
    [System.IO.File]::WriteAllText((Join-Path $stateDir "install-state.json"), $stateJson, (New-Object System.Text.UTF8Encoding($false)))
    Write-Log "Estado guardado en $(Join-Path $stateDir 'install-state.json')."

    Write-InstallSummary -DrillDone $drillDone -ServicesStarted $servicesStarted -BackupFile $backupFileFinal -Commit $commit
    exit 0
}
catch {
    $message = $_.Exception.Message
    try { Write-Log "INSTALACION FALLIDA: $message" "ERROR" } catch { Write-Host "[ERROR] $message" -ForegroundColor Red }
    Write-Host ""
    Write-Host "Revisa el log: $($script:LogFile)" -ForegroundColor Yellow
    Write-Host "Corrige la causa y vuelve a ejecutar el instalador; los pasos ya completados son idempotentes." -ForegroundColor Yellow
    exit 1
}
finally {
    if ($script:TranscriptStarted) {
        try { Stop-Transcript | Out-Null } catch { }
    }
}
