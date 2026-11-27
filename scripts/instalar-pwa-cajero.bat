@echo off
setlocal
rem Abre el cajero en Edge (ventana normal) para instalar la PWA en Windows.
rem Si el servidor de produccion no esta corriendo, lo levanta.
rem Requiere haber corrido build-prod.bat al menos una vez.

set "URL=http://localhost:3002"
set "PORT=3002"
set "EDGE=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not exist "%EDGE%" set "EDGE=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
if not exist "%EDGE%" set "EDGE=msedge"

netstat -aon | findstr ":%PORT% " | findstr "LISTENING" >nul 2>&1
if not errorlevel 1 goto :open

echo [instalar] El cajero no esta corriendo; levantandolo en produccion...
call "%~dp0_prod-launch.bat" cajero @bbspos/cajero 3002 %URL%

set /a TRIES=0
:wait
ping -n 2 127.0.0.1 >nul
netstat -aon | findstr ":%PORT% " | findstr "LISTENING" >nul 2>&1
if not errorlevel 1 goto :open
set /a TRIES+=1
if %TRIES% lss 60 goto :wait
echo [instalar] ERROR: el servidor no respondio en el puerto %PORT%.
echo [instalar] Proba corriendo build-prod.bat y luego start-cajero.bat.
pause
exit /b 1

:open
echo [instalar] Abriendo %URL% en Edge (ventana normal)...
start "" "%EDGE%" "%URL%"
echo.
echo [instalar] En la barra de direcciones, clic en el icono "Instalar"
echo [instalar] (o en el boton "Instalar Cajero", o menu ... ^> Aplicaciones ^> Instalar este sitio como aplicacion).
echo [instalar] Si el icono no aparece, recarga la pagina (F5) y espera unos segundos.
echo [instalar] Luego abrila desde el menu Inicio: no tiene barra de direcciones y la barra de titulo es oscura.
echo [instalar] NOTA: una ventana en modo --app NO toma el color del tema.
pause
exit /b 0
