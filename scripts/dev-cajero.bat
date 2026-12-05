@echo off
rem Levanta el cajero (puerto 3002) oculto y abre el navegador al quedar listo.
rem Logs: %TEMP%\bbspos-cajero.log
call "%~dp0_dev-launch.bat" cajero @bbspos/cajero 3002 http://localhost:3002
