@echo off
setlocal

rem Uso: _dev-launch.bat <nombre> <filtro-pnpm> <puerto> <url>
rem   Detiene el servidor previo y lo levanta oculto via start-server.mjs.
rem   Log: %TEMP%\bbspos-<nombre>.log. Helper de dev-*.bat: no lo ejecutes solo.

set "NAME=%~1"
set "PORT=%~3"
set "URL=%~4"
set "ROOT=%~dp0.."

if "%NAME%"=="" (
    echo [_dev-launch] ERROR: falta el nombre. Uso: _dev-launch.bat ^<nombre^> ^<filtro^> ^<puerto^> ^<url^>
    exit /b 1
)

echo [_dev-launch] Deteniendo %NAME% si estaba activo...
powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\scripts\stop-servers.ps1" -App %NAME% -Quiet

echo [_dev-launch] Iniciando %NAME% (dev) en el puerto %PORT%...
node "%ROOT%\scripts\start-server.mjs" --app %NAME% --mode dev
if errorlevel 1 (
    echo [_dev-launch] ERROR: no se pudo iniciar %NAME%. Revisa %TEMP%\bbspos-%NAME%.log
    exit /b 1
)
echo [_dev-launch] %NAME%: %URL%
echo [_dev-launch] Log: %TEMP%\bbspos-%NAME%.log
exit /b 0
