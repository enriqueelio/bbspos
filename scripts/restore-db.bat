@echo off
rem Restaura un backup sobre la base de produccion.
rem Uso: scripts\restore-db.bat -Backup "C:\bbspos-data\backups\bbspos-....db"
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0restore-db.ps1" %*
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" pause
exit /b %RC%
