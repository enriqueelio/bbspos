@echo off
setlocal
rem Compila los cuatro servidores para produccion.
rem Cerra los servidores antes para evitar conflictos con la carpeta .next.
set "ROOT=%~dp0.."
set "PNPM=pnpm"
where pnpm >nul 2>&1 || set "PNPM=corepack pnpm"

cd /d "%ROOT%"
for %%A in (store admin cajero mesero) do (
    echo [build-all-prod] Compilando %%A...
    call %PNPM% --filter @bbspos/%%A build
    if errorlevel 1 goto :error
)

echo [build-all-prod] Listo. Ya podes iniciar los servidores desde la bandeja.
pause
exit /b 0

:error
echo [build-all-prod] ERROR: la compilacion fallo. Revisa los mensajes de arriba.
pause
exit /b 1
