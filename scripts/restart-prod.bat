@echo off
rem Detiene los servidores y los vuelve a iniciar.
rem Si hay una restauracion pendiente, prod-start la aplica antes de arrancar.
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0restart-prod.ps1" %*
exit /b %ERRORLEVEL%
