@echo off
rem Compila cajero y admin para produccion (necesario para instalar la PWA).
rem Cerra los dev servers antes para evitar conflictos con la carpeta .next.
set "ROOT=%~dp0.."
set "PNPM=pnpm"
where pnpm >nul 2>&1 || set "PNPM=corepack pnpm"

cd /d "%ROOT%"
echo [build-prod] Compilando cajero...
call %PNPM% --filter @bbspos/cajero build
if errorlevel 1 goto :error
echo [build-prod] Compilando admin...
call %PNPM% --filter @bbspos/admin build
if errorlevel 1 goto :error
echo [build-prod] Listo. Ahora podes correr start-cajero.bat / start-admin.bat.
pause
exit /b 0

:error
echo [build-prod] ERROR: la compilacion fallo. Revisa los mensajes de arriba.
pause
exit /b 1
