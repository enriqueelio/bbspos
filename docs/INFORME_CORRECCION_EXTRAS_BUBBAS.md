# Informe de corrección — Cantidades de extras Bubbas en BBSPOS

- **Fecha:** 2026-12-30
- **Alcance:** Corrección del defecto de cantidades de extras en Cajero y propagación mínima del campo `qty` a los módulos que consumen pedidos, comandas y reportes.
- **Referencia:** `indicaciones/auditoria/PROMPT_CORRECCION_EXTRAS_BUBBAS_BBSPOS.md`
- **Estado de despliegue:** cambios implementados y validados en bases temporales/copia; **la base productiva aún no ha sido migrada**.

## 1. Resumen del defecto

Al seleccionar un producto con un extra repetido, el builder conservaba la cantidad pero el carrito, la persistencia y los cálculos posteriores trataban cada extra como una sola unidad.

Caso reproducido:

- Taro Extragrande: 35 Bs.
- Explosiva extra ×1: 5 Bs.
- Tapioca extra ×2: 4 Bs cada una.

Resultado incorrecto: **35 + 5 + 4 = 44 Bs** en carrito y base de datos, aunque el builder mostraba 48 Bs.

Resultado corregido: **35 + 5 + (4 × 2) = 48 Bs**, conservado en carrito, confirmación, pedido persistido, cobro, comanda y reportes.

## 2. Causa raíz identificada

1. `CartTopping` no contemplaba `qty`, por lo que la cantidad seleccionada de un extra se perdía al pasar del builder al carrito.
2. La clave de agrupación del carrito usaba solo los IDs de los extras; además, dos líneas con el mismo extra y distinta cantidad no se distinguían correctamente.
3. `sumToppings` y `pricePosItems` sumaban el precio del extra una sola vez, sin multiplicar por la cantidad.
4. `OrderItemTopping` no tenía columna `qty`, por lo que la base de datos no podía conservar la cantidad real.
5. Comandas, totales, vistas de pedidos y reportes asumían implícitamente una unidad por extra.
6. Existían fórmulas de cálculo duplicadas entre Cajero, Mesero, Store, Admin y reportes.

## 3. Archivos modificados

### Paquetes compartidos

- `packages/types/src/index.ts`
- `packages/types/src/index.test.ts`
- `packages/ui/src/components/cart/cart-item.tsx`
- `packages/ui/src/components/cart/cart-summary.tsx`

### Base de datos y migración

- `packages/db/prisma/schema.prisma`
- `packages/db/prisma/migrations/20261230120000_add_order_item_topping_qty/migration.sql` (nuevo)
- `packages/db/package.json`
- `packages/db/src/daily-report.ts`

### Cajero

- `apps/cajero/lib/order-pricing.ts` (nuevo)
- `apps/cajero/scripts/verify-cajero-extras.ts` (nuevo)
- `apps/cajero/actions/pos.ts`
- `apps/cajero/app/page.tsx`
- `apps/cajero/components/pos/pos-cart-store.ts`
- `apps/cajero/components/pos/pos-terminal.tsx`
- `apps/cajero/components/pos/pos-ticket-panel.tsx`
- `apps/cajero/components/queue-view.tsx`
- `apps/cajero/lib/mock-orders.ts`
- `apps/cajero/lib/printing.ts`

### Mesero

- `apps/mesero/actions/pos.ts`
- `apps/mesero/components/pos/open-orders-view.tsx`
- `apps/mesero/components/pos/pos-cart-store.ts`
- `apps/mesero/components/pos/pos-terminal.tsx`
- `apps/mesero/lib/order-pricing.ts`
- `apps/mesero/lib/printing.ts`
- `apps/mesero/scripts/verify-mesero-pricing.ts`

### Store

- `apps/store/app/actions/order.ts`
- `apps/store/app/build/build-client.tsx`
- `apps/store/lib/order-pricing.ts`
- `apps/store/lib/printing.ts`
- `apps/store/lib/store/cart-store.ts`

### Admin

- `apps/admin/app/(dashboard)/orders/orders-client.tsx`
- `apps/admin/app/(dashboard)/orders/page.tsx`
- `apps/admin/app/actions/orders.ts`
- `apps/admin/app/actions/print-report.ts`
- `apps/admin/app/api/reports/daily/route.ts`
- `apps/admin/app/api/reports/dashboard-summary/route.ts`
- `apps/admin/app/api/reports/slow-movers/route.ts`
- `apps/admin/app/api/reports/top-products/route.ts`
- `apps/admin/lib/printing.ts`

## 4. Cambios realizados

### Modelo de carrito y cálculo compartido

- Se añadió `qty` a `CartTopping` y el campo se propaga por builders, carritos y pedidos.
- Se centralizaron helpers en `@bbspos/types`:
  - `toppingSubtotal(unitPrice, qty)`.
  - `sumToppings(...)`.
  - `sumOrderItemToppings(...)`.
  - `orderItemUnitTotal(...)`.
  - `cartToppingsKey(...)`.
- La clave de carrito incluye la cantidad cuando es mayor que 1, de modo que Tapioca ×1 y Tapioca ×2 son líneas distintas.
- Los carritos persistidos en `localStorage` normalizan cantidades ausentes o inválidas a `1` para compatibilidad con datos históricos.

### Cajero

- `pricePosItems` se movió a `apps/cajero/lib/order-pricing.ts` y se convirtió en la única fuente de precios del servidor para pedidos de Cajero.
- El servidor:
  - Ignora precios, nombres y totales enviados por el cliente.
  - Obtiene precio base, opciones y extras desde la base de datos.
  - Valida que la cantidad del extra sea un entero positivo seguro.
  - Rechaza extras duplicados, IDs inexistentes y precios inválidos.
  - Persiste `toppingId`, `toppingName`, `unitPrice` y `qty`.
  - Calcula `(precio base + Σ precio extra × qty) × cantidad del ítem`.
- La interfaz muestra `xN` cuando la cantidad es mayor que 1 y multiplica el importe del extra por su cantidad.
- La cola, el ticket y la comanda usan el total recalculado con la cantidad de extras.

### Comandas

- Las comandas de Cajero, Mesero, Store y Admin agrupan extras por nombre sumando `qty` y calculan el subtotal como `unitPrice × qty`.
- Se muestra `2x + Tapioca extra` y `Bs 8,00`; para cantidad 1 se conserva el formato sin `1x`.
- No se modificó la separación entre **COCINA** y **CAFETERÍA** ni la lógica de estaciones del Mesero.

### Admin, Store y reportes

- Admin muestra `xN` y subtotales multiplicados en el detalle de pedidos y reimpresiones.
- Store muestra cantidades y subtotales correctos en carrito, checkout y comandas.
- Reportes actualizados:
  - `collectReportStats`: ingreso de extras multiplicado por `qty`.
  - Reporte diario: SQL de ingresos por toppings multiplicado por `qty`.
  - Top productos: `unitsSold` y `revenue` de toppings multiplicados por `qty`.
  - Slow movers: unidades e ingresos de toppings multiplicados por `qty`.
  - Dashboard summary y reporte imprimible: ingreso de toppings multiplicado por `qty`.

### Mesero

- Los cambios son mínimos y de compatibilidad de tipo:
  - Guarda `qty: 1` en extras nuevos.
  - Lee y muestra `qty` en pedidos y comandas.
  - Normaliza carritos persistidos con `qty` por defecto 1.
- No se modificaron pedidos, entregas, almuerzos, apartados, stock, cobros ni separación de estaciones.

## 5. Modificaciones al modelo de datos

Se amplió `OrderItemTopping`:

```prisma
qty Int @default(1)
```

- La columna es obligatoria (`NOT NULL`) con valor por defecto `1`.
- Los registros históricos existentes quedan interpretados automáticamente como una unidad.
- No se modificaron ni eliminaron datos, IDs, relaciones ni precios de catálogo.
- La compatibilidad se mantiene con los campos existentes `toppingId`, `toppingName` y `unitPrice`.

## 6. Migración creada y resultado de validación

Migración:

`packages/db/prisma/migrations/20261230120000_add_order_item_topping_qty/migration.sql`

```sql
ALTER TABLE "OrderItemTopping" ADD COLUMN "qty" INTEGER NOT NULL DEFAULT 1;
```

### Validación desde cero

- `verify:cajero-extras` crea una base SQLite temporal nueva y ejecuta `prisma migrate deploy`.
- Se aplicaron todas las migraciones del proyecto (59 encontradas en el directorio) sin errores.
- El esquema resultante contiene `qty` y las pruebas de integración posteriores pasaron.

### Validación sobre copia de la base real

Copia usada: `C:/Users/lelio/AppData/Local/Temp/opencode/bbspos-extras/migration-real-copy.db`.

Conteos antes y después de aplicar la migración:

| Tabla | Antes | Después |
|---|---:|---:|
| `Order` | 23 | 23 |
| `OrderItem` | 51 | 51 |
| `OrderItemTopping` | 2 | 2 |
| `MenuItem` | 345 | 345 |
| `Topping` | 2 | 2 |
| `Category` | 20 | 20 |
| `User` | 4 | 4 |

Comprobaciones posteriores:

- `PRAGMA integrity_check`: `ok`.
- `OrderItemTopping.qty`: `INTEGER NOT NULL DEFAULT 1`.
- Las 2 filas históricas de `OrderItemTopping` quedaron con `qty = 1` (mínimo 1, máximo 1).
- `prisma migrate status`: **Database schema is up to date!** con las 59 migraciones reconocidas.
- La migración quedó registrada como `20261230120000_add_order_item_topping_qty`.

La base productiva no fue migrada durante este trabajo.

## 7. Pruebas ejecutadas y resultados

Todas las pruebas siguientes son **automatizadas o de integración sobre bases temporales/copia**, salvo que se indique lo contrario.

| Tipo | Comando / prueba | Resultado |
|---|---|---|
| Unitarias | `corepack pnpm --filter @bbspos/types test` | 24 pruebas aprobadas |
| Typecheck | `corepack pnpm -r typecheck` y `pnpm --filter @bbspos/cajero typecheck` | Sin errores |
| Lint | `corepack pnpm -r lint` | 0 errores; advertencias preexistentes en Admin (18) y Store (4) |
| Build | `corepack pnpm -r build` para Admin, Cajero, Mesero y Store | 4 apps compiladas correctamente |
| Integración Cajero | `corepack pnpm --filter @bbspos/db verify:cajero-extras` | **56 OK, 0 FAIL**, exit 0 |
| Persistencia SQLite | Casos E/F dentro de `verify:cajero-extras` | Aprobados |
| Comanda | Caso F dentro de `verify:cajero-extras`; `verify:mesero-printing` | Aprobados |
| Seguridad de precios | Caso G dentro de `verify:cajero-extras` | Aprobados |
| Regresión diaria | `collectReportStats` en `verify:cajero-extras` | Aprobados: extras 13 Bs, total 48 Bs, descuento 8 Bs |
| Migración | `migrate deploy` en base nueva; `migrate deploy` y `status` en copia real | Aprobados |
| Regresión Mesero | `verify:mesero` sobre copia desechable de la base migrada | Exit 0: pricing 31 OK, printing 11 OK, foundation sin errores |

### Detalle de `verify:cajero-extras`

- **A — Un extra:** 35 + 5 = 40 Bs; `qty=1` persistible.
- **B — Extra repetido:** 35 + 4×2 = 43 Bs; `qty=2`.
- **C — Varios extras:** 35 + 5 + 4×2 = 48 Bs; dos registros de topping.
- **D — Modificación de cantidad:** 39 Bs con Tapioca ×1 → 43 Bs con Tapioca ×2; claves de carrito distintas.
- **E — Persistencia:** pedido guardado y recuperado desde SQLite con totales y cantidades idénticos; actualización a ×1 y ×2; inserción histórica sin `qty` recibe valor 1.
- **F — Comanda:** Tapioca ×2 aparece una sola vez como `2x + Tapioca extra` con subtotal `Bs 8,00`; Explosiva ×1 aparece sin `1x`; total general `Bs 48,00`.
- **G — Seguridad:** se rechazan `qty` 0, negativa, decimal, string manipulada, extra duplicado, extra inexistente y `toppings` ausente; precios/nombres manipulados del cliente son ignorados y reemplazados por los de la BD.
- **H — Regresión:** bebida sin extras 35 Bs; extra individual 39 Bs; otro topping 38 Bs; plato sin extras ×2 a 140 Bs usando precio de BD.
- **Reporte y cobro:** ingreso por extras 13 Bs; cobro total 48 Bs; cobro dividido Efectivo 28 Bs + QR 20 Bs; descuento reportado 8 Bs; ingreso con descuento 88 Bs (48 + 40).

### Pruebas manuales y físicas

- **No se ejecutaron pruebas manuales de interfaz en navegador** para esta corrección.
- **No se ejecutó prueba física de impresión** de comanda.
- Motivo: los servidores están detenidos y la base productiva aún no tiene aplicada la migración. Deben realizarse como smoke test después de migrar y reiniciar.

## 8. Comparación de importes antes y después

Producto: Taro Extragrande 35 Bs + Explosiva ×1 5 Bs + Tapioca ×2 4 Bs c/u.

| Etapa | Antes | Después | Comprobación |
|---|---:|---:|---|
| Builder de Bubbas | 48 Bs | 48 Bs | Selección del builder |
| Carrito | 44 Bs | 48 Bs | `cartItemUnitTotal` y claves de carrito |
| Confirmación / precio servidor | 44 Bs | 48 Bs | `pricePosItems().total` |
| Base de datos (`Order.total`) | 44 Bs | 48 Bs | Pedido persistido y recuperado |
| Detalle de ítem | 44 Bs | 48 Bs | `orderItemUnitTotal` |
| Cobro | 44 Bs (derivado del total incorrecto) | 48 Bs | Reporte: Efectivo 28 + QR 20 |
| Registro / reporte de venta | extras 9 Bs; total 44 Bs | extras 13 Bs; total 48 Bs | `toppingsRevenue = 13`, `revenueTotal = 48` |
| Comanda | 44 Bs (derivado) | 48 Bs | Totales y líneas verificados en caso F |

Los importes “antes” de etapas posteriores al carrito son derivados del mismo cálculo defectuoso; los puntos confirmados directamente en la auditoría original fueron builder 48, carrito 44 y base de datos 44.

Desglose de extras:

| Extra | Cantidad | Precio unitario | Antes | Después |
|---|---:|---:|---:|---:|
| Explosiva extra | 1 | 5 Bs | 5 Bs | 5 Bs |
| Tapioca extra | 2 | 4 Bs | 4 Bs | 8 Bs |
| **Total extras** |  |  | **9 Bs** | **13 Bs** |

## 9. Verificación de comandas

Comprobado en el caso F del script de integración:

- Tapioca ×2: una sola línea `2x + Tapioca extra` con subtotal `Bs 8,00`.
- Explosiva ×1: `+ Explosiva extra` con subtotal `Bs 5,00` (sin `1x`).
- Total general: `Bs 48,00`.
- No se duplican líneas de toppings agrupados.
- La regresión de impresión de Mesero pasó con 11 verificaciones OK, incluyendo la distribución por estación.
- La distribución **COCINA / CAFETERÍA** no fue alterada.

Pendiente: confirmación visual en impresión física después del despliegue.

## 10. Regresión de Cajero

- Los casos A–H de `verify:cajero-extras` pasaron: **56 OK, 0 FAIL**.
- Se validaron productos sin extras, extras individuales, otros toppings, platos de carta, cantidades de ítem, descuentos y cobro dividido.
- Se validó que el servidor recalcula precios y nombres desde la BD e ignora valores manipulados del cliente.
- Se validaron la persistencia, actualización de pedidos y lectura desde SQLite.
- La comanda de Cajero conserva el formato acordado y ahora multiplica correctamente cantidades de extras.
- Typecheck, lint y build de Cajero pasaron.

## 11. Regresión de Mesero

| Comprobación | Antes | Después |
|---|---|---|
| Typecheck | OK | OK |
| Lint | OK | OK |
| Build | OK | OK |
| `verify:mesero` | OK | OK (exit 0; pricing 31 OK, printing 11 OK, foundation sin errores) |

- La verificación final de Mesero se ejecutó contra una copia desechable de la base real ya migrada, no contra producción.
- Los cambios en Mesero fueron únicamente de compatibilidad con `qty`; no se modificó lógica de pedidos, entregas, almuerzos, apartados, stock, cobros ni comandas.
- El tipo compartido fue revisado en todos sus consumidores antes de aplicar los cambios.

## 12. Riesgos o pendientes

1. **Migración de producción pendiente:** `C:/bbspos-data/bbspos.db` no contiene aún `qty` ni la migración `20261230120000_add_order_item_topping_qty`. No reiniciar los servidores con el código nuevo antes de aplicar la migración.
2. **Smoke test manual pendiente:** después de migrar, crear un pedido de prueba con Taro Extragrande + Explosiva ×1 + Tapioca ×2 y comprobar 48 Bs en carrito, confirmación, cobro, pedido guardado, reporte y comanda física.
3. **Endpoints HTTP de reportes Admin:** fueron actualizados, revisados y compilados, pero no se ejecutó una prueba HTTP autenticada de cada endpoint. El cálculo central de reporte diario sí tiene cobertura de integración en `verify:cajero-extras`.
4. **Incidencia operativa durante la validación:** una ejecución inicial de `verify:mesero` se realizó sin sobrescribir `DATABASE_URL` y apuntó a la base productiva. El script limpió sus registros de prueba; se comprobó que no quedaron pedidos, productos, categorías, carritos ni claves de idempotencia de prueba, y que la base no fue migrada. Solo cambió el timestamp del archivo. No repetir scripts de verificación contra producción; usar siempre una base temporal/copia.
5. **Límites comerciales:** no se inventaron topes nuevos. Se mantiene la validación de entero positivo seguro y las reglas existentes de UI/carrito; no se introdujo un máximo comercial por extra en Cajero porque no existía uno previo.
6. **Respaldo:** antes de migrar producción, crear un respaldo de `bbspos.db`.

## 13. Instrucciones para aplicar la migración en producción

Los servidores ya están detenidos con `scripts/stop-servers.ps1`. Antes de migrar, confirmar que no haya procesos usando la base.

Desde la raíz del proyecto (`C:\Users\lelio\Documents\bbspos`), en PowerShell:

```powershell
# 1) Respaldo de la base productiva (ajustar fecha si se desea)
Copy-Item -LiteralPath 'C:\bbspos-data\bbspos.db' `
  -Destination 'C:\bbspos-data\bbspos.db.bak-20261230' -Force

# 2) Aplicar la migración sobre producción
$env:DATABASE_URL='file:C:/bbspos-data/bbspos.db'
node packages/db/node_modules/prisma/build/index.js migrate deploy `
  --schema packages/db/prisma/schema.prisma

# 3) Confirmar estado
node packages/db/node_modules/prisma/build/index.js migrate status `
  --schema packages/db/prisma/schema.prisma
```

Resultado esperado:

- Se aplica `20261230120000_add_order_item_topping_qty`.
- `migrate status` informa base de datos actualizada.
- La tabla `OrderItemTopping` contiene `qty INTEGER NOT NULL DEFAULT 1`.

Después:

1. Iniciar servidores con los scripts habituales (`scripts\dev-all.bat` o individuales).
2. Verificar en Cajero el caso de 48 Bs en carrito, cobro y comanda.
3. Verificar que un pedido histórico con extras siga mostrando sus importes correctamente (equivale a `qty=1`).
4. Verificar una comanda física y los reportes de Admin.
5. No ejecutar `verify:cajero-extras` ni `verify:mesero` contra producción; ya existen sus equivalentes seguros con base temporal/copia.

## 14. Veredicto final

**Aprobado técnicamente para despliegue, con migración de producción pendiente.**

Cumplimiento de criterios críticos:

- Caso original calcula **48 Bs** en carrito, servidor, persistencia, cobro, reporte y comanda: **sí**.
- Cantidades de extras se guardan y recuperan correctamente: **sí**.
- Comandas muestran cantidades reales: **sí** (formato automatizado; falta impresión física).
- No hay diferencias entre builder, carrito, pedido y cobro: **sí** en pruebas automatizadas/integración.
- Productos sin extras y otros extras siguen funcionando: **sí**.
- Cajero supera regresión: **sí** (56 OK, 0 FAIL).
- Mesero conserva comportamiento y supera comprobaciones: **sí**.
- Migración probada sobre base temporal y copia de la real: **sí**.
- Base productiva migrada: **no todavía**; es el único paso operativo pendiente antes de reiniciar con el código nuevo.
