[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [string]$HostName,
    [string[]]$DnsName = @("bubba.local", "localhost"),
    [string[]]$IpAddress = @("127.0.0.1"),
    [string]$TlsDir,
    [string]$MkcertPath,
    [string]$ServiceAccount = "bbspos",
    [switch]$Force,
    [switch]$InstallCA,
    [switch]$SkipAcl
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $node) { throw "No se encontro node.exe en el PATH." }

if (-not $HostName) {
    $cfgPath = Join-Path $root "server.config.json"
    if (-not (Test-Path -LiteralPath $cfgPath)) {
        throw "Falta server.config.json. Indica -HostName o define el archivo central."
    }
    $cfg = Get-Content -LiteralPath $cfgPath -Raw | ConvertFrom-Json
    if (-not $cfg.host) { throw "server.config.json no define host. Indica -HostName." }
    $HostName = [string]$cfg.host
}
$HostName = $HostName.Trim()
if (-not $HostName) { throw "HostName vacio." }

$dataDir = if ($env:BBSPOS_DATA_DIR) { $env:BBSPOS_DATA_DIR } else { "C:\bbspos-data" }
$configDir = if ($env:BBSPOS_CONFIG_DIR) { $env:BBSPOS_CONFIG_DIR } else { Join-Path $dataDir "config" }
if (-not $TlsDir) {
    $TlsDir = if ($env:BBSPOS_TLS_DIR) { $env:BBSPOS_TLS_DIR } else { Join-Path $configDir "tls" }
}
$tlsDirFull = [System.IO.Path]::GetFullPath($TlsDir)

if (-not $MkcertPath) {
    $bundled = Join-Path $root "scripts\https-proxy\mkcert.exe"
    if (Test-Path -LiteralPath $bundled) { $MkcertPath = $bundled }
    else {
        $cmd = Get-Command mkcert -ErrorAction SilentlyContinue
        if (-not $cmd) { throw "No se encontro mkcert. Instala mkcert o pasa -MkcertPath." }
        $MkcertPath = $cmd.Source
    }
}
if (-not (Test-Path -LiteralPath $MkcertPath)) { throw "No existe mkcert: $MkcertPath" }
$MkcertPath = (Resolve-Path -LiteralPath $MkcertPath).Path

$certPath = Join-Path $tlsDirFull "server.pem"
$keyPath = Join-Path $tlsDirFull "server-key.pem"
$caPath = Join-Path $tlsDirFull "rootCA.pem"
$backupDir = Join-Path $tlsDirFull ("backup-" + (Get-Date -Format "yyyyMMdd-HHmmss"))

$names = New-Object System.Collections.Generic.List[string]
function Add-SanName([string]$value) {
    $v = $value.Trim()
    if (-not $v) { return }
    foreach ($existing in $names) {
        if ($existing.Equals($v, [System.StringComparison]::OrdinalIgnoreCase)) { return }
    }
    $names.Add($v)
}
Add-SanName $HostName
foreach ($d in $DnsName) { Add-SanName $d }
foreach ($ip in $IpAddress) { Add-SanName $ip }

Write-Host "[setup-tls] Host principal: $HostName"
Write-Host "[setup-tls] SAN: $($names -join ', ')"
Write-Host "[setup-tls] Destino: $tlsDirFull"

if (-not $PSCmdlet.ShouldProcess($tlsDirFull, "Generar certificado TLS para $($names -join ', ')")) {
    return
}

New-Item -ItemType Directory -Path $tlsDirFull -Force | Out-Null
$existing = @($certPath, $keyPath, $caPath) | Where-Object { Test-Path -LiteralPath $_ }
if ($existing.Count -gt 0 -and -not $Force) {
    throw "Ya existen archivos TLS en $tlsDirFull. Usa -Force para respaldarlos y regenerar."
}

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$tmpCert = Join-Path $tlsDirFull (".server-$stamp.pem.tmp")
$tmpKey = Join-Path $tlsDirFull (".server-key-$stamp.pem.tmp")
$tmpCa = Join-Path $tlsDirFull (".rootCA-$stamp.pem.tmp")
$movedBackup = $false
$installed = $false

try {
    if ($InstallCA) {
        Write-Host "[setup-tls] Instalando CA raiz de mkcert en el almacen del usuario actual..."
        & $MkcertPath -install
        if ($LASTEXITCODE -ne 0) { throw "mkcert -install fallo con codigo $LASTEXITCODE." }
    }

    $caRoot = (& $MkcertPath -CAROOT | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or -not $caRoot) { throw "No se pudo obtener CAROOT de mkcert." }
    $sourceCa = Join-Path $caRoot "rootCA.pem"
    if (-not (Test-Path -LiteralPath $sourceCa)) {
        throw "No se encontro rootCA.pem en CAROOT ($caRoot). Ejecuta mkcert -install o revisa CAROOT."
    }

    $mkcertArgs = @("-cert-file", $tmpCert, "-key-file", $tmpKey) + $names
    Write-Host "[setup-tls] Generando certificado..."
    & $MkcertPath @mkcertArgs
    if ($LASTEXITCODE -ne 0) { throw "mkcert fallo con codigo $LASTEXITCODE." }
    Copy-Item -LiteralPath $sourceCa -Destination $tmpCa -Force

    $checkScript = Join-Path $PSScriptRoot "check-tls.mjs"
    $checkOut = & $node $checkScript "--cert=$tmpCert" "--key=$tmpKey" "--ca=$tmpCa" "--host=$HostName" "--json" 2>&1
    if ($LASTEXITCODE -ne 0) {
        throw "La validacion TLS del certificado generado fallo:`n$($checkOut | Out-String)"
    }

    if ($existing.Count -gt 0) {
        New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
        foreach ($file in $existing) {
            Move-Item -LiteralPath $file -Destination (Join-Path $backupDir (Split-Path -Leaf $file)) -Force
        }
        $movedBackup = $true
    }

    Move-Item -LiteralPath $tmpCert -Destination $certPath -Force
    Move-Item -LiteralPath $tmpKey -Destination $keyPath -Force
    Move-Item -LiteralPath $tmpCa -Destination $caPath -Force
    $installed = $true

    if (-not $SkipAcl -and $IsWindows -ne $false) {
        $grants = New-Object System.Collections.Generic.List[string]
        $currentUser = if ($env:USERDOMAIN) { "$env:USERDOMAIN\$env:USERNAME" } else { $env:USERNAME }
        $grants.Add("${currentUser}:(R)")
        $grants.Add("*S-1-5-32-544:(R)")
        $grants.Add("*S-1-5-18:(R)")
        if ($ServiceAccount) {
            $svc = Get-LocalUser -Name $ServiceAccount -ErrorAction SilentlyContinue
            if ($svc) {
                $grants.Add("${env:COMPUTERNAME}\${ServiceAccount}:(R)")
            }
            else {
                Write-Warning "[setup-tls] La cuenta local '$ServiceAccount' no existe todavia; no se le otorgo ACL. Ejecuta setup-tls -Force despues de crearla o ajusta permisos manualmente."
            }
        }
        & icacls $keyPath /inheritance:r | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "icacls no pudo quitar herencia de $keyPath." }
        foreach ($grant in $grants) {
            & icacls $keyPath /grant:r $grant | Out-Null
            if ($LASTEXITCODE -ne 0) { throw "icacls no pudo otorgar $grant sobre $keyPath." }
        }
    }

    $finalOut = & $node $checkScript "--tls-dir=$tlsDirFull" "--host=$HostName" 2>&1
    if ($LASTEXITCODE -ne 0) {
        throw "La validacion TLS final fallo:`n$($finalOut | Out-String)"
    }
    Write-Host ($finalOut -join [Environment]::NewLine)

    $keyProtection = if (-not $SkipAcl -and $IsWindows -ne $false) { "protegida con ACL" } else { "sin ACL gestionada por este script" }
    Write-Host ""
    Write-Host "[setup-tls] Certificado: $certPath"
    Write-Host "[setup-tls] Clave:       $keyPath ($keyProtection)"
    Write-Host "[setup-tls] CA publica:  $caPath (copiar/instalar en tablets y equipos de la red)"
    if ($movedBackup) { Write-Host "[setup-tls] Respaldo de certificados anteriores: $backupDir" }
    Write-Host "[setup-tls] No copies rootCA-key.pem; esa clave queda solo en CAROOT ($caRoot)."
}
catch {
    if (-not $installed) {
        foreach ($tmp in @($tmpCert, $tmpKey, $tmpCa)) {
            if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue }
        }
        if ($movedBackup -and (Test-Path -LiteralPath $backupDir)) {
            foreach ($file in $existing) {
                $leaf = Split-Path -Leaf $file
                $from = Join-Path $backupDir $leaf
                if (Test-Path -LiteralPath $from) { Move-Item -LiteralPath $from -Destination $file -Force }
            }
        }
    }
    throw
}
