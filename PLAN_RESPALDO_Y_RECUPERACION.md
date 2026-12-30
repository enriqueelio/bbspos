# Plan de respaldo y recuperación — BBSPOS en producción

**Alcance:** PC Windows 11 de producción de BBSPOS, base SQLite `C:\bbspos-data\bbspos.db` y activos necesarios para operar.  
**Estado:** plan operativo propuesto y auditado; las mejoras marcadas como pendientes requieren implementación y prueba en la PC nueva.  
**No implementado en el sistema:** copia externa automática, alerta de fallo de respaldo, watchdog y copia replicada en tiempo real.

---

## 1. Objetivo y compromisos

| Indicador | Compromiso propuesto | Cómo se logra |
|---|---|---|
| **RPO** (pérdida máxima de datos aceptable) | Hasta 24 horas con respaldo automático diario a las 02:00. Cercano a 0 al hacer respaldo manual antes de cerrar/actualizar. | Respaldo local diario + respaldo manual antes de mantenimiento/corte + copia externa. |
| **RTO** (tiempo objetivo de recuperación) | 30–60 minutos en la misma PC funcionando. 2–4 horas ante pérdida total de la PC (depende de Windows, internet y driver de impresora). | Procedimiento documentado, respaldo verificado y copia externa disponible. |
| **Retención local** | 14 días, corte automático diario 02:00. | Script actual `backup-db.bat` + retención `BBSPOS_BACKUP_RETENTION_DAYS=14`. |
| **Copia externa** | Al menos una copia diaria/semanal fuera de la PC, cifrada y verificada. | Procedimiento manual propuesto (USB/disco externo o destino cifrado). |
| **Verificación** | Automática al crear cada respaldo; manual antes de actualizar y prueba de restauración periódica. | `PRAGMA integrity_check`, conteo de pedidos, `verify-db.mjs` y simulacro de restauración. |

Estos valores son objetivos de diseño, no garantías. Deben validarse con el responsable del negocio y comprobarse en la PC nueva mediante un simulacro real de restauración.

---

## 2. Activos que deben protegerse

| Activo | Ubicación actual/propuesta | Respaldo actual | Criticidad |
|---|---|---|---|
| Base SQLite | `C:\bbspos-data\bbspos.db` | Sí, automático diario local. | Crítica. |
| Respaldos locales | `C:\bbspos-data\backups\bbspos-YYYYMMDD-HHMMSS.db` | Tarea `BBSPOS Backup DB`. | Crítica. |
| Archivos `.env` y secretos | Raíz de cada app y `packages\db\prisma` | No automático. Guardar copia segura aparte. | Alta. |
| Certificados TLS y CA local | `scripts\https-proxy\*.pem`, `%LOCALAPPDATA%\mkcert` | No automático; regenerables, pero la CA instalada en tablets debe conservarse o reinstalarse. | Alta. |
| Configuración de red/aplicación | `server.config.json`, configuración de impresión | Incluida en el código/configuración; respaldar copia de `.env` y `printing.json` si existe. | Alta. |
| Código y release | `C:\bbspos\app`, commit/tag instalado | Respaldo en Git remoto; anotar commit exacto. | Alta. |
| Tarea programada y scripts | Windows Task Scheduler, `scripts\*.ps1`, `tools\start-workers.bat` | No automático; reconstruible desde el repo y este documento. | Media. |
| Windows, driver de impresora, configuración de cuenta | PC Windows 11 | No automático; documentar modelo/driver y configuración. | Media. |

**Regla de oro:** un respaldo no sirve hasta que se comprueba que puede restaurarse. No considerar suficiente que la carpeta de respaldos tenga archivos.

---

## 3. Estado actual verificado

### 3.1 Lo que ya funciona

- `scripts\backup-db.bat` ejecuta `packages\db\scripts\backup-db.mjs`.
- Usa `VACUUM INTO` para obtener una copia consistente de SQLite, incluso con la base en uso.
- Verifica tamaño, `PRAGMA integrity_check` y conteo de pedidos del archivo generado.
- Registra resultado JSON en `C:\bbspos-data\backups\backup.log`.
- Aplica retención local de 14 días solo a archivos con patrón `bbspos-YYYYMMDD-HHMMSS.db`.
- Existe la tarea `BBSPOS Backup DB`, diaria a las 02:00, con `StartWhenAvailable`, `MultipleInstances: IgnoreNew` y límite de 30 minutos.
- `scripts\list-backups.ps1` lista los respaldos.
- `scripts\restore-db.ps1 -Backup <ruta>` valida el respaldo, detiene apps, crea respaldo de seguridad de la base actual, reemplaza la base, verifica y puede reiniciar apps con `-Start`.
- Admin tiene una pantalla de base de datos para listar, respaldar y solicitar restauración; la restauración usa `restore-request.json` y `apply-pending-restore.ps1`.

### 3.2 Limitaciones y riesgos actuales

| Riesgo | Situación verificada | Mitigación en este plan |
|---|---|---|
| Respaldo en el mismo disco | Todos los respaldos locales están en `C:\bbspos-data\backups`; si falla el disco/PC se pierden base y respaldos. | Copia externa cifrada obligatoria y retirada de la PC. |
| Tarea atada a sesión interactiva | La tarea instalada corre con el usuario actual y `LogonType: Interactive`; si nadie inició sesión, no corre. | Configurarla como SYSTEM o cuenta de servicio y probar. |
| Bug de parámetros del instalador | `install-backup-task.ps1` registra la tarea **antes** de asignar `BBSPOS_BACKUP_DIR` y retención; esas variables no quedan en la tarea. | Usar valores por defecto o corregir el script/crear tarea con variables embebidas antes de personalizar. |
| Sin alerta de fallo | Si el respaldo falla, solo queda error en `backup.log` y código de salida de la tarea. | Revisión diaria de log/estado y alerta futura; pendiente de implementar. |
| Sin copia externa automática | No hay envío a USB/nube/segunda máquina. | Procedimiento manual diario/semanal documentado abajo. |
| Restauración no detiene workers/proxy | `restore-db.ps1` solo llama a `stop-servers.ps1` (apps 3000–3003). Workers y proxy pueden quedar activos. | Parada manual de workers y proxy antes de cualquier restauración. |
| Retención puede borrar el respaldo elegido durante una restauración | `restore-db.ps1` dispara `backup-db.bat` para respaldar la base actual; ese paso aplica retención de 14 días sobre `backups`. Un respaldo elegido dentro de `backups` con más de 14 días puede borrarse antes de copiarlo. | Copiar el respaldo elegido a `C:\bbspos-import\` (fuera de `backups`) y usar esa ruta en `-Backup`. |
| No limpia `-journal` | `restore-db.ps1` elimina `-wal` y `-shm`, pero no verifica `bbspos.db-journal`. Tras matar procesos puede quedar un journal caliente. | Antes de restaurar, verificar que no quede `bbspos.db-journal`; si existe, preservarlo en cuarentena y retirarlo con todo detenido. |
| No restaura en PC nueva sin base | El script intenta respaldar la base actual antes de reemplazarla; si no existe `bbspos.db`, falla. | En PC nueva, importación manual verificada del archivo de respaldo. |
| Respaldos sin cifrar | Los `.db` locales son texto plano; contienen ventas y datos de clientes. | Proteger carpeta con ACL, cifrar copias externas y limitar acceso. |
| Sin replicación en tiempo real | SQLite no se replica a otra máquina; una falla entre respaldos puede perder el día en curso. | Respaldos manuales antes de cierres críticos/actualizaciones; aceptar RPO de hasta 24 h. |
| Fecha/hora del equipo | Los nombres de archivo usan hora local del equipo. | Mantener zona horaria y hora de Windows correctas (La Paz, UTC-4). |

---

## 4. Política de respaldo propuesta

### 4.1 Respaldo local

- **Automático:** todos los días a las 02:00, después del cierre habitual.
- **Manual obligatorio:** antes de cualquier actualización, migración, cambio de configuración, prueba que escriba en la base o restauración.
- **Manual recomendado:** al cierre de un día de ventas alto o antes de un período sin atención (feriado, viaje), si el responsable quiere reducir el RPO a casi cero.
- **Retención:** 14 días local. No borrar respaldos manuales recientes solo por limpieza; la retención automática solo elimina archivos que cumplen el patrón y antigüedad.
- **Ubicación:** `C:\bbspos-data\backups`, fuera de OneDrive y del código.

### 4.2 Copia externa cifrada

Frecuencia mínima propuesta: **diaria después del respaldo de las 02:00**, o al menos al cierre de cada día operativo. Si no es viable diario, semanal como mínimo, aceptando el riesgo documentado.

Procedimiento:

1. Insertar USB/disco externo cifrado (BitLocker To Go o contenedor cifrado). No usar una carpeta sincronizada a nube sin cifrado para bases de datos sin evaluar privacidad.
2. Copiar el respaldo local más reciente `bbspos-YYYYMMDD-HHMMSS.db` (solo el `.db`, nunca `-wal`/`-shm`).
3. Copiar también, si existen, los respaldos de configuración/secretos en un contenedor cifrado separado; no mezclar con la base.
4. Calcular SHA-256 del archivo en origen y destino y confirmar que coincide.
5. Verificar el respaldo copiado con `verify-db.mjs`.
6. Expulsar de forma segura el dispositivo.
7. Alternar al menos dos medios externos; uno debe salir del local (casa del responsable, caja fuerte u otra ubicación). Rotar semanalmente.
8. Retención externa propuesta: 8 copias semanales y 3 mensuales, o al menos 30 días. El responsable define y registra.

No guardar la contraseña de cifrado en la misma PC ni en el mismo dispositivo. Si se usa nube, proteger la cuenta con MFA y usar un contenedor cifrado antes de subirlo.

### 4.3 Responsables

| Actividad | Responsable | Frecuencia |
|---|---|---|
| Verificar que el respaldo local se generó y `backup.log` dice `"ok": true` | Encargado de apertura o responsable designado | Diaria |
| Copiar respaldo a medio externo cifrado y verificar hash | Responsable designado | Diaria/semanal según política |
| Revisar espacio libre y antigüedad de respaldos | Responsable técnico | Semanal |
| Respaldo manual y copia externa antes de actualizar | Responsable técnico + autorización del negocio | Cada actualización |
| Prueba de restauración en copia/equipo de prueba | Responsable técnico | Antes de go-live, luego trimestral o semestral |
| Revisar limitaciones pendientes (alerta, tarea SYSTEM, cifrado) | Dueño/responsable técnico | Al aprobar el plan |

---

## 5. Configuración en la PC nueva

### 5.1 Primera puesta en marcha

1. Completar la instalación y la importación de datos según `GUIA_INSTALACION_BBSPOS_WINDOWS11.md` y `CHECKLIST_PUESTA_EN_MARCHA.md`.
2. Confirmar que `C:\bbspos-data\bbspos.db` existe, está migrada y pasa `verify-db.mjs`.
3. Ejecutar un respaldo manual:
   ```powershell
   scripts\backup-db.bat
   ```
4. Revisar `C:\bbspos-data\backups\backup.log`: debe contener `"ok": true`, `"integrity": "ok"` y conteo de pedidos.
5. Registrar la tarea programada actual:
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\install-backup-task.ps1
   ```
   - Con valores por defecto usa `C:\bbspos-data\backups` y 14 días, que coinciden con los defaults de `backup-db.bat`.
   - **No confiar** en que los parámetros personalizados `-BackupDir` o `-RetentionDays` quedaron aplicados: el script actual tiene el orden invertido y no los persiste en la tarea. Si se necesitan valores distintos, corregir el script o crear la tarea manualmente antes de usarla.
6. Revisar en Programador de tareas que `BBSPOS Backup DB` existe y ejecutar "Ejecutar" manualmente; verificar `Último resultado: 0` y un archivo nuevo.
7. Configurar la copia externa cifrada y hacer la primera copia con hash.

### 5.2 Recomendación de endurecimiento (pendiente de implementar)

- Crear la tarea para que corra sin depender de una sesión iniciada (por ejemplo, bajo `SYSTEM` o cuenta de servicio con permisos sobre `C:\bbspos-data` y el repo), con acción que invoque `backup-db.bat`.
- Si se usan carpeta o retención personalizadas, pasar las variables dentro de la acción de la tarea o corregir `install-backup-task.ps1` para que las incluya en el comando registrado.
- Probar la tarea después de un reinicio sin iniciar sesión y confirmar el archivo generado.
- Agregar una alerta si el respaldo falla o si el archivo más reciente tiene más de 26 horas. Puede ser una revisión manual diaria al inicio y una alerta automática (Telegram/correo/monitor) como mejora posterior.
- No implementar estas mejoras directamente en la PC de producción durante la auditoría; hacerlo en la PC nueva y documentar la prueba.

---

## 6. Operación manual: respaldar, listar y verificar

Ejecutar desde `C:\bbspos\app` en PowerShell.

### 6.1 Crear respaldo manual

```powershell
scripts\backup-db.bat
```

El script imprime un JSON con `ok`, `backup`, `bytes`, `integrity`, `orders`, `retentionDays` y `removed`. Si `ok` no es `true`, no continuar con actualizaciones ni restauraciones hasta investigar.

### 6.2 Listar respaldos

```powershell
powershell -ExecutionPolicy Bypass -File scripts\list-backups.ps1
```

### 6.3 Verificar un respaldo específico

```powershell
node packages\db\scripts\verify-db.mjs "C:\bbspos-data\backups\bbspos-YYYYMMDD-HHMMSS.db"
```

Debe devolver `integrity: ok` y conteos coherentes. No abrir ni modificar el `.db` de respaldo con herramientas que escriban.

### 6.4 Hash SHA-256

```powershell
Get-FileHash "C:\bbspos-data\backups\bbspos-YYYYMMDD-HHMMSS.db" -Algorithm SHA256
```

Anotar el hash al transferir a la copia externa y comparar ambos.

---

## 7. Restauración en la misma PC (base existente)

Usar cuando la base se corrompió, se perdió o se necesita volver a un punto anterior. **No hacerlo sin autorización del responsable y sin ventana de mantenimiento.**

### Paso 1 — Preparar y preservar evidencia

1. Cerrar caja y detener nuevas ventas/cobros; avisar al personal.
2. Si la base actual aún es legible y se sospecha un error lógico, intentar primero un respaldo manual (`scripts\backup-db.bat`) para conservar el estado actual; si está corrupta y el respaldo falla, **no borrar ni sobrescribir** el archivo dañado: copiarlo a `C:\bbspos-data\cuarentena\` para diagnóstico.
3. Elegir el respaldo más reciente que pase `verify-db.mjs` y anotar nombre, tamaño y hash. Confirmar que corresponde al punto deseado.
4. Verificar espacio libre suficiente en `C:\bbspos-data`.

### Paso 2 — Detener todo lo que accede a la base

`restore-db.ps1` **no detiene workers ni proxy**. Hacerlo manualmente antes:

```powershell
# Ver qué procesos de BBSPOS están activos (solo lectura)
Get-CimInstance Win32_Process |
  Where-Object { $_.CommandLine -match 'bbspos|worker|https-proxy|next' } |
  Select-Object ProcessId, Name, CommandLine |
  Format-List

# Detener solo los tres workers de BBSPOS (verificar el resultado antes de seguir)
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object {
    $_.CommandLine -match 'bbspos' -and
    $_.CommandLine -match '(telegram-alert-worker|daily-report-worker|menu-day-cleanup-worker)\.ts'
  } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force }

# Detener el proxy HTTPS si está activo
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -match 'https-proxy\\proxy\.mjs' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force }

# Detener las cuatro aplicaciones
powershell -ExecutionPolicy Bypass -File scripts\stop-servers.ps1
```

No matar todos los procesos `node.exe` a ciegas: pueden existir otros programas. Confirmar que los puertos `3000–3003` y `8443–8446` ya no escuchan:

```powershell
Get-NetTCPConnection -State Listen |
  Where-Object { $_.LocalPort -in 3000,3001,3002,3003,8443,8444,8445,8446 } |
  Select-Object LocalAddress, LocalPort, OwningProcess
```

### Paso 3 — Restaurar con el script

Primero copiar el respaldo elegido a una carpeta segura fuera de `C:\bbspos-data\backups` (por ejemplo `C:\bbspos-import\`), para que la retención de 14 días que ejecuta el respaldo de seguridad intermedio no pueda borrarlo:

```powershell
New-Item -ItemType Directory -Path "C:\bbspos-import" -Force | Out-Null
Copy-Item -LiteralPath "C:\bbspos-data\backups\bbspos-YYYYMMDD-HHMMSS.db" -Destination "C:\bbspos-import\bbspos-restaurar.db" -Force
node packages\db\scripts\verify-db.mjs "C:\bbspos-import\bbspos-restaurar.db"
```

Si el respaldo viene de la copia externa, copiarlo también a `C:\bbspos-import\` y verificarlo allí. Usar esa copia en el script:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\restore-db.ps1 -Backup "C:\bbspos-import\bbspos-restaurar.db"
```

El script:

- verifica el respaldo con `verify-db.mjs`;
- detiene las apps (los workers/proxy ya deben estar detenidos manualmente);
- crea un respaldo de seguridad de la base actual; si este paso falla, cancela la restauración;
- elimina `-wal` y `-shm` de la base destino (no elimina `-journal`);
- copia el respaldo elegido y verifica la base restaurada;
- elimina `restore-request.json` si existía;
- con `-Start` inicia proxy + apps (no inicia workers).

Antes de ejecutarlo, confirmar que no existe `C:\bbspos-data\bbspos.db-journal`; si existe, preservarlo en `C:\bbspos-data\cuarentena\` junto con una copia de la base actual (no borrarlo sin haber preservado evidencia) y retirarlo con todo detenido antes de continuar. La presencia de un journal caliente después de una parada forzada puede interferir con la base restaurada.

Revisar la salida. Si hay error, detenerse y no iniciar workers.

### Paso 3.1 — Si `restore-db.ps1` no puede continuar

Si el respaldo actual no se puede respaldar (por ejemplo, la base está corrupta y `backup-db.bat` falla), `restore-db.ps1` cancela la restauración. No forzarlo a ciegas. Con autorización y con workers, proxy y apps ya detenidos:

1. Copiar la base actual completa y sus archivos auxiliares (`bbspos.db`, `-wal`, `-shm`, `-journal` si existen) a `C:\bbspos-data\cuarentena\` para diagnóstico. No sobrescribir el respaldo elegido.
2. Verificar de nuevo que el respaldo elegido esté en `C:\bbspos-import\` y pase `verify-db.mjs`.
3. Retirar/mover de `C:\bbspos-data\` la base actual y todos sus auxiliares (`bbspos.db-wal`, `bbspos.db-shm`, `bbspos.db-journal`), ya preservados en cuarentena.
4. Copiar el respaldo verificado a `C:\bbspos-data\bbspos.db` (sin auxiliares).
5. Verificar la base restaurada con `verify-db.mjs`.
6. Arrancar proxy/apps con `prod-start.ps1`, iniciar workers y seguir con el Paso 4.

Si no hay base actual que respaldar o el respaldo elegido no verifica, reiniciar el procedimiento con otra copia; no improvisar reparaciones sobre SQLite.

### Paso 4 — Arrancar y verificar

1. Iniciar servidores: `powershell -ExecutionPolicy Bypass -File scripts\prod-start.ps1` (o usar `-Start` si se prefiere, solo si proxy/workers están detenidos).
2. Iniciar workers con sus variables de entorno: `tools\start-workers.bat`.
3. Verificar login Admin/Cajero/Mesero, Store desde tablet, conteo de pedidos y muestra de datos recientes esperados.
4. Confirmar cero errores en logs de apps/proxy/workers.
5. Registrar restauración: fecha/hora, respaldo usado, hash, quién autorizó, duración, datos perdidos si los hubo.

### Restauración desde Admin

La pantalla de base de datos de Admin permite solicitar restauración; el flujo escribe `restore-request.json` y `apply-pending-restore.ps1` lo procesa al reiniciar servidores. Por las limitaciones de `restore-db.ps1` (no detiene workers/proxy), para una restauración real en producción se recomienda el procedimiento manual de parada total anterior, no confiar solo en el reinicio desde la UI.

---

## 8. Recuperación ante pérdida total de la PC (PC nueva)

No se puede usar `restore-db.ps1` en una PC sin base existente porque intenta respaldar la base actual y falla. Seguir la guía de instalación:

1. Instalar Windows, Node, Git, Corepack/pnpm, driver de impresora y dependencias (ver `GUIA_INSTALACION_BBSPOS_WINDOWS11.md`).
2. Clonar el repo y aplicar el commit/tag aprobado (`2292b34` o el instalado). No usar `master` cambiante sin control.
3. Crear `C:\bbspos-data\backups` y restaurar los `.env`/secretos desde la copia cifrada de configuración.
4. Elegir la copia externa más reciente verificada, copiarla a `C:\bbspos-import\` y comprobar hash SHA-256.
5. Verificar el archivo con:
   ```powershell
   node packages\db\scripts\verify-db.mjs "C:\bbspos-import\<respaldo>.db"
   ```
6. Detener cualquier proceso (no debe haber apps/workers en la PC nueva todavía). Copiar el respaldo como `C:\bbspos-data\bbspos.db`; comprobar que no se copian `-wal`/`-shm`.
7. Verificar la base copiada:
   ```powershell
   node packages\db\scripts\verify-db.mjs "C:\bbspos-data\bbspos.db"
   ```
8. Configurar `.env`, host/IP, TLS nuevo y construir las apps (ver guía).
9. Ejecutar migraciones pendientes:
   ```powershell
   pnpm --filter @bbspos/db exec prisma migrate deploy --schema prisma/schema.prisma
   pnpm --filter @bbspos/db exec prisma migrate status --schema prisma/schema.prisma
   ```
   **No usar** `prisma migrate dev`, `prisma db push` ni `seed` sobre la base restaurada.
10. Generar Prisma, iniciar proxy/apps, iniciar workers y ejecutar las pruebas del checklist.
11. Configurar la tarea de respaldo y una copia externa nueva. No esperar al día siguiente para configurarla.
12. Si la copia externa más reciente es anterior a la falla, documentar el RPO real y los datos perdidos. Si el último respaldo no pasa verificación o no existe, no improvisar reparaciones: preservar el archivo y consultar a un especialista en recuperación SQLite.

---

## 9. Recuperación ante corrupción, corte de energía o falla parcial

### 9.1 Corte de energía

- Contar con UPS reduce el riesgo de corrupción; si no hay UPS, asumir el riesgo.
- Al volver la luz: no encender la PC con picos; esperar estabilidad, iniciar Windows y luego arrancar con `prod-start.ps1` y workers.
- Ejecutar `verify-db.mjs` sobre `bbspos.db`. Si `integrity` no es `ok`, no seguir operando: detener todo y restaurar.
- No borrar `-wal`/`-shm` con las apps/workers corriendo. Si se restauró desde un respaldo, el script maneja los archivos auxiliares; en una importación manual, detener todo y no copiar auxiliares del respaldo antiguo.

### 9.2 Corrupción de la base

- Preservar copia del archivo dañado antes de reemplazarlo.
- Restaurar desde el último respaldo que pase `verify-db.mjs` y `PRAGMA integrity_check`.
- Si el respaldo es anterior y faltan ventas del día, la base dañada puede servir solo a un especialista; no sobrescribirla hasta tener diagnóstico.

### 9.3 Falla de la PC/servidor

- Si la PC no enciende o el disco falla, seguir la sección 8 en la PC nueva con la copia externa.
- Si el problema es solo software, reinstalar dependencias/commit en la misma PC manteniendo la base y los respaldos.

---

## 10. Pruebas obligatorias de respaldo y restauración

| Prueba | Cuándo | Criterio de aceptación |
|---|---|---|
| Respaldo manual en PC nueva | Antes de abrir y antes de cada actualización | Archivo nuevo, JSON `"ok": true`, integridad `ok`, `verify-db.mjs` OK. |
| Ejecución de tarea programada | Al configurarla y tras un reinicio | Último resultado 0, archivo nuevo en la hora esperada. |
| Tarea sin sesión iniciada | Una vez configurada (si se pasa a SYSTEM/servicio) | Genera respaldo aunque nadie haya iniciado sesión. |
| Verificación de copia externa | Cada copia, y al menos mensual | Hash coincide, `verify-db.mjs` OK, medio expulsado de forma segura. |
| Simulacro de restauración | Antes de go-live y luego trimestral/semestral | Se detiene todo, se restaura un respaldo en copia/PC de prueba, el sistema arranca y los datos coinciden. |
| Prueba de restauración real controlada | Solo con autorización y respaldo previo | Base restaurada verifica OK; apps y workers arrancan; login y datos recientes correctos; incidencia registrada. |
| Revisión de retención/espacio | Mensual | No se supera capacidad; existen copias de las últimas dos semanas y copias externas recientes. |

No ejecutar restauraciones de prueba sobre la base de producción sin autorización y respaldo fresco; usar una copia de la base o una PC de prueba.

---

## 11. Mejoras pendientes recomendadas

| Prioridad | Mejora | Motivo | Estado |
|---|---|---|---|
| P0 | Corregir `install-backup-task.ps1` para persistir parámetros y ejecutar como SYSTEM/cuenta de servicio | Evita respaldos perdidos por sesión cerrada y parámetros ignorados. | PENDIENTE |
| P0 | Implementar y verificar copia externa cifrada (manual al inicio, automática si se puede) | Hoy disco y respaldos comparten destino. | PENDIENTE |
| P0 | Detener workers y proxy antes de restaurar; agregar script `stop-workers.ps1`/`stop-proxy.ps1` o incluir parada total | `restore-db.ps1` solo detiene apps. | PENDIENTE |
| P0 | Corregir `restore-db.ps1`: limpiar también `-journal`, evitar que la retención borre el respaldo elegido y permitir restaurar aunque falle el respaldo de la base corrupta (con cuarentena) | Riesgo de fallo de restauración o restauración incompleta en escenarios reales. | PENDIENTE |
| P1 | Alerta de fallo/antigüedad de respaldo | Detecta respaldos fallidos sin revisar manualmente. | PENDIENTE |
| P1 | Mover logs de `%TEMP%` a `C:\bbspos-data\logs` o documentar su recolección | Los logs temporales se pueden perder. | PENDIENTE |
| P1 | Documentar y probar restauración desde PC nueva con copia externa | Es el escenario de pérdida total. | REQUIERE PRUEBA EN PC NUEVA |
| P2 | Revisar cifrado/ACL de respaldos locales y retención externa formal | Datos sensibles de clientes y ventas. | PENDIENTE |
| P2 | Automatizar verificación periódica con `verify-db.mjs` | Refuerza la confianza en copias. | PENDIENTE |

---

## 12. Registro de respaldos y restauraciones

Mantener un registro simple (hoja de cálculo o cuaderno) con:

| Fecha/hora | Tipo (automático/manual/externo) | Archivo | Tamaño | Hash SHA-256 | Verificación | Responsable | Observaciones |
|---|---|---|---|---|---|---|---|
| | | | | | | | |

Y para restauraciones:

| Fecha/hora | Motivo | Respaldo usado | Autorizó | Duración | Datos perdidos | Resultado | Responsable |
|---|---|---|---|---|---|---|---|
| | | | | | | | |

---

## 13. Veredicto de preparación

- **Respaldo local actual:** funcional con limitaciones documentadas; **NO suficiente por sí solo** para producción.
- **Copia externa:** no implementada; **PENDIENTE** antes de operar en producción.
- **Restauración en misma PC:** procedimiento existe, requiere parada manual de workers/proxy; **REQUIERE PRUEBA EN PC NUEVA**.
- **Recuperación en PC nueva:** procedimiento documentado; **REQUIERE PRUEBA EN PC NUEVA**.
- **Aprobación final:** solo cuando se completen las pruebas de la sección 10 y el responsable acepte por escrito el RPO/RTO y las limitaciones restantes.
