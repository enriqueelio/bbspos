@echo off
setlocal

rem Uso: _dev-launch.bat <nombre> <filtro-pnpm> <puerto> <url> [batch]
rem   Detiene el servidor previo y lo levanta oculto via start-server.mjs.
rem   Espera a que el puerto responda, abre el navegador y deja el mensaje
rem   en pantalla hasta que se presione una tecla.
rem   "batch" = no espera, no abre navegador y no pausa (lo usa dev-all.bat).
rem   Variables opcionales: BBSPOS_NO_OPEN=1 (no abre navegador),
rem   BBSPOS_NO_PAUSE=1 (no pausa; util para automatizar).
rem   Log: %TEMP%\bbspos-<nombre>.log. Helper de dev-*.bat: no lo ejecutes solo.

set "NAME=%~1"
set "PORT=%~3"
set "URL=%~4"
set "MODE=%~5"
set "ROOT=%~dp0.."
set "LOG=%TEMP%\bbspos-%NAME%.log"

if "%NAME%"=="" (
    echo [_dev-launch] ERROR: falta el nombre. Uso: _dev-launch.bat ^<nombre^> ^<filtro^> ^<puerto^> ^<url^> [batch]
    exit /b 1
)

echo [_dev-launch] Deteniendo %NAME% si estaba activo...
powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\scripts\stop-servers.ps1" -App %NAME% -Quiet

echo [_dev-launch] Iniciando %NAME% (dev) en el puerto %PORT%...
node "%ROOT%\scripts\start-server.mjs" --app %NAME% --mode dev
if errorlevel 1 goto :failed

if /i "%MODE%"=="batch" goto :done

echo [_dev-launch] Esperando a que %NAME% responda en http://localhost:%PORT% (max. 90 s)...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$deadline = (Get-Date).AddSeconds(90); while ((Get-Date) -lt $deadline) { $c = New-Object System.Net.Sockets.TcpClient; try { $c.Connect('127.0.0.1', %PORT%); if ($c.Connected) { $c.Close(); exit 0 } } catch { }; $c.Dispose(); Start-Sleep -Milliseconds 500 }; exit 1"
if errorlevel 1 goto :timeout

echo [_dev-launch] %NAME% listo.
if not defined BBSPOS_NO_OPEN start "" "%URL%"
goto :done

:failed
echo [_dev-launch] ERROR: no se pudo iniciar %NAME%. Revisa %LOG%
goto :end_error

:timeout
echo [_dev-launch] ERROR: %NAME% no respondio en 90 s. Ultimas lineas de %LOG%:
powershell -NoProfile -Command "Get-Content -LiteralPath '%LOG%' -Tail 12 -ErrorAction SilentlyContinue"
goto :end_error

:end_error
if /i "%MODE%"=="batch" exit /b 1
if defined BBSPOS_NO_PAUSE exit /b 1
pause
exit /b 1

:done
echo [_dev-launch] %NAME%: %URL%
echo [_dev-launch] Log: %LOG%
if /i "%MODE%"=="batch" exit /b 0
if defined BBSPOS_NO_PAUSE exit /b 0
pause
exit /b 0
