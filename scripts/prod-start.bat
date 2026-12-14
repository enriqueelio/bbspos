@echo off
rem Arranca proxy HTTPS + store, admin, cajero y mesero en produccion.
rem Uso: prod-start.bat [-Build] [-SkipProxy]
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0prod-start.ps1" %*
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" pause
exit /b %RC%
