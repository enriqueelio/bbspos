@echo off
rem Levanta cajero (3002) y admin (3001) en produccion, cada uno en su ventana.
rem Requiere haber corrido build-prod.bat antes.
rem Logs: %TEMP%\bbspos-<servidor>-prod.log

call "%~dp0_prod-launch.bat" cajero @bbspos/cajero 3002 http://localhost:3002
call "%~dp0_prod-launch.bat" admin  @bbspos/admin  3001 http://localhost:3001

echo.
echo [prod-all] Servidores en produccion levantandose. Abri:
echo   Cajero: http://localhost:3002
echo   Admin:  http://localhost:3001
pause
