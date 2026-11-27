@echo off
rem Abre el icono de bandeja de BBSPOS sin mostrar ventanas.
start "" wscript.exe //nologo "%~dp0bbspos-tray.vbs"
exit /b 0
