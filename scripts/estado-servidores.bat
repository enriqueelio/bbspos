@echo off
rem Muestra el estado de los cuatro servidores de BBSPOS.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0bbspos-tray.ps1" -Status
pause
