@echo off
setlocal
rem Respaldo diario de la base SQLite. Lo usa la tarea programada y el menu de Admin.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0backup-job.ps1" %*
exit /b %ERRORLEVEL%
