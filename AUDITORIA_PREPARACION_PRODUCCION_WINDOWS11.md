# Auditoría y preparación de producción — BBSPOS en Windows 11

> **Documento histórico de la auditoría inicial (2026-12-30).** Las correcciones posteriores y las pruebas de aislamiento están en `INFORME_CORRECCIONES_PRE_DESPLIEGUE.md`; el estado y veredicto vigentes están en `INFORME_FINAL_PREPARACION_PRODUCCION.md`. Mantener este texto como línea base de hallazgos originales, no como estado operativo actual.

**Fecha de la auditoría:** 2026-12-30  
**Repositorio auditado:** `C:\Users\lelio\Documents\bbspos`  
**Commit de referencia:** `2292b34` — `fix(cajero): conservar cantidades de extras en pedidos y comandas` (`2026-12-30 15:53:50 -0400`)  
**Destino:** nueva PC con Windows 11, todavía no instalada ni probada.

> **VEREDICTO GLOBAL: NO DECLARAR LISTO PARA PRODUCCIÓN TODAVÍA.**  
> La corrección de extras y la migración nueva están aprobadas en pruebas de desarrollo y en copias. Sin embargo, el despliegue en la PC nueva está **PENDIENTE** y varias capacidades operativas críticas (arranque automático completo, workers, tarea de respaldo no interactiva, monitoreo y ensayo de recuperación) deben configurarse y probarse primero en la computadora nueva. La PC actual es solo el entorno de desarrollo y **no fue modificada** durante esta auditoría.

---

## 1. Alcance, restricciones y método

### 1.1 Alcance

Se inspeccionaron, en modo lectura:

- Arquitectura, dependencias, versiones y scripts del monorepo.
- Cuatro aplicaciones Next.js y paquetes compartidos.
- Esquema Prisma, historial de migraciones y estado real de la base SQLite de producción.
- Variables de entorno (sin transcribir secretos).
- Scripts de compilación, arranque, detención, bandeja, PWA, respaldo, restauración y proxy HTTPS.
- Configuración de red, certificados y firewall esperado.
- Implementación de impresión térmica y virtual.
- Flujo de pedidos, entrega, cobro y cierre de caja a nivel de código y pruebas existentes.
- Documentación operativa existente y su vigencia.

### 1.2 Restricciones respetadas

- No se detuvieron servidores actuales.
- No se modificó ni migró la base de producción.
- No se cambió la configuración de producción.
- No se eliminaron archivos.
- No se instaló nada en la PC nueva.
- No se ejecutaron pruebas que escribieran en bases de producción.
- No se asumió que la PC nueva tendrá las mismas rutas, programas o configuración que esta PC.

### 1.3 Evidencia y limitaciones

- Se revisó el repositorio y se consultó la base de producción **en solo lectura** con `node:sqlite`.
- Las pruebas de la corrección provienen del informe `INFORME_CORRECCION_EXTRAS_BUBBAS.md` y de los registros de la sesión de corrección: Cajero 56/56, Types 24/24, typecheck/lint/build, regresión de Mesero, base limpia con las 59 migraciones y copia real migrada.
- En esta auditoría no se repitieron pruebas de escritura ni impresiones físicas.
- La PC Windows 11 definitiva no existe todavía para el proyecto; todo lo que depende de hardware, red, tabletas, impresora y programas instalados queda como **REQUIERE PRUEBA EN PC NUEVA**.
- Hay cambios de especificaciones OpenSpec sin commitear en el repo actual; no forman parte de esta auditoría y no deben mezclarse con la instalación productiva sin una entrega/commit controlado.

---

## 2. Resumen ejecutivo

### 2.1 Lo aprobado

- Monorepo pnpm + Turborepo con cuatro apps Next.js App Router: `store`, `admin`, `cajero`, `mesero`.
- Paquetes compartidos: `@bbspos/db` (Prisma + SQLite + lógica de dominio), `@bbspos/types`, `@bbspos/ui`, `@bbspos/config`.
- Versiones resueltas en el lockfile: Next.js `15.5.23`, React/React DOM `19.2.8`, Prisma `6.19.3`, TypeScript `5.9.3`, `next-auth` `4.24.15`, `tsx` `4.23.12`, Turbo `2.10.9`.
- La migración `20261230120000_add_order_item_topping_qty` existe, está incluida en el historial y fue validada tanto en una base vacía (59/59) como sobre una copia de la base real.
- Los registros históricos de `OrderItemTopping` reciben `qty = 1` mediante `DEFAULT 1`; el caso auditado de Bubbas con múltiples extras y precio total de 48 Bs está cubierto por las pruebas de Cajero.
- La base productiva de la PC de desarrollo está intacta y **pendiente** de aplicar esa migración.
- La impresión está implementada con PowerShell/System.Drawing sobre una cola de Windows o con salida PNG virtual; las comandas se separan por estación Cocina/Cafetería.

### 2.2 Lo que impide declarar producción lista hoy

| # | Hallazgo | Impacto | Estado |
|---|---|---|---|
| 1 | La migración `20261230120000_add_order_item_topping_qty` no está aplicada en la base productiva actual (`C:\bbspos-data\bbspos.db`). | El código nuevo de extras espera la columna `qty`; no iniciar el código nuevo contra una base sin migrar. | PENDIENTE |
| 2 | `prod-start.ps1` levanta proxy y cuatro apps, pero **no inicia los workers**. | Reporte diario, alertas Telegram y limpieza de menú del día no arrancan con el arranque normal. | PENDIENTE |
| 3 | Existe `tools\start-workers.bat`, pero no hay instalador de tarea de inicio y no figura tarea `BBSPOS Workers` registrada en esta PC. | El arranque de workers depende de una acción manual o de una tarea que hay que crear y probar. | PENDIENTE / REQUIERE PRUEBA |
| 4 | La bandeja inicia con Windows pero no inicia servidores; además su “Reiniciar servidores” no reinicia el proxy HTTPS. | Tabletas pueden quedar sin acceso HTTPS tras usar solo la bandeja. | PENDIENTE |
| 5 | No existe watchdog ni reinicio automático de servicios caídos. | Ante un cuelgue hay que reiniciar manualmente. | PENDIENTE |
| 6 | La tarea `BBSPOS Backup DB` se registra como usuario actual con `LogonType: Interactive`. Si nadie inició sesión, no corre. | Pueden faltar respaldos diarios. | PENDIENTE |
| 7 | `install-backup-task.ps1` asigna `BBSPOS_BACKUP_DIR` y `BBSPOS_BACKUP_RETENTION_DAYS` **después** de registrar la tarea; no quedan persistidos en la tarea. | Con rutas/valores por defecto funciona; cualquier cambio de carpeta o retención NO se aplica como anuncia el script. | PENDIENTE |
| 8 | `stop-servers.ps1` y `restore-db.ps1` detienen las apps pero **no el proxy ni los workers**. | Restauraciones/actualizaciones con workers vivos pueden escribir durante el reemplazo de la base. | PENDIENTE |
| 9 | `restore-db.ps1` no sirve directamente en una PC nueva sin base existente: primero intenta respaldar la base actual y falla si no existe. | En la PC nueva hay que importar la copia manualmente con verificación, como se documenta en la guía. | PENDIENTE / PROCEDIMIENTO ESPECIAL |
| 10 | No hay copia externa (fuera del equipo) ni alerta automática de respaldo fallido. | Pérdida del disco o robo implica pérdida total; un fallo silencioso de respaldo no se notifica. | PENDIENTE |
| 11 | Hay una clave privada TLS versionada en Git: `scripts/https-proxy/192.168.1.10+2-key.pem`, pese a que `.gitignore` ignora `*.pem`. | Riesgo de seguridad; no reutilizar ni asumir la misma CA en la PC nueva. | PENDIENTE |
| 12 | Si falta el certificado con el nombre esperado, `proxy.mjs` cae silenciosamente al certificado viejo `192.168.1.10`. | Puede iniciar con certificado incorrecto y fallar en tablets sin advertir en logs. | PENDIENTE |
| 13 | La impresión física, corte y gavetero dependen de driver/cola/impresora concretos; solo hay referencias a POS-80 y LR2000. No hay lista universal de compatibilidad. | No asumir que cualquier térmica ni 58 mm funcionará sin prueba física. | REQUIERE PRUEBA EN PC NUEVA |
| 14 | No se encontró impresión de “recibo de venta al cliente”; lo implementado imprime comandas, cierres/reportes y página de prueba. | Si el negocio exige recibo/factura al cliente, es una brecha funcional. | PENDIENTE / NO IMPLEMENTADO |
| 15 | `pnpm db:migrate` del repo ejecuta `prisma migrate dev` (interactivo y de desarrollo). | Nunca usarlo en producción. Usar `prisma migrate deploy`. | PENDIENTE (regla operativa) |
| 16 | `seed.ts` es destructivo para catálogo existente y crea usuarios con contraseñas conocidas. | Nunca correrlo sobre base restaurada; solo base nueva y cambiar credenciales de inmediato. | PENDIENTE (regla operativa) |
| 17 | La documentación existente (`README.md`, `docs/backup-restore.md`, `INSTALL-CA.txt`) tiene datos desactualizados. | Seguirla literal puede llevar a errores (Postgres, pnpm >= 9, correos de login, retención no persistida, rutas viejas). | PENDIENTE |

---

## 3. Arquitectura y dependencias reales

### 3.1 Monorepo

```text
bbspos/
  apps/
    store/    @bbspos/store    Next.js, puerto HTTP 3000
    admin/    @bbspos/admin    Next.js, puerto HTTP 3001
    cajero/   @bbspos/cajero   Next.js, puerto HTTP 3002
    mesero/   @bbspos/mesero   Next.js, puerto HTTP 3003
  packages/
    db/       @bbspos/db       Prisma, SQLite, lógica de dominio
    types/    @bbspos/types    Tipos y helpers compartidos
    ui/       @bbspos/ui       Componentes compartidos
    config/   @bbspos/config   Configuración compartida
  scripts/                     Arranque, proxy TLS, respaldo, bandeja, impresión
  tools/                       start-workers.bat
  openspec/                    Especificaciones
```

- Gestor de paquetes: **pnpm 11.21.0** vía `packageManager` y Corepack.
- Motor requerido: **Node.js `>= 20.9.0`**.
- En esta PC de desarrollo: Node `v24.21.0`, Corepack `0.36.0`, Git `2.53.0.windows.1`; `pnpm` no está en el PATH por sí solo, pero Corepack lo resuelve.
- No se requiere Docker para el despliegue nativo Windows. Los artefactos Docker existen, pero la impresión física depende de PowerShell + cola de Windows; el camino recomendado es instalación nativa.

### 3.2 Aplicaciones y URLs

| App | Paquete | HTTP local | HTTPS publicado | Uso |
|---|---|---|---|---|
| Store | `@bbspos/store` | 3000 | `https://<host>:8443` | Clientes / autoservicio / acceso desde celulares |
| Admin | `@bbspos/admin` | 3001 | `https://<host>:8444` | Panel administrativo; Super Admin para restauración |
| Cajero | `@bbspos/cajero` | 3002 | `https://<host>:8445` | Caja / cobro / cierre |
| Mesero | `@bbspos/mesero` | 3003 | `https://<host>:8446` | Tablets de salón |

- El proxy HTTPS escucha en el host configurado y reenvía a `127.0.0.1:3000–3003`.
- El proxy reescribe `Host` y `X-Forwarded-*` para que NextAuth genere URLs correctas.
- `server.config.json` actual define `host = "192.168.1.30"` y los puertos anteriores.
- Los scripts `next start -p 300x` no fijan `-H`; por defecto Next escucha en todas las interfaces. Por eso el firewall debe bloquear el acceso LAN directo a 3000–3003 y permitir solo 8443–8446 por HTTPS.

### 3.3 Autenticación y roles

- `next-auth` `4.24.15` en Admin, Cajero y Mesero; Store es público.
- Variables necesarias en las tres apps privadas: `DATABASE_URL`, `NEXTAUTH_URL`, `NEXTAUTH_SECRET`.
- Roles manejados en la base: Super Admin, Admin, Cajero, Mesero (y cuentas activas/inactivas).
- El seed de desarrollo crea usuarios `superadmin`, `admin`, `cajero` y `mesero` con contraseñas conocidas (`admin123`, `cajero123`, `mesero123`). **No deben quedar activas en producción.**
- `setup-env.mjs` solo reescribe `NEXTAUTH_URL` en `admin`, `cajero` y `mesero`; no crea `.env` faltantes ni actualiza Store.

---

## 4. Base de datos y migraciones

### 4.1 Configuración

- Prisma `6.19.3`, proveedor `sqlite`, `url = env("DATABASE_URL")`.
- 29 modelos y 12 enums en `packages/db/prisma/schema.prisma`.
- La base productiva real está en `C:\bbspos-data\bbspos.db` (tamaño observado 610 304 bytes).
- El `.env` real de las apps y `packages/db/prisma/.env` apuntan a `file:C:/bbspos-data/bbspos.db`.
- Los `.env.example` apuntan a `file:./dev.db` y usan secretos de ejemplo: **no son configuración de producción**.

### 4.2 Historial real observado

Inspección de solo lectura de la base productiva:

| Dato | Valor observado |
|---|---|
| Directorios de migración | 59 |
| Filas en `_prisma_migrations` | 60 |
| Migraciones con aplicación exitosa | 58 |
| Migración de directorio sin aplicación exitosa | `20261230120000_add_order_item_topping_qty` |
| Intentos fallidos/rolled back de una misma migración | 2, en `20261009000000_make_categories_administrable` |
| Última migración aplicada en la base real | `20261228160000_cart_session_order_idempotency` |
| Columna `OrderItemTopping.qty` en la base real | **No existe todavía** |

Los dos intentos fallidos históricos de `20261009000000_make_categories_administrable` fueron por `NOT NULL constraint failed: Category.updatedAt` y `table "Category" already exists`; luego hubo un tercer intento exitoso. No impiden operar, pero explican la diferencia de 60 filas contra 59 directorios. Toda instalación nueva ejecuta cada migración una sola vez y no arrastra esos intentos.

### 4.3 Migración pendiente

`packages/db/prisma/migrations/20261230120000_add_order_item_topping_qty/migration.sql`:

```sql
ALTER TABLE "OrderItemTopping" ADD COLUMN "qty" INTEGER NOT NULL DEFAULT 1;
```

- SQLite en Windows la soporta.
- Los registros históricos quedan con `qty = 1` automáticamente al agregar la columna con `DEFAULT 1`.
- En la base real actual la tabla `OrderItemTopping` tiene `id`, `orderItemId`, `toppingId`, `toppingName`, `unitPrice`, sin `qty`.
- La validación registrada confirmó:
  - Base vacía: 59/59 migraciones aplicadas.
  - Copia de la base real: migración aplicada, `PRAGMA integrity_check = ok`, registros históricos con `qty = 1`.
  - Pruebas de Cajero: 56/56; Types: 24/24; typecheck, lint y builds correctos; regresión de Mesero aprobada.
- **Estado en la PC actual:** PENDIENTE. No fue aplicada en esta auditoría.

### 4.4 Reglas críticas de operación

1. En producción usar siempre **`prisma migrate deploy`**; nunca `prisma migrate dev`.
2. El script raíz `pnpm db:migrate` ejecuta `prisma migrate dev`: **prohibido en producción**.
3. Antes de cualquier migración, hacer respaldo manual verificado y conservar copia externa.
4. `seed.ts` elimina tamaños/tipos de boba/categorías de sabores/sabores no incluidos, reinicia precios y crea usuarios por defecto: **solo base nueva**, nunca sobre una copia de producción.
5. Las pruebas automáticas de verificación (`verify:*`) deben correr en base temporal o copia, nunca sobre la base real.

### 4.5 Orden y cantidad real de migraciones

Hay **59** directorios de migración. El orden de ejecución es el orden por nombre con marca de tiempo:

```text
20260814161439_init
20260814180000_bubble_drinks_price_matrix
20260814180100_flavor_categories
20260814180200_size_ounces
20260814190000_payment_config
20260821173035_order_customer_name
20260821181500_order_seq
20260824155140_reports_audit_fields
20260824173117_cashier_two_states
20260824192133_add_user_active
20260824201706_aceptado_three_states
20260826122907_add_order_indexes
20260826124904_add_split_payment
20260826191057_add_delivery_type
20260827223134_add_order_delay_notified
20260827224856_add_daily_report_log
20260828192649_add_username
20260831203000_add_order_canceled_by
20260831205000_add_order_discounted_by
20260904201519_add_user_shift
20260906002856_add_menu_item
20260906233019_add_carta_la_carta
20260907193925_add_product_images
20260908123949_add_customer_pension
20260908163033_add_order_item_menu_detail
20260909161250_add_order_notes
20260910120000_add_order_dayseq
20260910160000_fix_order_dayseq_backfill
20260910180000_add_order_accepted_at
20260910190000_add_order_type_delivery
20260911120000_add_product_timer
20260911130000_add_cash_close
20260911140000_cash_close_money_float
20260914100000_add_default_size_boba
20260915110000_add_alita_sauces_mixtas_flags
20260922100000_customer_loyalty
20260922110000_customer_nickname
20260922120000_drop_customer_nickname
20260924090000_printer_config
20260924100000_add_order_reservation
20260925120000_add_lunch_quota
20260925140000_add_lunch_hold
20260930170000_customer_phone_unique
20260930180000_customer_is_pension
20261005120000_normalize_customer_account
20261006000000_add_user_iconkey
20261008000000_add_category_config
20261009000000_make_categories_administrable
20261020120000_add_category_station
20261020140000_add_order_item_catalog_refs
20261020150000_add_cash_movements
20261104120000_add_menu_sort_order
20261119120000_add_order_paid_by
20261126130000_cash_close_reopen
20261218120000_add_menu_item_active_days
20261218130000_add_order_table_label
20261228150000_cash_movement_reversal
20261228160000_cart_session_order_idempotency
20261230120000_add_order_item_topping_qty
```

---

## 5. Estructura de producción propuesta

### 5.1 Rutas actuales verificadas

| Recurso | Ruta actual en desarrollo |
|---|---|
| Código | `C:\Users\lelio\Documents\bbspos` |
| Base de producción | `C:\bbspos-data\bbspos.db` |
| Respaldos | `C:\bbspos-data\backups` |
| Histórico existente | `C:\bbspos-data\historico` (no tocar) |
| Log de respaldo | `C:\bbspos-data\backups\backup.log` |
| Logs de apps | `%TEMP%\bbspos-<app>-prod.log` |
| Logs del proxy | `%TEMP%\bbspos-proxy-prod.log`, `%TEMP%\bbspos-proxy-prod.err.log` |
| Log de reinicio | `%TEMP%\bbspos-restart-prod.log` |
| Logs de workers | `%TEMP%\opencode\worker-*.log` y `.log.err` |
| Logs de bandeja | `%LOCALAPPDATA%\bbspos\tray.log`, `tray-error.log` |
| Salida virtual PNG | `tickets-output` por defecto (relativa a la raíz/aplicación) |
| Certificados | `scripts\https-proxy\<host>+2.pem` y `<host>+2-key.pem` |
| CA raíz mkcert | `%LOCALAPPDATA%\mkcert\rootCA.pem` |

### 5.2 Estructura recomendada para PC nueva

Se conserva `C:\bbspos-data` porque los scripts de respaldo/restauración usan esa ruta por defecto y la base actual ya vive allí. El código puede ubicarse en una ruta sin espacios:

```text
C:\bbspos\app\                 Código (git clone)
C:\bbspos-data\                Datos, separado del código
  bbspos.db                    Base SQLite productiva
  backups\                     Copias locales verificadas
  logs\                        Destino recomendado para logs (requiere adaptar scripts)
  config\                      Respaldos seguros de .env, certificados/CA, config
  restore-request.json         Solicitud temporal de restauración (solo si existe)
C:\bbspos-import\              Copias transferidas desde la PC anterior (temporal)
C:\bbspos-backups-externos\    USB/disco externo cifrado (rotación fuera del equipo)
```

- **No** poner la base ni los respaldos dentro de OneDrive, Dropbox, `Program Files` ni de la carpeta del código.
- La carpeta de datos debe estar fuera de `C:\bbspos\app` para que una actualización del código o un `git clean` no la afecte.
- Restringir permisos NTFS de `C:\bbspos-data` y de los `.env` a la cuenta que ejecuta BBSPOS y administradores.
- Los logs actuales de apps/proxy/workers están en `%TEMP%` y pueden borrarse con limpieza de disco. Moverlos a `C:\bbspos-data\logs` requiere cambiar scripts (PENDIENTE, no aplicado en esta auditoría).
- Los `.env` y las claves TLS no se versionan en Git (`.gitignore` tiene `.env` y `*.pem`), pero el archivo `scripts/https-proxy/192.168.1.10+2-key.pem` ya quedó versionado históricamente: no reutilizar esa clave.

### 5.3 Requisitos de hardware y software

No son requisitos extraídos de un documento del repo; son recomendaciones de despliegue a confirmar:

| Nivel | CPU | RAM | Disco | Notas |
|---|---|---|---|---|
| Mínimo | 4 hilos x64 | 8 GB | SSD 256 GB con ≥ 20 GB libres | Windows 11 64-bit actualizado |
| Recomendado | 6+ hilos x64 | 16 GB | SSD 512 GB con ≥ 30 % libre | Builds de cuatro apps, SQLite y sesión de usuario cómodos |
| Referencia observada en desarrollo | 6 procesadores lógicos | ~15,8 GB | SSD 238 GB + HDD 932 GB | Windows 11 Pro 10.0.26300; no es exigencia del repo |

Software necesario en la PC nueva:

- Windows 11 64-bit (Pro recomendado por administración, BitLocker y soporte; Home también puede funcionar).
- Git para Windows (para clonar y actualizar).
- Node.js LTS 64-bit; recomendación de esta auditoría: **Node 24 LTS 64-bit** (el mínimo del proyecto es 20.9.0 y la corrección se validó con 24.21.0). Instalar para todos los usuarios y con `node`/`corepack` en PATH.
- Corepack habilitado y pnpm `11.21.0` resuelto por `packageManager`; no instalar una versión distinta de pnpm salvo actualización planificada.
- Microsoft Edge u otro navegador moderno para las PWA y pruebas HTTPS.
- Driver de la impresora térmica real (solo si se usará impresión física).
- mkcert (incluido en `scripts\https-proxy\mkcert.exe`) para emitir certificados locales.
- PowerShell 5.1 de Windows (incluido) para impresión y scripts.
- UPS recomendado; no es obligatorio para instalar, pero sí para reducir riesgo de corte eléctrico.

No se requiere:
- PostgreSQL; la configuración real es SQLite.
- Docker para la PC de producción; el flujo Windows nativo es el adecuado para impresión física.
- Exposición a Internet.

---

## 6. Red local, HTTPS y seguridad

### 6.1 Estado actual

- `server.config.json`: host `192.168.1.30`; HTTP 3000–3003; HTTPS 8443–8446.
- Proxy `scripts/https-proxy/proxy.mjs`:
  - Escucha HTTPS en `host:httpsPort` y reenvía a `127.0.0.1:httpPort`.
  - Busca certificado `${HOST}+2.pem` y `${HOST}+2-key.pem`.
  - Si faltan, cae al certificado `192.168.1.10+2.pem` (esto puede ocultar un error de configuración).
- Certificado presente para `192.168.1.30+2.pem`: SAN `localhost`, `bubba.local`, `192.168.1.30`, `127.0.0.1`; vence `2029-03-30`; emitido por una CA mkcert de una PC anterior.
- En la instantánea de esta PC se observaron escuchas HTTPS en 8443–8446 (PID 27100) ligadas a `192.168.1.30`; no había escuchas HTTP en 3000–3003. La interfaz Wi-Fi actual mostraba `10.47.110.66/24` por DHCP. Esto confirma que la IP configurada y la interfaz local pueden no coincidir; **no asumir** que la PC de desarrollo reproduce la red de producción.
- La clave privada `192.168.1.10+2-key.pem` está versionada en Git. Es un riesgo; no copiarla ni versionarla en la PC nueva.

### 6.2 Recomendaciones para la PC nueva

1. Asignar IP fija por reserva DHCP en el router usando la MAC de la PC nueva; alternativa: IP estática en Windows con gateway/DNS correctos. Documentar IP elegida.
2. Editar `server.config.json` o ejecutar `node scripts\setup-env.mjs --host <IP>` y luego regenerar `NEXTAUTH_URL` de las tres apps.
3. Generar certificados nuevos con mkcert para la IP nueva (incluyendo `localhost`, `127.0.0.1` y, si se usará nombre fijo, `bubba.local`). No reutilizar la clave versionada.
4. Instalar la nueva CA raíz de mkcert en las tablets/celulares que usarán el sistema. La CA se instala como certificado de confianza; **nunca copiar la clave privada de la CA a las tablets**.
5. Activar red privada y reglas de firewall:
   - Permitir TCP 8443–8446 solo en red privada y subred local.
   - Bloquear TCP 3000–3003 desde LAN.
   - No abrir puertos en el router ni habilitar reenvío de puertos/UPnP hacia Internet.
   - Mantener el servidor en la red del personal, no en la Wi-Fi de invitados.
6. Probar desde una tablet/celular real que el candado HTTPS sea válido y que Store/Admin/Cajero/Mesero carguen según corresponda.

### 6.3 Si cambia la IP o el nombre del servidor

Con IP fija/reserva DHCP bien hecha, no debería cambiar. Si cambia:

1. Actualizar `server.config.json` con la nueva IP.
2. Ejecutar `node scripts\setup-env.mjs --host <nueva-IP>`.
3. Generar certificados nuevos si el SAN no cubre la nueva IP (o usar un nombre DNS `bubba.local` con certificado que lo incluya y registro DNS en el router).
4. Detener el proxy manualmente (no lo detiene `stop-servers.ps1`), reiniciar apps y proxy con `scripts\prod-start.ps1`.
5. Actualizar URLs en tablets/celulares si se usaba IP; con hostname DNS solo se cambia el registro DNS.
6. Volver a instalar la CA nueva solo si se regeneró la CA; si solo se regeneró el certificado con la misma CA, las tablets conservan confianza.
7. Cerrar sesión/iniciar sesión de nuevo si cambió el dominio (la cookie de sesión queda ligada al origen).

---

## 7. Impresoras

### 7.1 Implementación real

- Configuración activa por defecto en base de datos (`PrinterConfig`), con respaldo legado en `apps/store/printing.json`.
- Dos destinos:
  - `windows`: envía texto a una impresora instalada en Windows mediante PowerShell + `System.Drawing.Printing.PrintDocument`.
  - `virtual-png`: genera una imagen PNG por ticket, sin impresora física; sirve para probar/auditar.
- Ancho de papel configurable 58/80 mm. En impresora Windows se busca un tamaño de papel real del driver entre 220 y 340 centésimas de pulgada; si no existe, usa el predeterminado o un tamaño custom. El comentario del código menciona el driver **LR2000** (“Print width 72mm”).
- Texto en ASCII seguro, fuente Consolas negrita, autoajuste para que la línea más larga quepa.
- Después de imprimir texto, el corte se envía como un segundo trabajo RAW al mismo nombre de cola, con `ESC d 00` + `GS V B 00` (corte parcial). Con cobro en efectivo, el gavetero recibe además `ESC p 00 19 FA` (pulso pin 2). Si el driver/impresora no entiende RAW ESC/POS, el corte o gavetero pueden fallar aunque el texto se imprima.
- Para el driver **POS-80** existe `scripts\printer-pos80.ps1` con perfiles `bbs` y `original`; `printer-bbs.bat` aplica `bbs` (el driver no corta ni abre gavetero; BBSPOS los controla). Requiere administrador y solo corresponde si la impresora/driver es realmente POS-80.
- Para impresora en otra PC se puede conectar por UNC (por ejemplo `\\CAJA\POS-80`) desde Admin → Impresora; eso instala la cola compartida en el servidor.

### 7.2 Lo que se imprime y lo que no

| Documento | Implementado | Observación |
|---|---|---|
| Comanda de Cocina | Sí | Solo ítems de categorías con estación Cocina; las bebidas armadas van a Cafetería. |
| Comanda de Cafetería | Sí | Se imprime aparte si el pedido tiene ítems de ambas estaciones; si solo hay una estación, sale una comanda. |
| Página de prueba | Sí | Desde Admin → Impresora. |
| Cierre de caja / reportes | Sí | Formatos de texto para cierre y reporte diario. |
| Recibo/factura al cliente | **No encontrado** | No hay función de “recibo de venta” al cliente en el código auditado. Confirmar si es requisito del negocio. |
| Gavetero | Sí, en cobro en efectivo | Comando RAW ESC/POS; no se envía en comandas ni en otros medios de pago. |

### 7.3 Compatibilidad y pruebas

- No existe compatibilidad universal declarada. Las únicas referencias concretas del repo son el driver **POS-80** y el comentario de **LR2000**; no se encontró una matriz de modelos probados.
- La impresión física, legibilidad, corte parcial y apertura de gavetero **deben probarse en la PC nueva con la impresora real**.
- Probar primero `virtual-png` para validar el formato y luego `windows` para la impresora física.
- Probar 80 mm y, solo si el negocio lo requiere, 58 mm; la opción existe, pero 58 mm no está verificada físicamente en el repo.
- Si la PC ejecuta BBSPOS con una cuenta dedicada, la impresora debe estar instalada para esa cuenta (o para todos los usuarios) y la cola debe estar disponible en su sesión.
- Para impresoras de red, verificar que la cola compartida sea accesible por SMB desde la cuenta de BBSPOS; no asumir que el puerto raw 9100 está soportado (no hay implementación directa TCP 9100 en el código auditado).

---

## 8. Inicio, parada, recuperación y workers

### 8.1 Capacidades actuales

| Capacidad | Implementación actual | Qué falta / riesgo |
|---|---|---|
| Compilar las 4 apps | `scripts\build-all-prod.bat` o `corepack pnpm --filter @bbspos/<app> build` | Debe hacerse con servidores detenidos para evitar conflictos en `.next`. |
| Iniciar apps + proxy | `scripts\prod-start.ps1` / `prod-start.bat` | No inicia workers. El proxy solo se inicia si el puerto HTTPS de Store no escucha. |
| Iniciar solo apps | Bandeja (`bbspos-tray.ps1 -Start`) o `start-server.mjs` | No inicia proxy HTTPS; tablets quedan sin acceso HTTPS si no estaba activo. |
| Detener apps | `scripts\stop-servers.ps1` | No detiene proxy ni workers. |
| Reiniciar apps y proxy | `scripts\restart-prod.bat` / `restart-prod.ps1` | Detiene solo apps; si el proxy viejo sigue vivo, `prod-start` lo reutiliza y no recarga cambios de proxy/TLS. |
| Inicio con Windows de bandeja | `scripts\instalar-tray.bat` / `pnpm tray:install` | La bandeja arranca con Windows, pero no inicia servidores. |
| Inicio con Windows de PWA Cajero/Admin | `pwa-autostart.ps1` | Solo cubre cajero/admin; no proxy, Store, Mesero ni workers. |
| Workers | `tools\start-workers.bat` | No está integrado en `prod-start`; no hay tarea programada registrada; no hay script de detención; requiere variables de entorno en el proceso. |
| Watchdog / reinicio automático | No encontrado | Si una app o worker se cuelga, no se reinicia sola. |
| Logs | Archivos en `%TEMP%` y `%LOCALAPPDATA%\bbspos` (worker logs también en `%TEMP%\opencode`) | `%TEMP%` no es almacenamiento durable; puede limpiarse. |

### 8.2 Workers reales

| Worker | Script | Frecuencia | Variables relevantes | Estado de arranque |
|---|---|---|---|---|
| Reporte diario Telegram | `packages/db/scripts/daily-report-worker.ts` | Revisa cada 60 s; envía a partir de `DAILY_REPORT_HOUR` (por defecto 23:20) | `DATABASE_URL`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `DAILY_REPORT_HOUR`, `TIME_ZONE` | Manual con `tools\start-workers.bat`; no en prod-start; sin tarea registrada. |
| Alertas de pedidos retrasados | `packages/db/scripts/telegram-alert-worker.ts` | Cada 15 s | `DATABASE_URL`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Igual. |
| Limpieza de Menú del Día | `packages/db/scripts/menu-day-cleanup-worker.ts` | Cada 60 s; al cambiar la jornada | `DATABASE_URL`, `TIME_ZONE` | Igual. |

Los scripts de workers **no cargan `.env` por sí mismos** (no se encontró `dotenv` ni `--env-file`). Deben recibir las variables en el entorno del proceso o en variables de usuario/sistema. `tools\start-workers.bat` solo establece `DATABASE_URL` si ya viene en el entorno; no lo lee del archivo.

`tools\start-workers.bat` lanza los tres procesos con `start /b`, guarda logs en `%TEMP%\opencode\worker-*.log` y `.log.err` y su comentario menciona una tarea `BBSPOS Workers`, pero no se encontró instalador de esa tarea. La tarea programada existente en esta PC es solo `BBSPOS Backup DB`.

### 8.3 Arranque recomendado para la PC nueva

1. Instalar y configurar todo lo anterior.
2. Ejecutar el primer arranque manual con `scripts\prod-start.ps1` y verificar apps + proxy.
3. Iniciar workers en una consola con variables cargadas (`tools\start-workers.bat`) y verificar procesos/logs.
4. Crear tareas programadas al inicio de sesión de la cuenta dedicada:
   - `BBSPOS Servidores`: PowerShell con `scripts\prod-start.ps1` al iniciar sesión.
   - `BBSPOS Workers`: lanzar `tools\start-workers.bat` con las variables de la cuenta; **probar después de reiniciar Windows**.
5. Opcional: instalar la bandeja (`scripts\instalar-tray.bat`) para ver estado y reiniciar apps localmente, sabiendo que no controla proxy ni workers.
6. Probar un reinicio completo de Windows y confirmar que el sistema vuelve solo. Actualmente **no existe watchdog**; el reinicio automático tras cuelgue queda PENDIENTE.
7. Para recuperación simple: usar accesos directos/scripts `prod-start.bat`, `restart-prod.bat` y la bandeja; para tablets, usar siempre `prod-start` o `restart-prod` porque la bandeja no inicia proxy.

El script `prod-start.ps1` verifica puertos HTTP, proxy y respuestas HTTP, pero no verifica workers. Después de arrancar, ejecutar también:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\bbspos-tray.ps1 -Status
Get-CimInstance Win32_Process |
  Where-Object { $_.CommandLine -match 'telegram-alert-worker|daily-report-worker|menu-day-cleanup-worker' } |
  Select-Object ProcessId, Name, CommandLine
```

### 8.4 Corte de luz y recuperación

- SQLite usa diario por defecto (la aplicación no configura WAL explícitamente en el código auditado). Las transacciones son atómicas, pero un corte eléctrico puede dejar un diario caliente o, en casos extremos, corrupción.
- Tras reiniciar: dejar que SQLite recupere al abrir; verificar `PRAGMA integrity_check`; revisar logs; no borrar archivos `-journal`, `-wal` o `-shm` salvo el procedimiento de restauración con todo detenido.
- Si la integridad no es `ok`, detener apps/workers/proxy, preservar la base fallida y restaurar la última copia verificada.
- Recomendaciones: UPS, apagado correcto, respaldo externo y prueba periódica de restauración.

---

## 9. Respaldo y restauración (estado auditado)

### 9.1 Lo que existe

- `packages/db/scripts/backup-db.mjs` + `scripts/backup-db.bat`.
- Copia consistente con `VACUUM INTO` a `C:\bbspos-data\backups\bbspos-YYYYMMDD-HHMMSS.db`.
- Verifica con `PRAGMA integrity_check` y cuenta filas de `Order`; si falla, termina con código 1.
- Retención por defecto: 14 días, borra solo nombres `bbspos-*.db`.
- Log: `C:\bbspos-data\backups\backup.log`.
- Tarea actual `BBSPOS Backup DB`: diaria 02:00, usuario actual, `LogonType: Interactive`, `RunLevel: Limited`, `StartWhenAvailable`, `MultipleInstances: IgnoreNew`, límite 30 min.
- En la inspección había 17 backups locales; también hay carpeta `historico` que no se tocó.
- `scripts\restore-db.ps1`: verifica el backup, detiene **apps** (no proxy/workers), respalda la base actual, elimina `-wal`/`-shm`, copia, verifica y puede reiniciar con `-Start`.
- Admin → Base de datos: lista copias, crea copia inmediata, permite restaurar (Super Admin) y programa restauración; la restauración programada se aplica en el siguiente arranque con `apply-pending-restore.ps1`.
- `apply-pending-restore.ps1` valida nombre y ruta del backup antes de restaurar.

### 9.2 Problemas a corregir antes de confiar en el respaldo

1. La tarea corre solo con sesión iniciada (`Interactive`). Si la PC está apagada a las 02:00 y se enciende después sin iniciar sesión, no corre. `StartWhenAvailable` solo aplica cuando la tarea puede ejecutarse.
2. `install-backup-task.ps1` no persiste `BackupDir` ni `RetentionDays` en la tarea; solo los deja en la sesión actual. Con los valores por defecto coincide por casualidad, pero no confiar en parámetros personalizados.
3. No hay alerta si el respaldo falla; solo queda en `backup.log` y en el resultado de la tarea.
4. No hay copia fuera del equipo ni cifrado de copias.
5. La restauración no detiene workers ni el proxy: hay riesgo de escritura concurrente si se restaura con el sistema en marcha.
6. En una PC nueva sin `C:\bbspos-data\bbspos.db`, `restore-db.ps1` falla antes de restaurar porque intenta respaldar la base actual inexistente. Requiere importación manual verificada.
7. Los logs de respaldo están en la misma carpeta que los backups; un borrado de esa carpeta elimina también rastro y copias.
8. `restore-db.ps1` ejecuta `backup-db.bat` como respaldo de seguridad intermedio; ese paso aplica la retención de 14 días sobre `C:\bbspos-data\backups`. Si el respaldo elegido está en esa carpeta y tiene más de 14 días, puede ser borrado antes de copiarlo. Mitigación: usar una copia fuera de `backups` (por ejemplo `C:\bbspos-import`) como origen de la restauración.
9. `restore-db.ps1` elimina `-wal` y `-shm`, pero no verifica/retira `bbspos.db-journal`. Si quedó un journal caliente tras detener los procesos, puede interferir con la base restaurada; preservarlo en cuarentena y retirarlo con todo detenido. Si la base actual está corrupta y el respaldo de seguridad falla, el script cancela la restauración y no ofrece un camino automático de cuarentena.

### 9.3 Qué hacer

- Mantener `C:\bbspos-data\backups` como destino local y revisar el procedimiento en `PLAN_RESPALDO_Y_RECUPERACION.md`.
- Antes de la puesta en marcha, corregir la tarea para que ejecute aunque no haya sesión (SYSTEM o cuenta de servicio) y persistir parámetros; probar ejecución y revisar último resultado.
- Agregar copia externa cifrada y prueba de restauración documentada.
- No usar la restauración de Admin/`restore-db.ps1` con workers activos en el esquema actual.

---

## 10. Clasificación de requisitos

| Requisito | Clasificación | Evidencia / motivo |
|---|---|---|
| Corrección de extras Bubbas con cantidades múltiples | APROBADO | Commit `2292b34`; Cajero 56/56; Types 24/24; typecheck/lint/build; regresión Mesero; caso 48 Bs. |
| Migración `20261230120000_add_order_item_topping_qty` incluida | APROBADO | Directorio presente; SQL correcto; default 1. |
| Migración desde cero | APROBADO | Validada en base vacía con 59/59 migraciones. |
| Migración sobre copia de base real con históricos en `qty=1` | APROBADO | Validación registrada: `integrity_check ok`, `qty=1` en históricos. |
| Migración aplicada a la base productiva actual | PENDIENTE | Verificado en solo lectura: no aplicada; prohibido tocarla en esta auditoría. |
| Node.js / pnpm / Prisma / Next / TypeScript versiones | APROBADO (documentado) | `package.json`, lockfile y entorno de desarrollo; PC nueva debe instalar y verificar. |
| Instalación limpia en Windows 11 | PENDIENTE / REQUIERE PRUEBA EN PC NUEVA | No hay PC nueva todavía; guía lista, sin ejecutar. |
| Estructura de carpetas separada de datos | PENDIENTE | Propuesta definida; depende de la instalación. |
| Configuración de `.env` sin secretos de ejemplo | PENDIENTE | Hay que generar secretos y configurar DB/URLs en PC nueva. |
| Base SQLite creada/restaurada y migrada en PC nueva | REQUIERE PRUEBA EN PC NUEVA | Procedimiento listo; debe ejecutarse y verificarse. |
| Compilación de las cuatro apps en PC nueva | REQUIERE PRUEBA EN PC NUEVA | Builds previos OK; faltan en la PC nueva. |
| Inicio de apps + proxy HTTPS | APROBADO (script) / REQUIERE PRUEBA EN PC NUEVA | `prod-start.ps1`; probar con IP/cert nuevo. |
| Arranque automático al encender Windows | PENDIENTE | No existe tarea de servidores; bandeja no inicia servidores; solo hay guía de configuración. |
| Workers de Telegram/reporte/limpieza | PENDIENTE | `tools\start-workers.bat` existe pero no está integrado ni registrado; variables no cargadas solas. |
| Reinicio automático/watchdog | PENDIENTE | No encontrado; solo reinicio manual. |
| Recuperación después de corte eléctrico | PENDIENTE / REQUIERE PRUEBA | Procedimiento documentado; sin UPS ni prueba de corte; integridad debe verificarse. |
| Respaldo automático diario local | APROBADO con salvedades | Script y tarea existen; la tarea es interactiva y no persiste parámetros personalizados. |
| Respaldo fuera del equipo | PENDIENTE | No existe; depende de configurar USB/nube cifrado. |
| Restauración sobre base existente | APROBADO con salvedades / REQUIERE PRUEBA | Script valida y respalda, pero no detiene workers/proxy, no limpia `-journal` y la retención intermedia puede borrar respaldos antiguos elegidos dentro de `backups`; usar copia fuera de `backups` y mantenimiento controlado. |
| Restauración en PC nueva sin base | PENDIENTE | `restore-db.ps1` falla si no hay base actual; usar copia manual verificada documentada. |
| IP fija/reserva DHCP y firewall | PENDIENTE / REQUIERE PRUEBA | Config actual en dev es 192.168.1.30; red nueva por definir. |
| HTTPS con certificados y confianza en tablets | PENDIENTE / REQUIERE PRUEBA | Certificados actuales de otra CA; generar nuevos, instalar CA y probar. |
| Impresión virtual PNG | APROBADO (código) / REQUIERE PRUEBA | Implementada; probar en PC nueva. |
| Impresión física, legibilidad, corte y gavetero | REQUIERE PRUEBA EN PC NUEVA | Solo referencias POS-80/LR2000; sin prueba física en esta auditoría. |
| Impresión de recibos al cliente | PENDIENTE / NO IMPLEMENTADO | No se encontró función de recibo de venta. |
| Acceso desde celulares/tablets | REQUIERE PRUEBA EN PC NUEVA | Requiere red, firewall, TLS y confianza de CA. |
| Entrega antes del cobro y cobro posterior | APROBADO en código; REQUIERE PRUEBA funcional | `deliverOrder` no exige `paidAt`; probar flujo completo. |
| Cierre de caja | REQUIERE PRUEBA EN PC NUEVA | Funcionalidad existente; probar en la PC nueva. |
| Actualizaciones futuras con respaldo y reversión | PENDIENTE (procedimiento documentado) | Plan listo; requiere implementar/ensayar en PC nueva. |
| Seguridad de secretos y clave TLS | PENDIENTE | Clave privada histórica en Git; `.env` inseguro si se comparte; rotar/generar nuevos. |

---

## 11. Dependencias entre componentes

```text
Windows 11
  ├─ Node.js 24 LTS (o >=20.9; validado con 24.21)
  │    └─ Corepack → pnpm 11.21.0
  │         └─ pnpm install --frozen-lockfile
  │              ├─ apps (Next 15.5.23 / React 19.2.8 / TypeScript 5.9.3)
  │              └─ packages/db (Prisma 6.19.3 → motores SQLite)
  ├─ C:\bbspos-data\bbspos.db (SQLite)
  ├─ .env por app + packages/db/prisma/.env + variables de workers
  ├─ Proxy HTTPS (node proxy.mjs) + certificados mkcert + CA en tablets
  ├─ Firewall Windows (8443–8446 LAN; bloquear 3000–3003 LAN)
  ├─ PowerShell 5.1 + System.Drawing → driver/cola de impresora Windows
  ├─ Tareas programadas: Backup DB, (pendiente) Servidores, (pendiente) Workers
  └─ Git para clonar y actualizar código
```

---

## 12. Recomendaciones priorizadas

### P0 — antes de abrir al público en la PC nueva

1. Instalar Windows 11, actualizaciones, zona horaria `America/La_Paz`, sin suspensión/hibernación en AC, red privada y usuario dedicado.
2. Instalar Git, Node 24 LTS, Corepack/pnpm; clonar commit o tag validado, nunca una copia informal de la PC vieja.
3. Crear `.env` reales con nueva `NEXTAUTH_SECRET` y DB en `C:/bbspos-data/bbspos.db`.
4. Importar el respaldo productivo verificado (escenario recomendado) o crear base nueva con seed (solo si se decide arrancar sin datos).
5. Aplicar `prisma migrate deploy` con servidores detenidos; verificar que `qty` exista y que históricos tengan `qty=1`.
6. Compilar las cuatro apps y arrancar proxy + apps; verificar estado y HTTPS real.
7. Crear firewall y certificados nuevos; instalar CA en tablets; probar desde dispositivos reales.
8. Probar la impresora real: página de prueba, comandas Cocina/Cafetería, corte, gavetero y legibilidad; validar el caso de extras 48 Bs.
9. Completar el flujo Mesero → comandas → entrega antes del cobro → cobro posterior en Cajero → cierre de caja.
10. Configurar y probar el respaldo manual, la tarea programada no interactiva y una restauración en copia/temporal.
11. Configurar arranque de servidores y workers; reiniciar Windows y verificar recuperación automática. Si algo no es automático, documentar operación manual y no afirmar lo contrario.
12. No usar la base real para pruebas destructivas. No ejecutar seed sobre copia de producción.

### P1 — mejoras operativas recomendadas

1. Crear un script único de parada/arranque que controle apps, proxy y workers; actualizar `stop-servers.ps1` o agregar `stop-all-prod.ps1` (no existe hoy).
2. Integrar workers al arranque productivo y persistir sus variables de forma segura; unificar logs en `C:\bbspos-data\logs`.
3. Corregir `install-backup-task.ps1` para persistir carpeta/retención y ejecutar como SYSTEM/cuenta de servicio; probar tarea con sesión cerrada.
4. Implementar watchdog de salud (puertos HTTP/HTTPS + procesos worker) con reinicio controlado y alerta; no existe actualmente.
5. Configurar copia externa cifrada y alerta de fallo de respaldo.
6. Eliminar/rotar la clave privada TLS versionada; documentar custodia de certificados/CA; nunca commitear claves.
7. Actualizar README y documentos operativos obsoletos (PostgreSQL, pnpm >= 9, correos de login, rutas viejas, retención).
8. Definir en Admin/catálogo las estaciones Cocina/Cafetería reales y validar que cada ítem se enrute correctamente.

### P2 — higiene y madurez

1. Revisión periódica de logs y espacio en disco; plan de mantenimiento fuera de horario.
2. Prueba de restauración programada y registrada (mensual/trimestral).
3. Revisar si el negocio requiere recibo/factura al cliente: hoy no está implementado.
4. Evaluar UPS y, si se usa auto-login, aplicar BitLocker/TPM y política de seguridad física.
5. Revisar el `seed`/README para evitar que alguien lo ejecute por error en producción.

---

## 13. Anexo: fuentes y evidencia principal

- `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `turbo.json`
- `apps/*/package.json` y scripts `dev/build/start`
- `packages/db/prisma/schema.prisma`
- `packages/db/prisma/migrations/` (59 directorios; última `20261230120000_add_order_item_topping_qty`)
- Base `C:\bbspos-data\bbspos.db` consultada en solo lectura; `_prisma_migrations` y `PRAGMA table_info(OrderItemTopping)`
- `INFORME_CORRECCION_EXTRAS_BUBBAS.md`
- `scripts/prod-start.ps1`, `prod-start.bat`, `restart-prod.ps1`, `restart-prod.bat`, `stop-servers.ps1`, `start-server.mjs`, `start-server-hidden.vbs`
- `scripts/bbspos-tray.ps1`, `scripts/pwa-autostart.ps1`, `tools/start-workers.bat`
- `scripts/https-proxy/proxy.mjs`, `scripts/https-proxy/INSTALL-CA.txt`, certificados y `server.config.json`
- `scripts/setup-env.mjs`
- `packages/db/scripts/backup-db.mjs`, `scripts/backup-db.bat`, `scripts/install-backup-task.ps1`, `scripts/restore-db.ps1`, `scripts/apply-pending-restore.ps1`, `scripts/list-backups.ps1`
- `packages/db/scripts/daily-report-worker.ts`, `telegram-alert-worker.ts`, `menu-day-cleanup-worker.ts`
- `packages/db/src/printer.ts`, `apps/*/lib/printing.ts`, `scripts/printer-pos80.ps1`, `scripts/printer-bbs.bat`, `scripts/printer-original.bat`
- `apps/cajero/lib/printing.ts`, `apps/cajero/scripts/` y pruebas referidas en el informe
- `docs/backup-restore.md`, `docs/TRAY-SERVIDORES.md`, `README.md`, `scripts/https-proxy/INSTALL-CA.txt` (documentos parcialmente desactualizados)
