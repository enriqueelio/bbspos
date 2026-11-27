@echo off
rem Levanta el admin en produccion (puerto 3001) para instalar/usar la PWA.
rem Requiere haber corrido build-prod.bat antes.
rem Logs: %TEMP%\bbspos-admin-prod.log
call "%~dp0_prod-launch.bat" admin @bbspos/admin 3001 http://localhost:3001
pause
