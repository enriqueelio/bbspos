# Bandeja de servidores BBSPOS

Controla los cuatro servidores de BBSPOS desde el área de notificación de Windows,
sin ventanas de `cmd` ni de `next-server`.

| App | Puerto | URL |
| --- | --- | --- |
| Store | 3000 | http://localhost:3000 |
| Admin | 3001 | http://localhost:3001 |
| Cajero | 3002 | http://localhost:3002 |
| Mesero | 3003 | http://localhost:3003 |

## Instalación

1. Compilá los cuatro servidores (necesario para el modo producción):

   ```bat
   scripts\build-all-prod.bat
   ```

2. Instalá la bandeja:

   ```bat
   scripts\instalar-tray.bat
   ```

   Esto genera `scripts\bbspos-tray.ico` y crea dos accesos directos:
   - **Inicio de Windows** → abre la bandeja al iniciar sesión.
   - **Menú Inicio** → `BBSPOS Servidores`, para reabrirla después de usar *Salir*.

3. Abrila ahora si querés: `scripts\abrir-tray.bat` (o el acceso del Menú Inicio).

> La bandeja arranca con Windows, pero **no** inicia los servidores sola.
> Los servidores se inician desde el menú de la bandeja.

## Uso

Clic derecho en el icono:

- **Estado (modo)**: verde = todo activo, amarillo = parcial, rojo = detenido.
- **Abrir**: abre Store, Admin, Cajero o Mesero en el navegador.
- **Iniciar / Detener / Reiniciar servidores**.
- **Modo**: alterna entre `produccion` (por defecto) y `desarrollo`.
  El cambio se aplica al reiniciar los servidores.
- **Ver logs**: abre el log de cada app en el Bloc de notas.
- **Iniciar con Windows**: activa o desactiva el arranque automático de la bandeja.
- **Salir**: cierra la bandeja pero **deja los servidores activos**.
  Para reabrirla usá `scripts\abrir-tray.bat` o `BBSPOS Servidores` en el Menú Inicio.

## Modos

- **produccion** (por defecto): usa `next start`. Requiere `.next\BUILD_ID` de cada app.
  Si falta compilar, la bandeja avisa qué app falta y no la inicia.
- **desarrollo**: usa `next dev`. No requiere build previo.

## Archivos y estado

- Estado y logs de la bandeja: `%LOCALAPPDATA%\bbspos\`
  - `tray-mode.txt` (modo actual)
  - `<app>.start.json` (último arranque de cada app)
  - `tray.log`, `tray-error.log`, `icons\`
- Logs de cada servidor: `%TEMP%\bbspos-<app>.log` (dev) y `%TEMP%\bbspos-<app>-prod.log` (prod).
- Los servidores se lanzan ocultos con `scripts\start-server-hidden.vbs` (vía `start-server.mjs`).

## Comandos

```powershell
# Estado en consola
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\bbspos-tray.ps1 -Status

# Iniciar / detener / reiniciar sin abrir la GUI
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\bbspos-tray.ps1 -Start
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\bbspos-tray.ps1 -Stop
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\bbspos-tray.ps1 -Restart

# Regenerar icono / accesos directos
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\bbspos-tray.ps1 -MakeIcon
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\bbspos-tray.ps1 -Install
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\bbspos-tray.ps1 -Uninstall
```

También disponibles como scripts de pnpm:

```bash
pnpm tray          # abre la bandeja
pnpm status        # estado en consola
pnpm tray:install  # accesos directos
pnpm tray:uninstall
```

## Solución de problemas

- **El icono no aparece**: revisá `%LOCALAPPDATA%\bbspos\tray-error.log`.
  Si ya hay una bandeja abierta, el lanzador no crea una segunda instancia (mutex).
- **"Falta compilar para produccion"**: corré `scripts\build-all-prod.bat`
  o cambiá a modo desarrollo desde el menú.
- **Un puerto quedó ocupado por otro programa**: `stop-servers.ps1` no mata procesos
  ajenos; solo detiene los que pertenecen a BBSPOS. Liberá el puerto manualmente.
- **Cerré la bandeja con Salir**: los servidores siguen corriendo. Reabrí la bandeja
  con `scripts\abrir-tray.bat` o el acceso `BBSPOS Servidores` del Menú Inicio.
- **Quiero que no arranque con Windows**: desmarcá *Iniciar con Windows* en el menú,
  o corré `scripts\desinstalar-tray.bat`.
