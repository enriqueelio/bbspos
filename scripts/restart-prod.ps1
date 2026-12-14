[CmdletBinding()]
param(
    [switch]$SkipProxy
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$log = Join-Path $env:TEMP "bbspos-restart-prod.log"

Start-Sleep -Seconds 3
"=== $(Get-Date -Format o) :: reinicio solicitado ===" |
    Out-File -LiteralPath $log -Append -Encoding utf8

& "$PSScriptRoot\stop-servers.ps1" *>> $log
& "$PSScriptRoot\prod-start.ps1" @PSBoundParameters *>> $log
