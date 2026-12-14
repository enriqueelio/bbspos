[CmdletBinding()]
param(
    [string]$BackupDir = "C:\bbspos-data\backups"
)

if (-not (Test-Path -LiteralPath $BackupDir)) {
    throw "No existe la carpeta de backups: $BackupDir"
}

Get-ChildItem -LiteralPath $BackupDir -Filter "bbspos-*.db" -File |
    Sort-Object LastWriteTime -Descending |
    Select-Object `
        Name,
        @{ Name = "MB"; Expression = { [math]::Round($_.Length / 1MB, 2) } },
        LastWriteTime |
    Format-Table -AutoSize
