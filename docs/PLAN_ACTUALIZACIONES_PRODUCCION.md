# Plan de actualizaciones de producción — BBSPOS

**Alcance:** actualizaciones de código, dependencias, configuración y esquema de base de datos de BBSPOS en la PC Windows 11 de producción.  
**Principio rector:** ninguna actualización se aplica directo a producción sin respaldo verificado, sin pruebas previas en copia temporal y sin plan de reversión.  
**Restricción vigente de la auditoría:** la base productiva actual no debe modificarse ni migrarse durante la auditoría. Este plan se aplica en la PC nueva o cuando el responsable autorice una ventana de actualización.

---

## 1. Estrategia general

- **Release identificable:** cada versión desplegada se fija a un commit o tag aprobado, no a `master` cambiante. Anotar siempre el hash desplegado.
- **Sin desarrollo directo en producción:** no editar archivos, no ejecutar migraciones improvisadas, no ejecutar `prisma db push`, `prisma migrate dev` ni `seed` en la base de producción.
- **Migraciones controladas:** el esquema se actualiza exclusivamente con `prisma migrate deploy` y se verifica con `prisma migrate status`.
- **Respaldo antes de tocar:** respaldo manual verificado y copia externa antes de detener servicios. Un respaldo automático antiguo no reemplaza este paso.
- **Ventana de mantenimiento:** las actualizaciones se hacen sin cobros ni pedidos en curso, preferiblemente después del cierre.
- **Validación en copia:** primero se valida la release en una base temporal/copia de la base de producción; recién después se aplica en producción.
- **Reversión definida antes de empezar:** si falla, se sabe exactamente qué commit y qué respaldo restaurar y quién decide.

---

## 2. Componentes y puntos de contacto

| Componente | Ubicación | Cómo se actualiza | Riesgo |
|---|---|---|---|
| Código de las 4 apps | `C:\bbspos\app` (repo Git) | `git fetch`, checkout de tag/commit, `pnpm install --frozen-lockfile`, build. | Alto si no se prueba; requiere reiniciar procesos. |
| Dependencias Node | `pnpm-lock.yaml` / `node_modules` | `pnpm install --frozen-lockfile` con la versión de pnpm fijada por Corepack. | Alto: cambios de Next/React/Prisma pueden requerir build y variables nuevas. |
| Esquema Prisma/SQLite | `packages/db/prisma/schema.prisma`, `migrations/` | `prisma generate` y `prisma migrate deploy`. | Crítico: una migración mal aplicada puede requerir restaurar respaldo. |
| Datos | `C:\bbspos-data\bbspos.db` | Solo migraciones oficiales; sin seeds ni SQL manual no aprobado. | Crítico. |
| Variables de entorno | `.env` de cada app y `packages\db\prisma\.env` | Revisar diferencias contra `.env.example`; actualizar manualmente y respaldar antes. | Alto: secretos, URL de DB, `NEXTAUTH_URL`. |
| Certificados/CA | `scripts\https-proxy\*.pem`, CA local | Regenerar con mkcert si cambia IP/host o vencen; reinstalar CA en tablets. | Alto para acceso de tablets. |
| Proxy HTTPS | `scripts\https-proxy\proxy.mjs` | Se inicia con `prod-start.ps1` si no está activo. Si cambia el proxy, hay que detener el proceso viejo antes de iniciar el nuevo. | Medio/alto: `prod-start` no reemplaza un proxy activo. |
| Apps Next.js en producción | Cuatro apps, puertos 3000–3003 | Build de las cuatro y reinicio con `prod-start.ps1` / `restart-prod.ps1`. | Medio: corte breve de servicio. |
| Workers | `tools\start-workers.bat` | Procesos separados; requieren variables de entorno. No los inicia `prod-start`. | Medio: reportes/alertas/limpieza del menú. |
| Tarea de respaldo y tareas de inicio | Programador de tareas | Revisar que sigan configuradas y probar tras la actualización. | Medio. |
| Driver de impresora/Windows | Sistema operativo | Cambios separados, con prueba física. | Alto para operación. |

---

## 3. Antes de actualizar: requisitos y decisión

### 3.1 Contenido de la release

- [ ] Commit/tag de destino identificado y aprobado por el responsable.
- [ ] `git log` y diff revisados; se sabe si cambian apps, Prisma, dependencias, proxy, scripts, variables de entorno o impresión.
- [ ] Migraciones nuevas identificadas por nombre y SQL revisado (si las hay).
- [ ] Se confirmó que la release **no** incluye secretos ni claves privadas (por ejemplo, `.pem` con clave).
- [ ] Se conoce si hay cambios que requieren migración de datos y existe un procedimiento específico aprobado para ellos.
- [ ] Se registró el commit actualmente en producción (para poder volver).
- [ ] El árbol de trabajo en producción está limpio (`git status`); si hay cambios locales, no actualizar hasta entenderlos y preservarlos.

### 3.2 Validación previa en copia

Obligatoria antes de tocar producción:

- [ ] Base SQLite temporal nueva: `prisma migrate deploy` desde cero aplica todas las migraciones sin error; `prisma migrate status` OK.
- [ ] Copia de la base de producción: `prisma migrate deploy` aplica solo las migraciones pendientes; `verify-db.mjs` sigue dando `integrity: ok` y conteos coherentes.
- [ ] Después de migrar la copia, verificar las columnas/valores esperados (por ejemplo, `OrderItemTopping.qty` con históricos en 1 si aplica esa release).
- [ ] Builds de las cuatro apps completados desde el commit de destino en un entorno/copia, sin errores.
- [ ] Smoke tests funcionales sobre la copia temporal: login, Store, pedido con extras en cantidad >1 (caso auditado de 48 Bs si corresponde), comandas Cocina/Cafetería, entrega antes del cobro, cobro posterior, cierre de caja, impresión de prueba/corte/gavetero según corresponda.
- [ ] `verify-db.mjs` después de las pruebas sigue OK y no quedan datos de prueba si no se permiten.
- [ ] Workers levantan con las variables nuevas y los logs no muestran errores fatales.
- [ ] Evidencia de pruebas registrada (fecha, ejecutor, commit, resultado).

**Si falta cualquier validación previa, la actualización queda PENDIENTE y no se ejecuta en producción.**

### 3.3 Autorización y ventana

- [ ] Responsable del negocio autorizó fecha/hora, duración estimada y corte de servicio.
- [ ] Personal avisado; no hay pedidos abiertos ni cobros en proceso.
- [ ] Ventana elegida fuera de horario de atención y sin solaparse con el respaldo automático de las 02:00 (o se coordina para no pisarlo).
- [ ] Responsable técnico presente durante toda la ventana y con acceso a la PC.
- [ ] Plan de reversión confirmado y respaldo externo disponible.
- [ ] Espacio libre en disco verificado.
- [ ] Si hay cambio de IP/host/TLS: tablets disponibles para reinstalar CA y probar.

---

## 4. Procedimiento paso a paso en producción

> Ejecutar en PowerShell desde `C:\bbspos\app`, salvo indicación. No saltar pasos ni combinar con cambios no planificados.

### Paso 0 — Cierre operativo

1. Confirmar cierre de caja y ausencia de nuevas ventas/cobros.
2. Pedir al personal que no ingrese más pedidos durante la ventana.
3. Registrar hora de inicio y commit actual:
   ```powershell
   git status
   git log -1 --oneline
   ```

### Paso 1 — Respaldo obligatorio previo

1. Generar respaldo manual:
   ```powershell
   scripts\backup-db.bat
   ```
2. Confirmar en `C:\bbspos-data\backups\backup.log` que el JSON tiene `"ok": true`, integridad `ok` y conteo de pedidos.
3. Verificar el respaldo:
   ```powershell
   node packages\db\scripts\verify-db.mjs "C:\bbspos-data\backups\bbspos-YYYYMMDD-HHMMSS.db"
   ```
4. Copiar el archivo a la copia externa cifrada y verificar SHA-256.
5. Anotar nombre, tamaño y hash del respaldo preactualización. **No continuar si el respaldo no verifica.**

### Paso 2 — Detener todos los procesos de BBSPOS

Las actualizaciones de código/esquema deben hacerse con la base sin tráfico.

1. Detener workers (no hay script oficial de parada; usar este filtro específico):
   ```powershell
   Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
     Where-Object {
       $_.CommandLine -match 'bbspos' -and
       $_.CommandLine -match '(telegram-alert-worker|daily-report-worker|menu-day-cleanup-worker)\.ts'
     } |
     ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
   ```
2. Detener el proxy HTTPS si está activo:
   ```powershell
   Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
     Where-Object { $_.CommandLine -match 'https-proxy\\proxy\.mjs' } |
     ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
   ```
   Es obligatorio si la release cambia `scripts\https-proxy\proxy.mjs` o certificados; también recomendable siempre para una ventana limpia. `prod-start.ps1` no reemplaza un proxy ya activo.
3. Detener las apps:
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\stop-servers.ps1
   ```
4. Verificar que no queden procesos de BBSPOS ni puertos ocupados:
   ```powershell
   Get-NetTCPConnection -State Listen |
     Where-Object { $_.LocalPort -in 3000,3001,3002,3003,8443,8444,8445,8446 } |
     Select-Object LocalAddress, LocalPort, OwningProcess
   ```
   La salida no debe mostrar esos puertos. No matar todos los `node.exe` sin filtrar.

### Paso 3 — Obtener la release

```powershell
git fetch --all --tags --prune
git status
git checkout <tag-o-commit-aprobado>
git log -1 --oneline
```

- El checkout debe ser exactamente el validado.
- Si `git status` muestra cambios locales, **detenerse**; no hacer `reset --hard` ni descartar cambios sin autorización.
- Anotar el hash desplegado.

### Paso 4 — Dependencias

```powershell
pnpm install --frozen-lockfile
```

- Si falla por lockfile desactualizado o por red, detenerse y resolver antes de continuar; no usar `pnpm install` sin `--frozen-lockfile` en producción sin aprobación.
- No actualizar Node/pnpm en medio de una actualización de aplicación salvo que sea parte del plan aprobado y probado.

### Paso 5 — Variables de entorno y configuración

1. Comparar `.env.example` de cada app y de `packages\db\prisma` con los `.env` reales; revisar si la release requiere variables nuevas, renombradas o eliminadas.
2. Revisar que `DATABASE_URL` siga apuntando a `C:/bbspos-data/bbspos.db` y que `NEXTAUTH_URL` use la IP/host correctos.
3. Si hay que editar `.env`:
   - respaldar antes la carpeta de configuración/secretos en un contenedor cifrado;
   - no imprimir secretos en consola ni pegarlos en tickets/registros;
   - si cambian `NEXTAUTH_SECRET`, todos los usuarios deberán iniciar sesión nuevamente.
4. Si cambian IP/host/puertos: actualizar `server.config.json`, `NEXTAUTH_URL`, regenerar certificados y reinstalar CA en tablets; probar antes de abrir.

### Paso 6 — Prisma: generar cliente y aplicar migraciones

Con los procesos detenidos y `DATABASE_URL` apuntando a producción:

```powershell
pnpm --filter @bbspos/db exec prisma generate --schema prisma/schema.prisma
pnpm --filter @bbspos/db exec prisma migrate deploy --schema prisma/schema.prisma
pnpm --filter @bbspos/db exec prisma migrate status --schema prisma/schema.prisma
```

Reglas:

- **Nunca** usar `pnpm db:migrate` (raíz ejecuta `migrate dev`), `prisma migrate dev`, `prisma db push` ni `prisma migrate reset`.
- **Nunca** ejecutar `seed` sobre producción.
- Si `migrate deploy` falla: no reintentar a ciegas, no borrar filas de `_prisma_migrations`, no editar el esquema a mano. Detenerse, revisar salida, decidir entre restaurar el respaldo preactualización (ver sección 5) o corregir hacia adelante con una migración revisada y aprobada.
- `migrate status` debe informar que el esquema está al día.

### Paso 7 — Build de las cuatro apps

```powershell
pnpm --filter @bbspos/store build
pnpm --filter @bbspos/admin build
pnpm --filter @bbspos/cajero build
pnpm --filter @bbspos/mesero build
```

- Verificar que terminen sin errores y que existan los cuatro `BUILD_ID`.
- No iniciar servidores hasta completar los builds.
- No usar `prod-all.bat` si bloquea con `pause` en un flujo automatizado; usar los comandos directos.

### Paso 8 — Arrancar servicios

```powershell
powershell -ExecutionPolicy Bypass -File scripts\prod-start.ps1
```

- Debe iniciar proxy HTTPS (si no estaba activo) y las cuatro apps.
- Confirmar que termina con código 0 y muestra los cuatro servicios OK.
- Iniciar workers con las variables de entorno disponibles:
  ```powershell
  tools\start-workers.bat
  ```
- Confirmar procesos de los tres workers y logs recientes sin errores fatales.
- Si se usa tarea de inicio de sesión o bandeja, verificar que no lance duplicados.

### Paso 9 — Validación postactualización en producción

Mínima e inmediata (sin crear datos de prueba no autorizados):

- [ ] Puertos HTTP `3000–3003` y HTTPS `8443–8446` escuchan.
- [ ] `prod-start` devuelve OK para las cuatro apps y el proxy.
- [ ] Login Admin, Cajero y Mesero funciona; Store carga desde una tablet/celular con certificado válido.
- [ ] Se abren las pantallas principales sin errores 500.
- [ ] Datos esperados presentes (conteo de pedidos, usuarios, productos); `verify-db.mjs` sobre la base productiva da `integrity: ok`.
- [ ] `prisma migrate status` al día.
- [ ] `backup.log` y logs de apps/proxy/workers no muestran errores nuevos.
- [ ] Tareas programadas (`BBSPOS Backup DB`, inicio de sesión) siguen configuradas y apuntan a rutas correctas.
- [ ] Prueba de impresión mínima si la release tocó impresión o si el negocio lo requiere.
- [ ] Prueba funcional de pedido/extras/comanda/cobro/cierre solo si el responsable autoriza una prueba en producción o se dejó preparada sobre copia; si se crea un pedido de prueba, anotarlo y anularlo/tratarlo según el procedimiento comercial acordado.
- [ ] Se ejecutó el cierre de ventana y se avisó al personal que pueden volver a operar.

### Paso 10 — Cierre y registro de release

Registrar en un log de actualizaciones:

| Campo | Valor |
|---|---|
| Fecha/hora inicio y fin | |
| Commit/tag anterior y nuevo | |
| Respaldo preactualización (nombre y hash) | |
| Migraciones aplicadas | |
| Variables nuevas/cambiadas (sin secretos) | |
| Builds y resultado | |
| Pruebas ejecutadas y resultado | |
| Incidentes y solución | |
| Responsable técnico / autorizó | |

Conservar el respaldo preactualización localmente y en copia externa durante al menos el período de estabilización acordado (recomendado 14–30 días) antes de que la retención normal lo elimine.

---

## 5. Reversión (rollback)

### 5.1 Reversión solo de aplicación (sin cambios de esquema)

Aplicable si la base no cambió (no hubo migración nueva) y el problema es de código/dependencias:

1. Detener workers, proxy y apps (misma parada del paso 2).
2. Volver al commit anterior validado:
   ```powershell
   git checkout <commit-anterior>
   ```
3. Reinstalar dependencias del lockfile anterior:
   ```powershell
   pnpm install --frozen-lockfile
   ```
4. Generar Prisma si corresponde:
   ```powershell
   pnpm --filter @bbspos/db exec prisma generate --schema prisma/schema.prisma
   ```
5. Recompilar las cuatro apps y arrancar proxy/apps/workers.
6. Verificar login, puertos, Store y logs.

### 5.2 Reversión con cambios de esquema o datos

Prisma `migrate deploy` aplica migraciones hacia adelante; **no existe un rollback automático de esquema**. En SQLite muchas migraciones (`ADD COLUMN`, cambios de tablas) no son trivialmente reversibles. Por eso:

- Antes de la actualización se tomó respaldo manual verificado (paso 1).
- Si la actualización ya aplicó migración y falla la aplicación, la reversión segura es:
  1. detener workers, proxy y apps;
  2. preservar una copia de la base actual para diagnóstico (no borrarla);
  3. restaurar el respaldo preactualización (ver `PLAN_RESPALDO_Y_RECUPERACION.md`, usando parada total manual);
  4. hacer checkout del commit anterior, reinstalar dependencias, generar Prisma, recompilar y arrancar;
  5. verificar que la base restaurada y la app anterior coinciden.
- **Pérdida de datos asumida:** la restauración al respaldo previo pierde toda venta/hecho posterior al respaldo. Por eso la actualización se hace sin tráfico y con verificación inmediata; una vez que empiezan a entrar ventas nuevas, la reversión con restauración implica pérdida y requiere decisión expresa del negocio.
- Si se deben conservar datos generados después de la actualización, NO improvisar SQL ni copiar tablas. Congelar el servicio, conservar respaldos y hacer una migración inversa planificada y probada en copia por el desarrollador.
- Si una migración falla antes de que la app nueva entre en servicio, se puede optar por:
  a) restaurar el respaldo preactualización y volver al commit anterior (camino seguro), o
  b) corregir hacia adelante si el responsable y el desarrollador lo aprueban con una migración revisada. No hacerlo bajo presión sin plan.

### 5.3 Cuándo revertir

- Error 500 generalizado o apps que no arrancan tras la ventana.
- Pérdida o corrupción de datos detectada.
- Comandas/cobros/cierre con comportamiento incorrecto.
- Imposibilidad de login generalizada.
- Incumplimiento de un requisito crítico no detectado en pruebas.

La decisión de revertir la toma el responsable técnico con autorización del negocio dentro de la ventana. Si pasó demasiado tiempo y ya hay operación real, evaluar primero corregir hacia adelante con un hotfix controlado.

---

## 6. Casos especiales

### 6.1 Cambios de esquema

- Escribir migraciones SQL a mano y aplicar con `prisma migrate deploy` (convención del repo).
- Validar desde cero en base temporal y sobre copia de la base real antes de producción.
- No usar `migrate dev` (interactivo, falla en este entorno y puede resetear).
- Revisar que los históricos queden con defaults correctos (ejemplo: `OrderItemTopping.qty DEFAULT 1`).
- Después de migrar, verificar columnas y valores con consultas de solo lectura.

### 6.2 Cambios de dependencias o runtime

- Node/pnpm/Git se cambian en una ventana separada, con pruebas de build y arranque en copia.
- Evitar actualizar Node justo antes de abrir; si es necesario, reinstalar y probar todas las apps y workers.
- Si Prisma cambia de versión, regenerar cliente y probar migraciones y conexión.

### 6.3 Cambios de IP, host, TLS o proxy

- Actualizar `server.config.json`, `NEXTAUTH_URL` de las apps y certificados.
- Detener el proxy viejo antes de iniciar el nuevo; verificar que no quede el certificado anterior `192.168.1.10` ni claves versionadas.
- Instalar la CA nueva en cada tablet/celular y probar HTTPS real.
- Documentar la nueva IP/URL para el personal.

### 6.4 Cambios en impresión

- Probar en copia y luego físicamente en producción: página de prueba, comanda Cocina/Cafetería, corte parcial y gavetero solo en efectivo.
- Si el cambio afecta driver/cola Windows, coordinar con el responsable porque puede afectar la operación aunque la app esté bien.

### 6.5 Tareas programadas y workers

- Después de actualizar, verificar que `BBSPOS Backup DB` sigue apuntando a la ruta correcta y ejecutando; que workers arrancan (no los inicia `prod-start`) y que las tareas de inicio no duplican procesos.
- Si se actualizó `tools\start-workers.bat`, revisar que las rutas de logs y comandos sigan siendo válidas.

---

## 7. Checklist resumida de actualización

**Antes**
- [ ] Release aprobada y validada en copia temporal.
- [ ] Ventana autorizada y personal avisado.
- [ ] Respaldo manual verificado + copia externa.
- [ ] Commit actual anotado y árbol limpio.

**Durante**
- [ ] Cierre de caja y sin pedidos en curso.
- [ ] Workers, proxy y apps detenidos; puertos libres.
- [ ] Checkout del commit/tag aprobado.
- [ ] `pnpm install --frozen-lockfile`.
- [ ] Revisión de `.env`.
- [ ] `prisma generate` + `prisma migrate deploy` + `migrate status`.
- [ ] Builds de las cuatro apps.
- [ ] Arranque con `prod-start.ps1` y workers.

**Después**
- [ ] Puertos/HTTPS correctos; login Admin/Cajero/Mesero/Store.
- [ ] `verify-db.mjs` OK; `migrate status` OK.
- [ ] Logs sin errores; respaldo y tareas OK.
- [ ] Pruebas funcionales mínimas/impresión según corresponda.
- [ ] Registro de release completo y respaldo conservado.

---

## 8. Mejoras pendientes recomendadas

| Prioridad | Mejora | Motivo |
|---|---|---|
| P0 | Scripts oficiales `stop-workers.ps1` y `stop-proxy.ps1` (o `stop-all-prod.ps1`) | Hoy la parada completa es manual y propensa a error. |
| P0 | Corregir parada/restauración para incluir workers y proxy | Evita acceso concurrente durante restauración/actualización. |
| P1 | Procedimiento automatizado o documentado de copia externa cifrada | Sin copia fuera del equipo no hay protección ante falla total. |
| P1 | Pruebas de regresión automatizadas por release | Reduce riesgo de cambios en comandas/cobros/extras. |
| P1 | Logs persistentes fuera de `%TEMP%` | Facilita diagnóstico postactualización. |
| P2 | CI que valide typecheck, lint, build y migraciones desde cero | Detecta errores antes de la ventana de mantenimiento. |
| P2 | Registro formal de releases en un archivo del repo o carpeta administrada | Trazabilidad de qué se desplegó y cómo revertir. |

---

## 9. Veredicto

- **Actualización directa de la base productiva actual durante la auditoría:** NO autorizada. La base actual sigue intacta con la migración pendiente.
- **Instalación limpia de la release `2292b34` en PC nueva:** seguir `GUIA_INSTALACION_BBSPOS_WINDOWS11.md` y `CHECKLIST_PUESTA_EN_MARCHA.md`; no es una actualización en caliente de la PC actual.
- **Actualizaciones futuras:** solo con este plan, respaldo verificado, pruebas previas en copia, ventana autorizada y rollback definido.
