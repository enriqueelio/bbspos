@echo off
rem Levanta los cuatro servidores de una vez; no abre navegador.
rem   store  3000   http://localhost:3000
rem   admin  3001   http://localhost:3001
rem   cajero 3002   http://localhost:3002
rem   mesero 3003   http://localhost:3003
rem Logs: %TEMP%\bbspos-<servidor>.log
rem Para un solo servidor con navegador automatico, usa scripts\dev-<servidor>.bat.

call "%~dp0_dev-launch.bat" store  @bbspos/store  3000 http://localhost:3000 batch
call "%~dp0_dev-launch.bat" admin  @bbspos/admin  3001 http://localhost:3001 batch
call "%~dp0_dev-launch.bat" cajero @bbspos/cajero 3002 http://localhost:3002 batch
call "%~dp0_dev-launch.bat" mesero @bbspos/mesero 3003 http://localhost:3003 batch

echo.
echo [dev-all] Los cuatro servidores estan levantandose (sin ventanas, sin navegador).
echo [dev-all] Tardan ~10 s en compilar la primera pagina.
echo [dev-all] Usa la bandeja (scripts\abrir-tray.bat) o estado-servidores.bat.
pause
exit /b 0
