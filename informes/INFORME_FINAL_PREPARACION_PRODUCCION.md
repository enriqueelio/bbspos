# Informe final de preparación para producción - BBSPOS

Fecha: 2026-12-31
Repositorio: `C:\Users\lelio\Documents\bbspos`
Alcance: auditoría, corrección, pruebas aisladas y documentación para instalar BBSPOS en una PC nueva con Windows 11, base limpia y catálogo transferido.

## 1. Veredicto

**APTO CON CONDICIONES para instalar en la PC nueva y ejecutar las pruebas de aceptación antes de abrir al público.**

No se declara **APTO PARA ABRIR** todavía porque quedan pruebas críticas que no se pueden completar en esta PC sin tocar el entorno de producción:

1. prueba funcional completa de `restore-db.ps1`, rollback y restauración desde Admin en un entorno aislado o en la PC nueva;
2. tareas programadas S4U reales ejecutándose sin sesión iniciada y tras reinicio de Windows;
3. auto-login, BitLocker/TPM, firewall, impresoras, tablets y CA instalada en cada dispositivo;
4. repetición de pruebas negativas de TLS y de ruta `../` del manifiesto si se exige evidencia literal completa.

La instalación de la PC nueva debe seguir `PLAN_INSTALACION_LIMPIA_CON_CATALOGO.md`, `PLAN_SEGURIDAD_TLS_WINDOWS11.md`, `PLAN_RESPALDO_Y_RECUPERACION.md` y `CHECKLIST_PUESTA_EN_MARCHA.md`. La operación diaria está en `GUIA_OPERACION_SERVICIOS_BBSPOS_WINDOWS11.md` y `GUIA_WATCHDOG_BBSPOS_WINDOWS11.md`.

## 2. Resumen de cambios realizados

### 2.1 Arranque, watchdog y servicios

- Se implementó `scripts/watchdog.mjs` como único supervisor de apps Next, proxy HTTPS, workers y base SQLite.
- Supervisa salud HTTP/HTTPS, lock/heartbeat de workers, proxy y `PRAGMA quick_check` de solo lectura; reinicia con backoff y límite de reinicios por ventana.
- Modos: daemon, ciclo único, estado, espera de disponibilidad, mantenimiento y parada total.
- Se añadieron tareas programadas S4U para watchdog y respaldo, con scripts `install-watchdog-task.ps1` e `install-backup-task.ps1` que soportan `-WhatIf`.
- Se corrigió un defecto real detectado en la prueba de simulación: `install-watchdog-task.ps1` fallaba con `-File` porque `$Root` se calculaba con `$PSScriptRoot` vacío en el bloque de parámetros. Ahora se resuelve dentro del cuerpo del script; `-WhatIf` sale con código 0.
- `prod-start.ps1` aplica restauración pendiente, arranca por watchdog, espera disponibilidad y verifica HTTP/HTTPS. `restart-prod.ps1` hace reinicio controlado.
- `stop-servers.ps1` sin `-App` activa mantenimiento y detiene workers, proxy y apps por watchdog; con `-App` solo actúa sobre esa app.

### 2.2 Workers

- Se añadió `packages/db/src/worker-runtime.ts` con lock por PID, heartbeat, archivo de parada, detección de lock obsoleto y salida limpia.
- Los tres workers (`telegram-alert`, `daily-report`, `menu-day-cleanup`) usan el runtime y se integran al watchdog.

### 2.3 Respaldo y restauración

- Respaldo consistente con `VACUUM INTO`, lock, verificación de integridad, validación de espacio, copia externa, retención en local y externo, estado JSON, log, alerta por `msg.exe` y evento 9001, y marcador de fallo que se limpia con el siguiente éxito.
- `backup-config.ps1` persiste la configuración en `<dataDir>\config\backup.json`.
- `install-backup-task.ps1` guarda la configuración antes de registrar la tarea y usa cuenta `bbspos` S4U o credencial explícita.
- Restauración con validación de respaldo, SHA-256, copia temporal verificada, cuarentena de base actual y sidecars, activación de mantenimiento, parada total vía watchdog, espera de puertos/archivos/locks, reemplazo atómico, verificación de la base restaurada y rollback ante fallo previo a la confirmación.
- `apply-pending-restore.ps1` valida nombre y ruta de la solicitud antes de restaurar.
- Restricción conocida: si un proceso ajeno ocupa los puertos 3000-3003/8443-8446, la restauración falla de forma segura sin reemplazar la base. Eso impidió probar el camino exitoso en esta PC porque el proxy de producción PID 27100 ocupa 8443-8446.

### 2.4 TLS y proxy

- Certificados y clave privada fuera de Git; `.gitignore` bloquea PEM/claves/TLS.
- Proxy con TLS obligatorio, sin fallback a HTTP y fallo previo a escuchar si el material es inválido.
- `setup-tls.ps1` genera certificados nuevos en `<dataDir>\config\tls`, con SAN para host/IP/nombres, validación posterior y ACL opcional de la clave.
- `check-tls.mjs` valida certificado, clave, CA, correspondencia, vigencia y SAN.
- La clave privada de los certificados que estaban en Git debe considerarse comprometida; no reutilizarlos.

### 2.5 Transferencia de catálogo

- Exportación de 10 tablas de catálogo y 49 medios (99,708,777 bytes) con manifiesto y hash; `catalogSha256=64d33041cd1939f34192e5214cce7f5db9a7a35cf32db27e7ce05cefd3cc5ba0` en la prueba de referencia.
- Importación con validación de hash, bloqueo si hay datos sin reemplazo explícito, confirmación `REEMPLAZAR`, respaldo previo de base y medios, y verificación posterior.
- Verificación endurecida para comparar exactamente `catalogSha256`; detecta alteraciones semánticas de `catalog.json` que conservan el tamaño.
- Datos operativos, usuarios, ventas, caja, clientes, lealtad, reservas, `PrinterConfig`, `PaymentConfig` y `CustomerBenefitRule` quedan excluidos del bundle por diseño.

### 2.6 Instalador automático para PC nueva

- Se creó `scripts/install-new-pc.ps1` y el lanzador `scripts/instalar-nueva-pc.bat` para ejecutar en la PC nueva como Administrador.
- Automatiza prerequisitos (winget para Git/Node.js LTS si faltan), cuenta local opcional con `-CreateAccount`, carpetas/ACL, `server.config.json` y `.env` con secreto nuevo, `bbspos.env`, dependencias, Prisma generate/migrate deploy, importación/verificación de catálogo, TLS, typecheck, build, ajustes de Windows, firewall, respaldo inicial, prueba automática de restauración, tareas S4U, arranque y verificación del watchdog.
- Guarda `C:\bbspos-data\state\install-state.json` y `C:\bbspos-data\logs\install-new-pc-<fecha>.log`. Soporta `-PlanOnly`, `-SkipRestoreDrill`, `-SkipStart`, `-AllowDirtyRepo` y parámetros de respaldo/TLS/Telegram.
- Límites explícitos: solo admite `DataDir` `C:\bbspos-data`; requiere puertos libres y repo sin cambios locales ajenos; no automatiza BitLocker/TPM, auto-login, perfil inicial de `bbspos`, CA en tablets/celulares, impresora, rollback controlado ni prueba de tareas S4U tras reinicio sin sesión.
- Se validó sintaxis PowerShell y ejecución de `-PlanOnly` con el bundle temporal; en esta PC el plan advirtió correctamente por puertos ocupados por el proxy PID 27100, cuenta `bbspos` inexistente y repo con cambios locales. No se ejecutó la instalación real en esta PC.

### 2.7 Documentación

Se actualizaron o crearon:

- `INFORME_FINAL_PREPARACION_PRODUCCION.md` (este documento)
- `INFORME_CORRECCIONES_PRE_DESPLIEGUE.md`
- `INFORME_TRANSFERENCIA_CATALOGO_MENU.md`
- `PLAN_SEGURIDAD_TLS_WINDOWS11.md`
- `PLAN_INSTALACION_LIMPIA_CON_CATALOGO.md`
- `PLAN_RESPALDO_Y_RECUPERACION.md` (actualizado)
- `GUIA_OPERACION_SERVICIOS_BBSPOS_WINDOWS11.md`
- `GUIA_WATCHDOG_BBSPOS_WINDOWS11.md`
- `CHECKLIST_PUESTA_EN_MARCHA.md` (actualizado)
- `GUIA_INSTALACION_BBSPOS_WINDOWS11.md`: se añadió aviso de vigencia y remisión a los documentos nuevos.
- `scripts/install-new-pc.ps1` y `scripts/instalar-nueva-pc.bat`: instalador unificado para la PC nueva.
- `scripts/https-proxy/INSTALL-CA.txt` y `scripts/https-proxy/lan-ip.txt`: actualizados para la ubicación nueva de `rootCA.pem` y el host de `server.config.json`.

## 3. Evidencia de pruebas

### 3.1 Compilación y calidad

- `corepack pnpm -r typecheck`: 8 proyectos, sin errores.
- `corepack pnpm -r lint`: 0 errores; warnings preexistentes en store/admin.
- `corepack pnpm -r build`: las cuatro apps Next compilaron; store generó PWA.
- Parseo de PowerShell y `node --check`: sin errores en los scripts modificados.
- Instalador: parseo PowerShell OK; `install-new-pc.ps1 -PlanOnly` y `instalar-nueva-pc.bat ... -PlanOnly` salieron con código 0 usando el bundle temporal; se verificó el rechazo explícito de `DataDir` distinto de `C:\bbspos-data`. La ejecución real queda pendiente en la PC nueva.

### 3.2 Respaldo

- Configuración con espacio insuficiente: exit 1, mensaje claro, marcador de fallo; después restaurado a valores normales.
- Lock activo: skipped sin error.
- Copia externa y retención: copias en ambos destinos, poda de archivos antiguos, integridad OK, limpieza de marcador de fallo.
- Tarea de respaldo `-WhatIf`: exit 0. En esta PC ya existía una tarea `BBSPOS Backup DB`; no fue modificada.

### 3.3 Watchdog y workers

- Dummy en puerto alterno: arranque, salud, mantenimiento, parada y reinicio OK.
- `--once` y daemon probados; el PID de un hijo no se conserva entre invocaciones separadas, pero el watchdog en daemon mantiene estado en memoria.
- Workers: once OK, once-fail con heartbeat de error, lock activo rechazado, lock obsoleto limpiado, loop con parada limpia y 7 ticks.
- `install-watchdog-task.ps1 -WhatIf`: primero falló por el bug de `$Root`; corregido y luego exit 0 sin registrar tarea.

### 3.4 TLS

- Generación temporal con SAN `192.168.1.30`, `bubba.local`, `localhost`, `127.0.0.1`; vence 2029-03-31; `check-tls` OK.
- Casos negativos confirmados: host incorrecto, vencido, aún no válido, directorio TLS faltante; proxy falla sin TLS.
- Algunas salidas de casos negativos adicionales quedaron truncadas; conviene repetirlas en la PC nueva si se requiere evidencia completa.

### 3.5 Catálogo

- Export completo y verificación posterior OK.
- Importación con reemplazo OK; conflicto de medio con respaldo previo de base y medios OK.
- Rechazos confirmados: medio alterado, `catalog.json` alterado semánticamente, byte extra, medio faltante, base con datos sin flags, confirmación incorrecta.
- Prueba de ruta `../` no quedó registrada de forma concluyente; la validación existe en el código y se recomienda repetirla.

### 3.6 Migraciones

- Se validó `prisma migrate deploy` en una base temporal limpia; aplicar las migraciones del repo antes de importar el catálogo.
- No se tocó la base de producción `C:\bbspos-data\bbspos.db`.
- La migración pendiente `20261230120000_add_order_item_topping_qty` sigue sin aplicarse en la base actual; no debe aplicarse a ciegas en la PC nueva porque el camino normal es base limpia + catálogo.

## 4. Condiciones obligatorias antes de abrir en la PC nueva

1. Completar `CHECKLIST_PUESTA_EN_MARCHA.md` con evidencias.
2. Instalar con base limpia migrada + catálogo transferido y verificar con `verify-catalog-transfer.mjs`.
3. Configurar TLS nuevo con `setup-tls.ps1` para el host/IP reales y validar con `check-tls.mjs`.
4. Instalar la CA en todas las tablets/celulares y probar HTTPS real.
5. Configurar watchdog y respaldo como tareas S4U, probar respaldo tras reinicio sin sesión y verificar estado.
6. **Ejecutar prueba real de restauración, rollback y restauración desde Admin antes de abrir.** No abrir con esta prueba pendiente.
7. Probar impresión real, flujos de pedido/cobro, cierre de caja y tablets.
8. Confirmar que no se importaron datos operativos ni configuración sensible.
9. Registrar fecha, commit, hash del bundle, resultados de pruebas y aceptación del responsable.
10. Aceptar por escrito RPO/RTO y limitaciones residuales (respaldo local/externo, sin replicación en tiempo real, corte de energía).

## 5. Limitaciones y riesgos residuales

- La restauración exitosa no está probada de punta a punta en esta PC por el proxy de producción activo; el código tiene rollback y validaciones, pero la prueba en hardware/entorno aislado es obligatoria.
- Las tareas S4U, auto-login, BitLocker/TPM, firewall, impresión y dispositivos reales solo pueden validarse en la PC nueva.
- El respaldo automático no garantiza RPO cero; el RPO aceptado es hasta 24 h salvo respaldos manuales.
- No hay replicación en tiempo real de SQLite.
- Los warnings de lint preexistentes no bloquean la compilación.
- Los PEM antiguos permanecen en el disco de desarrollo como archivos ignorados; no deben copiarse ni usarse en la PC nueva.
- El agente de bandeja (`bbspos-tray.vbs`) aún puede usar logs en `%LOCALAPPDATA%\bbspos`; revisar antes de la instalación definitiva.

## 6. Fuera de alcance / no realizado en esta PC

- No se detuvo ni reinició el proxy de producción PID 27100.
- No se modificó la base de producción ni se aplicaron migraciones sobre ella.
- No se registraron tareas programadas reales ni se cambiaron servicios/Windows en esta PC.
- No se probaron impresoras físicas, tablets, firewall real ni instalación de CA en dispositivos.
- No se generó documento fiscal/facturación (decisión del negocio).

## 7. Recomendación final

Instalar en la PC nueva siguiendo el plan limpio con catálogo, ejecutar el checklist completo y, especialmente, la prueba real de restauración/rollback. Si esa prueba y las tareas S4U/impresión/TLS pasan, actualizar este informe a **APTO PARA ABRIR** con las evidencias correspondientes. Hasta entonces, el estado es **APTO CON CONDICIONES** y no debe abrirse al público.
