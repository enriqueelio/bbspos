# INFORME DE IMPLEMENTACIÓN — BBSPOS MESERO

## 1. Resumen ejecutivo

Se completó la implementación de las correcciones F-01 a F-08 y la integración de almuerzos/comandas M-01 a M-05 en `apps/mesero`, manteniendo a Mesero sin funciones de cobro y reutilizando la fuente de verdad de `packages/db` y la lógica de comandas de Cajero.

Los cambios principales fueron:

- Priceo y validación canónica en servidor (`apps/mesero/lib/order-pricing.ts`), sin confiar en nombres, precios ni categorías enviados por el cliente.
- Carrito identificado y asociado a un usuario en BD (`CartSession`), con ownership obligatorio en catálogo, holds, sync, creación y rondas.
- Idempotencia persistente para creación de pedidos y rondas (`OrderIdempotency`), con replay que no duplica pedidos ni reimprime.
- Revalidación de sesión activa y rol de pedidos en JWT, middleware y server actions.
- Cola serializada de operaciones de holds y bloqueo de envíos mientras hay apartados pendientes.
- Conteo de almuerzos F-06 corregido para platos homónimos y renombres, usando `menuItemId` y fallback legado solo para ítems sin ID.
- Comandas separadas por estación (`COCINA` / `CAFETERIA`) usando los helpers compartidos de `packages/db/src/comandas.ts`, con formato y agrupación reutilizados por Cajero.

La migración nueva fue validada desde una base vacía y sobre una copia de la base real; se realizó backup antes de aplicarla a `C:/bbspos-data/bbspos.db`.

## 2. Estado inicial encontrado

- `apps/mesero/actions/pos.ts` priceaba pedidos con lógica local que confiaba en nombres/precios del cliente y no validaba completamente catálogo, opciones, toppings, salsas ni categorías activas.
- No existía identidad de carrito respaldada en BD; un `cartId` podía ser manipulado por otro usuario.
- Creación de pedidos y rondas no tenía idempotencia persistente; reintentos por doble clic o red podían duplicar pedidos.
- La sesión de Mesero no revalidaba completamente contra BD ni restringía el rol en middleware/acciones.
- El stock de almuerzos agrupaba ventas por nombre de plato, mezclando platos homónimos o renombres.
- Las comandas de Mesero imprimían un solo documento sin separar Cocina y Cafetería.
- El árbol de trabajo ya contenía cambios ajenos de cierre de caja (Cajero, `CashMovement`, `packages/types`). Se preservaron y no se revirtieron.

## 3. Arquitectura y servicios reutilizados

- **Prisma/SQLite**: única fuente de verdad para usuarios, catálogo, almuerzos, holds, pedidos y comandas.
- **`packages/db/src/menu-day.ts`**: cálculo de stock y ventas de almuerzos reutilizado por Mesero/Cajero, corregido para F-06.
- **`packages/db/src/lunch-holds.ts`**: holds con TTL 20 minutos, cupos y límites de jornada reutilizados sin duplicar reglas.
- **`packages/db/src/comandas.ts`**: agrupación por estación compartida entre Mesero y Cajero (`getComandaStationMap`, `stationForComandaItem`, `groupComandaItemsByStation`, `hasSharedComandaStations`).
- **`packages/db/src/cart-ownership.ts`**: ownership de carrito en BD.
- **`packages/db/src/idempotency.ts`**: máquina de idempotencia, hash estable, replay y reintentos ante concurrencia SQLite.
- **`apps/mesero/lib/order-pricing.ts`**: servicio de priceo canónico de Mesero sobre catálogo real.
- **`@bbspos/types`**: `KitchenStation`, `FlavorCategory`, `BUSINESS_TIME_ZONE` y tipos de carrito; no se añadieron reglas comerciales nuevas al paquete.

## 4. Archivos modificados

- `packages/db/prisma/schema.prisma` — modelos `CartSession` y `OrderIdempotency`; preservados los cambios ajenos de `CashMovement`.
- `packages/db/src/index.ts` — exportaciones nuevas.
- `packages/db/src/lunch-holds.ts` — normalización/validación de `cartId`, `menuItemId`, cantidades y límites; uso de `ownedCartId`.
- `packages/db/src/menu-day.ts` — F-06: ventas por `menuItemId` con fallback legado solo para `menuItemId: null`.
- `packages/db/package.json` — scripts `verify:mesero` y `verify:mesero-printing`.
- `apps/mesero/lib/session.ts` — `getActiveOrderUser`, `getRequiredSession`, revalidación de sesión.
- `apps/mesero/lib/auth.ts` — autorización por rol activo, revalidación de JWT, cookie `mesero.session-token`, normalización de `username`.
- `apps/mesero/middleware.ts` — exige identidad y rol de pedidos.
- `apps/mesero/app/actions/auth.ts` — `ensureOrderAccess` contra usuario activo.
- `apps/mesero/lib/cart-id.ts` — claves/cookies de carrito por owner y migración del storage legado.
- `apps/mesero/components/pos/pos-cart-store.ts` — carrito por owner y `cartId` del snapshot.
- `apps/mesero/actions/lunch-stock.ts` — ownership, validación y límites en holds/sync/release/reconcile.
- `apps/mesero/actions/pos.ts` — catálogo con cookie por usuario, priceo canónico, idempotencia, ownership, impresión de comandas y estado `printStatus`.
- `apps/mesero/components/pos/pos-terminal.tsx` — cola de holds, guards de envío/limpieza, estados pendientes e idempotencia cliente.
- `apps/mesero/lib/printing.ts` — comandas por estación, títulos `COMANDA COCINA/CAFETERIA`, `printComandas`, zona horaria fija `America/La_Paz`.
- `apps/cajero/lib/printing.ts` — reutilización de helpers compartidos de estaciones; no se modificó la lógica comercial de cobro. El archivo ya tenía cambios ajenos de cierre de caja, preservados.

## 5. Archivos nuevos

- `packages/db/src/cart-ownership.ts`
- `packages/db/src/comandas.ts`
- `packages/db/src/idempotency.ts`
- `packages/db/prisma/migrations/20261228160000_cart_session_order_idempotency/migration.sql`
- `packages/db/scripts/verify-mesero-foundation.ts`
- `apps/mesero/lib/session-access.ts`
- `apps/mesero/lib/order-pricing.ts`
- `apps/mesero/scripts/verify-mesero-pricing.ts`
- `apps/mesero/scripts/verify-mesero-printing.ts`
- `INFORME_IMPLEMENTACION_MESERO.md`

## 6. Migraciones realizadas

- Migración nueva: `20261228160000_cart_session_order_idempotency`.
  - Crea `CartSession` (`cartId` PK, `userId`, timestamps).
  - Crea `OrderIdempotency` (`scope`, `key`, `userId`, `requestHash`, `responseJson`, timestamps) con unicidad `(scope, userId, key)`.
- Validación desde base vacía: `prisma migrate deploy` aplicó las 58 migraciones correctamente.
- Validación sobre copia de la base real: aplicada correctamente.
- Backup previo de la base real: `C:\bbspos-data\backups\bbspos-20261228-160942.db` (integridad `ok`, 21 pedidos).
- Aplicación en base real: `prisma migrate deploy` aplicó solo `20261228160000_cart_session_order_idempotency` correctamente.
- No se modificaron datos históricos ni la lógica de `CashMovement`.

## 7. Hallazgos corregidos

### F-01 — Validación de producto desde servidor
- El servidor recalcula nombre, categoría, precio, opción, toppings y disponibilidad desde BD.
- Se validan categorías activas, días activos, almuerzo vigente para hoy, opciones obligatorias/ajenas y salsas de alitas mixtas.

### F-02 — Integridad de carrito y apartados
- `ensureCartOwned` registra el carrito al primer uso y rechaza uso por otro usuario.
- `cartId` por owner en localStorage/cookie evita colisiones entre usuarios.
- Holds, sync, release, reconciliación, creación y rondas usan `ownedCartId`.
- Cantidades y límites se validan en servidor.

### F-03 — Opciones y precios
- Precios de platos, opciones, bebidas, tamaños, boba y toppings se toman de BD.
- Se rechazan combinaciones sabor/categoría inválidas, toppings no disponibles, opciones ajenas y precios no configurados.
- Se aplican límites de líneas, unidades, toppings y cantidad por línea.

### F-04 — Idempotencia
- `createPosOrder` y `addOrderRound` reciben `clientRequestId`.
- Se usa `runIdempotent` con hash estable de la solicitud.
- Replay devuelve la respuesta guardada sin volver a ejecutar negocio ni reimprimir.
- Misma clave con datos distintos devuelve conflicto; concurrencia SQLite se reintenta.

### F-05 — Concurrencia
- La terminal serializa operaciones de holds con cola y deshabilita controles mientras hay pendientes.
- Se evita enviar mientras hay holds en vuelo.
- La clave de idempotencia se reutiliza en reintentos idénticos y se limpia al cambiar el payload, vaciar o completar.

### F-06 — Identificadores estables
- Las ventas de almuerzo se agrupan por `menuItemId`; solo ítems legados con `menuItemId: null` usan nombre.
- `lunchDemand` del priceo canónico usa el ID y nombre reales del plato.
- El stock de platos homónimos ya no mezcla ventas ligadas a otro plato.

### F-07 — Sesión y permisos
- `authorize` rechaza usuarios inactivos y roles sin acceso a pedidos.
- JWT y `getRequiredSession` revalidan usuario activo/rol contra BD.
- Middleware exige identidad y rol autorizado.
- Server actions de pedidos y almuerzos exigen sesión activa.

### F-08 — Comandas Cocina/Cafetería
- Bebidas armadas van a `CAFETERIA`; platos usan `Category.station` con `COCINA` por defecto.
- Se imprime una comanda por estación con productos.
- Órdenes compartidas imprimen subtotal por estación y total general.
- Títulos incluyen estación y ronda; fechas/horas usan `America/La_Paz`.

### M-01 — Almuerzos en Mesero
- Mesero consume cupos/holds existentes y pricea demanda por ID de plato.
- Se mantiene corte de las 16:00 y TTL de apartados de `packages/db`.

### M-02 — Comandas Cocina/Cafetería
- Implementado en `apps/mesero/lib/printing.ts`, reutilizando helpers compartidos.
- Mesero y Cajero comparten el mismo enrutamiento por estación.

### M-03 — Entrega antes del cobro
- Mesero mantiene `deliverOrder` para marcar `ENTREGADO` sin cobrar; no se introdujo ninguna ruta de pago en Mesero.

### M-04 — Compatibilidad con Cajero
- Los pedidos de Mesero guardan IDs de catálogo (`menuItemId`, opción, size/flavor/boba/topping) vía priceo canónico.
- Mesero no llama acciones de cobro de Cajero y comparte la misma BD/fuente de verdad de almuerzos y comandas.

### M-05 — Mesero sin funciones de cobro
- No se añadieron botones, acciones ni endpoints de pago/caja.
- El único uso de `paidAt` en Mesero es lectura para estado visual existente.

## 8. Funcionalidades implementadas

- Creación de pedidos con priceo y validación canónica en servidor.
- Creación de rondas sobre pedidos existentes con priceo canónico.
- Idempotencia secuencial y concurrente para pedidos/rondas.
- Carrito identificado por usuario y protegido contra uso cruzado.
- Holds/sync/release/reconciliación de almuerzos con ownership y límites.
- Revalidación de sesión/rol en auth, middleware y acciones.
- Comandas separadas por Cocina/Cafetería, con subtotales para pedidos compartidos.
- Reimpresión de comandas usando la misma agrupación por estación.
- Verificación de stock F-06 por `menuItemId`.

## 9. Integración con Cajero

- Mesero y Cajero comparten `packages/db/src/menu-day.ts`, `lunch-holds.ts` y `comandas.ts`.
- `apps/cajero/lib/printing.ts` fue refactorizado únicamente para consumir los helpers compartidos de estación.
- No se cambió la lógica de cobro, cierre de caja ni movimientos de caja.
- Los cambios ajenos ya presentes en Cajero, `CashMovement` y `packages/types` se preservaron intactos.
- Pendiente: regresión funcional completa de Cajero en navegador; esta ronda solo ejecutó typecheck/lint de Cajero y build de Mesero.

## 10. Seguridad y validaciones

- Sesión revalidada contra BD en cada request sensible; usuario inactivo o rol no autorizado pierde acceso.
- Cookie de sesión propia de Mesero (`mesero.session-token`).
- `cartId` validado por patrón y asociado a `userId`; no se acepta carrito ajeno.
- Precios, nombres, categorías y disponibilidad nunca se confían del cliente.
- Idempotencia evita duplicados y detecta reutilización de clave con payload distinto.
- Validaciones de cantidades/límites en holds, priceo y creación de pedidos.
- Sin rutas de pago ni movimientos de caja en Mesero.

## 11. Pruebas ejecutadas

- `corepack pnpm --filter @bbspos/db typecheck` — OK.
- `corepack pnpm --filter @bbspos/mesero typecheck` — OK.
- `corepack pnpm --filter @bbspos/cajero typecheck` — OK.
- `corepack pnpm --filter @bbspos/db lint` — OK.
- `corepack pnpm --filter @bbspos/mesero lint` — OK.
- `corepack pnpm --filter @bbspos/cajero lint` — OK.
- `corepack pnpm --filter @bbspos/db verify:mesero` — OK:
  - `verify-mesero-foundation.ts`: 32/32 OK.
  - `verify-mesero-pricing.ts`: 31/31 OK.
  - `verify-mesero-printing.ts`: 9/9 OK.
- `corepack pnpm --filter @bbspos/db verify:lunch` — `verify-lunch-stock.ts`: 17/17 OK; `verify-lunch-holds.ts` se detuvo por corte real de las 16:00 en `America/La_Paz` (hora de ejecución 16:10), no por fallo de lógica.
- `corepack pnpm --filter @bbspos/mesero build` — OK (Next.js 15.5.23, compilación, lint/typecheck de build y generación de 6 páginas).
- Migración desde base vacía con `prisma migrate deploy` — OK (58/58 migraciones).
- Migración sobre copia de base real — OK.
- Backup de base real — OK (integridad `ok`).

## 12. Resultados reales de cada prueba

- Ownership/idempotencia/comandas/F-06: todas las aserciones OK, incluyendo:
  - rechazo de carrito ajeno,
  - replay secuencial sin nueva ejecución,
  - conflicto por misma clave con payload distinto,
  - ejecución concurrente única,
  - separación Cocina/Cafetería y comanda compartida,
  - ventas F-06 de platos homónimos por ID (A=5, B=2) con legado solo para ítems sin ID.
- Priceo canónico: todas las aserciones OK, incluyendo:
  - nombre/precio canónicos,
  - rechazo de cantidad 0/101 y carrito vacío,
  - disponibilidad y categoría inactiva,
  - opciones obligatorias y precio de opción,
  - salsas mixtas canonicalizadas,
  - demanda de almuerzo agrupada por ID,
  - bebida con precio base/topping canónicos y rechazo de combinaciones inválidas.
- Formato de comandas: 9/9 OK, incluyendo título por estación/ronda, hora de reserva en La Paz, fecha local, ítems filtrados, subtotal por estación y total general.
- Stock de almuerzos (`verify-lunch-stock`): 17/17 OK.
- `verify-lunch-holds`: no se completó en esta ejecución porque las 16:10 de La Paz ya superan el corte de las 16:00; no se declaró como superada.
- Build de Mesero: OK; no se ejecutó prueba de dispositivo real ni impresión física.

## 13. Pruebas pendientes

- Ejecutar `verify:lunch-holds` antes de las 16:00 (hora `America/La_Paz`) o con reloj controlado para validar la suite completa en horario abierto.
- Prueba manual en navegador/dispositivo real:
  - login con usuario MESERO/CAJERO/ADMIN y rechazo de usuario inactivo/rol no autorizado,
  - expiración/renovación de sesión,
  - doble clic y reintentos de creación de pedido/ronda,
  - carrito propio frente a cookie/localStorage manipulado,
  - holds concurrentes en dos dispositivos,
  - entrega antes del cobro y posterior cobro en Cajero,
  - reimpresión de comanda.
- Prueba de impresión física: ancho real, acentos, títulos, corte de papel, cocina/cafetería, pedido compartido y ronda.
- Prueba en tablet/teléfono y con Wi-Fi local.
- Regresión funcional completa de Cajero y de cierre de caja (no ejecutada esta ronda; solo typecheck/lint).
- Verificar que todas las categorías usadas por platos tengan fila `Category` activa en la base operativa; el priceo ahora lo exige.

## 14. Riesgos conocidos

- El priceo canónico exige `Category` activa para platos; categorías legadas inexistentes o inactivas harán que el producto se rechace como no disponible.
- `ALMUERZO` exige `enMenuDelDia = true` y `menuDelDiaDate = hoy`; platos con configuración vencida se rechazan correctamente pero pueden requerir limpieza administrativa.
- El cliente debe enviar `clientRequestId` válido; llamadas directas sin clave fallan con mensaje de reintento.
- SQLite puede devolver bloqueos bajo alta concurrencia; se añadieron reintentos, pero la validación real en dos dispositivos sigue pendiente.
- Los archivos de Cajero y cierre de caja ya estaban modificados por trabajo ajeno; cualquier integración posterior debe preservar esos cambios.
- La impresión física no puede considerarse validada solo con el test de formato.

## 15. Decisiones que requieren aprobación

- Confirmar los títulos de comanda (`COMANDA COCINA #NNN`, `COMANDA CAFETERIA #NNN`, `COMANDA RONDA ...`) y el subtotal por estación/total general en pedidos compartidos como formato operativo definitivo.
- Confirmar que todo plato del catálogo tendrá una fila `Category` activa y que los almuerzos tendrán fecha vigente; esta validación es más estricta que el comportamiento anterior.
- Confirmar que `clientRequestId` es obligatorio para todos los clientes de creación/rondas.
- Confirmar que no se implementa `DELIVERY` en esta etapa (se mantiene la restricción actual de solo `MESA`/`LLEVAR`).

## 16. Instrucciones para probar en un dispositivo real

1. Ejecutar `scripts\dev-mesero.bat` y `scripts\dev-cajero.bat` en la misma red local.
2. Abrir Mesero en la tablet/teléfono, iniciar sesión con usuario activo autorizado.
3. Crear un pedido con platos de categorías de Cocina y una bebida/topping; verificar que se impriman dos comandas y que los totales coincidan con el ticket.
4. Repetir el envío con doble clic o recarga de red; confirmar que no se duplica el pedido y que el reintento devuelve el mismo resultado.
5. Probar un almuerzo con cupo asignado: apartar, refrescar, intentar enviar y verificar descuento/liberación; probar con dos dispositivos para el mismo cupo.
6. Intentar usar un carrito/cookie de otro usuario y confirmar el rechazo.
7. Entregar el pedido desde Mesero y luego cobrarlo en Cajero; verificar que el cobro solo ocurra en Cajero.
8. Reimprimir una comanda desde Mesero y confirmar que se mantiene la separación Cocina/Cafetería.
9. Ejecutar `corepack pnpm --filter @bbspos/db verify:mesero` antes de la jornada y `verify:lunch-holds` antes de las 16:00 de La Paz.

## Tabla de control

| ID | Hallazgo / Funcionalidad | Estado | Evidencia |
|---|---|---|---|
| F-01 | Validación de producto desde servidor | COMPLETADO | `order-pricing.ts`; 31/31 aserciones `verify-mesero-pricing`; typecheck/build Mesero |
| F-02 | Integridad de carrito y apartados | COMPLETADO | `cart-ownership.ts`, `ensureCartOwned`, `ownedCartId`; pruebas de ownership en `verify-mesero-foundation`; holds con límites validados |
| F-03 | Opciones y precios | COMPLETADO | Priceo de platos/opciones/bebidas/toppings/salsas; 31/31 en `verify-mesero-pricing` |
| F-04 | Idempotencia | COMPLETADO | `idempotency.ts`; replay secuencial, conflicto y concurrencia única en `verify-mesero-foundation`; integración en `actions/pos.ts` |
| F-05 | Concurrencia | COMPLETADO | Cola `queueHoldOp` y guards en `pos-terminal.tsx`; prueba concurrente de idempotencia; build Mesero |
| F-06 | Identificadores estables | COMPLETADO | `menu-day.ts` + `lunchDemand` por ID; pruebas F-06 en foundation y `verify-lunch-stock` 17/17 |
| F-07 | Sesión y permisos | COMPLETADO | `session-access.ts`, `auth.ts`, `session.ts`, `middleware.ts`; typecheck/build Mesero |
| F-08 | Comandas Cocina/Cafetería | COMPLETADO | `printing.ts` + `comandas.ts`; `verify-mesero-printing` 9/9; build Mesero |
| M-01 | Almuerzos en Mesero | COMPLETADO | `actions/lunch-stock.ts`, priceo canónico, holds/TTL; `verify-lunch-stock` 17/17; prueba de holds completa pendiente por corte de horario |
| M-02 | Comandas Cocina/Cafetería | COMPLETADO | `printComandas`, helpers compartidos y prueba de formato 9/9; impresión física pendiente |
| M-03 | Entrega antes del cobro | PARCIAL | Flujo `deliverOrder` existente preservado; no se ejecutó e2e de entrega + cobro en esta ronda |
| M-04 | Compatibilidad con Cajero | PARCIAL | Helpers compartidos y typecheck/lint Cajero; pedidos con IDs de catálogo; falta regresión funcional completa de Cajero |
| M-05 | Mesero sin funciones de cobro | COMPLETADO | Sin acciones/endpoints de pago añadidos; `paidAt` solo lectura; build/typecheck Mesero |
