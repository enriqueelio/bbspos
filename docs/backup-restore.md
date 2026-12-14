# Backup y restauración de la base

Producción usa SQLite en `C:\bbspos-data\bbspos.db` (definido por `DATABASE_URL` en
`packages/db/prisma/.env`). La base de desarrollo `packages/db/prisma/dev.db`
queda aparte y no se toca con estos procedimientos.

## Backups automáticos

- Carpeta: `C:\bbspos-data\backups`
- Formato: `bbspos-YYYYMMDD-HHMMSS.db`
- Tarea de Windows: `BBSPOS Backup DB`, todos los días a las **02:00**
- Retención: **14 días** (solo borra archivos `bbspos-*.db`; los `dev-*.db` manuales no se tocan)
- Log: `C:\bbspos-data\backups\backup.log`
- Se hace con `VACUUM INTO` (snapshot consistente aunque las apps estén abiertas)
  y se verifica con `PRAGMA integrity_check` + conteo de pedidos.

Comandos útiles:

```powershell
# Listar backups
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\list-backups.ps1

# Backup manual inmediato
scripts\backup-db.bat

# Ver qué contiene un backup
node packages\db\scripts\verify-db.mjs "C:\bbspos-data\backups\bbspos-20261211-151040.db"
```

La tarea corre como el usuario actual con `LogonType: Interactive`. Si el
servidor cierra sesión, no se ejecuta. Para que corra siempre, registrarla como
"ejecutar aunque el usuario no haya iniciado sesión" o como SYSTEM (requiere
permisos de administrador).

## Restaurar desde el admin

El admin tiene la página **Configuración → Base de datos** (`/database`):

- Lista las copias disponibles con tamaño y fecha.
- Permite crear una copia inmediata sin detener las apps. El diálogo sugiere
  `C:\bbspos-data\backups`, pero acepta otra ruta absoluta. El botón
  "Buscar..." abre un explorador de carpetas del servidor (unidades, subir de
  nivel, elegir carpeta), útil también cuando el admin se usa desde otra PC de
  la red. La copia principal siempre se guarda en la carpeta de backups del
  admin para poder restaurarla desde la lista; si eliges otra carpeta, se guarda
  una copia adicional allí.
- Permite restaurar una copia. **Solo el Super Admin** puede hacerlo.
- "Programar restauración" deja la solicitud en
  `C:\bbspos-data\restore-request.json`. Se aplica en el siguiente arranque de
  los servidores.
- "Reiniciar y aplicar ahora" detiene y vuelve a iniciar todo el sistema. La
  página se desconecta unos segundos.

Equivalente manual para aplicar una restauración pendiente:

```powershell
scripts\restart-prod.bat
```

## Restaurar un backup por script

El script detiene los servidores, verifica el backup, **respalda la base actual**
(por si la restauración fue un error), reemplaza la base y verifica la copia
restaurada. Nada se borra sin haber guardado antes el estado actual.

```powershell
# 1. Elegir el backup
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\list-backups.ps1

# 2. Restaurar (sin arrancar servidores)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\restore-db.ps1 `
  -Backup "C:\bbspos-data\backups\bbspos-20261211-151040.db"

# 3. Arrancar cuando el host esté decidido
scripts\prod-start.bat
```

También se puede restaurar y arrancar en un solo paso con `-Start`, pero
`prod-start` necesita el host/certificado correcto:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\restore-db.ps1 `
  -Backup "C:\bbspos-data\backups\bbspos-20261211-151040.db" -Start
```

Importante: todo lo registrado entre la fecha del backup y la restauración se
pierde. El script guarda ese estado en un backup nuevo antes de reemplazar.

## Empezar producción con ventas en cero

`reset-sales` elimina pedidos y todo el movimiento transaccional, pero conserva
usuarios, catálogo, categorías, platillos, reglas de lealtad y configuración.
Antes de ejecutar hace un backup automático.

```powershell
# 1. Ver qué se va a borrar (no modifica nada)
scripts\reset-sales.bat

# 2. Ejecutar conservando clientes (métricas y saldo en cero)
scripts\reset-sales.bat --yes

# 3. O ejecutar borrando también los clientes de prueba
scripts\reset-sales.bat --yes --purge-customers

# 4. Opcional: borrar también la planificación histórica de almuerzos
scripts\reset-sales.bat --yes --reset-lunch
```

Qué deja en cero:

- `Order`, `OrderItem`, `OrderItemTopping` (la numeración visible vuelve a #1)
- `CustomerLedger`, `CashClose`, `CashMovement`, `CustomerReward`
- `LunchHold` y `DailyReportLog`
- Métricas de `Customer` (`totalVisits`, `totalSpent`, `points`, `lastVisitAt`)
- `CustomerAccount.balance`

Verificación después del reset:

```powershell
node packages\db\scripts\verify-db.mjs C:\bbspos-data\bbspos.db
```

Debe mostrar `orders: 0` y `ledger: 0`.

## Cambiar horario o retención

Editar y volver a ejecutar el instalador de la tarea:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install-backup-task.ps1 `
  -Time "03:30" -RetentionDays 30 -BackupDir "C:\bbspos-data\backups"
```
