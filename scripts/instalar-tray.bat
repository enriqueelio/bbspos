@echo off
rem Genera el icono y crea los accesos directos de la bandeja:
rem   - Inicio de Windows (arranca la bandeja al iniciar sesion)
rem   - Menu Inicio (para reabrirla despues de Salir)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0bbspos-tray.ps1" -MakeIcon
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0bbspos-tray.ps1" -Install
echo.
echo Listo. La bandeja se abrira sola al iniciar Windows.
echo Para abrirla ahora: scripts\abrir-tray.bat
pause
