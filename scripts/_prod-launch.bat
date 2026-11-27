@echo off
setlocal enabledelayedexpansion

rem Uso: _prod-launch.bat <nombre> <filtro-pnpm> <puerto> <url>
rem   Levanta el servidor en produccion (next start) en una ventana minima.
rem   Requiere haber corrido build-prod.bat antes. Helper de start-*.bat.

set "NAME=%~1"
set "FILTER=%~2"
set "PORT=%~3"
set "URL=%~4"
set "ROOT=%~dp0.."
set "LOG=%TEMP%\bbspos-%~1-prod.log"

if "%NAME%"=="" (
    echo [_prod-launch] ERROR: falta el nombre. Uso: _prod-launch.bat ^<nombre^> ^<filtro^> ^<puerto^> ^<url^>
    exit /b 1
)

rem pnpm puede venir del PATH o solo via corepack
set "PNPM=pnpm"
where pnpm >nul 2>&1 || set "PNPM=corepack pnpm"

echo [_prod-launch] Liberando el puerto %PORT%...
call :killport %PORT%
rem ~2s sin depender de stdin (timeout falla con entrada redirigida)
ping -n 3 127.0.0.1 >nul

start "%NAME% bbspos (prod)" /min cmd /c "cd /d ""%ROOT%"" && %PNPM% --filter %FILTER% start > ""%LOG%"" 2>&1"
echo [_prod-launch] %NAME%: %URL%
echo [_prod-launch] Log: %LOG%
exit /b 0

:killport
for /f "tokens=5" %%P in ('netstat -aon ^| findstr ":%~1 " ^| findstr "LISTENING"') do taskkill /PID %%P /F >nul 2>&1
goto :eof
