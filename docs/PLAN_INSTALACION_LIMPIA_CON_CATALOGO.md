# Plan de instalación limpia con catálogo transferido - Windows 11

Este es el procedimiento vigente para la PC nueva de producción. No usar la base operativa completa de la PC anterior. El procedimiento de restauración total queda reservado para recuperación ante desastre y no es el camino de esta instalación.

## 0. Instalador automático (recomendado)

El instalador unificado es `scripts\install-new-pc.ps1` y su lanzador `scripts\instalar-nueva-pc.bat`. Debe ejecutarse en la PC nueva, con PowerShell/CMD como Administrador, desde un clon del repo (preferentemente `C:\bbspos`, fuera de perfiles de usuario) y con los puertos 3000-3003/8443-8446 libres.

```bat
cd /d C:\bbspos
scripts\instalar-nueva-pc.bat -HostName 192.168.1.30 -CatalogBundle C:\bbspos-transfer\bundle-catalogo -PlanOnly
scripts\instalar-nueva-pc.bat -HostName 192.168.1.30 -CatalogBundle C:\bbspos-transfer\bundle-catalogo
```

- `-PlanOnly` valida rutas, bundle, cuenta, puertos y repo, y muestra el plan sin modificar nada.
- `-CreateAccount` crea la cuenta local `bbspos` si no existe; si se omite, la cuenta debe existir antes.
- Opcionales: `-TlsDnsName bubba.local,localhost`, `-LanIpAddress 192.168.1.30,127.0.0.1`, `-ExternalBackupDir D:\bbspos-backups`, `-TelegramBotToken`, `-TelegramChatId`, `-BackupTime 02:00`, `-RetentionDays 14`, `-MinFreeMb 500`.
- El instalador automatiza: prerequisitos con winget si faltan (Git y Node.js LTS), cuenta local si se pide, carpetas y ACL, `server.config.json` y `.env` con secreto nuevo, `pnpm install --frozen-lockfile`, Prisma generate/migrate deploy, importación y verificación del catálogo, TLS con `mkcert` (crea la CA local si no existe), typecheck, build de las cuatro apps, zona horaria/energía, firewall HTTPS, configuración de respaldo y respaldo inicial, prueba automática de restauración salvo `-SkipRestoreDrill`, tareas S4U de respaldo/watchdog, arranque con `prod-start.ps1` y verificación del watchdog, y escribe `<dataDir>\state\install-state.json` y `<dataDir>\logs\install-new-pc-<fecha>.log`.
- El instalador automático solo admite `DataDir` `C:\bbspos-data` y un repo sin cambios locales ajenos (permite los cambios generados por el propio instalador en `server.config.json` y `apps\store\public`). Para otra ruta de datos o un repo con cambios intencionales, usar el procedimiento manual de las secciones siguientes con `-AllowDirtyRepo` solo para pruebas.
- No automatiza BitLocker/TPM, auto-login, perfil inicial de `bbspos`, instalación de `rootCA.pem` en tablets/celulares, impresora, prueba de rollback controlado, ni verificación de tareas S4U tras reinicio sin sesión. Todo eso sigue siendo obligatorio en el checklist antes de abrir.
- No ejecutar la instalación real en la PC de desarrollo con el proxy de producción activo; ahí solo corresponde `-PlanOnly`.

## 1. Resultado esperado

Al terminar:

- Windows 11 con cuenta local `bbspos`, auto-login y BitLocker/TPM configurados;
- repositorio BBSPOS en la PC nueva;
- base SQLite nueva con todas las migraciones aplicadas;
- catálogo de menú transferido desde el bundle verificado, sin usuarios, ventas, caja, clientes, lealtad, reservas ni configuración sensible;
- certificados TLS nuevos fuera del repo;
- cuatro apps compiladas y accesibles por HTTPS en la red local;
- watchdog y respaldo automático configurados como tareas S4U que corren sin sesión iniciada;
- respaldo inicial y prueba de restauración/rollback realizados antes de abrir.

## 2. Requisitos previos

- PC nueva con Windows 11 actualizado, hora correcta y red privada.
- Cuenta local `bbspos` con permiso sobre `C:\bbspos-data` y sobre la carpeta del repo.
- Git, Node.js 24 LTS (o versión validada), Corepack y pnpm habilitados.
- `mkcert.exe` disponible (el repo incluye una copia en `scripts\https-proxy\mkcert.exe`).
- Bundle de catálogo generado en la PC de origen y transportado por medio confiable, con su hash registrado.
- IP o nombre definitivo del servidor para `server.config.json` y TLS.
- Acceso de administrador para firewall, tareas programadas y permisos.

## 3. Preparar Windows y carpetas

1. Crear la cuenta local `bbspos`.
2. Configurar auto-login según la política del negocio.
3. Activar BitLocker con TPM y guardar la clave de recuperación fuera de la PC.
4. Crear `C:\bbspos-data` y permitir a `bbspos` lectura/escritura:
   - `C:\bbspos-data\config`
   - `C:\bbspos-data\backups`
   - `C:\bbspos-data\logs`
   - `C:\bbspos-data\state`
   - `C:\bbspos-data\run`
5. Configurar energía para que el equipo no se suspenda mientras opera.

## 4. Obtener el código e instalar dependencias

```powershell
git clone <url-del-repo> C:\bbspos
Set-Location C:\bbspos
corepack enable
corepack pnpm install
```

No copiar `node_modules` de la PC anterior. Instalar dependencias en la PC nueva.

## 5. Configurar entorno y base limpia

1. Crear los archivos `.env` necesarios siguiendo la guía del repo (`packages/db/prisma/.env` o el `.env` que use cada app) con `DATABASE_URL=file:C:/bbspos-data/bbspos.db` o la ruta acordada. No reutilizar secretos de sesión de la PC anterior; generar uno nuevo.
2. Generar Prisma Client:

```powershell
corepack pnpm --filter @bbspos/db generate
```

3. Aplicar todas las migraciones sobre la base nueva (no usar `migrate dev`):

```powershell
cd packages\db
npx prisma migrate deploy
cd ..\..
```

En las pruebas en base temporal limpia se aplicaron correctamente las migraciones del repo. Verificar que el comando termine sin errores antes de importar el catálogo.

4. No ejecutar `pnpm db:seed` si se va a importar el catálogo del bundle; la importación reemplaza el catálogo.

## 6. Importar el catálogo

1. Colocar el bundle en una ruta local de la PC nueva, por ejemplo `C:\bbspos-transfer\bundle-catalogo`.
2. Verificar que el bundle sea el definitivo y que su `catalogSha256` coincida con el registrado en origen.
3. Detener cualquier servicio de BBSPOS antes de importar.
4. Importar sobre la base limpia:

```powershell
node packages\db\scripts\import-catalog.mjs `
  --bundle=C:\bbspos-transfer\bundle-catalogo `
  --db=C:\bbspos-data\bbspos.db `
  --public-dir=C:\bbspos\apps\store\public `
  --replace `
  --confirm-replace=REEMPLAZAR
```

5. Verificar:

```powershell
node packages\db\scripts\verify-catalog-transfer.mjs `
  --bundle=C:\bbspos-transfer\bundle-catalogo `
  --db=C:\bbspos-data\bbspos.db `
  --public-dir=C:\bbspos\apps\store\public
```

Debe terminar con código 0. Revisar en la base que no existan usuarios, pedidos, caja, clientes, lealtad, reservas, holds, `PrinterConfig`, `PaymentConfig` ni `CustomerBenefitRule` importados.

Para el detalle del bundle, conteos esperados y pruebas, ver `INFORME_TRANSFERENCIA_CATALOGO_MENU.md`.

## 7. Configurar IP y TLS nuevo

1. Editar `server.config.json` con el host/IP definitivo de la PC nueva.
2. Ajustar las URLs que usan las apps/tablets si cambia la IP.
3. Generar certificados nuevos fuera del repo:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\setup-tls.ps1 `
  -HostName 192.168.1.30 `
  -DnsName bubba.local,localhost `
  -IpAddress 192.168.1.30,127.0.0.1
```

Usar la IP/nombre reales de la PC nueva. Si la cuenta `bbspos` no existía al ejecutarlo, volver a ejecutar con `-Force` después de crearla para aplicar ACL, o revisar permisos con `icacls`.

4. Validar:

```powershell
node scripts\check-tls.mjs
```

5. Abrir solo los puertos HTTPS necesarios en el firewall desde red privada.
6. Instalar `rootCA.pem` en tablets, celulares y equipos clientes.

Detalle completo en `PLAN_SEGURIDAD_TLS_WINDOWS11.md`.

## 8. Compilar las cuatro apps

```powershell
corepack pnpm -r typecheck
corepack pnpm -r build
```

No continuar si falla typecheck o build. En la validación de desarrollo las cuatro apps compilaron correctamente.

## 9. Configurar respaldo y watchdog como tareas S4U

Ejecutar como administrador en la PC nueva:

```powershell
# Simular primero
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install-backup-task.ps1 -WhatIf
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install-watchdog-task.ps1 -WhatIf

# Registrar
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install-backup-task.ps1 `
  -Account bbspos -Time 02:00 -RetentionDays 14 -MinFreeMb 500
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install-watchdog-task.ps1 -Account bbspos
```

Verificar que ambas tareas usen la cuenta `bbspos` con tipo S4U y que estén configuradas para ejecutarse aunque no haya sesión iniciada. Configurar `externalDir` en el respaldo si hay disco externo/red según el plan de respaldo.

## 10. Primer arranque y pruebas

1. Arrancar manualmente con `scripts\prod-start.ps1` o `scripts\prod-start.bat`.
2. Verificar apps por HTTP local y por HTTPS vía proxy.
3. Verificar login, catálogo, imágenes, impresión y flujos de pedido/cobro en la PC nueva.
4. Revisar `node scripts\watchdog.mjs --status` y logs.
5. Programar un reinicio de prueba sin sesión iniciada y confirmar que watchdog y servicios vuelven a levantarse.
6. Ejecutar un respaldo manual y verificar su integridad.
7. **Antes de abrir**, ejecutar la prueba real de restauración y rollback indicada en `PLAN_RESPALDO_Y_RECUPERACION.md`. No abrir si esa prueba no pasó.

## 11. Cierre y documentación

- Registrar IP, hostname, rutas, hash del bundle, fecha de importación, conteos verificados, resultado de TLS y de la prueba de restauración en `CHECKLIST_PUESTA_EN_MARCHA.md` y en el informe final.
- Guardar el bundle de catálogo como respaldo de configuración.
- No versionar claves, PEM, `.env` ni la base de datos.
- Mantener la base y los respaldos fuera del repo.

## 12. Pendientes propios de la PC nueva

- Verificar en hardware real: auto-login, BitLocker/TPM, tareas S4U sin sesión, reinicio completo, firewall, impresoras y tablets.
- Ejecutar restauración/rollback real en un entorno aislado o en la PC nueva antes de abrir.
- Repetir las pruebas negativas de TLS y la prueba de ruta `../` del manifiesto del catálogo si se requiere evidencia literal completa.
