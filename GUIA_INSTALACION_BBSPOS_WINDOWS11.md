# Guía de instalación de BBSPOS en Windows 11

**Fecha de referencia:** 2026-12-30  
**Commit validado de referencia:** `2292b34`  
**Aplica a:** PC nueva con Windows 11, sin BBSPOS instalado.  
**No ejecutar estas instrucciones sobre la PC de desarrollo ni sobre la base productiva actual.**

> **Documento histórico de referencia (2026-12-30).** El procedimiento vigente para la instalación nueva es base limpia migrada + catálogo transferido, no restauración de la base operativa completa. Seguir `PLAN_INSTALACION_LIMPIA_CON_CATALOGO.md`, `PLAN_SEGURIDAD_TLS_WINDOWS11.md`, `PLAN_RESPALDO_Y_RECUPERACION.md`, `GUIA_OPERACION_SERVICIOS_BBSPOS_WINDOWS11.md` y `GUIA_WATCHDOG_BBSPOS_WINDOWS11.md`. Esta guía conserva detalles útiles de Windows, pero donde contradiga a esos documentos rigen los documentos nuevos.

> Esta guía instala BBSPOS de forma nativa en Windows. No usa Docker ni PostgreSQL.
> La base real se guarda en `C:\bbspos-data\bbspos.db`, separada del código.
> Los pasos marcados **[ADMIN]** requieren una ventana de PowerShell como administrador o una ventana de UAC.
> Las pruebas funcionales que crean pedidos deben hacerse **antes de la importación definitiva** o sobre una copia de prueba, no sobre ventas reales en horario de atención.

---

## 0. Antes de empezar: decisiones y datos que hay que anotar

Completar esta tabla antes de tocar la PC nueva:

| Dato | Valor a usar |
|---|---|
| Nombre de la PC nueva | ______________________________ |
| Cuenta de Windows dedicada a BBSPOS | ______________________________ |
| IP fija o reserva DHCP de la PC nueva | ______________________________ |
| Máscara / puerta de enlace / DNS | ______________________________ |
| Nombre del Wi-Fi/LAN del personal | ______________________________ |
| Impresora y modelo exacto | ______________________________ |
| ¿Se imprime en 80 mm o 58 mm? | ______________________________ |
| ¿Impresora conectada por USB o compartida por red? | ______________________________ |
| ¿Se usará Telegram? Token/chat guardados en lugar seguro | ______________________________ |
| Responsable de la instalación | ______________________________ |
| Fecha/hora del corte de servicio | ______________________________ |

**Escenario de datos (elegir uno):**

- **A. Restaurar los datos reales de producción (recomendado para el negocio en marcha).** Se toma un respaldo verificado de la PC anterior, se copia a la PC nueva y se aplica la migración pendiente `20261230120000_add_order_item_topping_qty` sobre esa copia. **No ejecutar seed.**
- **B. Empezar de cero con catálogo inicial.** Solo corresponde si el negocio decide arrancar sin datos previos. Se crea la base con todas las migraciones y luego se ejecuta el seed. **Nunca hacer esto sobre una copia de producción.**

No copiar archivos `node_modules`, `.next`, `dev.db`, certificados viejos ni `bbspos.db` en caliente desde la PC anterior. La PC nueva se instala desde Git y, si corresponde, desde un respaldo SQLite verificado.

**Antes de tocar producción**, cuando el responsable lo autorice:
- En la PC anterior, ejecutar `scripts\backup-db.bat`.
- Verificar que el archivo nuevo esté en `C:\bbspos-data\backups\bbspos-YYYYMMDD-HHMMSS.db`.
- Copiarlo a un pendrive/disco confiable y llevarlo a la PC nueva como `C:\bbspos-import\bbspos-YYYYMMDD-HHMMSS.db`.
- Anotar el hash SHA-256 del archivo en ambas PCs para confirmar que la copia no se alteró. **No modificar ni migrar la PC anterior durante esta auditoría.**

---

## 1. Preparar Windows 11

### 1.1 Cuenta y organización

1. Crear una cuenta local dedicada, por ejemplo **`BBSPOS`**. Usarla para instalar y operar el sistema.
2. Mantener una cuenta de administrador separada para mantenimiento. No usar la cuenta diaria de caja como administradora.
3. Si se necesita que el sistema vuelva solo después de un corte eléctrico, evaluar inicio de sesión automático de la cuenta dedicada. Es una decisión de seguridad del local: si se activa, proteger el equipo físicamente y considerar BitLocker. Las tareas de inicio de sesión solo corren cuando alguien inicia sesión.
4. NO guardar `C:\bbspos`, `C:\bbspos-data` ni respaldos dentro de OneDrive, Dropbox o Escritorio sincronizado.

### 1.2 Actualizaciones, hora y energía

**[ADMIN] PowerShell:**

```powershell
Set-TimeZone -Id "SA Western Standard Time"
Get-TimeZone
w32tm /resync
powercfg /change standby-timeout-ac 0
powercfg /change hibernate-timeout-ac 0
powercfg /h off
```

- `SA Western Standard Time` corresponde a La Paz (UTC-4). Confirmar que la hora del reloj de Windows sea correcta; de ella dependen cortes diarios, `daySeq`, reservas y limpieza del Menú del Día.
- Dejar que Windows Update instale actualizaciones y controladores. Configurar horas activas para evitar reinicios durante horario de atención.
- Un UPS es recomendable para evitar cortes durante escrituras en SQLite.

### 1.3 Red privada

1. Conectar la PC al mismo router/Wi-Fi/LAN que usarán las tablets y celulares del personal.
2. En **Configuración → Red e Internet**, seleccionar la red del local como **Privada**.
3. No conectar el servidor a una red de invitados aislada.
4. Reservar la IP en el router por dirección MAC, o configurar una IP estática en Windows. Evitar DHCP cambiante.
5. Anotar la IP elegida en la tabla anterior. En los ejemplos de esta guía se usa `192.168.1.30` solo como ejemplo: **reemplazar por la IP real**.

PowerShell para consultar el estado:

```powershell
Get-NetConnectionProfile
Get-NetIPConfiguration
```

Si la red aparece como Pública, en PowerShell **[ADMIN]**:

```powershell
Get-NetConnectionProfile | Set-NetConnectionProfile -NetworkCategory Private
```

Si el comando falla porque la interfaz tiene otro nombre, cerrar sesión en la conexión o configurar "Privada" desde Configuración de Windows.

---

## 2. Instalar herramientas y obtener el código

### 2.1 Git, Node.js y Corepack

1. Instalar **Git para Windows** (64-bit) desde el instalador oficial o con:
   ```powershell
   winget install --id Git.Git -e
   ```
2. Instalar **Node.js LTS 64-bit**. Para esta instalación se recomienda **Node 24 LTS** (el mínimo del proyecto es `>=20.9.0` y la corrección se validó con `v24.21.0`).
   - Opción GUI: instalador LTS de `https://nodejs.org/`, marcar “Add to PATH” y “Install for all users” si está disponible.
   - Opción winget:
     ```powershell
     winget install --id OpenJS.NodeJS.LTS -e --architecture x64
     ```
3. Cerrar y abrir una PowerShell nueva y verificar:
   ```powershell
   node -v
   git --version
   corepack --version
   ```
4. Habilitar Corepack y activar la versión de pnpm declarada por el proyecto:
   ```powershell
   corepack enable
   corepack prepare pnpm@11.21.0 --activate
   ```
   Si `corepack enable` da error de permisos, ejecutar esa línea en una PowerShell **[ADMIN]** una sola vez.
5. Verificar que pnpm sea la versión correcta **dentro de la carpeta del proyecto** (o después de clonar; ver 2.2):
   ```powershell
   pnpm -v
   ```
   Debe informar `11.21.0`. No instalar `pnpm` global con npm ni cambiar de versión sin actualizar el proyecto.

### 2.2 Crear carpetas y clonar el código

Definir las variables de trabajo en la PowerShell actual:

```powershell
$Repo = "C:\bbspos\app"
$Data = "C:\bbspos-data"
$BackupDir = "C:\bbspos-data\backups"
$BBSPOS_IP = "192.168.1.30"   # CAMBIAR por la IP reservada real de la PC nueva
```

En una PowerShell nueva habrá que volver a definirlas.

Crear carpetas base:

```powershell
New-Item -ItemType Directory -Force -Path "C:\bbspos", $Data, $BackupDir, "C:\bbspos-import" | Out-Null
```

Clonar el repositorio (si Git pide credenciales, usar una cuenta con acceso; **nunca** escribir tokens dentro de archivos del proyecto):

```powershell
git clone https://github.com/enriqueelio/bbspos.git $Repo
Set-Location $Repo
git checkout 2292b34
git log -1 --oneline
```

La salida debe empezar con `2292b34 fix(cajero): conservar cantidades de extras en pedidos y comandas`.

> Si en el futuro se entrega un tag/commit posterior aprobado, reemplazar `2292b34` por ese tag. No instalar cambios locales sin commit ni mezclar los cambios de OpenSpec de la PC de desarrollo.
>
> Si `git checkout` falla porque la rama no tiene ese commit, ejecutar `git fetch --all` y reintentar. Si Git bloquea la clonación por credenciales, resolver el acceso con el responsable del repositorio.

---

## 3. Crear los archivos `.env`

Cada aplicación lee su propio `.env`. Crearlos a partir de los `.env.example` y editarlos con Bloc de notas. Guardar como **Todos los archivos**, sin extensión `.txt`.

Rutas a crear:

```text
C:\bbspos\app\apps\store\.env
C:\bbspos\app\apps\admin\.env
C:\bbspos\app\apps\cajero\.env
C:\bbspos\app\apps\mesero\.env
C:\bbspos\app\packages\db\prisma\.env
```

### 3.1 Generar el secreto de sesión

Generar un secreto aleatorio de 32 bytes:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Copiar el resultado y usarlo **igual** en `NEXTAUTH_SECRET` de Admin, Cajero y Mesero. Son apps del mismo host y las cookies de NextAuth comparten nombre/dominio; usar el mismo secreto evita invalidaciones cruzadas. No reutilizar el secreto de ejemplo ni el de la PC vieja. No publicarlo en capturas, chats ni documentación.

### 3.2 Contenido de cada archivo

Los valores `NEXTAUTH_URL` serán corregidos automáticamente más adelante con `setup-env.mjs`; por ahora se pueden dejar con la IP de ejemplo o la IP real.

**`apps\store\.env`**

```dotenv
DATABASE_URL="file:C:/bbspos-data/bbspos.db"
```

**`apps\admin\.env`**

```dotenv
DATABASE_URL="file:C:/bbspos-data/bbspos.db"
NEXTAUTH_URL="https://192.168.1.30:8444"
NEXTAUTH_SECRET="PEGA_AQUI_EL_SECRETO_GENERADO"
TELEGRAM_BOT_TOKEN=""
TELEGRAM_CHAT_ID=""
DAILY_REPORT_HOUR="23:20"
MANUAL_REPORT_HOUR="23:10"
```

**`apps\cajero\.env`**

```dotenv
DATABASE_URL="file:C:/bbspos-data/bbspos.db"
NEXTAUTH_URL="https://192.168.1.30:8445"
NEXTAUTH_SECRET="PEGA_AQUI_EL_SECRETO_GENERADO"
TELEGRAM_BOT_TOKEN=""
TELEGRAM_CHAT_ID=""
DAILY_REPORT_HOUR="23:20"
MANUAL_REPORT_HOUR="23:10"
```

**`apps\mesero\.env`**

```dotenv
DATABASE_URL="file:C:/bbspos-data/bbspos.db"
NEXTAUTH_URL="https://192.168.1.30:8446"
NEXTAUTH_SECRET="PEGA_AQUI_EL_SECRETO_GENERADO"
```

**`packages\db\prisma\.env`**

```dotenv
DATABASE_URL="file:C:/bbspos-data/bbspos.db"
```

Notas:
- Usar barras `/` en `file:C:/...`; es el formato que Prisma acepta en Windows y el mismo que usa la configuración verificada.
- El `DATABASE_URL` debe ser idéntico en los cinco archivos; `packages\db\prisma\.env` es el que leen los scripts de respaldo/restauración.
- Si no se usa Telegram, dejar token/chat vacíos; el worker de Telegram registrará avisos de credenciales faltantes, pero la limpieza del Menú del Día y las apps no dependen de Telegram. Completarlos cuando el responsable entregue las credenciales.
- Verificar que no queden espacios después de `=` ni caracteres invisibles al copiar/pegar.

---

## 4. Instalar dependencias y generar Prisma Client

Con una PowerShell ubicada en el proyecto:

```powershell
Set-Location $Repo
pnpm install --frozen-lockfile
```

- `--frozen-lockfile` garantiza las versiones probadas; no actualizar dependencias en la instalación.
- Debe terminar sin errores. Si falla, conservar el mensaje completo para diagnóstico; no forzar con `--no-frozen-lockfile` en producción sin revisar.

Generar el cliente de Prisma con la base todavía sin servidores corriendo:

```powershell
$env:DATABASE_URL = "file:C:/bbspos-data/bbspos.db"
pnpm --filter @bbspos/db exec prisma generate --schema prisma/schema.prisma
```

> `prisma generate` puede fallar en Windows con `EPERM` si hay procesos Node usando el cliente (servidores, builds, workers). En una PC nueva recién instalada no debería haber ninguno. Si se repite más adelante, detener apps/workers antes de regenerar.

---

## 5. Preparar la base de datos

### 5.1 Escenario A — Restaurar los datos reales de la PC anterior (recomendado)

1. En la PC anterior, cuando el responsable autorice el corte, generar un respaldo fresco:
   ```powershell
   scripts\backup-db.bat
   ```
   Anotar el archivo creado y su hash:
   ```powershell
   Get-FileHash "C:\bbspos-data\backups\bbspos-YYYYMMDD-HHMMSS.db" -Algorithm SHA256
   ```
2. Copiar el archivo por USB/LAN confiable a la PC nueva como:
   ```text
   C:\bbspos-import\bbspos-YYYYMMDD-HHMMSS.db
   ```
   Comparar el hash SHA-256 en la PC nueva con el anotado en la PC anterior: deben coincidir.
3. En la PC nueva, verificar el respaldo importado antes de tocar la base destino:
   ```powershell
   Set-Location $Repo
   node .\packages\db\scripts\verify-db.mjs "C:\bbspos-import\bbspos-YYYYMMDD-HHMMSS.db"
   ```
   Debe mostrar `"ok": true`, `"integrity": "ok"` y conteos coherentes de usuarios, clientes, cuentas, pedidos y libro de cuenta corriente. Guardar una captura o copiar la salida para el acta de instalación.
4. Si en `C:\bbspos-data` ya existiera un `bbspos.db` de una prueba anterior, **no borrarlo a ciegas**. Renombrarlo como evidencia (`bbspos.db.prueba-anterior`) o resolverlo con el responsable. En una PC nueva no debe existir.
5. Verificar que no existan archivos auxiliares de SQLite en el destino:
   ```powershell
   Test-Path "C:\bbspos-data\bbspos.db-wal"
   Test-Path "C:\bbspos-data\bbspos.db-shm"
   Test-Path "C:\bbspos-data\bbspos.db-journal"
   ```
   Deben devolver `False` antes de copiar. Si existieran de un intento previo, no mezclarlos con la base nueva: detener todo y consultar el procedimiento de recuperación.
6. Copiar el respaldo verificado a la base destino:
   ```powershell
   Copy-Item -LiteralPath "C:\bbspos-import\bbspos-YYYYMMDD-HHMMSS.db" -Destination "C:\bbspos-data\bbspos.db" -Force
   node .\packages\db\scripts\verify-db.mjs "C:\bbspos-data\bbspos.db"
   ```
7. Hacer un respaldo de seguridad del estado importado, antes de migrar:
   ```powershell
   cmd /c "$Repo\scripts\backup-db.bat"
   ```
   Confirmar que aparezca un archivo nuevo en `C:\bbspos-data\backups` y que `backup.log` indique `"ok": true`.
8. Aplicar las migraciones **solo con `migrate deploy`**:
   ```powershell
   $env:DATABASE_URL = "file:C:/bbspos-data/bbspos.db"
   pnpm --filter @bbspos/db exec prisma migrate deploy --schema prisma/schema.prisma
   pnpm --filter @bbspos/db exec prisma migrate status --schema prisma/schema.prisma
   ```
   `migrate status` debe informar que el esquema está al día. La migración pendiente `20261230120000_add_order_item_topping_qty` debe quedar aplicada.
9. Verificar la columna y los valores históricos (Node 24 tiene `node:sqlite`):
   ```powershell
   node -e 'const {DatabaseSync}=require("node:sqlite");const db=new DatabaseSync("C:/bbspos-data/bbspos.db",{readOnly:true});console.log(db.prepare("PRAGMA table_info(OrderItemTopping)").all());db.close();'
   node -e 'const {DatabaseSync}=require("node:sqlite");const db=new DatabaseSync("C:/bbspos-data/bbspos.db",{readOnly:true});console.log(db.prepare("SELECT COUNT(*) AS total, SUM(CASE WHEN qty=1 THEN 1 ELSE 0 END) AS qty_uno FROM OrderItemTopping").get());db.close();'
   ```
   El primer comando debe listar una fila `qty` con `type: "INTEGER"`, `notnull: 1`, `dflt_value: "1"`. El segundo debe mostrar que todos los registros históricos tienen `qty = 1` (`total` igual a `qty_uno`).
10. **No ejecutar seed.** La base ya contiene catálogo, usuarios, clientes y ventas reales.

Si el paso 8 falla: no repetir a ciegas. Conservar el error, detener cualquier proceso BBSPOS, verificar el respaldo de seguridad del paso 7 y restaurar antes de reintentar (ver `PLAN_RESPALDO_Y_RECUPERACION.md`).

### 5.2 Escenario B — Base nueva con catálogo inicial

Usar solo si se decidió arrancar sin datos de producción.

```powershell
Set-Location $Repo
$env:DATABASE_URL = "file:C:/bbspos-data/bbspos.db"
pnpm --filter @bbspos/db exec prisma migrate deploy --schema prisma/schema.prisma
pnpm --filter @bbspos/db exec prisma migrate status --schema prisma/schema.prisma
pnpm --filter @bbspos/db seed
```

- `migrate deploy` debe crear la base y aplicar las 59 migraciones.
- `seed` crea catálogo y usuarios por defecto (`superadmin`, `admin`, `cajero`, `mesero` con contraseñas conocidas). **Cambiar todas las contraseñas y desactivar las cuentas que no se usen en cuanto el sistema esté arriba.**
- **Nunca** ejecutar `seed` si la base vino de producción: borra y reinicia catálogo/precios.

Verificar la base nueva:

```powershell
node .\packages\db\scripts\verify-db.mjs "C:\bbspos-data\bbspos.db"
```

> No usar `pnpm db:migrate` en ninguno de los dos escenarios: ese script ejecuta `prisma migrate dev`. En producción siempre `migrate deploy`.

---

## 6. Compilar las cuatro aplicaciones

Con todos los servidores/workers detenidos:

```powershell
Set-Location $Repo
pnpm --filter @bbspos/store build
pnpm --filter @bbspos/admin build
pnpm --filter @bbspos/cajero build
pnpm --filter @bbspos/mesero build
```

Alternativa interactiva (abre pausa al final): `scripts\build-all-prod.bat`.

Verificar que existan los cuatro artefactos:

```powershell
foreach ($app in "store","admin","cajero","mesero") {
  $f = Join-Path $Repo "apps\$app\.next\BUILD_ID"
  "{0}: {1}" -f $app, (Test-Path $f)
}
```

Todos deben devolver `True`. No iniciar producción si falta algún build. Si se regenera Prisma Client más adelante, hay que detener todo y volver a compilar.

---

## 7. Configurar IP, HTTPS, certificados y firewall

### 7.1 Aplicar la IP en la configuración central

Si no se definió antes:

```powershell
$Repo = "C:\bbspos\app"
$BBSPOS_IP = "192.168.1.30"   # CAMBIAR por la IP real reservada
```

Actualizar `server.config.json` y los `NEXTAUTH_URL` de Admin/Cajero/Mesero:

```powershell
Set-Location $Repo
node .\scripts\setup-env.mjs --host $BBSPOS_IP
Get-Content .\server.config.json
```

Verificar:
- `host` es la IP real de la PC nueva.
- En cada `.env` de Admin/Cajero/Mesero, `NEXTAUTH_URL` usa esa IP y su puerto HTTPS correcto (8444/8445/8446).
- Store no usa `NEXTAUTH_URL`.

### 7.2 Generar certificados nuevos con mkcert

No reutilizar los certificados ni la clave privada de la PC anterior. Generar una CA y certificados nuevos para la PC nueva:

```powershell
Set-Location "$Repo\scripts\https-proxy"
.\mkcert.exe -install
.\mkcert.exe -cert-file "$BBSPOS_IP+2.pem" -key-file "$BBSPOS_IP+2-key.pem" $BBSPOS_IP localhost 127.0.0.1 bubba.local
.\mkcert.exe -CAROOT
Get-ChildItem "$BBSPOS_IP+2*.pem"
```

- Deben quedar `C:\bbspos\app\scripts\https-proxy\<IP>+2.pem` y `<IP>+2-key.pem`.
- El proxy espera exactamente esos nombres (`<valor de host>+2.pem` y `...+2-key.pem`).
- Si se usará el hostname `bubba.local`, además del certificado hay que crear la resolución DNS correspondiente en el router y usar `node scripts\setup-env.mjs --host bubba.local`; para el camino simple usar la IP fija.
- `mkcert -CAROOT` muestra la carpeta donde está `rootCA.pem` (normalmente `%LOCALAPPDATA%\mkcert\rootCA.pem`). **Copiar solo `rootCA.pem` a las tablets/celulares** para instalarlo como certificado de confianza. Nunca copiar la clave privada de la CA.
- Los archivos `*.pem` están ignorados por Git; no hacer `git add` de certificados ni claves. Si se necesita respaldarlos, guardar una copia protegida en `C:\bbspos-data\config\` con permisos restringidos.
- Si faltara el certificado de la IP nueva, el proxy puede caer al certificado viejo `192.168.1.10`; las tablets mostrarán advertencia de certificado. Verificar siempre el candado en el navegador y que los archivos existan con el nombre correcto.

### 7.3 Configurar el firewall de Windows **[ADMIN]**

En una PowerShell **como administrador**:

```powershell
Get-NetFirewallRule -Name "BBSPOS-HTTPS","BBSPOS-Bloquear-HTTP" -ErrorAction SilentlyContinue | Remove-NetFirewallRule

New-NetFirewallRule -Name "BBSPOS-HTTPS" -DisplayName "BBSPOS HTTPS (LAN)" `
  -Direction Inbound -Action Allow -Protocol TCP -LocalPort 8443-8446 `
  -Profile Private -RemoteAddress LocalSubnet

New-NetFirewallRule -Name "BBSPOS-Bloquear-HTTP" -DisplayName "BBSPOS bloquear HTTP directo" `
  -Direction Inbound -Action Block -Protocol TCP -LocalPort 3000-3003 -Profile Any
```

- Permitir 8443–8446 solo en red privada y subred local.
- Bloquear 3000–3003 desde la red; los backends siguen siendo accesibles por `127.0.0.1` para el proxy.
- No crear reglas para Internet ni configurar reenvío de puertos en el router. No habilitar UPnP para BBSPOS.
- Verificar:
  ```powershell
  Get-NetConnectionProfile
  Get-NetFirewallRule -Name "BBSPOS-*" | Get-NetFirewallPortFilter
  ```
- Si la red estuviera en perfil Dominio, crear la regla con `-Profile Private,Domain` según corresponda; lo normal en el local es Private.

### 7.4 Instalar la CA nueva en tablets y celulares

1. Pasar `rootCA.pem` por USB o método seguro al dispositivo. No enviarlo por mensajería abierta.
2. **Android:** Configuración → Seguridad → Cifrado y credenciales → Instalar certificado → Certificado de CA. El nombre visible puede variar por marca.
3. **iPhone/iPad:** abrir el archivo, permitir la descarga de perfil, instalarlo en Ajustes → General → VPN y gestión de dispositivos y luego habilitar confianza total en Ajustes → General → Información → Ajustes de confianza de certificados.
4. **Windows de escritorio:** importar `rootCA.pem` en Entidades de certificación raíz de confianza del usuario/equipo.
5. Si se reinstala Windows o se regenera la CA en la PC, hay que volver a instalar la nueva CA en todos los dispositivos.
6. Probar el acceso a `https://<IP>:8445` desde la tablet: debe cargar sin advertencia de certificado.

---

## 8. Configurar la impresora

Hacerlo después de tener el sistema arriba, desde Admin → **Impresora de comandas**.

1. Instalar en Windows el driver oficial de la impresora real (USB o cola compartida). Para los scripts/verificaciones existentes, las únicas referencias del repo son el driver **POS-80** y el comentario del **LR2000** (80 mm); no asumir compatibilidad con otros modelos.
2. Si la impresora es realmente **POS-80**, aplicar el perfil BBSPOS **[ADMIN]**:
   ```powershell
   cmd /c "$Repo\scripts\printer-bbs.bat"
   ```
   No aplicar este perfil a otros modelos sin revisar los nombres de propiedades del driver. `printer-original.bat` revierte el perfil POS-80 si hiciera falta.
3. Si la impresora está conectada a otra PC y se comparte, usar la sección de Admin → Impresora para conectar por UNC (por ejemplo `\\CAJA\POS-80`). La cuenta que ejecuta BBSPOS debe poder usar la cola.
4. En Admin → Impresora:
   - Elegir **Impresora de Windows** y la cola correcta.
   - Configurar el papel: normalmente 80 mm según el driver; 58 mm solo si la impresora y el rollo son de 58 mm (no verificado físicamente en el repo).
   - Guardar.
   - Pulsar **Probar impresión**.
5. Verificar en físico:
   - Texto legible, sin cortar columnas.
   - Corte parcial correcto.
   - Gavetero: solo debe abrirse al cobrar en **efectivo**; probar con una venta de prueba antes de abrir al público.
6. Si no hay impresora física todavía, se puede usar **Impresora Térmica Virtual PNG** para validar el formato, pero eso no prueba corte, legibilidad térmica ni gavetero.
7. No existe en el código auditado una impresión de recibo/factura al cliente. Confirmar con el negocio si se requiere; hoy solo están comandas, página de prueba y cierres/reportes.

> Para pruebas funcionales que crean pedidos, usar una copia de prueba o hacerlas **antes de la importación definitiva final**. No ensuciar ventas reales con pedidos de prueba una vez abierto.

---

## 9. Primer arranque manual

Con builds listos, base migrada, `.env`, certificados y firewall configurados:

```powershell
Set-Location $Repo
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\prod-start.ps1
```

`prod-start.ps1`:
- inicia el proxy HTTPS si el puerto 8443 no está escuchando;
- inicia Store, Admin, Cajero y Mesero ocultos;
- verifica puertos y respuestas HTTP;
- **no inicia workers**.

También se puede usar `scripts\prod-start.bat` (si hay error deja la ventana abierta con el mensaje).

Verificar estado:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\bbspos-tray.ps1 -Status
Get-NetTCPConnection -State Listen |
  Where-Object { $_.LocalPort -in 3000,3001,3002,3003,8443,8444,8445,8446 } |
  Select-Object LocalAddress,LocalPort,OwningProcess | Sort-Object LocalPort
```

Probar HTTPS desde la propia PC (con el CA ya instalado, `Invoke-WebRequest` puede validar el certificado; `curl -k` sirve solo para comprobar conectividad):

```powershell
curl.exe -k -I "https://$BBSPOS_IP:8445"
Invoke-WebRequest -Uri "https://$BBSPOS_IP:8445" -UseBasicParsing -MaximumRedirection 5 | Select-Object StatusCode
```

- `Invoke-WebRequest` debe devolver un código HTTP de la app (por ejemplo 200 o redirección al login), no un error de certificado.
- Probar desde una tablet/celular real: Store (`https://<IP>:8443`), Admin (`:8444`), Cajero (`:8445`), Mesero (`:8446`).
- Probar login con un usuario real (si se restauró producción, usar credenciales actuales; si se sembró, cambiar primero las contraseñas por defecto).

Si un puerto no escucha:
- Revisar `%TEMP%\bbspos-<app>-prod.log` y `%TEMP%\bbspos-proxy-prod.log` / `.err.log`.
- Confirmar que el build exista para esa app.
- Confirmar que la IP de `server.config.json` exista en la PC y que los certificados tengan el nombre correcto.
- Revisar que ningún otro proceso ocupe los puertos.

---

## 10. Iniciar workers

Los workers no se inician con `prod-start`. Para el arranque manual de puesta en marcha:

1. Definir variables de usuario para la cuenta BBSPOS (Configuración del sistema → Variables de entorno → Variables de usuario), o cargarlas en la PowerShell actual antes de lanzar:
   ```powershell
   $env:DATABASE_URL = "file:C:/bbspos-data/bbspos.db"
   $env:TIME_ZONE = "America/La_Paz"
   $env:DAILY_REPORT_HOUR = "23:20"
   # Si se usa Telegram, cargar también TELEGRAM_BOT_TOKEN y TELEGRAM_CHAT_ID
   ```
   Para persistirlas en la cuenta dedicada se puede usar `setx` una vez (cerrar y abrir sesión después). Tener en cuenta que quedan en el perfil de usuario: usar una cuenta protegida y BitLocker:
   ```powershell
   setx DATABASE_URL "file:C:/bbspos-data/bbspos.db"
   setx TIME_ZONE "America/La_Paz"
   setx DAILY_REPORT_HOUR "23:20"
   setx TELEGRAM_BOT_TOKEN "PEGA_TOKEN_SI_SE_USA"
   setx TELEGRAM_CHAT_ID "PEGA_CHAT_ID_SI_SE_USA"
   ```
   No ejecutar si no se usarán Telegram/valores; reemplazar placeholders en la sesión, no dejar el texto literal.
2. Verificar que no haya workers duplicados antes de lanzar:
   ```powershell
   Get-CimInstance Win32_Process |
     Where-Object { ($_.Name -eq 'node.exe' -or $_.Name -eq 'cmd.exe') -and $_.CommandLine -match 'telegram-alert-worker\.ts|daily-report-worker\.ts|menu-day-cleanup-worker\.ts' } |
     Select-Object ProcessId, Name, CommandLine
   ```
   Si ya hay tres workers de una ejecución anterior, no lanzar otros; detenerlos primero si se va a reiniciar. No ampliar el filtro a todos los procesos `node.exe`, porque puede haber otros programas legítimos usándolos:
   ```powershell
   Get-CimInstance Win32_Process |
     Where-Object { ($_.Name -eq 'node.exe' -or $_.Name -eq 'cmd.exe') -and $_.CommandLine -match 'telegram-alert-worker\.ts|daily-report-worker\.ts|menu-day-cleanup-worker\.ts' } |
     ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
   ```
3. Lanzar los workers desde la raíz del repo:
   ```powershell
   Set-Location $Repo
   cmd /c .\tools\start-workers.bat
   ```
4. Verificar procesos y logs:
   ```powershell
   Get-CimInstance Win32_Process |
     Where-Object { ($_.Name -eq 'node.exe' -or $_.Name -eq 'cmd.exe') -and $_.CommandLine -match 'telegram-alert-worker\.ts|daily-report-worker\.ts|menu-day-cleanup-worker\.ts' } |
     Select-Object ProcessId, Name, CommandLine
   Get-ChildItem "$env:TEMP\opencode\worker-*" -ErrorAction SilentlyContinue |
     Select-Object Name, Length, LastWriteTime
   Get-Content "$env:TEMP\opencode\worker-*.log.err" -ErrorAction SilentlyContinue
   ```
   Deben quedar los tres workers. Si Telegram no está configurado, es esperable ver errores de credenciales en los logs de Telegram; la limpieza de menú debe seguir activa.
5. El script `tools\start-workers.bat` no tiene instalador de tarea ni script de parada. Si al cerrar la consola desaparecen los procesos, no está listo para operación desatendida: mantener la consola abierta o crear/probar una tarea de inicio (siguiente sección).

---

## 11. Arranque automático al iniciar Windows y recuperación simple

El repositorio actual **no trae una tarea instalada para servidores ni workers**. Esta sección describe cómo dejarlo configurado y qué probar. No declarar aprobado el arranque automático hasta probar un reinicio real de Windows.

### 11.1 Tarea de servidores (proxy + apps)

Crear en **Programador de tareas** una tarea para la cuenta BBSPOS:

- Disparador: **Al iniciar sesión**.
- Acción:
  - Programa: `C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe`
  - Argumentos:
    ```text
    -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "C:\bbspos\app\scripts\prod-start.ps1"
    ```
  - Iniciar en: `C:\bbspos\app`
- Ejecutar solo cuando el usuario haya iniciado sesión (necesario para impresión y bandeja).
- Configuración: no detener si pasa a batería; límite de ejecución razonable; no iniciar una segunda instancia.

Probar la tarea manualmente y luego reiniciar Windows:

```powershell
Start-ScheduledTask -TaskName "BBSPOS Servidores"
Get-ScheduledTask -TaskName "BBSPOS Servidores" | Get-ScheduledTaskInfo
```

Después del reinicio, iniciar sesión y verificar los puertos (`Get-NetTCPConnection`) y `https://<IP>:8445`. Si la PC no inicia sesión automáticamente, esta tarea no corre hasta que alguien inicie sesión.

### 11.2 Tarea de workers (propuesta, requiere prueba)

- Disparador: **Al iniciar sesión**.
- Acción: `C:\Windows\System32\cmd.exe` con argumentos `/c "C:\bbspos\app\tools\start-workers.bat"`, iniciar en `C:\bbspos\app`.
- Las variables de usuario de la sección 10 deben estar definidas para esa cuenta.
- Probar con reinicio completo de Windows y confirmar que siguen los tres procesos y que los logs avanzan.
- Esta tarea **no se validó en la PC nueva**; si los procesos no sobreviven al cierre de la tarea o de la sesión, crear un lanzador que cargue variables y mantenga los procesos, o dejar los workers bajo un mecanismo de servicio. No asumir que funciona sin probarlo.

### 11.3 Bandeja (opcional)

```powershell
Set-Location $Repo
cmd /c .\scripts\instalar-tray.bat
```

- La bandeja crea accesos de inicio y menú Inicio; muestra estado y permite abrir apps, ver logs, iniciar/detener/reiniciar **apps**.
- **No inicia el proxy HTTPS** ni los workers. Si se usa solo la bandeja para reiniciar, las tablets pueden quedar sin acceso. Para tablets usar `scripts\prod-start.bat`/`restart-prod.bat` o asegurar que el proxy siga activo.
- Si la tarea de servidores ya arranca las apps al iniciar sesión, la bandeja no debe iniciar una segunda copia; sirve como panel de estado/control.

### 11.4 Reinicio y watchdog

- Reinicio controlado de apps + proxy: `scripts\restart-prod.bat` (si el proxy ya está activo no recarga cambios de proxy/TLS).
- Para recargar proxy/TLS: detener el proceso del proxy (solo si se va a cambiar configuración/certificado) y ejecutar `prod-start`.
- **No existe watchdog automático** en el repo actual. Si una app o worker se cuelga, el reinicio es manual. Un reinicio automático requiere implementar y probar una tarea de supervisión; queda PENDIENTE.

### 11.5 Atajos para el personal

Crear accesos directos en el Escritorio del servidor para:
- **BBSPOS Iniciar** → `C:\bbspos\app\scripts\prod-start.bat`
- **BBSPOS Reiniciar apps** → `C:\bbspos\app\scripts\restart-prod.bat`
- **BBSPOS Estado** → PowerShell con `-NoProfile -ExecutionPolicy Bypass -File "C:\bbspos\app\scripts\bbspos-tray.ps1" -Status` (configurar ventana para que no se cierre; o usar la bandeja).

No crear atajos que llamen a `stop-servers.ps1` sin explicar que deja proxy/workers activos.

---

## 12. Configurar el respaldo automático

### 12.1 Registro inicial

Se usa el camino estándar con carpeta `C:\bbspos-data\backups` y retención 14 días (los valores por defecto del script):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$Repo\scripts\install-backup-task.ps1"
```

> Importante: `install-backup-task.ps1` actualmente **no guarda** cambios personalizados de `-BackupDir` ni `-RetentionDays` en la tarea; los deja solo en la sesión. Por eso se usa con los valores por defecto. Si se necesita otra carpeta o retención, hay que corregir el instalador o crear la tarea manualmente; no confiar en que los parámetros quedaron aplicados.

### 12.2 Hacerla no interactiva (recomendado antes de abrir)

La tarea que crea el script corre como el usuario actual con sesión interactiva. Debe configurarse para ejecutar aunque no haya sesión iniciada:

**Opción GUI:** Programador de tareas → `BBSPOS Backup DB` → General → “Ejecutar tanto si el usuario inició sesión como si no” y cambiar usuario a `SYSTEM` (o cuenta de servicio con permisos), marcar “Ejecutar con los privilegios más altos”.

**Opción PowerShell [ADMIN]** para registrarla directamente como SYSTEM con los valores por defecto:

```powershell
$action = New-ScheduledTaskAction -Execute "C:\bbspos\app\scripts\backup-db.bat" -WorkingDirectory "C:\bbspos\app"
$trigger = New-ScheduledTaskTrigger -Daily -At "02:00"
$principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 30)
Register-ScheduledTask -TaskName "BBSPOS Backup DB" -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description "Backup diario SQLite BBSPOS" -Force
```

Requisitos y verificación:
- Node debe estar instalado para todos los usuarios y `node` debe estar en el PATH de SYSTEM (instalador oficial en `C:\Program Files\nodejs`). Verificar tras ejecutar la tarea; si falla con código de error, revisar `backup.log` y la ruta de Node.
- System debe poder leer `C:\bbspos\app\packages\db\prisma\.env` y escribir en `C:\bbspos-data\backups`.
- Ejecutar ahora y comprobar:
  ```powershell
  Start-ScheduledTask -TaskName "BBSPOS Backup DB"
  Start-Sleep -Seconds 5
  Get-ScheduledTaskInfo -TaskName "BBSPOS Backup DB" | Select-Object LastRunTime,LastTaskResult,NextRunTime
  Get-Content "C:\bbspos-data\backups\backup.log" -Tail 30
  powershell -NoProfile -ExecutionPolicy Bypass -File "$Repo\scripts\list-backups.ps1"
  ```
  El resultado debe ser `LastTaskResult = 0`, un archivo `bbspos-YYYYMMDD-HHMMSS.db` nuevo y una entrada reciente con `"ok": true` en el log.
- Esta configuración de SYSTEM es una **recomendación documentada**; no se ejecutó ni probó durante la auditoría. Probarla en la PC nueva y luego con la sesión cerrada o reiniciando Windows.

### 12.3 Copia externa

El respaldo local no protege contra robo, incendio o falla del disco. Configurar además una copia fuera del equipo (USB/disco cifrado o nube cifrada), según `PLAN_RESPALDO_Y_RECUPERACION.md`. No guardar las copias solo en `C:\bbspos-data`.

---

## 13. Verificación final antes de abrir

Usar `CHECKLIST_PUESTA_EN_MARCHA.md` completo. Como mínimo:

1. `C:\bbspos-data\bbspos.db` existe, `verify-db.mjs` da `integrity: ok` y la migración `qty` está aplicada.
2. Los cuatro build existen y las cuatro apps + proxy escuchan.
3. HTTPS con certificado confiable funciona desde una tablet/celular real.
4. Login en Admin, Cajero y Mesero; Store accesible desde celular.
5. Prueba (en copia de prueba o antes del corte definitivo): pedido de Mesero, comandas Cocina/Cafetería, extras Bubbas con cantidad múltiple y precio 48 Bs, entrega antes del cobro y cobro posterior en Cajero, cierre de caja.
6. Impresión física: comanda, corte, gavetero en efectivo.
7. Tarea de respaldo ejecutada correctamente y copia externa realizada.
8. Reinicio de Windows y verificación de que vuelven proxy, apps y workers (si todavía no está automatizado, dejar constancia y no declarar cumplido el arranque automático).
9. No dejar usuarios/contraseñas de seed activos en producción.

---

## 14. Diagnóstico rápido

| Síntoma | Qué revisar |
|---|---|
| Tablet no abre HTTPS o muestra certificado inválido | IP en `server.config.json`, certificados `<IP>+2.pem`/`-key.pem` en `scripts\https-proxy`, CA nueva instalada en la tablet, proxy escuchando en 8443–8446, firewall. |
| Proxy muere o no escucha | Verificar que la IP configurada exista en la PC; revisar `%TEMP%\bbspos-proxy-prod.err.log`; certificado presente; puerto libre. |
| App no inicia | Revisar `%TEMP%\bbspos-<app>-prod.log`; confirmar `.next\BUILD_ID`; confirmar `.env`; confirmar puerto libre. |
| HTTPS falla en tablets pero localhost HTTP funciona | El proxy no está corriendo (la bandeja no lo inicia) o certificado/CA incorrecto. Ejecutar `prod-start.bat`. |
| No imprime | Administrador → Impresora: cola correcta, prueba; revisar que la cola exista en la sesión de la cuenta que corre BBSPOS; probar con virtual-png; revisar log de la app; driver/RAW ESC/POS. |
| No corta o no abre gavetero | Driver/impresora no acepta RAW ESC/POS o perfil POS-80 no aplicado; probar solo con impresora compatible. |
| Error de Prisma al arrancar o migrar | `DATABASE_URL` en los cinco `.env`, carpeta `C:\bbspos-data` existente, migraciones aplicadas, `prisma generate` ejecutado. |
| Error `EPERM` al generar Prisma | Hay procesos Node usando el cliente; detener apps/workers y reintentar. |
| Error de Telegram | Variables de workers no cargadas o token/chat inválidos; revisar `%TEMP%\opencode\worker-*.log.err`. |
| No aparecen pedidos nuevos / error al confirmar | Verificar que se aplicó `20261230120000_add_order_item_topping_qty` y que se regeneró/compiló con el esquema nuevo. |
| Puerto ocupado | `Get-NetTCPConnection -LocalPort <puerto> -State Listen`; `stop-servers.ps1` solo detiene procesos BBSPOS, no ajenos. |

**Logs actuales:** `%TEMP%\bbspos-<app>-prod.log`, `%TEMP%\bbspos-proxy-prod.log`, `%TEMP%\bbspos-proxy-prod.err.log`, `%TEMP%\bbspos-restart-prod.log`, `%TEMP%\opencode\worker-*.log`, `%LOCALAPPDATA%\bbspos\tray*.log`, `C:\bbspos-data\backups\backup.log`.

**No hacer en producción:** `pnpm db:migrate`, `prisma migrate dev`, `pnpm db:seed` sobre datos reales, ejecutar `verify:mesero` o cualquier prueba automática sin override/BD temporal, ni copiar la clave privada de la CA o los `.env` a lugares públicos.
