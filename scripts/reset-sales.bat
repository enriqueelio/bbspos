@echo off
setlocal
rem Deja las ventas en cero conservando catalogo y usuarios.
rem Uso: scripts\reset-sales.bat [--yes] [--purge-customers] [--reset-lunch] [--no-backup]
set "ROOT=%~dp0.."
if not defined DATABASE_URL (
    for /f "usebackq tokens=1,* delims==" %%A in ("%ROOT%\packages\db\prisma\.env") do (
        if /i "%%A"=="DATABASE_URL" set "DATABASE_URL=%%~B"
    )
)
node "%ROOT%\packages\db\scripts\reset-sales.mjs" %*
exit /b %ERRORLEVEL%
