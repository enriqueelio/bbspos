@echo off
setlocal
rem Instalador automatico de BBSPOS para una PC nueva con Windows 11.
rem Uso: abrir PowerShell/CMD como Administrador y ejecutar:
rem   scripts\instalar-nueva-pc.bat -HostName 192.168.1.30 -CatalogBundle C:\bbspos-transfer\bundle-catalogo
rem Simulacion sin cambios:
rem   scripts\instalar-nueva-pc.bat -HostName 192.168.1.30 -CatalogBundle C:\bbspos-transfer\bundle-catalogo -PlanOnly

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-new-pc.ps1" %*
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" (
    if not defined BBSPOS_NO_PAUSE pause
)
exit /b %RC%
