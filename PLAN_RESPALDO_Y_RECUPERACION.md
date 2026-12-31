# Plan de respaldo y recuperación - BBSPOS en producción

Fecha de actualización: 2026-12-31
Alcance: PC Windows 11 de producción, base SQLite `C:\bbspos-data\bbspos.db`, configuración, TLS y activos necesarios para operar.

Este plan reemplaza al procedimiento anterior basado en respaldo manual y restauración con parada manual de workers/proxy. Las mejoras descritas están implementadas en el repositorio y probadas en la medida indicada; las pruebas que dependen de la PC nueva están marcadas como pendientes.

## 1. Objetivos y compromisos

| Indicador | Compromiso | Cómo se logra |
|-----------|------------|---------------|
| RPO | Hasta 24 h con respaldo automático diario; cercano a 0 si se hace respaldo manual antes de cerrar/actualizar. | Respaldo local diario + respaldo manual en mantenimientos + copia externa. |
| RTO | 30-60 min en la misma PC; 2-4 h en PC nueva (depende de Windows, red e impresora). | Respaldo verificado, copia externa, script de restauración y guía de instalación. |
| Retención local | 14 días (configurable). | Retención automática en `backup-db.mjs`. |
| Copia externa | Diaria o al menos semanal, cifrada y fuera de la PC. | `externalDir` configurado en `backup.json` + verificación de integridad. |
| Verificación | Automática en cada respaldo; manual antes de actualizar; simulacro de restauración antes de abrir. | `PRAGMA integrity_check`, `verify-db.mjs` y prueba real de restauración. |

RPO/RTO son objetivos de diseño; el responsable del negocio debe aceptarlos y registrar las pruebas.

## 2. Activos protegidos

| Activo | Ubicación recomendada | Respaldo |
|--------|----------------------|----------|
| Base SQLite | `C:\bbspos-data\bbspos.db` | Automático diario y manual. |
| Respaldos locales | `C:\bbspos-data\backups\bbspos-YYYYMMDD-HHMMSS.db` | Tarea `BBSPOS Backup DB`; retención configurable. |
| Copia externa | USB/disco cifrado o destino cifrado configurado en `externalDir`. | Copia automática en cada respaldo si está configurado; también copia manual. |
| `.env`, secretos | Fuera del repo; copia cifrada separada. | Manual, no incluir en Git. |
| TLS y CA | `C:\bbspos-data\config\tls\` y `rootCA.pem` en dispositivos | Regenerable; conservar `rootCA.pem` y clave de CA en lugar seguro. **No** usar PEM antiguos del repo. |
| Configuración de red/apps | `server.config.json`, `.env` | Copia cifrada separada. |
| Código | Repo Git + commit/tag instalado | Repo remoto; anotar commit. |
| Tareas y scripts | Task Scheduler, repo y este plan | Reconstruible; documentar. |
| Windows, impresora, licencias | PC Windows 11 | Documentar modelo, driver y configuración. |

Regla de oro: un respaldo no es válido hasta que se verifica y se prueba una restauración.

## 3. Estado implementado

### 3.1 Respaldo

- `scripts\backup-config.ps1` persiste la configuración en `<dataDir>\config\backup.json` (o `BBSPOS_BACKUP_CONFIG`):
  - `enabled`
  - `dir`
  - `time`
  - `retentionDays`
  - `minFreeMb`
  - `verify`
  - `externalDir`
  - `alertOnFailure`
- `packages\db\scripts\backup-db.mjs`:
  - usa `VACUUM INTO` para copia consistente con la base en uso;
  - verifica tamaño, `PRAGMA integrity_check` y conteo de pedidos;
  - adquiere lock en `<dataDir>\run\backup.lock`; si hay otro respaldo activo, devuelve `skipped: true` sin fallar;
  - valida espacio libre antes de respaldar en principal y externo (`minFreeMb`);
  - si `externalDir` está configurado, copia allí, verifica integridad y aplica retención también en externo;
  - protege el respaldo recién creado de la retención;
  - registra estado en `<dataDir>\state\backup-state.json`, log en `<dataDir>\logs\backup.log`, y fallo en `<dataDir>\state\backup-failure.json`;
  - elimina el marcador de fallo cuando un respaldo posterior tiene éxito;
  - alerta por `msg.exe` y evento de Windows 9001 desde `backup-job.ps1` si falla y las alertas están activas.
- `scripts\backup-job.ps1`: punto de entrada de la tarea programada; admite `-NoAlert` para pruebas.
- `scripts\install-backup-task.ps1`: registra/actualiza `BBSPOS Backup DB` diaria, con `StartWhenAvailable`, instancia única, reintentos, límite de 30 minutos y cuenta `bbspos` S4U (sin guardar contraseña) o `-Credential` explícita. Persiste la configuración antes de registrar la tarea y respeta `-WhatIf`.
- `scripts\list-backups.ps1`: lista respaldos.

### 3.2 Restauración

- `scripts\restore-db.ps1`:
  - valida que el respaldo exista y pase `verify-db.mjs`;
  - exige confirmación `RESTAURAR` salvo `-Force`;
  - si la base destino no existe, exige `-AllowMissingBase` (útil para recuperación en PC nueva);
  - copia el respaldo a un temporal y verifica SHA-256 e integridad antes de tocar nada;
  - preserva la base actual y los sidecars (`-wal`, `-shm`, `-journal`) en `C:\bbspos-data\cuarentena\restore-...`;
  - llama a `stop-servers.ps1 -Quiet` (activación de mantenimiento y parada de workers, proxy y apps) y espera a que se liberen puertos, archivos SQLite y locks de workers;
  - mueve la base nueva de forma atómica, verifica la base restaurada con Prisma y deja la solicitud `restore-request.json` consumida;
  - si falla antes de confirmar el reemplazo, hace rollback desde la cuarentena;
  - si falla el arranque posterior, la base restaurada queda confirmada, los servicios quedan detenidos en mantenimiento y se registra el error.
- `scripts\apply-pending-restore.ps1`: procesa `<dataDir>\restore-request.json` al arrancar; valida nombre `bbspos-AAAAMMDD-HHMMSS.db` y que la ruta quede dentro de la carpeta de respaldos; mueve solicitudes inválidas/faltantes/fallidas a `.invalid`, `.missing` o `.failed`.
- La pantalla de base de datos del admin crea la solicitud de restauración; el reinicio controlado la aplica.

### 3.3 Pruebas ya ejecutadas

- Respaldo con `minFreeMb` imposible: exit 1, mensaje de espacio insuficiente, marcador de fallo creado; luego de restaurar configuración y respaldar con éxito, el marcador se limpió.
- Lock de respaldo con PID activo: `{"ok":true,"skipped":true,"reason":"lock de backup activo"}`.
- Copia externa + retención de 1 día: copia principal y externa, poda de archivos antiguos en ambas, integridad `ok`.
- Parseo de scripts y `node --check` sin errores.
- Tarea de respaldo `-WhatIf`: exit 0; en la PC de desarrollo ya existía una tarea `BBSPOS Backup DB` que no fue modificada.

## 4. Política de respaldo

### 4.1 Respaldo local

- Automático diario a las 02:00 (configurable).
- Manual antes de actualizaciones, migraciones, cambios de configuración o restauraciones.
- Retención local de 14 días por defecto; solo se podan archivos con patrón `bbspos-YYYYMMDD-HHMMSS.db`.
- Ubicación fuera de OneDrive y del repo.

### 4.2 Copia externa

Configurar `externalDir` en `backup.json` apuntando a un USB/disco cerrado o carpeta cifrada. La copia se realiza en cada respaldo automático y manual, con verificación de integridad y retención propia. No usar la misma carpeta que `dir`.

Recomendaciones:

- al menos dos medios externos alternados; uno fuera del local;
- BitLocker To Go o contenedor cifrado;
- no guardar la contraseña en la misma PC;
- registrar hash SHA-256 al transferir manualmente;
- copia externa adicional de `.env`/configuración y de `rootCA.pem` en contenedor separado.

## 5. Configuración en la PC nueva

1. Instalar respaldo con configuración no interactiva:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install-backup-task.ps1 `
  -Account bbspos `
  -Time 02:00 `
  -RetentionDays 14 `
  -MinFreeMb 500 `
  -ExternalDir E:\bbspos-backups
```

Usar la ruta real del medio externo. Para simular primero, agregar `-WhatIf`.

2. Verificar la tarea:

```powershell
Get-ScheduledTask -TaskName 'BBSPOS Backup DB' | Format-List TaskName, State, Principal, Actions
Get-ScheduledTaskInfo -TaskName 'BBSPOS Backup DB'
```

3. Confirmar que el principal sea `bbspos` con S4U/“Run whether user is logged on or not” y permisos sobre `C:\bbspos-data` y el destino externo.
4. Ejecutar un respaldo manual y revisar estado/log.
5. Probar la tarea tras un reinicio sin sesión iniciada.

## 6. Operación manual: respaldar, listar y verificar

```powershell
# Respaldo manual
node packages\db\scripts\backup-db.mjs

# Si se quiere el mismo comportamiento de la tarea (alertas)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\backup-job.ps1

# Ver configuración efectiva
node packages\db\scripts\backup-db.mjs --print-config

# Listar respaldos
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\list-backups.ps1

# Verificar un respaldo
node packages\db\scripts\verify-db.mjs "C:\bbspos-data\backups\bbspos-YYYYMMDD-HHMMSS.db"

# Hash
Get-FileHash "C:\bbspos-data\backups\bbspos-YYYYMMDD-HHMMSS.db" -Algorithm SHA256
```

Interpretación del JSON de respaldo:

```json
{
  "ok": true,
  "backup": "C:\\bbspos-data\\backups\\bbspos-20261231-020000.db",
  "bytes": 123456,
  "integrity": "ok",
  "orders": 23,
  "retentionDays": 14,
  "externalPath": "E:\\bbspos-backups\\bbspos-20261231-020000.db",
  "removed": [],
  "removedExternal": []
}
```

Campos exactos pueden variar según configuración; los importantes son `ok`, `integrity` y las rutas. Si `ok` no es `true`, no actualizar ni restaurar hasta investigar.

## 7. Restauración en la misma PC

### 7.1 Cuándo usarla

Base corrupta, pérdida de datos o vuelta a un punto anterior. No es el procedimiento normal de instalación de PC nueva; para PC nueva seguir `PLAN_INSTALACION_LIMPIA_CON_CATALOGO.md`.

### 7.2 Antes de restaurar

1. Avisar al personal y cerrar ventas/cobros.
2. Si la base actual responde, ejecutar un respaldo manual adicional.
3. Si la base está corrupta, no sobrescribirla sin preservarla: `restore-db.ps1` la mueve a cuarentena automáticamente.
4. Elegir el respaldo más reciente que pase `verify-db.mjs`.
5. Resolver `DATABASE_URL` y las rutas con `node packages\db\scripts\backup-db.mjs --print-config` antes de operar en entornos con variables personalizadas.

### 7.3 Procedimiento

```powershell
node packages\db\scripts\verify-db.mjs "C:\bbspos-data\backups\bbspos-YYYYMMDD-HHMMSS.db"

powershell -NoProfile -ExecutionPolicy Bypass -File scripts\restore-db.ps1 `
  -Backup "C:\bbspos-data\backups\bbspos-YYYYMMDD-HHMMSS.db"
```

Opciones:

- `-Start`: intenta dejar servicios arriba al finalizar (los servicios se inician con el flujo de `prod-start.ps1`).
- `-Force`: evita la confirmación interactiva; usar solo en automatización o con autorización.
- `-AllowMissingBase`: permite importar sobre una PC sin `bbspos.db` previa.

El script:

- activa mantenimiento y detiene workers, proxy y apps (`stop-servers.ps1 -Quiet`);
- espera a que no haya conexiones a los puertos configurados ni a 3000-3003/8443-8446;
- espera a que no queden archivos SQLite bloqueados ni locks de workers activos;
- copia la base actual y sus sidecars a `cuarentena\restore-AAAAMMDD-HHMMSS`;
- reemplaza la base y verifica;
- si falla antes de confirmar, restaura los archivos previos (rollback);
- al finalizar deja los servicios detenidos en mantenimiento salvo `-Start`.

### 7.4 Restricción importante

Si un proceso ajeno ocupa un puerto de BBSPOS (por ejemplo, un proxy de producción que no corresponde a la instancia que se está restaurando), `Wait-ServicesStopped` no lo mata y la restauración falla antes de reemplazar la base; el rollback deja la base original. Por eso las pruebas en la PC de desarrollo, donde el proxy de producción ocupa 8443-8446, no pudieron completar una restauración exitosa.

### 7.5 Después de restaurar

1. Arrancar con `scripts\prod-start.ps1` (o confiar en `-Start` si se usó).
2. Verificar `node scripts\watchdog.mjs --status`, logs, login, catálogo, pedidos y caja.
3. Revisar `<dataDir>\state\restore-state.json` y `<dataDir>\logs\restore.log`; registrar el resultado.
4. Si falló el arranque posterior, revisar logs; la base restaurada puede quedar confirmada mientras los servicios permanecen detenidos en mantenimiento.

### 7.6 Restauración desde Admin

El admin escribe `restore-request.json`; al reiniciar, `prod-start.ps1` ejecuta `apply-pending-restore.ps1`, que valida y llama a `restore-db.ps1`. Funciona con el mismo procedimiento y las mismas restricciones de puertos y configuración. La prueba de este flujo completo está pendiente en la PC nueva.

## 8. Recuperación ante pérdida total de la PC (PC nueva)

### 8.1 Instalación nueva con catálogo (caso normal)

Para una PC nueva operativa se instala base limpia + catálogo, no se restaura la base operativa. Seguir `PLAN_INSTALACION_LIMPIA_CON_CATALOGO.md` y `INFORME_TRANSFERENCIA_CATALOGO_MENU.md`.

### 8.2 Recuperación total desde un respaldo completo (desastre)

Si se necesita recuperar la operación completa (incluidos usuarios, ventas, caja, clientes) en una PC nueva:

1. Instalar Windows, Node, Git, Corepack/pnpm, driver de impresora y dependencias.
2. Clonar el repo aprobado y aplicar migraciones con `prisma migrate deploy` sobre una base vacía.
3. Obtener de la copia externa el respaldo completo más reciente y verificar hash y `verify-db.mjs`.
4. Con los servicios detenidos, colocar el respaldo en `C:\bbspos-data\bbspos.db` o usar `restore-db.ps1 -Backup <ruta> -AllowMissingBase -Force`.
5. Verificar la base restaurada; no copiar `-wal`/`-shm` del respaldo.
6. Configurar `.env`, `server.config.json`, TLS nuevo y compilar.
7. Configurar tareas S4U, probar restauración y arranque, y recién después abrir.
8. No ejecutar `seed`, `migrate dev` ni `db push` sobre la base restaurada.

Las migraciones nuevas deben aplicarse según la guía de actualización, con respaldo previo.

## 9. Recuperación ante corrupción, corte de energía o falla parcial

- **Corte de energía:** no encender con picos; iniciar Windows; verificar `verify-db.mjs`; si la integridad no es `ok`, detener servicios y restaurar.
- **Corrupción:** preservar la base dañada y sidecars; restaurar el respaldo verificado más reciente; no sobrescribir evidencia antes de diagnóstico.
- **Falla de hardware:** recuperar en PC nueva según corresponda (catálogo o respaldo completo).
- **Falla de software:** reinstalar dependencias/commit manteniendo base y respaldos, con respaldo previo.

## 10. Pruebas obligatorias antes de abrir

| Prueba | Criterio de aceptación | Estado en desarrollo |
|--------|------------------------|----------------------|
| Respaldo manual | `ok: true`, integridad `ok`, archivo nuevo | Aprobado |
| Respaldo con poco espacio | Falla registrada y alerta | Aprobado (`minFreeMb` alto) |
| Lock concurrente | Segundo respaldo se omite sin corromper | Aprobado |
| Copia externa + retención | Copia verificada y poda en ambos destinos | Aprobado |
| Tarea programada | Último resultado 0, archivo nuevo | Simulación `-WhatIf`; tarea real pendiente en PC nueva |
| Tarea sin sesión iniciada | Genera respaldo con sesión cerrada | Pendiente en PC nueva |
| **Restauración y rollback** | Base restaurada verifica; rollback preserva base si falla; apps/workers arrancan | **Pendiente entorno aislado / PC nueva** |
| Restauración desde Admin | Solicitud procesada tras reinicio | Pendiente en PC nueva |
| Tarea tras reinicio | Watchdog y respaldo arrancan solos | Pendiente en PC nueva |

No abrir la operación si la prueba de restauración/rollback no pasó.

## 11. Registro

Mantener registro de respaldos (fecha/hora, tipo, archivo, tamaño, hash, integrity, externo, responsable) y de restauraciones (fecha, motivo, respaldo, autorización, duración, datos perdidos, resultado). Los campos de estado automáticos están en `<dataDir>\state\backup-state.json` y `<dataDir>\state\restore-state.json`.

## 12. Pendientes específicos de la PC nueva

- Configurar `externalDir` real y probar copia externa automática.
- Probar tarea de respaldo real sin sesión iniciada y tras reinicio.
- Ejecutar prueba real de restauración y rollback en entorno aislado o en la PC nueva antes de abrir.
- Verificar restauración desde Admin.
- Revisar ACL de `C:\bbspos-data` y del medio externo.
- Confirmar que `%LOCALAPPDATA%\bbspos` no sea la única ubicación de logs operativos importantes (pendiente revisar `bbspos-tray.vbs`).
- Aceptar por escrito RPO/RTO y limitaciones restantes.

## 13. Veredicto de este plan

- Respaldo local automático, lock, retención, copia externa, alertas y estado: **IMPLEMENTADO Y PROBADO EN AISLAMIENTO**.
- Restauración con rollback: **IMPLEMENTADO**; prueba funcional **PENDIENTE EN ENTORNO AISLADO / PC NUEVA**.
- Restauración total en PC nueva: **DOCUMENTADA**; prueba **PENDIENTE**.
- Operación productiva: condicionada a completar las pruebas pendientes de la sección 10.
