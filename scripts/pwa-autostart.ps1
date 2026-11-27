param(
    [ValidateSet("cajero", "admin", "both")]
    [string]$App = "cajero",
    [switch]$NoWait,
    [switch]$Install
)

$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot

$edge = @(
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
    "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $edge) { $edge = "msedge" }

$apps = if ($App -eq "both") { @("cajero", "admin") } else { @($App) }

$map = @{
    cajero = @{ Filter = "@bbspos/cajero"; Port = 3002; Shortcut = "BBSPOS Cajero*" }
    admin  = @{ Filter = "@bbspos/admin";  Port = 3001; Shortcut = "BBSPOS Admin*" }
}

function Get-PwaShortcut([string]$pattern) {
    $dirs = @(
        "$env:APPDATA\Microsoft\Windows\Start Menu\Programs",
        "$env:ProgramData\Microsoft\Windows\Start Menu\Programs"
    )
    foreach ($dir in $dirs) {
        if (-not (Test-Path $dir)) { continue }
        $hit = Get-ChildItem -Path $dir -Recurse -Filter *.lnk -ErrorAction SilentlyContinue |
            Where-Object { $_.BaseName -like $pattern } |
            Select-Object -First 1
        if ($hit) { return $hit }
    }
    return $null
}

if ($Install) {
    $startup = [Environment]::GetFolderPath("Startup")
    $label = if ($App -eq "both") { "Escritorio" } else { $App.Substring(0, 1).ToUpper() + $App.Substring(1) }
    $lnk = Join-Path $startup "BBSPOS $label.lnk"
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut($lnk)
    $shortcut.TargetPath = "powershell.exe"
    $shortcut.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$PSCommandPath`" -App $App"
    $shortcut.WorkingDirectory = $root
    $shortcut.WindowStyle = 7
    $shortcut.Description = "Inicia BBSPOS ($App) al iniciar sesion"
    $shortcut.Save()
    Write-Host "Acceso directo de inicio creado: $lnk"
    return
}

$node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
$launcher = Join-Path $PSScriptRoot "start-server.mjs"

foreach ($a in $apps) {
    $port = $map[$a].Port
    $listening = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
    if (-not $listening) {
        if (-not $node) { throw "No se encontro node.exe en el PATH." }
        $argList = @(('"' + $launcher + '"'), "--app", $a, "--mode", "prod")
        Start-Process -FilePath $node -ArgumentList $argList -WindowStyle Hidden
    }
}

if (-not $NoWait) {
    foreach ($a in $apps) {
        $port = $map[$a].Port
        $deadline = (Get-Date).AddSeconds(60)
        while ((Get-Date) -lt $deadline) {
            if (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) { break }
            Start-Sleep -Milliseconds 500
        }
    }
}

foreach ($a in $apps) {
    $url = "http://localhost:$($map[$a].Port)"
    $shortcut = Get-PwaShortcut $map[$a].Shortcut
    if ($shortcut) {
        Start-Process -FilePath $shortcut.FullName
    } else {
        Write-Warning "BBSPOS $a no esta instalado como PWA; abriendo en modo --app (la barra de titulo puede no estar tematizada). Ejecuta instalar-pwa-$a.bat y hace clic en Instalar."
        Start-Process -FilePath $edge -ArgumentList "--app=$url" -WindowStyle Normal
    }
}
