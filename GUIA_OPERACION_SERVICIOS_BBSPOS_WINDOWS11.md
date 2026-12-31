# Guía de operación de servicios BBSPOS - Windows 11

## 1. Arquitectura operativa

BBSPOS se ejecuta con:

- cuatro apps Next.js: `store`, `admin`, `cajero`, `mesero` en HTTP 3000-3003;
- un proxy HTTPS en los puertos configurados (por defecto 8443-8446);
- tres workers de larga duración: `telegram-alert`, `daily-report`, `menu-day-cleanup`;
- un watchdog Node (`scripts/watchdog.mjs`) que supervisa y reinicia todo;
- SQLite en `C:\bbspos-data\bbspos.db` (o `BBSPOS_DATA_DIR`);
- respaldos y scripts de instalación/restauración.

El único proceso que debe quedar como tarea de Windows es el watchdog. Las apps, el proxy y los workers son hijos administrados por él.

## 2. Arranque y parada

### Arranque controlado

```powershell
Set-Location C:\bbspos
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\prod-start.ps1
```

Opciones:

- `-Build`: compila las cuatro apps antes de arrancar; usar en ventana de mantenimiento.
- `-SkipProxy`: no arranca el proxy en ese arranque (solo diagnóstico o configuración inicial).

`prod-start.ps1` aplica una restauración pendiente si existe `restore-request.json`, activa el arranque por watchdog, espera a que apps/proxy/workers estén listos y verifica HTTP/HTTPS.

### Reinicio controlado

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\restart-prod.ps1
```

Opcional `-SkipProxy`. El script activa mantenimiento, detiene todo por watchdog, lo desactiva y vuelve a arrancar. No usar en un horario de ventas sin aviso.

### Parada

- Todo BBSPOS (workers, proxy y apps) con mantenimiento:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\stop-servers.ps1
```

Advertencia: sin `-App` opera sobre la configuración activa del watchdog y puede detener el proxy HTTPS. No usar en la PC de producción mientras haya clientes conectados salvo ventana de mantenimiento.

- Solo una app:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\stop-servers.ps1 -App cajero
```

### Estado

```powershell
node scripts\watchdog.mjs --status
node scripts\watchdog.mjs --wait-ready --timeout=120
```

### Mantenimiento

```powershell
node scripts\watchdog.mjs --maintenance-on --reason="respaldo/restauracion"
node scripts\watchdog.mjs --maintenance-off
```

Mientras el mantenimiento está activo, el watchdog no reinicia componentes caídos. No olvidar desactivarlo al terminar.

## 3. Workers

### Workers disponibles

| Worker | Script | Función |
|--------|--------|---------|
| `telegram-alert` | `packages/db/scripts/telegram-alert-worker.ts` | Envío de alertas por Telegram. |
| `daily-report` | `packages/db/scripts/daily-report-worker.ts` | Reporte diario. |
| `menu-day-cleanup` | `packages/db/scripts/menu-day-cleanup-worker.ts` | Limpieza diaria de menú. |

Se ejecutan mediante `scripts/start-worker.mjs` y el runtime `packages/db/src/worker-runtime.ts`.

### Comportamiento

- Cada worker adquiere un lock con su PID en `<dataDir>\run\workers`.
- Si el lock pertenece a un proceso vivo, no arranca una segunda instancia.
- Si el PID del lock ya no existe, el lock obsoleto se limpia.
- El heartbeat se actualiza periódicamente; el watchdog lo revisa y reinicia si está vencido.
- Un archivo de parada permite detener un worker de forma limpia.
- Los errores del worker se registran y se aplican reintentos/backoff.

No ejecutar los workers manualmente en paralelo con el watchdog salvo diagnóstico; el lock evita duplicados, pero el reinicio manual puede interferir con el estado del watchdog.

### Logs

- `<dataDir>\logs\workers\...`
- Estado/locks: `<dataDir>\run\workers\...`
- Watchdog: `<dataDir>\logs\watchdog.log`

## 4. Respaldo automático

La tarea `BBSPOS Backup DB` ejecuta `scripts/backup-job.ps1` una vez al día (por defecto 02:00) con la cuenta `bbspos`/S4U. La configuración está en `<dataDir>\config\backup.json`.

```powershell
# Respaldo manual
node packages\db\scripts\backup-db.mjs

# Ver estado/configuración
node packages\db\scripts\backup-db.mjs --print-config

# Listar respaldos
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\list-backups.ps1
```

Detalle completo en `PLAN_RESPALDO_Y_RECUPERACION.md`.

## 5. Restauración

- Restauración en la PC productiva: usar `scripts\restore-db.ps1` solo en ventana de mantenimiento; requiere que los puertos de apps/proxy no estén ocupados por procesos ajenos al script.
- Restauración diferida desde Admin: el panel deja `restore-request.json` y `restart-prod` la aplica al arrancar.
- En la PC actual de desarrollo no se pudo probar la restauración completa porque el proxy de producción ocupa 8443-8446; **antes de abrir la PC nueva hay que ejecutar la prueba real de restauración/rollback**.

## 6. Catálogo

- Exportar: `node packages\db\scripts\export-catalog.mjs --out=... --db=...`
- Importar: `node packages\db\scripts\import-catalog.mjs --bundle=... --db=... --public-dir=... --replace --confirm-replace=REEMPLAZAR`
- Verificar: `node packages\db\scripts\verify-catalog-transfer.mjs --bundle=... --db=... --public-dir=...`

Nunca ejecutar `pnpm db:seed` después de importar el catálogo.

## 7. Logs y diagnóstico

| Ruta | Contenido |
|------|-----------|
| `<dataDir>\logs\watchdog.log` | Decisiones, reinicios y errores del watchdog (rota a 5 MB). |
| `<dataDir>\logs\workers\` | Logs de workers. |
| `<dataDir>\logs\apps\` o logs de Next | Salida de apps si están configurados. |
| `<dataDir>\state\watchdog.json` | Estado de componentes. |
| `<dataDir>\state\backup-state.json` | Último resultado de respaldo. |
| `<dataDir>\state\backup-failure.json` | Último fallo de respaldo mientras no haya éxito. |
| `<dataDir>\run\workers\` | Locks, heartbeats y archivos de parada. |
| `<dataDir>\config\tls\` | Certificados y CA. |

Diagnóstico básico:

```powershell
node scripts\watchdog.mjs --status
node scripts\check-tls.mjs
Get-Content C:\bbspos-data\logs\watchdog.log -Tail 80
```

Revisar también que los ocho puertos esperados estén escuchando (3000-3003 HTTP y 8443-8446 HTTPS) y que no haya procesos ajenos ocupando un puerto de BBSPOS.

## 8. Actualización de código

En una ventana de mantenimiento:

1. Respaldo manual de la base.
2. Detener servicios (`stop-servers.ps1`, o mantenimiento + watchdog si se controla el proxy).
3. Actualizar repo (`git pull` o copia controlada).
4. `corepack pnpm install`.
5. Si hay migraciones nuevas: respaldar de nuevo y aplicar `npx prisma migrate deploy`; nunca `migrate dev` en producción.
6. `corepack pnpm --filter @bbspos/db generate`.
7. `corepack pnpm -r build`.
8. Arrancar con `prod-start.ps1` y verificar estado/salud.
9. Salir de mantenimiento y validar operación.

Si falla, restaurar el respaldo y volver a la versión anterior del código.

## 9. Seguridad operativa

- No exponer HTTP 3000-3003 a redes no confiables; el acceso de clientes debe ir por HTTPS.
- No versionar `.env`, claves PEM, base de datos ni respaldos.
- No compartir `rootCA-key.pem`; solo distribuir `rootCA.pem`.
- No ejecutar `db:seed`, `migrate dev` ni `git clean` sobre la PC de producción sin análisis.
- No usar la cuenta `bbspos` con permisos de administrador local.
- Mantener la clave de recuperación de BitLocker fuera de la PC.

## 10. Pendientes de validación en la PC nueva

- Tareas S4U funcionando sin sesión iniciada.
- Reinicio completo y arranque automático del watchdog.
- Restauración y rollback reales.
- TLS con CA instalada en tablets/celulares.
- Impresión desde el servidor y corte de energía.
