[CmdletBinding()]
param(
    [switch]$Status,
    [switch]$Start,
    [switch]$Stop,
    [switch]$Restart,
    [switch]$Install,
    [switch]$Uninstall,
    [switch]$MakeIcon,
    [switch]$NoStart
)

$ErrorActionPreference = "Stop"

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Core

$script:BaseDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$script:Root = Split-Path -Parent $script:BaseDir
$script:StateDir = Join-Path $env:LOCALAPPDATA "bbspos"
$script:IconDir = Join-Path $script:StateDir "icons"
$script:TrayLog = Join-Path $script:StateDir "tray.log"
$script:ModeFile = Join-Path $script:StateDir "tray-mode.txt"
$script:IcoPath = Join-Path $script:BaseDir "bbspos-tray.ico"
$script:Launcher = Join-Path $script:BaseDir "start-server.mjs"
$script:Stopper = Join-Path $script:BaseDir "stop-servers.ps1"
$script:Watchdog = Join-Path $script:BaseDir "watchdog.mjs"
$script:ProdStart = Join-Path $script:BaseDir "prod-start.ps1"
$script:RestartProd = Join-Path $script:BaseDir "restart-prod.ps1"
$script:Vbs = Join-Path $script:BaseDir "bbspos-tray.vbs"
$script:DataDir = if ($env:BBSPOS_DATA_DIR) { $env:BBSPOS_DATA_DIR } else { "C:\bbspos-data" }
$script:LogDir = if ($env:BBSPOS_LOG_DIR) { $env:BBSPOS_LOG_DIR } else { Join-Path $script:DataDir "logs" }
$script:Icons = @{}
$script:Level = ""
$script:LastNotified = ""
$script:Tray = $null

if (-not (Test-Path -LiteralPath $script:StateDir)) {
    New-Item -ItemType Directory -Path $script:StateDir -Force | Out-Null
}
if (-not (Test-Path -LiteralPath $script:IconDir)) {
    New-Item -ItemType Directory -Path $script:IconDir -Force | Out-Null
}

$script:Apps = [ordered]@{
    store  = @{ Label = "Store";  Port = 3000; Url = "http://localhost:3000" }
    admin  = @{ Label = "Admin";  Port = 3001; Url = "http://localhost:3001" }
    cajero = @{ Label = "Cajero"; Port = 3002; Url = "http://localhost:3002" }
    mesero = @{ Label = "Mesero"; Port = 3003; Url = "http://localhost:3003" }
}

function Get-Mode {
    $value = "prod"
    if (Test-Path -LiteralPath $script:ModeFile) {
        $raw = Get-Content -LiteralPath $script:ModeFile -Raw -ErrorAction SilentlyContinue
        if ($raw) { $raw = $raw.Trim().ToLower() }
        if ($raw -eq "dev") { $value = "dev" }
    }
    return $value
}

function Test-Port([int]$Port) {
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $task = $client.ConnectAsync("127.0.0.1", $Port)
        if ($task.Wait(400) -and $client.Connected) { return $true }
        return $false
    } catch {
        return $false
    } finally {
        $client.Dispose()
    }
}

function New-StatusBitmap([string]$Level, [int]$Size) {
    $s = $Size / 32.0
    $bmp = New-Object System.Drawing.Bitmap($Size, $Size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
    $g.Clear([System.Drawing.Color]::Transparent)

    $fill = switch ($Level) {
        "ok"    { [System.Drawing.Color]::FromArgb(46, 204, 113) }
        "warn"  { [System.Drawing.Color]::FromArgb(241, 196, 15) }
        "down"  { [System.Drawing.Color]::FromArgb(231, 76, 60) }
        default { [System.Drawing.Color]::FromArgb(149, 165, 166) }
    }

    $ring = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(18, 24, 32))
    $disc = New-Object System.Drawing.SolidBrush($fill)
    $white = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
    $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::White, [float](3.4 * $s))
    $pen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
    $pen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
    $pen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round

    $g.FillEllipse($ring, 0, 0, $Size, $Size)
    $g.FillEllipse($disc, [float](2 * $s), [float](2 * $s), [float](28 * $s), [float](28 * $s))

    switch ($Level) {
        "ok" {
            $pts = [System.Drawing.PointF[]]@(
                [System.Drawing.PointF]::new([float](8.5 * $s), [float](16.5 * $s)),
                [System.Drawing.PointF]::new([float](13.5 * $s), [float](21.5 * $s)),
                [System.Drawing.PointF]::new([float](23.5 * $s), [float](10.5 * $s))
            )
            $g.DrawLines($pen, $pts)
        }
        "warn" {
            $g.DrawLine($pen, [float](16 * $s), [float](8.5 * $s), [float](16 * $s), [float](19 * $s))
            $g.FillEllipse($white, [float](13.8 * $s), [float](22 * $s), [float](4.4 * $s), [float](4.4 * $s))
        }
        "down" {
            $g.DrawLine($pen, [float](10.5 * $s), [float](10.5 * $s), [float](21.5 * $s), [float](21.5 * $s))
            $g.DrawLine($pen, [float](21.5 * $s), [float](10.5 * $s), [float](10.5 * $s), [float](21.5 * $s))
        }
        default {
            $font = New-Object System.Drawing.Font("Segoe UI", [float](16 * $s), [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
            $sf = New-Object System.Drawing.StringFormat
            $sf.Alignment = [System.Drawing.StringAlignment]::Center
            $sf.LineAlignment = [System.Drawing.StringAlignment]::Center
            $g.DrawString("?", $font, $white, (New-Object System.Drawing.RectangleF(0, 0, $Size, $Size)), $sf)
            $font.Dispose()
            $sf.Dispose()
        }
    }

    $pen.Dispose()
    $disc.Dispose()
    $ring.Dispose()
    $white.Dispose()
    $g.Dispose()
    return $bmp
}

function Get-IconImageBytes($Bitmap) {
    $w = $Bitmap.Width
    $h = $Bitmap.Height
    $rect = New-Object System.Drawing.Rectangle(0, 0, $w, $h)
    $data = $Bitmap.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::ReadOnly, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $stride = $data.Stride
    $raw = New-Object byte[] ($stride * $h)
    [System.Runtime.InteropServices.Marshal]::Copy($data.Scan0, $raw, 0, $raw.Length)
    $Bitmap.UnlockBits($data)

    $xor = New-Object byte[] ($w * $h * 4)
    $maskStride = [int]([math]::Ceiling($w / 32.0) * 4)
    $mask = New-Object byte[] ($maskStride * $h)

    for ($y = 0; $y -lt $h; $y++) {
        [Array]::Copy($raw, $y * $stride, $xor, ($h - 1 - $y) * $w * 4, $w * 4)
        $maskY = $h - 1 - $y
        for ($x = 0; $x -lt $w; $x++) {
            if ($raw[$y * $stride + $x * 4 + 3] -eq 0) {
                $idx = $maskY * $maskStride + [int][math]::Floor($x / 8)
                $mask[$idx] = $mask[$idx] -bor (1 -shl (7 - ($x % 8)))
            }
        }
    }

    $ms = New-Object System.IO.MemoryStream
    $bw = New-Object System.IO.BinaryWriter($ms)
    $bw.Write([uint32]40)
    $bw.Write([int32]$w)
    $bw.Write([int32]($h * 2))
    $bw.Write([uint16]1)
    $bw.Write([uint16]32)
    $bw.Write([uint32]0)
    $bw.Write([uint32]$xor.Length)
    $bw.Write([uint32]0)
    $bw.Write([uint32]0)
    $bw.Write([uint32]0)
    $bw.Write([uint32]0)
    $bw.Write([byte[]]$xor)
    $bw.Write([byte[]]$mask)
    $bw.Flush()
    $bytes = $ms.ToArray()
    $bw.Close()
    $ms.Dispose()
    return ,$bytes
}

function Write-IcoFile([object[]]$Bitmaps, [string]$Path) {
    $images = @()
    foreach ($b in $Bitmaps) { $images += ,(Get-IconImageBytes $b) }

    $offset = 6 + (16 * $images.Count)
    $fs = [System.IO.File]::Open($Path, [System.IO.FileMode]::Create)
    $bw = New-Object System.IO.BinaryWriter($fs)
    $bw.Write([uint16]0)
    $bw.Write([uint16]1)
    $bw.Write([uint16]$images.Count)
    for ($i = 0; $i -lt $images.Count; $i++) {
        $img = $images[$i]
        $bw.Write([byte]$Bitmaps[$i].Width)
        $bw.Write([byte]$Bitmaps[$i].Height)
        $bw.Write([byte]0)
        $bw.Write([byte]0)
        $bw.Write([uint16]1)
        $bw.Write([uint16]32)
        $bw.Write([uint32]$img.Length)
        $bw.Write([uint32]$offset)
        $offset += $img.Length
    }
    foreach ($img in $images) { $bw.Write([byte[]]$img) }
    $bw.Close()
    $fs.Close()
}

function New-TrayIconFile {
    $bitmaps = @()
    foreach ($size in 16, 24, 32, 48, 64) { $bitmaps += ,(New-StatusBitmap "ok" $size) }
    Write-IcoFile $bitmaps $script:IcoPath
    foreach ($b in $bitmaps) { $b.Dispose() }
}

function Get-StatusIcon([string]$Level) {
    $path = Join-Path $script:IconDir ($Level + ".ico")
    $bitmaps = @()
    foreach ($size in 16, 24, 32, 48) { $bitmaps += ,(New-StatusBitmap $Level $size) }
    Write-IcoFile $bitmaps $path
    foreach ($b in $bitmaps) { $b.Dispose() }
    return (New-Object System.Drawing.Icon($path))
}

function Show-Balloon([string]$Title, [string]$Text, [string]$Kind) {
    if (-not $script:Tray) { return }
    try {
        $tipIcon = [System.Windows.Forms.ToolTipIcon]::Info
        if ($Kind -eq "Warning") { $tipIcon = [System.Windows.Forms.ToolTipIcon]::Warning }
        if ($Kind -eq "Error") { $tipIcon = [System.Windows.Forms.ToolTipIcon]::Error }
        $script:Tray.ShowBalloonTip(5000, $Title, $Text, $tipIcon)
    } catch { }
}

function Get-StartupLink {
    return (Join-Path ([Environment]::GetFolderPath("Startup")) "BBSPOS Servidores.lnk")
}

function Get-StartMenuLink {
    $dir = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs"
    if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    return (Join-Path $dir "BBSPOS Servidores.lnk")
}

function New-TrayShortcut([string]$Path) {
    $ws = New-Object -ComObject WScript.Shell
    $sc = $ws.CreateShortcut($Path)
    $sc.TargetPath = Join-Path $env:WINDIR "System32\wscript.exe"
    $sc.Arguments = '"' + $script:Vbs + '"'
    $sc.WorkingDirectory = $script:BaseDir
    $sc.WindowStyle = 7
    $sc.Description = "Estado de los servidores BBSPOS"
    if (Test-Path -LiteralPath $script:IcoPath) { $sc.IconLocation = $script:IcoPath + ",0" }
    $sc.Save()
}

function Install-Tray {
    if (-not (Test-Path -LiteralPath $script:IcoPath)) { New-TrayIconFile }
    New-TrayShortcut (Get-StartupLink)
    New-TrayShortcut (Get-StartMenuLink)
}

function Remove-StartupLink {
    $path = Get-StartupLink
    if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue }
}

function Uninstall-Tray {
    foreach ($path in @((Get-StartupLink), (Get-StartMenuLink))) {
        if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Force }
    }
}

function Test-ProdBuild([string]$Name) {
    $buildId = Join-Path $script:Root ("apps\" + $Name + "\.next\BUILD_ID")
    return (Test-Path -LiteralPath $buildId)
}

function Invoke-StopServers([string]$Name) {
    $argList = @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", $script:Stopper, "-Quiet")
    if ($Name) { $argList += @("-App", $Name) }
    & powershell.exe @argList | Out-Null
}

function Invoke-Watchdog([string[]]$Arguments) {
    $node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
    if (-not $node) { throw "No se encontro node.exe en el PATH." }
    & $node $script:Watchdog @Arguments | Out-Null
}

function Start-ProdStack {
    Start-Process -FilePath "powershell.exe" `
        -ArgumentList @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "`"$script:ProdStart`"") `
        -WindowStyle Hidden
}

function Start-RestartStack {
    Start-Process -FilePath "powershell.exe" `
        -ArgumentList @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "`"$script:RestartProd`"") `
        -WindowStyle Hidden
}

function Read-WatchdogStatus {
    $statusPath = Join-Path $script:DataDir "state\watchdog-status.json"
    if (-not (Test-Path -LiteralPath $statusPath)) { return $null }
    try { return (Get-Content -LiteralPath $statusPath -Raw | ConvertFrom-Json) } catch { return $null }
}

function Start-OneServer([string]$Name) {
    $node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
    if (-not $node) { throw "No se encontro node.exe en el PATH." }
    $launcherArg = '"' + $script:Launcher + '"'
    Start-Process -FilePath $node -ArgumentList @($launcherArg, "--app", $Name, "--mode", $script:Mode) -WindowStyle Hidden
}

function Start-AllServers {
    if ($script:Mode -eq "prod") {
        $missing = @()
        foreach ($name in $script:Apps.Keys) {
            if (-not (Test-ProdBuild $name)) { $missing += $script:Apps[$name].Label }
        }
        if ($missing.Count -gt 0) {
            Show-Balloon "BBSPOS" ("Falta compilar para produccion: " + ($missing -join ", ") + ". Corre build-all-prod.bat.") "Warning"
            return
        }
        Invoke-Watchdog @("--maintenance-off")
        Start-ProdStack
        return
    }

    Invoke-StopServers $null
    try { Invoke-Watchdog @("--maintenance-off") } catch { }
    foreach ($name in $script:Apps.Keys) {
        try {
            Start-OneServer $name
        } catch {
            Show-Balloon "BBSPOS" $_.Exception.Message "Error"
        }
    }
}

function Show-ConsoleStatus {
    Write-Host ("BBSPOS - modo {0}" -f $script:Mode)
    foreach ($name in $script:Apps.Keys) {
        $app = $script:Apps[$name]
        $on = Test-Port $app.Port
        $state = if ($on) { "activo" } else { "detenido" }
        Write-Host ("  {0,-7} puerto {1}  {2,-9} {3}" -f $app.Label, $app.Port, $state, $app.Url)
    }
    if ($script:Mode -eq "prod") {
        $wd = Read-WatchdogStatus
        if ($wd) {
            Write-Host ("  Watchdog: modo {0}" -f $wd.mode)
            if ($wd.workers) {
                foreach ($prop in $wd.workers.PSObject.Properties) {
                    Write-Host ("    worker {0,-18} {1}" -f $prop.Name, $prop.Value.status)
                }
            }
            if ($wd.proxy) {
                Write-Host ("    proxy               {0}" -f $wd.proxy.status)
            }
        } else {
            Write-Host "  Watchdog: sin estado"
        }
    }
}

function Get-LogPath([string]$Name) {
    if ($Name -eq "watchdog") { return (Join-Path $script:LogDir "watchdog.log") }
    if ($Name -eq "proxy") { return (Join-Path $script:LogDir "proxy.log") }
    $suffix = if ($script:Mode -eq "prod") { "" } else { "-dev" }
    return (Join-Path $script:LogDir ("apps\" + $Name + $suffix + ".log"))
}

$script:Mode = Get-Mode

if ($MakeIcon) {
    New-TrayIconFile
    Write-Host ("Icono generado: " + $script:IcoPath)
    return
}
if ($Install) {
    Install-Tray
    Write-Host "Accesos directos creados (Inicio de Windows y Menu Inicio)."
    return
}
if ($Uninstall) {
    Uninstall-Tray
    Write-Host "Accesos directos eliminados."
    return
}
if ($Status) {
    Show-ConsoleStatus
    return
}
if ($Stop) {
    Invoke-StopServers $null
    Write-Host "Servidores detenidos."
    return
}
if ($Start) {
    Start-AllServers
    Write-Host "Servidores iniciando."
    return
}
if ($Restart) {
    if ($script:Mode -eq "prod") {
        Start-RestartStack
    }
    else {
        Invoke-StopServers $null
        Start-AllServers
    }
    Write-Host "Servidores reiniciando."
    return
}

$createdNew = $false
$script:Mutex = [System.Threading.Mutex]::new($true, "Local\BBSPOSTray", [ref]$createdNew)
if (-not $createdNew) { return }

function Update-Status([bool]$Notify) {
    $changed = $false
    $up = 0
    foreach ($name in $script:Apps.Keys) {
        $alive = Test-Port $script:Apps[$name].Port
        $script:State[$name] = $alive
        if ($alive) { $up++ }
    }

    $level = "warn"
    if ($up -eq $script:Apps.Count) { $level = "ok" }
    elseif ($up -eq 0) { $level = "down" }

    $wdStatus = if ($script:Mode -eq "prod") { Read-WatchdogStatus } else { $null }
    if ($wdStatus -and $wdStatus.mode -eq "maintenance") { $level = "warn" }
    elseif ($wdStatus -and $wdStatus.mode -eq "safe-mode") { $level = "down" }

    if (-not $script:Icons.ContainsKey($level)) {
        $script:Icons[$level] = Get-StatusIcon $level
    }
    if ($script:Level -ne $level) {
        $script:Tray.Icon = $script:Icons[$level]
        $script:Level = $level
        $changed = $true
    }

    $parts = @()
    foreach ($name in $script:Apps.Keys) {
        $flag = if ($script:State[$name]) { "OK" } else { "OFF" }
        $parts += ($script:Apps[$name].Label + " " + $flag)
    }
    $script:Tray.Text = ("BBSPOS " + $script:Mode + ": " + ($parts -join ", "))

    foreach ($name in $script:Apps.Keys) {
        $state = if ($script:State[$name]) { "activo" } else { "detenido" }
        $script:StatusItems[$name].Text = ("{0} ({1}): {2}" -f $script:Apps[$name].Label, $script:Apps[$name].Port, $state)
    }

    if ($wdStatus -and $wdStatus.mode -eq "maintenance") {
        $header = "Estado ($($script:Mode)): modo mantenimiento"
    }
    elseif ($wdStatus -and $wdStatus.mode -eq "safe-mode") {
        $header = "Estado ($($script:Mode)): MODO SEGURO"
    }
    else {
        $header = switch ($level) {
            "ok"    { "Estado ({0}): todo activo" -f $script:Mode }
            "down"  { "Estado ({0}): todo detenido" -f $script:Mode }
            default { "Estado ({0}): parcial" -f $script:Mode }
        }
    }
    $script:MiHeader.Text = $header

    if ($changed) {
        try {
            Add-Content -LiteralPath $script:TrayLog -Value ('[{0}] {1}' -f (Get-Date -Format 'HH:mm:ss'), $header) -Encoding UTF8
        } catch { }
    }

    if ($Notify -and $script:LastNotified -ne "" -and $level -ne $script:LastNotified) {
        if ($level -eq "ok") {
            Show-Balloon "BBSPOS" "Servidores activos." "Info"
        } elseif ($level -eq "down") {
            Show-Balloon "BBSPOS" "Ningun servidor responde." "Error"
        } else {
            $off = @()
            foreach ($name in $script:Apps.Keys) {
                if (-not $script:State[$name]) { $off += $script:Apps[$name].Label }
            }
            Show-Balloon "BBSPOS" ("Sin respuesta: " + ($off -join ", ")) "Warning"
        }
    }
    if ($Notify) { $script:LastNotified = $level }
}

$script:Icons["unknown"] = Get-StatusIcon "unknown"

$script:Tray = New-Object System.Windows.Forms.NotifyIcon
$script:Tray.Icon = $script:Icons["unknown"]
$script:Tray.Text = "BBSPOS: comprobando..."
$script:Tray.Visible = $true

$script:Menu = New-Object System.Windows.Forms.ContextMenuStrip
$script:Menu.ShowImageMargin = $false

$boldFont = New-Object System.Drawing.Font("Segoe UI", 9, [System.Drawing.FontStyle]::Bold)

$script:MiHeader = New-Object System.Windows.Forms.ToolStripMenuItem("Estado: comprobando...")
$script:MiHeader.Enabled = $false
$script:MiHeader.Font = $boldFont
[void]$script:Menu.Items.Add($script:MiHeader)

$script:StatusItems = @{}
foreach ($name in $script:Apps.Keys) {
    $mi = New-Object System.Windows.Forms.ToolStripMenuItem(("{0} ({1}): ..." -f $script:Apps[$name].Label, $script:Apps[$name].Port))
    $mi.Enabled = $false
    [void]$script:Menu.Items.Add($mi)
    $script:StatusItems[$name] = $mi
}
[void]$script:Menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))

$miOpen = New-Object System.Windows.Forms.ToolStripMenuItem("Abrir")
foreach ($name in $script:Apps.Keys) {
    $mi = New-Object System.Windows.Forms.ToolStripMenuItem($script:Apps[$name].Label)
    $mi.Tag = $script:Apps[$name].Url
    $mi.Add_Click({ Start-Process $this.Tag })
    [void]$miOpen.DropDownItems.Add($mi)
}
[void]$script:Menu.Items.Add($miOpen)
[void]$script:Menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))

$miStart = New-Object System.Windows.Forms.ToolStripMenuItem("Iniciar servidores")
$miStop = New-Object System.Windows.Forms.ToolStripMenuItem("Detener servidores")
$miRestart = New-Object System.Windows.Forms.ToolStripMenuItem("Reiniciar servidores")
[void]$script:Menu.Items.Add($miStart)
[void]$script:Menu.Items.Add($miStop)
[void]$script:Menu.Items.Add($miRestart)
[void]$script:Menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))

$miMode = New-Object System.Windows.Forms.ToolStripMenuItem("Modo: produccion")
[void]$script:Menu.Items.Add($miMode)

$miLogs = New-Object System.Windows.Forms.ToolStripMenuItem("Ver logs")
$logTargets = @()
foreach ($name in $script:Apps.Keys) { $logTargets += @{ Key = $name; Label = $script:Apps[$name].Label } }
$logTargets += @{ Key = "watchdog"; Label = "Watchdog" }
$logTargets += @{ Key = "proxy"; Label = "Proxy" }
foreach ($target in $logTargets) {
    $mi = New-Object System.Windows.Forms.ToolStripMenuItem($target.Label)
    $mi.Tag = $target.Key
    $mi.Add_Click({
        $path = Get-LogPath $this.Tag
        if (Test-Path -LiteralPath $path) {
            Start-Process "notepad.exe" -ArgumentList ('"' + $path + '"')
        } else {
            Show-Balloon "BBSPOS" ("Todavia no hay log: " + $path) "Warning"
        }
    })
    [void]$miLogs.DropDownItems.Add($mi)
}
[void]$miLogs.DropDownItems.Add((New-Object System.Windows.Forms.ToolStripSeparator))
$miLogFolder = New-Object System.Windows.Forms.ToolStripMenuItem("Abrir carpeta de logs")
$miLogFolder.Add_Click({
    if (Test-Path -LiteralPath $script:LogDir) { Start-Process "explorer.exe" -ArgumentList ('"' + $script:LogDir + '"') }
    else { Show-Balloon "BBSPOS" ("No existe la carpeta de logs: " + $script:LogDir) "Warning" }
})
[void]$miLogs.DropDownItems.Add($miLogFolder)
$miWorkerFolder = New-Object System.Windows.Forms.ToolStripMenuItem("Abrir carpeta de workers")
$miWorkerFolder.Add_Click({
    $workersDir = Join-Path $script:LogDir "workers"
    if (Test-Path -LiteralPath $workersDir) { Start-Process "explorer.exe" -ArgumentList ('"' + $workersDir + '"') }
    else { Show-Balloon "BBSPOS" ("No existe la carpeta de workers: " + $workersDir) "Warning" }
})
[void]$miLogs.DropDownItems.Add($miWorkerFolder)
[void]$script:Menu.Items.Add($miLogs)
[void]$script:Menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))

$miStartup = New-Object System.Windows.Forms.ToolStripMenuItem("Iniciar con Windows")
$miStartup.CheckOnClick = $false
$miStartup.Checked = Test-Path -LiteralPath (Get-StartupLink)
[void]$script:Menu.Items.Add($miStartup)
[void]$script:Menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))

$miExit = New-Object System.Windows.Forms.ToolStripMenuItem("Salir (deja los servidores activos)")
[void]$script:Menu.Items.Add($miExit)

$script:Tray.ContextMenuStrip = $script:Menu

$miStart.Add_Click({
    try {
        $script:Tray.Text = "BBSPOS: iniciando servidores..."
        Start-AllServers
        Show-Balloon "BBSPOS" "Iniciando servidores, espera unos segundos..." "Info"
    } catch {
        Show-Balloon "BBSPOS" $_.Exception.Message "Error"
    }
})

$miStop.Add_Click({
    try {
        Invoke-StopServers $null
        Update-Status $false
        Show-Balloon "BBSPOS" "Servicios detenidos (modo mantenimiento)." "Info"
    } catch {
        Show-Balloon "BBSPOS" $_.Exception.Message "Error"
    }
})

$miRestart.Add_Click({
    try {
        $script:Tray.Text = "BBSPOS: reiniciando servidores..."
        if ($script:Mode -eq "prod") {
            Start-RestartStack
        }
        else {
            Invoke-StopServers $null
            Start-AllServers
        }
        Show-Balloon "BBSPOS" "Reiniciando servidores..." "Info"
    } catch {
        Show-Balloon "BBSPOS" $_.Exception.Message "Error"
    }
})

$miMode.Add_Click({
    if ($script:Mode -eq "prod") { $script:Mode = "dev" } else { $script:Mode = "prod" }
    Set-Content -LiteralPath $script:ModeFile -Value $script:Mode -Encoding ASCII
    $miMode.Text = "Modo: " + $(if ($script:Mode -eq "prod") { "produccion" } else { "desarrollo" })
    Update-Status $false
    Show-Balloon "BBSPOS" ("Modo " + $script:Mode + ". Reinicia los servidores para aplicarlo.") "Info"
})

$miStartup.Add_Click({
    try {
        if ($miStartup.Checked) {
            Remove-StartupLink
            $miStartup.Checked = $false
        } else {
            Install-Tray
            $miStartup.Checked = $true
        }
    } catch {
        Show-Balloon "BBSPOS" $_.Exception.Message "Error"
    }
})

$miExit.Add_Click({
    Show-Balloon "BBSPOS" "Bandeja cerrada. Los servidores siguen activos. Reabri con abrir-tray.bat o el acceso del Menu Inicio." "Info"
    Start-Sleep -Milliseconds 300
    $script:Timer.Stop()
    $script:Tray.Visible = $false
    $script:Tray.Dispose()
    $script:Context.ExitThread()
})

$script:Tray.Add_DoubleClick({ Start-Process $script:Apps["admin"].Url })

$script:Context = New-Object System.Windows.Forms.ApplicationContext

$script:Timer = New-Object System.Windows.Forms.Timer
$script:Timer.Interval = 5000
$script:Timer.Add_Tick({ Update-Status $true })
$script:Timer.Start()

$script:State = @{}
foreach ($name in $script:Apps.Keys) { $script:State[$name] = $false }
$miMode.Text = "Modo: " + $(if ($script:Mode -eq "prod") { "produccion" } else { "desarrollo" })

Update-Status (-not $NoStart)
$script:LastNotified = $script:Level

[System.Windows.Forms.Application]::EnableVisualStyles()
[System.Windows.Forms.Application]::Run($script:Context)
