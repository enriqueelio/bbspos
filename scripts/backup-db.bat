@echo off
setlocal
rem Backup diario de la base SQLite. Lo usa la tarea programada de Windows.
rem DATABASE_URL se toma de packages\db\prisma\.env si no viene del entorno.
set "ROOT=%~dp0.."
if not defined BBSPOS_BACKUP_DIR set "BBSPOS_BACKUP_DIR=C:\bbspos-data\backups"
if not defined BBSPOS_BACKUP_RETENTION_DAYS set "BBSPOS_BACKUP_RETENTION_DAYS=14"
if not exist "%BBSPOS_BACKUP_DIR%" mkdir "%BBSPOS_BACKUP_DIR%"

if not defined DATABASE_URL (
    for /f "usebackq tokens=1,* delims==" %%A in ("%ROOT%\packages\db\prisma\.env") do (
        if /i "%%A"=="DATABASE_URL" set "DATABASE_URL=%%~B"
    )
)

node "%ROOT%\packages\db\scripts\backup-db.mjs" >> "%BBSPOS_BACKUP_DIR%\backup.log" 2>&1
exit /b %ERRORLEVEL%
