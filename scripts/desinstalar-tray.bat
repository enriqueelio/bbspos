@echo off
rem Elimina los accesos directos de inicio y del Menu Inicio.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0bbspos-tray.ps1" -Uninstall
echo.
echo Accesos directos eliminados. Si la bandeja esta abierta, usa Salir para cerrarla.
pause
