# Guía del watchdog de BBSPOS para Windows 11

## 1. Qué hace

`scripts/watchdog.mjs` es el único proceso de supervisión de BBSPOS. Cuando corre como tarea al inicio de Windows:

- supervisa las cuatro apps Next (`store`, `admin`, `cajero`, `mesero`) por HTTP/HTTPS;
- supervisa el proxy HTTPS;
- supervisa los tres workers (`telegram-alert`, `daily-report`, `menu-day-cleanup`) mediante lock y heartbeat;
- revisa la base SQLite en modo lectura (`quick_check`);
- reinicia componentes caídos con backoff y límite de reinicios por ventana;
- registra estado y logs en el directorio de datos.

El watchdog no usa `pm2` ni servicios de Windows. Se ejecuta con Node y se instala como tarea programada de Windows.

## 2. Rutas y configuración

Los valores por defecto se derivan de `server.config.json` y de estas variables de entorno (o de `bbspos.env`):

| Variable | Por defecto |
|----------|-------------|
| `BBSPOS_DATA_DIR` | `C:\bbspos-data` en Windows |
| `BBSPOS_CONFIG_DIR` | `<dataDir>\config` |
| `BBSPOS_LOG_DIR` | `<dataDir>\logs` |
| `BBSPOS_BACKUP_DIR` | `<dataDir>\backups` |
| `BBSPOS_WORKER_STATE_DIR` | `<dataDir>\run\workers` |
| `BBSPOS_TLS_DIR` | `<configDir>\tls` |
| `BBSPOS_WATCHDOG_CONFIG` | `<configDir>\watchdog.json` |

Si `watchdog.json` no existe, el watchdog construye una configuración completa con las cuatro apps, proxy y workers habilitados. Si se desea personalizar, crear `<dataDir>\config\watchdog.json` con los campos que se quieran sobrescribir. Los campos principales son:

```json
{
  "intervalMs": 15000,
  "startTimeoutMs": 45000,
  "healthTimeoutMs": 3000,
  "workerHeartbeatTimeoutMs": 60000,
  "stopTimeoutMs": 15000,
  "dbProbeIntervalMs": 30000,
  "maxRestartsPerWindow": 5,
  "restartWindowMs": 1800000,
  "backoffBaseMs": 5000,
  "backoffMaxMs": 60000,
  "dbProbeEnabled": true,
  "notifications": { "enabled": true },
  "apps": [],
  "proxy": { "enabled": true, "bindHost": "192.168.1.30", "ports": [8443, 8444, 8445, 8446] },
  "workers": { "enabled": true, "components": [{ "name": "telegram-alert" }, { "name": "daily-report" }, { "name": "menu-day-cleanup" }] }
}
```

No configurar `apps` con nombres distintos de `store`, `admin`, `cajero`, `mesero` salvo que se defina también un arreglo `stop` propio; `stopApp` usa `stop-servers.ps1 -App <name>` y ese script solo acepta esos cuatro nombres.

El chequeo de base es de solo lectura. En pruebas con un `BBSPOS_DATA_DIR` temporal, el watchdog puede seguir mostrando la ruta de la base de producción si `DATABASE_URL` proviene de `.env`; para pruebas aisladas hay que definir también `DATABASE_URL=file:<ruta temporal>` o `dbProbeEnabled:false`.

## 3. Comandos operativos

Ejecutar desde la raíz del repo o con la ruta completa al script:

```powershell
node scripts\watchdog.mjs --status
node scripts\watchdog.mjs --once
node scripts\watchdog.mjs --wait-ready --timeout=60
node scripts\watchdog.mjs --daemon
node scripts\watchdog.mjs --maintenance-on --reason="mantenimiento manual"
node scripts\watchdog.mjs --maintenance-off
node scripts\watchdog.mjs --stop-all
```

### Significado de los modos

| Modo | Uso |
|------|-----|
| `--daemon` | Bucle permanente de supervisión; es el modo de la tarea programada. |
| `--once` | Ejecuta un ciclo de supervisión y sale. Útil para diagnóstico. Al arrancar una app desde cero, el estado queda `starting` hasta el siguiente ciclo; el PID no se conserva entre invocaciones separadas. |
| `--status` | Muestra estado de componentes, puertos, PIDs, mantenimiento y heartbeat. |
| `--wait-ready` | Espera a que apps y proxy estén listos; falla si vence el timeout. |
| `--maintenance-on` | Activa mantenimiento; el watchdog no reinicia componentes mientras esté activo. |
| `--maintenance-off` | Desactiva mantenimiento. |
| `--stop-all` | Detiene workers, proxy y apps administrados. |

### Parada y arranque

- Para un reinicio controlado usar `scripts\restart-prod.ps1` (programa 3 s de espera, activa mantenimiento, detiene todo, lo desactiva y ejecuta `prod-start.ps1`). Admite `-SkipProxy`.
- Para detener servicios y dejarlos en mantenimiento usar `scripts\stop-servers.ps1` **sin `-App`**, pero solo cuando no haya un proxy de producción que se quiera conservar: ese comando llama al watchdog configurado y puede detener el proxy si está habilitado en la configuración activa.
- `stop-servers.ps1 -App store|admin|cajero|mesero` solo actúa sobre esa app y no toca el proxy ni los workers.
- `prod-start.ps1` compila si se pasa `-Build`, verifica que existan builds, aplica una eventual restauración pendiente y arranca los componentes por el watchdog. No usar `-Build` en caliente sobre producción sin ventana de mantenimiento.

## 4. Estado y logs

- Estado: `<dataDir>\state\watchdog.json` (y archivos de estado de componentes).
- Log principal: `<dataDir>\logs\watchdog.log`; rota a `watchdog.log.1` al superar 5 MB.
- Logs de workers: `<dataDir>\logs\workers\...`.
- Heartbeat de workers: `<dataDir>\run\workers\...`.
- Un heartbeat vencido o un lock sin proceso vivo se considera fallo; el watchdog reinicia el worker y registra el evento.

## 5. Instalación de la tarea al inicio

En la PC nueva, con la cuenta local `bbspos` ya creada y permisos sobre `C:\bbspos-data` y el repo:

```powershell
# Simulación: no registra nada
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install-watchdog-task.ps1 -WhatIf

# Registro real (ejecutar como administrador en la PC nueva)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install-watchdog-task.ps1 -Account bbspos
```

La tarea se crea con:

- nombre `BBSPOS Watchdog`;
- inicio al arrancar Windows;
- cuenta `bbspos`, tipo S4U, sin guardar contraseña, `RunLevel Limited`;
- comando `node.exe <repo>\scripts\watchdog.mjs`;
- sin límite de ejecución;
- reintentos si la tarea falla.

Si el usuario prefiere una cuenta con contraseña explícita, pasar `-Credential (Get-Credential)`; en ese caso la tarea guarda la contraseña y se ejecuta con “Run whether user is logged on or not”. No usar la cuenta personal de administrador para la tarea.

Verificar en la PC nueva:

```powershell
Get-ScheduledTask -TaskName 'BBSPOS Watchdog' | Get-ScheduledTaskInfo
Get-ScheduledTask -TaskName 'BBSPOS Watchdog' | Format-List TaskName, State, Principal, Actions
node scripts\watchdog.mjs --status
```

Reiniciar Windows sin iniciar sesión y comprobar que el watchdog arrancó los servicios.

## 6. Diagnóstico rápido

1. `node scripts\watchdog.mjs --status`.
2. Revisar `<dataDir>\logs\watchdog.log`.
3. Comprobar `http://127.0.0.1:3000/` … `3003` y `https://<host>:8443/` … `8446/`.
4. Comprobar que `<dataDir>\config\tls\server.pem`, `server-key.pem` y `rootCA.pem` existan y pasen `node scripts\check-tls.mjs`.
5. Revisar locks y heartbeats en `<dataDir>\run\workers`.
6. Si hay mantenimiento activo, el watchdog no reiniciará nada; usar `--maintenance-off`.

## 7. Pruebas realizadas en desarrollo

- Proceso dummy en puerto alterno con directorios temporales: arranque, salud, mantenimiento, parada y reinicio verificados.
- `--once` y `--daemon` probados; limitación de PID entre procesos separados documentada.
- No se registró ninguna tarea real en la PC de desarrollo; solo se probó `-WhatIf` y se corrigió el error de `$Root` del instalador.
- Las pruebas de tarea real, sesión no iniciada y reinicio de Windows están pendientes en la PC nueva.
