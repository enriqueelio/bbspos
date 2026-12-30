# Checklist de puesta en marcha — BBSPOS en Windows 11

**Fecha de instalación:** ____________________  
**PC nueva / nombre de equipo:** ____________________  
**Responsable:** ____________________  
**Commit instalado:** `2292b34` (u otro aprobado: ____________________)  
**IP asignada:** ____________________  
**Escenario de datos:** [ ] A — Restaurar producción   [ ] B — Base nueva con seed

> Regla: **no marcar una casilla como cumplida sin evidencia**. Si algo no se probó en la PC nueva, queda **PENDIENTE** o **REQUIERE PRUEBA**. No declarar el sistema listo para producción hasta completar las secciones 1 a 9. Las pruebas que crean pedidos deben hacerse antes de la importación definitiva o sobre una copia de prueba, no sobre ventas reales.

---

## 0. Antes de tocar la PC nueva

- [ ] Responsable y ventana de corte definidos.
- [ ] IP fija o reserva DHCP decidida y anotada.
- [ ] Se decidió escenario de datos: **restaurar producción** o **base nueva**.
- [ ] Si se restaura producción: respaldo fresco de la PC anterior generado con `scripts\backup-db.bat`, fuera de horario de atención y autorizado por el responsable.
- [ ] Respaldo transferido a `C:\bbspos-import\` con hash SHA-256 verificado en origen y destino.
- [ ] Se confirmó que la PC anterior no se modificó ni migró durante la auditoría/instalación.
- [ ] Impresora real, modelo, papel (80/58 mm) y forma de conexión confirmados.
- [ ] Credenciales de Telegram disponibles si se usarán (token/chat), guardadas de forma segura.
- [ ] Responsable de pruebas funcionales y de aceptación presente.

---

## 1. Windows 11 y red

- [ ] Windows 11 64-bit instalado, activado y actualizado.
- [ ] Cuenta local dedicada `BBSPOS` creada; cuenta administradora separada para mantenimiento.
- [ ] Si se usará arranque automático: inicio de sesión de la cuenta dedicada decidido y documentado (y BitLocker/seguridad física evaluados si se activa auto-login).
- [ ] Zona horaria configurada en La Paz (`SA Western Standard Time` / UTC-4) y hora correcta.
- [ ] Hibernación/ suspensión en AC desactivadas (`powercfg /change standby-timeout-ac 0` y `hibernate-timeout-ac 0`).
- [ ] Red conectada al Wi-Fi/LAN del personal, no a red de invitados.
- [ ] Perfil de red marcado como **Privada**.
- [ ] IP fija o reserva DHCP aplicada y comprobada con `Get-NetIPConfiguration`.
- [ ] Conectividad al router sin exponer BBSPOS a Internet (sin port forwarding/UPnP para el servidor).
- [ ] UPS instalado o riesgo de corte eléctrico aceptado por el responsable (recomendado).
- [ ] No se guardan datos del sistema en OneDrive ni en carpetas sincronizadas.

---

## 2. Instalación de software y código

- [ ] Git instalado (`git --version`).
- [ ] Node.js 24 LTS 64-bit instalado para todos los usuarios (`node -v`).
- [ ] Corepack disponible (`corepack --version`).
- [ ] `corepack enable` y `corepack prepare pnpm@11.21.0 --activate` ejecutados.
- [ ] Repositorio clonado en `C:\bbspos\app` (o ruta acordada sin espacios).
- [ ] Commit aprobado aplicado con `git checkout 2292b34` (o tag indicado) y comprobado con `git log -1 --oneline`.
- [ ] No hay cambios locales ni archivos de la PC de desarrollo mezclados.
- [ ] `pnpm -v` devuelve `11.21.0` dentro del repo.
- [ ] `pnpm install --frozen-lockfile` terminó sin errores.
- [ ] Los cinco `.env` existen (Store, Admin, Cajero, Mesero y `packages\db\prisma\.env`).
- [ ] Ningún `.env` contiene secretos de ejemplo ni la contraseña/clave de la PC de desarrollo.
- [ ] `NEXTAUTH_SECRET` nuevo generado y el mismo en Admin/Cajero/Mesero.
- [ ] `DATABASE_URL` es `file:C:/bbspos-data/bbspos.db` en los cinco `.env`.
- [ ] `server.config.json` tiene el host/IP real de la PC nueva.
- [ ] `NEXTAUTH_URL` de Admin/Cajero/Mesero usa esa IP y puertos 8444/8445/8446.
- [ ] `prisma generate` ejecutado sin errores con servidores detenidos.

---

## 3. Base de datos y migraciones

### 3.1 Si se restaura producción (Escenario A)

- [ ] Respaldo importado pasado por `verify-db.mjs`: `ok: true`, `integrity: ok`.
- [ ] Conteos del respaldo anotados (usuarios, clientes, cuentas, pedidos, libro).
- [ ] Archivo copiado a `C:\bbspos-data\bbspos.db` sin arrastrar `-wal`, `-shm` ni `-journal`.
- [ ] Base destino verificada nuevamente con `verify-db.mjs` y conteos iguales a la fuente.
- [ ] Respaldo de seguridad del estado importado generado con `backup-db.bat` antes de migrar.
- [ ] `prisma migrate deploy` ejecutado (NO `pnpm db:migrate` / `migrate dev`).
- [ ] `prisma migrate status` informa esquema al día.
- [ ] Migración `20261230120000_add_order_item_topping_qty` figura aplicada.
- [ ] `PRAGMA table_info(OrderItemTopping)` muestra columna `qty` INTEGER NOT NULL DEFAULT 1.
- [ ] Todos los registros históricos de `OrderItemTopping` tienen `qty = 1`.
- [ ] **No se ejecutó seed** sobre la base restaurada.
- [ ] `verify-db.mjs` posterior a migración sigue dando `integrity: ok` y conteos coherentes.

### 3.2 Si se crea base nueva (Escenario B)

- [ ] `prisma migrate deploy` aplicó las 59 migraciones desde cero.
- [ ] `prisma migrate status` al día.
- [ ] Columna `qty` presente.
- [ ] Seed ejecutado **solo** en esta base nueva.
- [ ] Contraseñas por defecto de usuarios seed cambiadas inmediatamente o cuentas desactivadas.
- [ ] Catálogo/precios iniciales revisados antes de abrir.

### 3.3 Comunes

- [ ] `verify-db.mjs` da `integrity: ok`.
- [ ] No hay procesos BBSPOS usando la base durante migración/generación.

---

## 4. Compilación, red, HTTPS y firewall

- [ ] Builds de Store, Admin, Cajero y Mesero ejecutados con servidores detenidos.
- [ ] Existen los cuatro `apps\<app>\.next\BUILD_ID` (`True`).
- [ ] Certificados nuevos generados con mkcert para la IP/host real:
  - [ ] `<IP>+2.pem` y `<IP>+2-key.pem` existen en `scripts\https-proxy`.
  - [ ] No se reutilizó el certificado/clave de `192.168.1.10` ni la clave versionada en Git.
  - [ ] Los `.pem` nuevos no están agregados a Git.
- [ ] CA raíz nueva (`rootCA.pem`) instalada y confiada en todas las tablets/celulares que la usarán.
- [ ] La clave privada de la CA no se copió a tablets ni se compartió.
- [ ] Regla de firewall permite TCP 8443–8446 solo en red privada/subred local.
- [ ] Regla de firewall bloquea TCP 3000–3003 desde LAN.
- [ ] No hay reglas que expongan BBSPOS a Internet.
- [ ] `prod-start.ps1` inicia proxy + cuatro apps; no hay errores en consola.
- [ ] Puertos 3000–3003 y 8443–8446 escuchan.
- [ ] `bbspos-tray.ps1 -Status` muestra las cuatro apps activas.
- [ ] `http://127.0.0.1:3001/` y equivalentes responden sin error 5xx.
- [ ] `https://<IP>:8445` carga desde la PC nueva con certificado válido.
- [ ] Store/Admin/Cajero/Mesero cargan desde una tablet o celular real con candado válido.
- [ ] Si se reinicia el proxy o cambia la IP: certificados, `NEXTAUTH_URL`, `server.config.json` y CA siguen correctos.

---

## 5. Impresora

- [ ] Driver oficial de la impresora instalado en la cuenta que ejecuta BBSPOS.
- [ ] Si es POS-80: perfil `bbs` aplicado con `printer-bbs.bat` **(solo si corresponde al modelo/driver)**.
- [ ] Si es impresora compartida por red: cola UNC conectada desde Admin → Impresora y accesible.
- [ ] Impresora configurada en Admin → Impresora (driver Windows o virtual PNG).
- [ ] Prueba con virtual PNG genera imagen legible (si se usa como prueba).
- [ ] **Página de prueba física** impresa.
- [ ] Texto legible, sin columnas cortadas ni caracteres raros.
- [ ] Ancho de papel correcto (80 mm estándar; 58 mm solo si se probó).
- [ ] Corte parcial funciona correctamente.
- [ ] Comanda de **Cocina** impresa con los ítems correctos.
- [ ] Comanda de **Cafetería** impresa con los ítems correctos (pedido mixto).
- [ ] Si el pedido es de una sola estación, se imprime una sola comanda y corresponde.
- [ ] Gavetero se abre **solo** al cobrar en efectivo; no se abre en comandas ni en tarjeta/QR.
- [ ] Se confirmó con el negocio si se necesita recibo/factura al cliente (no implementado en lo auditado; si se requiere, queda pendiente).
- [ ] Impresora soporta los comandos RAW/ESC/POS usados para corte/gavetero; compatibilidad validada en la práctica (no asumida).

---

## 6. Workers, arranque automático y recuperación

- [ ] Variables de la cuenta para workers definidas: `DATABASE_URL`, `TIME_ZONE=America/La_Paz`, `DAILY_REPORT_HOUR=23:20` (y Telegram si se usa).
- [ ] `tools\start-workers.bat` ejecutado con variables cargadas.
- [ ] Procesos de los tres workers activos: `telegram-alert-worker.ts`, `daily-report-worker.ts`, `menu-day-cleanup-worker.ts`.
- [ ] Logs de workers en `%TEMP%\opencode\` se crean y no muestran errores fatales.
- [ ] No hay workers duplicados de ejecuciones anteriores.
- [ ] Si se usa Telegram: se recibió o verificó envío de reporte/alerta de prueba (sin exponer token).
- [ ] Tarea `BBSPOS Servidores` creada al iniciar sesión y ejecutada correctamente (o proceso equivalente documentado).
- [ ] Bandeja instalada opcionalmente; se sabe que **no inicia el proxy** ni los workers.
- [ ] `BBSPOS Workers` configurado al inicio de sesión y probado (si no se logró, queda PENDIENTE documentado).
- [ ] **Reinicio completo de Windows** realizado con la sesión/auto-login configurado.
- [ ] Después del reinicio: proxy y cuatro apps vuelven a estar disponibles en HTTPS.
- [ ] Después del reinicio: workers siguen activos o se documentó que requieren inicio manual.
- [ ] Se comprobó que las tablets vuelven a acceder después del reinicio.
- [ ] Se documentó la limitación de que **no existe watchdog**; reinicio manual disponible con `restart-prod.bat`.
- [ ] Atajos de escritorio creados para Iniciar, Reiniciar apps y Estado.
- [ ] Se verificó que `restart-prod.bat` no recarga el proxy si ya estaba activo; procedimiento de recarga de proxy documentado.

---

## 7. Pruebas funcionales de aceptación

> Ejecutar estas pruebas con datos de prueba (antes de la importación definitiva) o en una copia de prueba. Anotar pedido/evidencia. No dejar basura de prueba en la base definitiva si el responsable lo considera inaceptable.

### 7.1 Accesos

- [ ] Login de **Admin** con usuario real.
- [ ] Login de **Cajero** con usuario real.
- [ ] Login de **Mesero** con usuario real.
- [ ] Store abre desde un celular/tablet sin login.
- [ ] Cada rol accede solo a lo que corresponde; usuarios seed inseguros no quedan activos.

### 7.2 Pedido, extras múltiples y comandas

- [ ] Pedido creado desde Mesero con mesa/cliente.
- [ ] Productos que van a Cocina y a Cafetería incluidos en el mismo pedido.
- [ ] Extra Bubbas agregado en cantidad mayor a 1 (por ejemplo 2 o más) desde la interfaz.
- [ ] Se probó el caso auditado con **total correcto de 48 Bs** (seguir la combinación exacta documentada en `INFORME_CORRECCION_EXTRAS_BUBBAS.md`).
- [ ] Total mostrado en pantalla, comanda y cobro coinciden.
- [ ] Comanda de Cocina muestra los ítems de Cocina, cantidades y extras con cantidad correcta.
- [ ] Comanda de Cafetería muestra los ítems correspondientes, cantidades y extras con cantidad correcta.
- [ ] Se probó la reimpresión de comanda si el negocio la usa; refleja cantidades correctas.
- [ ] No se imprimió ningún ítem en la estación equivocada.

### 7.3 Entrega antes del cobro y cobro posterior

- [ ] Pedido creado y procesado sin cobrar todavía.
- [ ] El pedido puede marcarse como **entregado antes del cobro** según el flujo de Mesero/Cajero.
- [ ] El pedido entregado no cobrado permanece visible/pendiente de cobro en Cajero.
- [ ] El cobro posterior se realiza en Cajero correctamente (efectivo, tarjeta o QR según se pruebe).
- [ ] El pedido queda pagado y entregado; no hay doble cobro.
- [ ] Se verificó que el pedido figura cobrado por el cajero correcto (`paidById`) y atendido por el usuario que lo tomó (`Order.userId`), para el cierre individual.
- [ ] En cobro en efectivo se abrió el gavetero; en tarjeta/QR no se abrió.
- [ ] Se probó al menos un pedido pagado y entregado completo, y el estado final es correcto.

### 7.4 Cierre de caja

- [ ] Cierre de caja del cajero muestra solo/principalmente lo cobrado por ese cajero según `paidById`.
- [ ] Efectivo esperado vs. contado ingresado correctamente.
- [ ] Diferencia de cierre se muestra correctamente.
- [ ] Se puede confirmar el cierre de caja del usuario.
- [ ] Si el negocio usa reapertura, se probó y quedó registrada; si no, no se tocó.
- [ ] El cierre/reporte impreso (si se usa) sale legible.

### 7.5 Otras comprobaciones

- [ ] `verify-db.mjs` sobre la base de prueba sigue dando `integrity: ok` después de las pruebas.
- [ ] Reportes básicos de Admin cargan sin errores.
- [ ] No hay errores 500 repetidos en logs de apps durante las pruebas.

---

## 8. Respaldo y recuperación — prueba real

- [ ] Respaldo manual ejecutado con `scripts\backup-db.bat` sobre la PC nueva.
- [ ] Archivo nuevo en `C:\bbspos-data\backups\bbspos-YYYYMMDD-HHMMSS.db`.
- [ ] `backup.log` muestra `"ok": true`, integridad `ok` y conteo de pedidos.
- [ ] `verify-db.mjs` sobre el archivo de respaldo da `integrity: ok`.
- [ ] Tarea `BBSPOS Backup DB` ejecutada y con resultado `0`.
- [ ] Tarea configurada para ejecutar sin sesión (SYSTEM/cuenta de servicio) y verificada.
- [ ] Se verificó que parámetros personalizados de `install-backup-task.ps1` NO quedan persistidos (limitación conocida); si se usan valores distintos, se corrigió/creó la tarea correctamente.
- [ ] Copia externa cifrada creada (USB/disco/nube) y retirada del equipo.
- [ ] Se realizó **prueba de restauración** en copia separada o antes de la importación definitiva:
  - [ ] Se detuvieron apps/workers/proxy antes de restaurar (si fue sobre una base existente).
  - [ ] Se respaldó la base actual antes de restaurar.
  - [ ] El respaldo elegido se copió fuera de `backups` (por ejemplo `C:\bbspos-import`) y se usó desde ahí, para que la retención de 14 días no lo borre durante la restauración.
  - [ ] No quedó un `bbspos.db-journal` caliente en `C:\bbspos-data` antes de copiar la base restaurada (si existía, se preservó en cuarentena).
  - [ ] La base restaurada pasó `verify-db.mjs` con integridad `ok`.
  - [ ] Los conteos coinciden con el respaldo elegido.
  - [ ] El sistema arrancó y mostró datos después de restaurar.
- [ ] Se anotó el tiempo de recuperación aproximado y el responsable.
- [ ] Se documentó que **no hay watchdog** ni copia externa automática; el procedimiento manual está en `PLAN_RESPALDO_Y_RECUPERACION.md`.

---

## 9. Corte, importación definitiva y cierre

Si las pruebas se hicieron sobre una copia de prueba, ahora repetir la importación final con datos reales:

- [ ] Negocio cerrado o sin nuevas ventas en la PC anterior durante el corte.
- [ ] Respaldo fresco final de la PC anterior (posterior a cualquier prueba) generado con `backup-db.bat`.
- [ ] Respaldo final transferido, hash verificado y `verify-db.mjs` OK.
- [ ] Base definitiva nueva importada/copiada de forma verificada (sin archivos auxiliares).
- [ ] Respaldo de seguridad previo a migración hecho.
- [ ] `prisma migrate deploy` ejecutado sobre la base definitiva y `migrate status` al día.
- [ ] `OrderItemTopping.qty` presente y históricos en `qty = 1`.
- [ ] **No se ejecutó seed** sobre la base definitiva.
- [ ] No hay pedidos de prueba en la base definitiva (o quedaron autorizados/registrados).
- [ ] `prod-start.ps1` levanta proxy + cuatro apps sin errores.
- [ ] Workers activos y verificados.
- [ ] Prueba rápida final en la base definitiva: login Admin/Cajero/Mesero, abrir Store, HTTPS desde tablet, página de prueba de impresora.
- [ ] Se anotó el número de pedido/día visible para confirmar continuidad de numeración (`daySeq`).
- [ ] Se verificó que los respaldos locales de la PC nueva corresponden a la base definitiva.
- [ ] Se comunicó al personal la nueva IP/URL y que deben confiar en la nueva CA (si cambió).
- [ ] Se retiró/archivó la PC anterior sin borrar sus respaldos hasta que el responsable lo autorice.
- [ ] Se registraron pendientes aceptados (por ejemplo: watchdog automático, copia externa automática, recibo al cliente) con responsable y fecha.
- [ ] Firma de aceptación del responsable: ____________________  Fecha: ____________

---

## 10. Resumen de pendientes aceptados al cierre

| Pendiente | Responsable | Fecha objetivo | Aceptado por |
|---|---|---|---|
| Arranque automático completo de workers (si no quedó probado) | | | |
| Watchdog/reinicio automático de servicios | | | |
| Copia externa automática | | | |
| Recibo/factura al cliente (si aplica) | | | |
| Corrección de scripts de respaldo/parada (si no se aplicó) | | | |
| Otros: | | | |

---

## 11. Observaciones y evidencias

- Logs revisados: ____________________________________________________________
- Capturas/folios de prueba: _________________________________________________
- Números de pedido de prueba (si los hubo): __________________________________
- Resultado `verify-db.mjs` final: ____________________________________________
- Resultado `migrate status` final: __________________________________________
- Prueba de reinicio de Windows (hora/resultado): _____________________________
- Prueba de restauración (fecha/resultado): __________________________________

---

## 12. Criterio de veredicto

- **APROBADO:** ítem verificado con evidencia en la PC nueva.
- **PENDIENTE:** falta configuración, cambio o acción; no está listo.
- **NO VERIFICADO:** no hay evidencia; no asumir que funciona.
- **REQUIERE PRUEBA EN PC NUEVA:** diseñado/preparado, pero debe ejecutarse y comprobarse físicamente en el equipo definitivo.

**BBSPOS solo puede declararse listo para producción cuando todas las secciones críticas (2–9) estén marcadas con evidencia y no queden pendientes de la sección 10 que afecten operación, datos o respaldo.**
