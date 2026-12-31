# Checklist de puesta en marcha - BBSPOS en Windows 11

Fecha de instalación: ____________________
PC nueva / nombre de equipo: ____________________
Responsable: ____________________
Commit instalado: ____________________
IP asignada: ____________________
Escenario de datos: **B - Base limpia migrada + catálogo transferido** (el escenario A de restaurar toda la producción queda solo para recuperación ante desastre)

Regla: no marcar una casilla sin evidencia. Si algo no se probó en la PC nueva, queda **PENDIENTE**. No abrir al público hasta completar las secciones 1 a 9 y la prueba real de restauración.

## 0. Antes de tocar la PC nueva

- [ ] Responsable y ventana de instalación definidos.
- [ ] IP fija o reserva DHCP decidida.
- [ ] Se confirmó el escenario B: base limpia + catálogo; no se copia la base operativa completa.
- [ ] Bundle de catálogo generado en la PC de origen, con hash `catalogSha256` registrado y copia de respaldo.
- [ ] Bundle transportado por medio confiable y verificado en destino.
- [ ] Se confirmó que no se usarán los certificados PEM antiguos del repo.
- [ ] Impresora real, modelo, papel (80/58 mm) y conexión confirmados.
- [ ] Credenciales de Telegram disponibles si se usarán, fuera del repo.
- [ ] Responsable de pruebas funcionales y aceptación presente.

## 1. Windows 11 y red

- [ ] Windows 11 64-bit instalado, activado y actualizado.
- [ ] Cuenta local dedicada `bbspos` creada; cuenta administradora separada para mantenimiento.
- [ ] Auto-login configurado y documentado (si se usa).
- [ ] BitLocker con TPM activado; clave de recuperación guardada fuera de la PC.
- [ ] Zona horaria La Paz (`SA Western Standard Time`, UTC-4) y hora correctas.
- [ ] Suspensión/hibernación en AC desactivadas.
- [ ] Red conectada a la LAN/Wi-Fi del personal, no a red de invitados.
- [ ] Perfil de red marcado como **Privada**.
- [ ] IP fija o reserva DHCP aplicada y comprobada con `Get-NetIPConfiguration`.
- [ ] Sin port forwarding/UPnP hacia Internet.
- [ ] UPS instalado o riesgo de corte aceptado por el responsable.
- [ ] Datos y respaldos fuera de OneDrive/carpetas sincronizadas.

## 2. Instalación de software y código

- [ ] Si se usó el instalador automático: `scripts\instalar-nueva-pc.bat ... -PlanOnly` revisado y luego ejecución real como Administrador en la PC nueva, con código de salida 0.
- [ ] Log del instalador conservado (`C:\bbspos-data\logs\install-new-pc-*.log`) y `C:\bbspos-data\state\install-state.json` revisado (`restoreDrillDone`, `servicesStarted`, `commit`, `catalogSha256`).
- [ ] Si se usó el procedimiento manual, se completaron y verificaron los pasos equivalentes de las secciones 3 a 10.
- [ ] Git instalado y verificado (`git --version`).
- [ ] Node.js 24 LTS 64-bit instalado para todos los usuarios (`node -v`).
- [ ] Corepack y pnpm disponibles (`corepack --version`, `pnpm -v`).
- [ ] Repo clonado en ruta sin espacios (por defecto `C:\bbspos`).
- [ ] Commit/tag aprobado aplicado y verificado (`git log -1 --oneline`).
- [ ] Sin cambios locales de la PC de desarrollo.
- [ ] `corepack pnpm install` ejecutado sin errores.
- [ ] `.env` creados para las apps y `packages\db\prisma` con `DATABASE_URL` apuntando a `C:/bbspos-data/bbspos.db`.
- [ ] `NEXTAUTH_SECRET` nuevo generado y compartido entre Admin/Cajero/Mesero.
- [ ] `server.config.json` con host/IP real de la PC nueva.
- [ ] `NEXTAUTH_URL` y URLs de apps usan host/IP y puertos HTTPS reales.
- [ ] No hay secretos ni PEM de la PC anterior.
- [ ] `corepack pnpm --filter @bbspos/db generate` ejecutado sin errores con servicios detenidos.
- [ ] `corepack pnpm -r typecheck` sin errores.
- [ ] `corepack pnpm -r build` con las cuatro apps compiladas.

## 3. Base de datos y migraciones (escenario B)

- [ ] `C:\bbspos-data` creado con permisos para `bbspos`.
- [ ] Base limpia con todas las migraciones aplicadas mediante `npx prisma migrate deploy` (no `migrate dev`).
- [ ] `npx prisma migrate status` sin migraciones pendientes.
- [ ] Bundle de catálogo verificado contra el hash de origen.
- [ ] Importación con `import-catalog.mjs --replace --confirm-replace=REEMPLAZAR` sobre base limpia; respaldo previo creado por el importador.
- [ ] `verify-catalog-transfer.mjs` devuelve código 0.
- [ ] Conteos del catálogo coinciden con el bundle (referencia: 20 categorías, 6 salsas, 2 tamaños, 2 tipos de boba, 18 sabores, 19 enlaces sabor-categoría, 2 toppings, 12 precios, 345 ítems, 58 opciones, 49 medios).
- [ ] Confirmado que NO existen usuarios, pedidos, ítems de pedido, cierres de caja, clientes, cuentas, lealtad, reservas/holds, logs ni `PrinterConfig`, `PaymentConfig`, `CustomerBenefitRule` importados.
- [ ] `pnpm db:seed` NO se ejecutó después de importar el catálogo.
- [ ] Prueba de ruta `../` en manifiesto de catálogo rechazada (repetir si no hay evidencia literal).

## 4. Red, HTTPS y firewall

- [ ] `setup-tls.ps1` ejecutado con host, DNS e IP reales; certificados en `<dataDir>\config\tls`.
- [ ] Certificados anteriores respaldados si se usó `-Force`.
- [ ] `node scripts\check-tls.mjs` devuelve OK para el host real.
- [ ] La clave privada está protegida con ACL para `bbspos`/administradores/SYSTEM y no está en Git.
- [ ] Firewall permite solo puertos HTTPS necesarios desde red privada.
- [ ] `rootCA.pem` instalado en cada tablet, celular y equipo cliente.
- [ ] Prueba HTTPS real desde cada tipo de dispositivo sin advertencias de certificado.
- [ ] Confirmado que el proxy no hace fallback a HTTP.
- [ ] Pruebas negativas de TLS repetidas si se necesita evidencia completa (CA faltante/incorrecta, clave no correspondiente, certificado malformado, JSON).

## 5. Impresora

- [ ] Driver instalado y probado con impresión de prueba desde Windows.
- [ ] Impresora configurada en BBSPOS y seleccionada en la app correspondiente.
- [ ] Comanda de pedido y ticket de cobro impresos correctamente.
- [ ] Caracteres, acentos y corte de papel verificados.
- [ ] Comportamiento ante impresora apagada/desconectada probado y documentado.
- [ ] Sin generar factura/documento fiscal (decisión del negocio).

## 6. Workers, watchdog y arranque automático

- [ ] `scripts\install-watchdog-task.ps1 -WhatIf` simula sin errores; luego registrado con `-Account bbspos`.
- [ ] Tarea `BBSPOS Watchdog` configurada S4U / “Run whether user is logged on or not”.
- [ ] Watchdog inicia apps, proxy y los tres workers.
- [ ] `node scripts\watchdog.mjs --status` muestra todos los componentes saludables.
- [ ] Worker `telegram-alert` probado (si se usa).
- [ ] Worker `daily-report` probado.
- [ ] Worker `menu-day-cleanup` probado.
- [ ] Locks/heartbeats visibles y sin duplicados.
- [ ] Prueba de caída controlada: watchdog reinicia el componente.
- [ ] Mantenimiento activado/desactivado probado.
- [ ] Reinicio completo de Windows sin sesión iniciada: watchdog y servicios vuelven solos.
- [ ] Bandeja/tray revisada y logs en ubicación durable (verificar `bbspos-tray.vbs`).

## 7. Respaldo

- [ ] `scripts\install-backup-task.ps1 -WhatIf` sin errores; luego registrado con cuenta `bbspos`, retención y `MinFreeMb` definidos.
- [ ] `externalDir` configurado en medio cifrado distinto de `dir` (si aplica).
- [ ] Tarea `BBSPOS Backup DB` configurada S4U / sin sesión.
- [ ] Respaldo manual ejecutado con `ok: true`, integridad `ok`, archivo nuevo.
- [ ] Respaldo automático ejecutado y verificado tras reinicio sin sesión.
- [ ] Copia externa verificada con integridad `ok` y hash.
- [ ] Retención probada en local y externo.
- [ ] Estado en `<dataDir>\state\backup-state.json` correcto; sin marcador de fallo.
- [ ] Alerta de fallo probada (forzando un fallo controlado en copia/prueba, no en producción).

## 8. Restauración y recuperación - prueba real obligatoria

- [ ] Entorno aislado o ventana de mantenimiento autorizada; servicios detenidos o puertos 3000-3003/8443-8446 libres.
- [ ] Respaldo elegido verificado con `verify-db.mjs`.
- [ ] `restore-db.ps1` ejecutado de punta a punta con éxito: base restaurada verificada, cuarentena creada, solicitud consumida.
- [ ] Rollback probado ante fallo controlado (por ejemplo, puerto ocupado o fallo simulado): base original preservada y restaurada.
- [ ] Arranque posterior con `prod-start.ps1` o `-Start` y health checks OK.
- [ ] Restauración desde Admin probada (solicitud + reinicio + `apply-pending-restore.ps1`).
- [ ] Logs `<dataDir>\logs\restore.log` y estado `<dataDir>\state\restore-state.json` revisados.
- [ ] Procedimiento de recuperación total en PC nueva revisado y probado si el negocio lo exige.
- [ ] Resultado registrado en el informe final. **No abrir si esta sección no está completa.**

## 9. Pruebas funcionales de aceptación

### 9.1 Accesos

- [ ] Store abre por HTTPS desde tablet/celular.
- [ ] Admin abre y permite login.
- [ ] Cajero abre y permite login.
- [ ] Mesero abre y permite login.
- [ ] Roles y permisos responden según lo esperado.

### 9.2 Pedido y catálogo

- [ ] Catálogo carga con categorías, sabores, tamaños, toppings y precios correctos.
- [ ] Imágenes del catálogo cargan en todas las apps.
- [ ] Pedido de prueba con múltiples extras se crea correctamente.
- [ ] Comanda de cocina/preparación se imprime correctamente.
- [ ] Pedido entregado antes del cobro y cobrado después funciona.
- [ ] Pedido pagado se registra con `paidAt`/`paidById` correctos.

### 9.3 Caja y cierre

- [ ] Cobro en efectivo/otros medios configurados funciona.
- [ ] Cierre de caja del cajero incluye ventas por `paidById`.
- [ ] Reportes diarios y totales coinciden con pedidos de prueba.
- [ ] Pedidos anulados no afectan caja.

### 9.4 Otras comprobaciones

- [ ] Reservas/apartados de almuerzo funcionan si están habilitados (sin datos previos).
- [ ] Cuenta corriente/fidelidad configurada desde cero si se usa; no hay datos importados.
- [ ] Impresión de ticket y comanda sin errores.
- [ ] Sin errores nuevos en logs de apps, proxy, workers y watchdog.
- [ ] Prueba de corte de energía/reinicio no programado documentada.

## 10. Cierre

- [ ] Checklist completo con evidencias adjuntas.
- [ ] `INFORME_FINAL_PREPARACION_PRODUCCION.md` actualizado con fecha, commit, hash del bundle, resultados y pendientes aceptados.
- [ ] Responsable del negocio acepta por escrito el RPO/RTO y las limitaciones.
- [ ] Se programó revisión periódica de respaldos y simulacro de restauración (trimestral/semestral).
- [ ] Se registró la entrega al personal y las instrucciones de operación.

## 11. Criterio de veredicto

- **APTO PARA ABRIR:** todas las secciones 0-9 completas, en particular restauración/rollback y tareas S4U probadas.
- **APTO CON CONDICIONES:** instalación y código validados, con condiciones obligatorias acotadas y fechadas antes de abrir; no usar esta categoría para omitir la prueba de restauración.
- **NO APTO:** falla una prueba crítica o falta restauración/rollback, TLS, respaldo o tareas sin sesión.
