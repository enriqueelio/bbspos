# Informe de correcciones pre-despliegue - BBSPOS

Fecha de corte: 2026-12-31
Entorno de análisis: PC actual de desarrollo (`C:\Users\lelio\Documents\bbspos`), Windows 11, sin tocar la base de producción `C:\bbspos-data\bbspos.db` ni el proxy activo PID 27100.

## 1. Objetivo

Dejar BBSPOS en condiciones de instalarse en una PC nueva con Windows 11 usando una base limpia, catálogo transferido desde la base actual y sin arrastrar usuarios, ventas, caja, clientes, historial ni configuraciones sensibles. Este documento resume qué se encontró, qué se corrigió y qué evidencia existe. El veredicto y las condiciones están en `INFORME_FINAL_PREPARACION_PRODUCCION.md`.

## 2. Matriz de hallazgos y correcciones

| # | Hallazgo | Riesgo | Corrección aplicada | Evidencia |
|---|----------|--------|---------------------|-----------|
| 1 | No había un watchdog único que supervisara apps, proxy y workers. | Caídas silenciosas; arranque manual frágil. | `scripts/watchdog.mjs` supervisa salud HTTP/HTTPS, workers, proxy, base y reinicia con backoff; tareas y scripts de instalación. | Pruebas con proceso dummy, puerto alterno, mantenimiento y reinicio; ver `GUIA_WATCHDOG_BBSPOS_WINDOWS11.md`. |
| 2 | Los workers no tenían lock, heartbeat ni parada limpia. | Dos instancias simultáneas, ejecuciones colgadas o duplicadas. | `packages/db/src/worker-runtime.ts` con lock por PID, heartbeat, stop file, backoff y salida controlada; los tres workers usan el runtime. | Pruebas `once`, `once-fail`, lock activo, lock obsoleto y loop con parada; ver sección 4. |
| 3 | El respaldo dependía de configuración manual y no tenía copia externa, retención ni lock. | Pérdida de datos o respaldos incompletos. | `backup-config.ps1`, `backup-db.mjs` con lock, copia externa, retención, verificación de integridad, estado y alertas; tarea programada S4U. | Config, lock activo, `minFreeMb`, copia externa, poda, integridad y limpieza de fallo probados. |
| 4 | No existía restauración controlada ni restauración diferida desde el admin. | Restaurar podía dejar la base a medias o perder evidencia. | `restore-db.ps1` con validación, respaldo previo, sustitución atómica y rollback; `apply-pending-restore.ps1` aplica una solicitud al arrancar; solicitud desde admin con confirmación. | Revisión estática y parseo; prueba funcional pendiente en entorno aislado (ver limitaciones). |
| 5 | Certificados y clave privada estaban versionados; TLS no era obligatorio en el proxy. | Clave comprometida y falsa sensación de seguridad. | PEM fuera de Git; proxy con TLS obligatorio, sin fallback HTTP; `setup-tls.ps1`, `check-tls.mjs` y `tls-config.mjs`; `--allow-missing-ca` solo explícito para diagnóstico. | Pruebas de generación, CA, SAN, vencimiento, host incorrecto y certificado faltante; ver `PLAN_SEGURIDAD_TLS_WINDOWS11.md`. |
| 6 | No había transferencia reproducible del catálogo separando datos operativos. | Copiar la base completa llevaría ventas, caja y clientes a la PC nueva. | Bundle de catálogo con manifiesto, hashes, medios y validaciones; `export-catalog.mjs`, `import-catalog.mjs`, `verify-catalog-transfer.mjs`. | Export de 10 tablas y 49 medios; pruebas positivas y negativas; ver `INFORME_TRANSFERENCIA_CATALOGO_MENU.md`. |
| 7 | El modo de arranque en la PC nueva no estaba definido para sesión cerrada. | Servicios detenidos tras reiniciar sin sesión iniciada. | Guía de tareas S4U y arranque por watchdog; `install-watchdog-task.ps1` y `install-backup-task.ps1` con `-WhatIf`; se corrigió el parámetro `Root` del instalador del watchdog. | `install-watchdog-task.ps1 -WhatIf` y `install-backup-task.ps1 -WhatIf` exit 0; sin registrar tareas nuevas. |
| 8 | Documentación operativa desactualizada (respaldos manuales, TLS dentro del repo, restauración ambigua). | Errores humanos en la puesta en marcha. | Nuevos planes y guías; actualización de plan de respaldo, checklist y guía de instalación. | Documentos enlazados en `INFORME_FINAL_PREPARACION_PRODUCCION.md`. |

## 3. Cambios principales por área

### 3.1 Arranque, parada y watchdog

- `scripts/watchdog.mjs`: configuración por `BBSPOS_WATCHDOG_CONFIG` o `<configDir>/watchdog.json`; si no existe usa valores derivados de `server.config.json` y `resolverRuntimePaths()`.
- Modos de línea de comandos: `--daemon`, `--once`, `--status`, `--wait-ready`, `--maintenance-on`, `--maintenance-off`, `--stop-all`, `--reason=`, `--timeout=`.
- El watchdog no mata procesos ajenos: usa PIDs/estado propios y `process-control.mjs`; el puerto ocupado por un proceso ajeno se reporta, no se fuerza.
- `scripts/install-watchdog-task.ps1`: corrige el cálculo de `$Root` cuando se ejecuta con `-File` en Windows PowerShell 5.1 (antes fallaba con `Split-Path` sobre ruta vacía).
- `scripts/stop-servers.ps1` sin `-App` activa mantenimiento y detiene todo mediante el watchdog; con `-App` solo detiene procesos reconocidos de esa app. **Precaución:** sin `-App` puede afectar el proxy activo; no se usó contra el entorno actual.

### 3.2 Workers

- `packages/db/src/worker-runtime.ts`: lock de instancia con PID, heartbeat JSON, archivo de parada, manejo de errores y limpieza al salir.
- Los workers `telegram-alert`, `daily-report` y `menu-day-cleanup` usan el runtime común; `scripts/start-worker.mjs` y el watchdog los arrancan.
- Si el lock pertenece a un proceso vivo, se rechaza el segundo arranque; si el PID ya no existe, se limpia el lock obsoleto.

### 3.3 Respaldo

- `scripts/backup-config.ps1`: persiste `backup.json` en `<configDir>/backup.json`; opciones `-Dir`, `-Time`, `-RetentionDays`, `-MinFreeMb`, `-ExternalDir`, `-ClearExternalDir`, `-DisableAlerts`/`-EnableAlerts`, `-Disable`/`-Enable`, `-Reset`.
- `packages/db/scripts/backup-db.mjs`: usa SQLite en línea (`VACUUM INTO`/backup consistente), verificación de integridad, lock, copia externa, retención, estado en `<dataDir>/state/backup-state.json`, fallo en `backup-failure.json`, alertas por `msg.exe` y evento 9001.
- `scripts/backup-job.ps1`: envuelve el respaldo para la tarea programada; `-NoAlert` para pruebas.
- `scripts/install-backup-task.ps1`: tarea diaria, `StartWhenAvailable`, instancia única, reintentos y cuenta `bbspos` con S4U (sin guardar contraseña) o credencial explícita.

### 3.4 Restauración

- `scripts/restore-db.ps1`: exige respaldo válido, verifica integridad, conserva copia de la base actual, detiene servicios con `stop-servers.ps1 -Quiet`, espera puertos libres, reemplaza la base de forma atómica y hace rollback si falla. Si los puertos de producción siguen ocupados por un proceso ajeno (el proxy activo en esta PC), no puede completar una restauración exitosa.
- `scripts/apply-pending-restore.ps1`: al arrancar, procesa `<dataDir>/restore-request.json`; valida nombre y ruta dentro de la carpeta de respaldos; mueve la solicitud a `.invalid`, `.missing` o `.failed` según corresponda.
- La restauración desde el panel admin crea la solicitud y reinicia; no se probó de punta a punta en esta PC porque el proxy activo ocupa 8443-8446 y no se debe detener.

### 3.5 TLS y proxy

- `scripts/lib/tls-config.mjs`: resolución de rutas TLS fuera del repo y validación estricta de certificado, clave, CA, SAN, vigencia y correspondencia.
- `scripts/check-tls.mjs`: validación por línea de comandos con `--tls-dir`, `--cert`, `--key`, `--ca`, `--host`, `--now`, `--allow-missing-ca`, `--json`.
- `scripts/setup-tls.ps1`: genera certificado con mkcert en `<dataDir>/config/tls`, SAN para host/IP y nombres locales, ACL opcional; corrige el mensaje para no afirmar ACL cuando se usa `-SkipAcl`.
- `scripts/https-proxy/proxy.mjs` y `scripts/https-proxy.mjs` raíz: el proxy no inicia si faltan TLS o si la validación falla; no hay fallback a HTTP.

### 3.6 Catálogo

- `packages/db/scripts/lib/catalog-transfer.mjs`: definición de tablas de catálogo, manifiesto, hashes, validación de rutas seguras, medios y copias de seguridad.
- `export-catalog.mjs`: genera bundle consistente desde una copia de la base; incluye `catalog.json`, tablas exportadas, `media/` y manifiesto.
- `import-catalog.mjs`: exige base migrada, valida hash del catálogo, bloquea si hay datos operativos o exige `--replace --confirm-replace=REEMPLAZAR`; respalda base y medios antes de reemplazar.
- `verify-catalog-transfer.mjs`: compara base y medios contra el manifiesto; se añadió verificación exacta de `catalogSha256` para detectar cambios semánticos en `catalog.json` que no cambian el tamaño.

### 3.7 Documentación

Se crearon o actualizaron los documentos listados en `INFORME_FINAL_PREPARACION_PRODUCCION.md`, sección 8. `GUIA_INSTALACION_BBSPOS_WINDOWS11.md` conserva valor histórico, pero para la PC nueva rige `PLAN_INSTALACION_LIMPIA_CON_CATALOGO.md` y `GUIA_OPERACION_SERVICIOS_BBSPOS_WINDOWS11.md`.

## 4. Pruebas ejecutadas y resultados

### 4.1 Validación del monorepo

| Comando | Resultado |
|---------|-----------|
| `corepack pnpm -r typecheck` | 8 proyectos OK, sin errores. |
| `corepack pnpm -r lint` | 0 errores; quedan warnings preexistentes en store/admin (variables sin uso, hooks, `img`). |
| `corepack pnpm -r build` | Las 4 apps Next compilaron; store generó PWA (`sw.js`, `workbox-*.js`). |
| Parseo PowerShell de scripts modificados | 0 errores. |
| `node --check` en scripts `.mjs` modificados | Sin errores. |

### 4.2 Respaldo

- `backup-config.ps1 -MinFreeMb 999999999 -DisableAlerts` + `backup-db.mjs`: salida `1`, mensaje `Espacio insuficiente en principal...`, fallo registrado en `backup-failure.json`; luego se restauró `minFreeMb=500` y alertas activas.
- Lock con PID vivo: `{"ok":true,"skipped":true,"reason":"lock de backup activo"}`.
- Copia externa y retención con `retentionDays=1`: se crearon copias principal y externa; se eliminaron `bbspos-20200101-000000.db` y `bbspos-20200102-000000.db`; integridad `ok`; el marcador de fallo desapareció tras un respaldo exitoso.

### 4.3 Workers

- `once`: código 0, heartbeat `stopped`, lock eliminado.
- `once-fail`: código 1, heartbeat `lastTickOk=false`, `consecutiveFailures=1`, error de prueba, lock eliminado.
- Lock activo con PID vivo: `WorkerAlreadyRunningError`.
- Lock obsoleto con PID 999999: se elimina y el worker arranca.
- Loop: heartbeat `running`, archivo de parada detiene limpio (código 0), lock y archivo de parada eliminados, 7 ticks registrados.

### 4.4 Watchdog

- Dummy en puerto 39123 con directorios temporales: dos ciclos `--once` lo dejan `running`; mantenimiento activo + `--once` lo detiene y libera el puerto; mantenimiento desactivado + ciclos lo reinician con nuevo PID.
- Limitación conocida de `--once`: el estado de PIDs no se persiste entre invocaciones separadas; el health check y el puerto sí se supervisan. En daemon el estado se mantiene en memoria.
- Un nombre de app no incluido en `store|admin|cajero|mesero` sin integrador `stop` propio provoca error de validación de `stop-servers.ps1 -App` (configuración de prueba incorrecta, no defecto del watchdog).

### 4.5 TLS

- `setup-tls.ps1` en directorio temporal: certificado válido para `192.168.1.30`, SAN con `192.168.1.30`, `bubba.local`, `localhost`, `127.0.0.1`; vence 2029-03-31; `check-tls` OK.
- `check-tls.mjs`: OK con certificado válido; falla con host incorrecto, fecha futura (vencido), fecha pasada (aún no válido) y directorio faltante. La misma tanda incluyó CA faltante, `--allow-missing-ca`, clave no correspondiente, CA incorrecta, certificado malformado y salida JSON; la salida de esos casos quedó truncada y conviene repetirla si se requiere evidencia literal.
- `proxy.mjs` sin TLS falla antes de escuchar; la salida muestra stack trace, aunque el mensaje de error es explícito.
- `setup-tls.ps1` no instala la CA en el sistema salvo `-InstallCA`; en pruebas se dejó la CA en directorio temporal y no se modificó el almacén de Windows.

### 4.6 Catálogo

- Export temporal: `Category` 20, `AlitaSauce` 6, `Size` 2, `BobaType` 2, `Flavor` 18, `FlavorCategoryLink` 19, `Topping` 2, `DrinkPrice` 12, `MenuItem` 345, `MenuItemOption` 58; 49 archivos de medios, 99,708,777 bytes; `catalogSha256=64d33041cd1939f34192e5214cce7f5db9a7a35cf32db27e7ce05cefd3cc5ba0`.
- Se confirmó que los datos operativos (usuarios, pedidos, caja, clientes, cuotas, holds) no forman parte del bundle por diseño.
- Pruebas negativas: medio alterado, catálogo alterado semánticamente (sin cambio de tamaño), byte extra en medio, medio faltante, importación sobre base con datos sin flags, confirmación incorrecta; todas rechazadas con mensajes claros.
- Prueba de reemplazo: un `slide-1.svg` de conflicto fue sobrescrito, con respaldo previo de base (`pre-catalog-import-20261231-112003.db`) y de medios (`media-pre-catalog-import-20261231-112003/`); verificación posterior OK.
- La prueba explícita de rechazo de ruta tipo `../` en el manifiesto no quedó registrada de forma concluyente por un error inicial de ruta de la prueba; el código usa `assertSafeRelativePath`. Repetirla en la PC nueva como parte de la aceptación es recomendable.

### 4.7 Tareas programadas

- `install-backup-task.ps1 -WhatIf`: exit 0, simulación de actualización de `BBSPOS Backup DB` (la tarea ya existía en esta PC; no se modificó porque fue `-WhatIf`).
- `install-watchdog-task.ps1 -WhatIf`: primero falló por `$Root` vacío al invocarse con `-File`; se corrigió el script y la segunda ejecución salió 0 simulando el registro de `BBSPOS Watchdog`; no quedó registrada la tarea (`taskWatchdogExists=False`).

## 5. Limitaciones de esta ejecución

- No se probó funcionalmente `restore-db.ps1` ni rollback de restauración: el proxy activo de producción ocupa los puertos 8443-8446 y el script espera que estén libres; detener el proxy estaba prohibido. Está marcado como pendiente obligatorio en la PC nueva / entorno aislado.
- No se probaron en esta PC: tareas S4U reales en sesión no iniciada, auto-login, BitLocker/TPM, reinicio completo, impresión física, tablets reales, firewall real ni instalación de la CA en dispositivos.
- La base de producción actual sigue sin migrar; la migración pendiente `20261230120000_add_order_item_topping_qty` debe aplicarse en la PC nueva solo después de respaldar la base restaurada, según el procedimiento de puesta en marcha (la PC nueva usa base limpia y catálogo transferido; no se restaura la base operativa actual).
- Los warnings de lint son preexistentes; no son errores de compilación ni de tipado.

## 6. Archivos nuevos o modificados relevantes

- Watchdog y control: `scripts/watchdog.mjs`, `scripts/lib/process-control.mjs`, `scripts/lib/bbspos-paths.mjs`, `scripts/stop-servers.ps1`, `scripts/restart-prod.ps1`, `scripts/prod-start.ps1`, `scripts/install-watchdog-task.ps1`.
- Workers: `packages/db/src/worker-runtime.ts`, `scripts/start-worker.mjs`, workers de `packages/db/scripts`.
- Respaldo/restauración: `scripts/backup-config.ps1`, `scripts/backup-job.ps1`, `scripts/install-backup-task.ps1`, `packages/db/scripts/backup-db.mjs`, `scripts/restore-db.ps1`, `scripts/apply-pending-restore.ps1`.
- TLS: `scripts/setup-tls.ps1`, `scripts/check-tls.mjs`, `scripts/lib/tls-config.mjs`, `scripts/https-proxy/proxy.mjs`, `scripts/https-proxy.mjs`, `.gitignore`.
- Catálogo: `packages/db/scripts/lib/catalog-transfer.mjs`, `packages/db/scripts/export-catalog.mjs`, `packages/db/scripts/import-catalog.mjs`, `packages/db/scripts/verify-catalog-transfer.mjs`, `packages/db/package.json`.
- Documentación: nuevos informes, guías y planes en `docs/`; actualizaciones de `docs/PLAN_RESPALDO_Y_RECUPERACION.md`, `docs/CHECKLIST_PUESTA_EN_MARCHA.md` y `docs/GUIA_INSTALACION_BBSPOS_WINDOWS11.md`.

No se debe asumir que estos cambios están aprobados para producción hasta cumplir las condiciones de `INFORME_FINAL_PREPARACION_PRODUCCION.md`.
