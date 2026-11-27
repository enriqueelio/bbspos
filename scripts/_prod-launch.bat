@echo off
setlocal

rem Uso: _prod-launch.bat <nombre> <filtro-pnpm> <puerto> <url>
rem   Detiene el servidor previo y lo levanta oculto via start-server.mjs.
rem   Requiere haber corrido build-prod.bat o build-all-prod.bat antes.
rem   Log: %TEMP%\bbspos-<nombre>-prod.log. Helper de start-*.bat.

set "NAME=%~1"
set "PORT=%~3"
set "URL=%~4"
set "ROOT=%~dp0.."

if "%NAME%"=="" (
    echo [_prod-launch] ERROR: falta el nombre. Uso: _prod-launch.bat ^<nombre^> ^<filtro^> ^<puerto^> ^<url^>
    exit /b 1
)

echo [_prod-launch] Deteniendo %NAME% si estaba activo...
powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\scripts\stop-servers.ps1" -App %NAME% -Quiet

echo [_prod-launch] Iniciando %NAME% (prod) en el puerto %PORT%...
node "%ROOT%\scripts\start-server.mjs" --app %NAME% --mode prod
if errorlevel 1 (
    echo [_prod-launch] ERROR: no se pudo iniciar %NAME%. Compila con build-all-prod.bat y revisa %TEMP%\bbspos-%NAME%-prod.log
    exit /b 1
)
echo [_prod-launch] %NAME%: %URL%
echo [_prod-launch] Log: %TEMP%\bbspos-%NAME%-prod.log
exit /b 0
