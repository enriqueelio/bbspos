# AGENTS.md

## Proyecto

Monorepo pnpm `bbspos`: POS de té (Bubble Tea). Apps Next.js: `apps/admin` (3001), `apps/cajero` (3002), `apps/mesero`, `apps/store`. Paquetes: `packages/db` (Prisma + SQLite), `packages/types`, `packages/ui`, `packages/config`. Usuario trabaja en español.

## Convenciones

- Migraciones Prisma: escribir SQL a mano y aplicar con `npx prisma migrate deploy` (NO `migrate dev`: es interactivo y falla en este entorno).
- `prisma generate` requiere matar todos los procesos node (workers tsx, dev servers) o falla con EPERM.
- Zona horaria fija `America/La_Paz` (UTC-4). En SQLite, `createdAt` se guarda como entero ms → usar `date("createdAt" / 1000, 'unixepoch', '-4 hours')` en SQL raw.
- Ticket visible = `daySeq` diario (#001...); `seq` es únicamente global. Mostrar `daySeq ?? seq`.
- Estados de pedido en BD: `RECIBIDO`, `ACEPTADO`, `ENTREGADO`, `ANULADO`. Cobrado = `paidAt`, entregado = `deliveredAt`.
- Atribución de venta: `Order.userId` = quien toma el pedido (puede ser un mesero); `Order.paidById` = cajero que cobra. El cierre de caja individual se basa en `paidById`; toda ruta de cobro debe poblarlo.
- `OrderItem` guarda IDs del catálogo (`menuItemId`, `menuItemOptionId`, `sizeId`, `flavorId`, `bobaTypeId`) además de los nombres snapshot; `OrderItemTopping` guarda `toppingId`. Toda ruta nueva de creación de pedidos debe poblarlos (necesario para inventario futuro).
- Antes de desplegar, validar las migraciones desde cero con una `DATABASE_URL` temporal y `prisma migrate deploy`, además de probarlas sobre una copia de la base real.

## Comandos

- `pnpm -r typecheck` · `pnpm -r lint` · `pnpm --filter @bbspos/cajero dev` (puerto 3002)
- Levantar servidores: `scripts\dev-store.bat` (3000), `scripts\dev-admin.bat` (3001), `scripts\dev-cajero.bat` (3002), `scripts\dev-mesero.bat` (3003) o `scripts\dev-all.bat` para los cuatro. Los individuales liberan su puerto, arrancan ocultos, esperan a que el puerto responda y abren el navegador; `dev-all.bat` levanta los cuatro sin abrir navegador. Logs en `%TEMP%\bbspos-<servidor>.log`; `_dev-launch.bat` es el helper que usan (acepta `BBSPOS_NO_OPEN=1` y `BBSPOS_NO_PAUSE=1` para automatizar).
- Cantidades y apartado de almuerzos: `pnpm --filter @bbspos/db verify:lunch` (o `verify:lunch-stock` / `verify:lunch-holds`). Son scripts de tsx contra `dev.db`: crean un plato propio y lo borran al terminar, nunca tocan platos reales.
- Sellos de tiempo invertidos: `pnpm --filter @bbspos/db fix:accepted-at` es dry-run y solo lista; escribe de verdad con `-- --apply`. Pone `acceptedAt = createdAt` en los pedidos entregados cuyo `acceptedAt` quedó después del `deliveredAt`.
- Cuenta corriente: `pnpm --filter @bbspos/db verify:cuenta` valida invariantes del modelo normalizado (saldo = libro, límites, etc.). `verify:customer-account` verifica integridad referencial completa tras migración.

## Nota

- La tabla de pedidos del admin usa CVA (`apps/admin/components/orders/statusVariants.ts`, adaptado del cajero, incluye `ANULADO` como estado visual). El pulso rojo del borde usa `animate-border-pulse`, definido en `apps/admin/app/globals.css`.
- La documentación operativa, planes, guías e informes vive en `docs/`; ver `docs/README.md` como índice.