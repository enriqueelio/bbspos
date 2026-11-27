@echo off
rem Levanta el cajero en produccion (puerto 3002) para instalar/usar la PWA.
rem Requiere haber corrido build-prod.bat antes.
rem Logs: %TEMP%\bbspos-cajero-prod.log
call "%~dp0_prod-launch.bat" cajero @bbspos/cajero 3002 http://localhost:3002
pause
