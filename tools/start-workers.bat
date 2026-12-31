@echo off
setlocal
node "%~dp0..\scripts\start-worker.mjs" all
exit /b %ERRORLEVEL%
