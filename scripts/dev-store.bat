@echo off
rem Levanta el store (puerto 3000) oculto y abre el navegador al quedar listo.
rem Logs: %TEMP%\bbspos-store.log
call "%~dp0_dev-launch.bat" store @bbspos/store 3000 http://localhost:3000
