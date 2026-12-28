# Informe técnico del código fuente: BBSPOS Mesero

**Fecha:** 2026-12-28  
**Aplicación revisada:** `apps/mesero` (puerto 3003) y contratos compartidos usados por ella  
**Últimos commits de Mesero considerados:** `6e39e9c`, `8f5a5e1`, `6c7f65c`, `c36889d`  
**Propósito:** servir de insumo para una revisión independiente (ChatGPT) de arquitectura, riesgos, deuda técnica y próximos pasos.  
**Alcance:** revisión estática del código actual. No se modificó código de la aplicación.

---

## 1. Resumen ejecutivo

BBSPOS Mesero es una terminal web Next.js 15 (App Router, React 19) para que meseros, cajeros y administradores autoricen y capturen pedidos desde una tablet o teléfono. La aplicación:

- mantiene el borrador del pedido en `localStorage`, aislado por usuario autenticado;
- carga el catálogo y los pedidos abiertos desde el servidor;
- recalcula precios y disponibilidad en el servidor antes de guardar;
- crea pedidos y rondas en transacciones Prisma sobre SQLite;
- comparte reglas de almuerzos (cupo, apartados con TTL, corte de las 16:00 `America/La_Paz`) con Cajero mediante `packages/db`, `packages/types` y `packages/ui`;
- imprime comandas desde el servidor y devuelve el resultado de impresión al cliente;
- ofrece PWA básica (manifest, service worker pasivo, banner de instalación).

### Fortalezas observadas

1. **El precio no se confía al cliente.** `priceOrderItems` reconstruye precios de bebidas, toppings, platos y opciones desde la base (`apps/mesero/actions/pos.ts:138`).
2. **La modalidad y la mesa se validan también en servidor** (`pos.ts:515`), no solo en la UI.
3. **Las reglas de almuerzo están centralizadas** en `packages/db/src/menu-day.ts` y `lunch-holds.ts`, con corte horario en zona fija, cupos, apartados TTL y reconciliación.
4. **La entrega de pedidos usa actualización condicional** (`updateMany` con estado y `deliveredAt`), evitando dobles entregas por carrera (`pos.ts:779`).
5. **El fallo de impresión no revierte el pedido** y se devuelve `printStatus` (`printed` / `not_configured` / `failed`) para que la UI no induzca a reenviar (`pos.ts:602`, `pos.ts:721`).
6. **Las acciones de Mesero y la API de salsas exigen sesión con rol autorizado** mediante `getRequiredSession` (`lib/session.ts:5`).
7. **Fase 1 y Fase 2 están implementadas en código** con persistencia por usuario, hoja de ticket compacta, modalidad MESA/LLEVAR, stock/apartado de almuerzos y corte de las 16:00.

### Riesgos principales (detalle en la sección 7)

| ID | Severidad | Hallazgo | Impacto |
|---|---|---|---|
| F-01 | Alta | El servidor confía en `category` y `name` enviados por el cliente para decidir si un ítem es almuerzo y para contar cupo | Un cliente manipulado o desactualizado puede eludir el corte de las 16:00 o el control de cupo |
| F-02 | Alta | `syncLunchHolds` acepta `cartId` y cantidades sin validar pertenencia ni signo; `cartId` no está ligado a la sesión | Manipulación de apartados y del stock visible de otros carritos |
| F-03 | Alta | Para platos de carta, `optionId` es opcional aunque el plato tenga opciones de precio obligatorias; bebidas no verifican disponibilidad de tamaño/sabor/boba ni coherencia de categoría | Bypass de precio de variantes y venta de combinaciones deshabilitadas mediante llamada directa |
| F-04 | Media-Alta | Sin idempotencia en creación/rondas y `seq`/`daySeq` se calculan con `max + 1` dentro de la transacción | Reintentos pueden duplicar pedidos; concurrencia puede fallar por unicidad |
| F-05 | Media | UI de almuerzos permite toques rápidos concurrentes mientras espera el hold; los botones solo se bloquean con `busy` de envío | Apartados huérfanos o stock visual desincronizado hasta el TTL |
| F-06 | Media | El stock vendido de almuerzos se agrupa por nombre snapshot aunque `OrderItem` ya guarda `menuItemId` | Platos homónimos o renombrados distorsionan cupos |
| F-07 | Media | La sesión JWT no vuelve a comprobar `User.active`; además `role` ausente se normaliza a `MESERO` | Un usuario desactivado conserva acceso hasta cerrar sesión |
| F-08 | Baja-Media | La comanda formatea hora con zona horaria local del servidor y horas de reserva con `getHours()` | Horarios impresos dependen de la zona configurada en el host |
| F-09 | Baja-Media | Faltan límites de tamaño/integridad en campos de texto y cantidades; nombres snapshot de bebidas/platos provienen del cliente | Datos de pedido inconsistentes o comandas anómalas |
| F-10 | Baja | Aviso de fallo de impresión no persiste tras recargar; reimpresión no aísla una ronda; `roundTarget` no se persiste | Recuperación manual y cierta pérdida de contexto operativo |

---

## 2. Método y verificaciones

### 2.1 Archivos inspeccionados

- `apps/mesero/app/page.tsx`, `app/layout.tsx`, `app/globals.css`
- `apps/mesero/app/login/page.tsx`, `app/login/login-form.tsx`
- `apps/mesero/app/actions/auth.ts`
- `apps/mesero/app/api/alita-sauces/route.ts`
- `apps/mesero/app/api/auth/[...nextauth]/route.ts`
- `apps/mesero/actions/pos.ts` (852 líneas), `actions/lunch-stock.ts`
- `apps/mesero/lib/auth.ts`, `lib/session.ts`, `lib/cart-id.ts`, `lib/printing.ts`
- `apps/mesero/middleware.ts`
- `apps/mesero/components/pos/mesero-terminal.tsx`, `open-orders-view.tsx`, `pos-terminal.tsx` (1800 líneas), `pos-cart-store.ts`
- `apps/mesero/components/sign-out-button.tsx`, `pwa-install-banner.tsx`, `service-worker-register.tsx`
- `apps/mesero/public/manifest.json`, `public/sw.js`
- `apps/mesero/package.json`
- `packages/types/src/index.ts` (contratos de catálogo, carrito y pedidos)
- `packages/db/src/lunch-holds.ts`, `packages/db/src/menu-day.ts`, `packages/db/src/printer.ts`
- `packages/db/prisma/schema.prisma` (modelos y enums relevantes)
- `packages/ui/src/components/lunch-stock-badge.tsx`
- Documentos de auditoría y fases en `docs/auditoria-mesero-2026-12-23/` e `IMPLEMENTACION_FASE1_BBSPOS_MESERO.md`

### 2.2 Comandos ejecutados para este informe (2026-12-28)

```powershell
corepack pnpm --filter @bbspos/mesero typecheck   # exit 0, sin errores
corepack pnpm --filter @bbspos/mesero lint        # exit 0, sin errores ni warnings
```

### 2.3 Limitaciones de esta revisión

- No se ejecutaron pruebas E2E, de navegador, de tablet física ni de impresora.
- No se ejecutó `next build` en esta revisión; el informe de Fase 2 registra un build exitoso previo (Next.js 15.5.23) y una validación HTTP post-build.
- No se repitió `verify:lunch`; el informe de Fase 2 registra esa verificación como exitosa.
- `apps/mesero` no contiene archivos de test propios (`*.test.*` / `*.spec.*`).
- No se probaron exploits de los hallazgos F-01/F-02/F-03; son conclusiones de lectura estática.
- La revisión se hizo sobre el árbol de trabajo actual, posterior a los commits de Fase 2 y al commit del menú del día.

---

## 3. Arquitectura

### 3.1 Stack y dependencias

- **Next.js 15.1** (resuelto a 15.5.23 en el build documentado), App Router, React 19.
- **NextAuth 4** con `CredentialsProvider`, JWT y `bcryptjs`.
- **Prisma + SQLite** a través de `@bbspos/db`; la app no tiene migraciones propias.
- **Paquetes internos:** `@bbspos/db`, `@bbspos/types`, `@bbspos/ui`, `@bbspos/config`.
- **UI:** Tailwind CSS, `lucide-react`, componentes de `@bbspos/ui`.
- **Sin framework de estado externo:** store propio de carrito con suscripción y persistencia manual en `localStorage`.

### 3.2 Mapa de responsabilidades

| Archivo / grupo | Responsabilidad |
|---|---|
| `app/page.tsx` | Server component autenticado; carga catálogo y pedidos iniciales en paralelo y monta la terminal |
| `components/pos/mesero-terminal.tsx` | Pestañas `Nuevo pedido` / `Pedidos`, polling, objetivo de ronda, sincronización de holds al descartar |
| `components/pos/pos-terminal.tsx` | Terminal de captura: categorías, catálogo, variantes, BUBAS, barra de menú del día, ticket, modalidad, envío |
| `components/pos/pos-cart-store.ts` | Estado del carrito, persistencia por `ownerId`, migración legacy, identidad `cartId` |
| `components/pos/open-orders-view.tsx` | Lista de pedidos abiertos, búsqueda, entrega, reimpresión e inicio de ronda |
| `actions/pos.ts` | Server Actions: catálogo, pedidos abiertos, crear pedido, agregar ronda, entregar, reimprimir |
| `actions/lunch-stock.ts` | Server Actions de apartado: `holdLunchUnits`, `unholdLunchUnits`, `syncLunchHolds` |
| `lib/session.ts` | Guarda de sesión y rol autorizado (`hasOrderAccess`) |
| `lib/auth.ts` + `app/actions/auth.ts` | Configuración NextAuth, autorización de credenciales, comprobación posterior al login |
| `middleware.ts` | Protección de rutas por token/rol |
| `lib/printing.ts` | Armado de comanda y envío a impresora Windows / salida virtual |
| `app/api/alita-sauces/route.ts` | Endpoint autenticado de salsas para Alitas Mixtas |
| `public/sw.js`, `manifest.json`, componentes PWA | Instalación y comportamiento PWA básico |

### 3.3 Flujo de carga inicial

1. El middleware valida el JWT y el rol antes de permitir `/`.
2. `app/page.tsx` llama `getRequiredSession()`.
3. En paralelo se ejecutan `getPosCatalog(cartId?)` y `getOpenOrders()`.
4. `getPosCatalog` consulta tamaños, sabores, bobas, precios de bebida, toppings, platos del día, platos de carta y categorías activas/visibles; además consulta stock de almuerzos y renueva apartados de la caja.
5. El servidor entrega `catalog`, `initialOrders` y `userId` a `MeseroTerminal`.
6. `MeseroTerminal` registra el carrito del usuario (`usePosCart(userId)`), muestra `PosTerminal` y `OpenOrdersView` (ambas montadas, una oculta según pestaña).
7. El cliente hidrata el carrito desde `localStorage` y, al montar la terminal, reconcilia los apartados de almuerzo con las líneas del ticket.
8. Cada 15 segundos, si la página está visible, se refresca el servidor (`router.refresh()`) y se vuelven a pedir los pedidos abiertos.

### 3.4 Persistencia del carrito

`pos-cart-store.ts` define:

- clave por usuario: `bbspos-pos-cart:<ownerId>`;
- clave legacy sin usuario: `bbspos-pos-cart` (se migra al primer usuario autenticado);
- `version: 1`, `ownerId`, `items`, `tableLabel`, `customerName`, `deliveryType` (`MESA` por defecto), `recovered`;
- identidad de caja `cartId` (UUID) en `localStorage` bajo `bbspos-pos-cart-id`, reflejada en cookie `bbspos_pos_cart_id` para el server component;
- normalización de ítems al leer: descarta formas inválidas, fuerza `deliveryType` desconocido a `MESA` y conserva el borrador si el JSON falla;
- `bindOwner(ownerId)` carga solo el borrador del usuario actual; si no coincide el `ownerId`, devuelve el estado vacío;
- `recovered` se activa cuando hay ítems restaurados y se apaga con `dismissRecovered`;
- el carrito se borra solo tras confirmación del servidor, al limpiar explícitamente o al descartar para iniciar una ronda.

Observación: el `cartId` es de dispositivo/navegador, no de sesión; el servidor no comprueba que pertenezca al usuario que invoca las acciones (ver F-02).

---

## 4. Flujos funcionales

### 4.1 Autenticación, sesión y autorización

- `lib/auth.ts`: `CredentialsProvider` busca usuario por `username`, valida contraseña con bcrypt y exige `user.active`. El callback `jwt` guarda `id`, `role`, `name`; el callback `session` expone `session.user.id/role/name`. Si el token no trae rol, la sesión usa `Role.MESERO` (`lib/auth.ts:72`).
- `app/login/login-form.tsx`: ejecuta `signIn("credentials")`; si falla, consulta `isAccountInactive` para distinguir cuenta inactiva; si tiene éxito, llama `ensureOrderAccess()` y cierra sesión cuando el rol no está permitido.
- `app/actions/auth.ts`: `ALLOWED_ROLES` incluye `MESERO`, `CAJERO`, `ADMIN`, `SUPER_ADMIN`; `ensureOrderAccess` valida el rol de la sesión recién creada.
- `lib/session.ts`: `getRequiredSession()` exige sesión y `hasOrderAccess(role)`. Todas las server actions de `actions/pos.ts` y `actions/lunch-stock.ts` la invocan.
- `middleware.ts`: si no hay token redirige a `/login`; si el rol no está permitido, redirige a `/login`; usa `token.role ?? Role.MESERO`.
- `app/api/auth/[...nextauth]/route.ts`: envuelve el handler de NextAuth y elimina `Expires`/`Max-Age` de la cookie de sesión para convertirla en cookie de navegador (se borra al cerrar el navegador). El JWT sigue siendo válido hasta que el navegador la descarte.
- `app/api/alita-sauces/route.ts`: exige `getRequiredSession()` y devuelve `401` sin sesión válida.
- `components/sign-out-button.tsx`: `signOut({ redirect: false })` y luego navegación completa a `/login` (evita estado residual del store).

Riesgo asociado (F-07): `getRequiredSession` no vuelve a consultar `User.active` ni un listado de revocación; el middleware tampoco. Un usuario desactivado después de iniciar sesión conserva acceso hasta cerrar sesión/navegador.

### 4.2 Catálogo y Menú del Día

`getPosCatalog` (`actions/pos.ts:356`) devuelve:

- `sizes`, `flavors`, `bobaTypes`, `toppings` activos/disponibles;
- `drinkPrices` (todos, incluso combinaciones sin precio);
- `menuItems` = `todayMenuItems()` (platos con `enMenuDelDia`, fecha de hoy, disponibles);
- `cartaItems` = `cartaMenuItems()` filtrado para excluir categoría `ALMUERZO`;
- `categories` activas y visibles en barra, excluyendo `ALMUERZO`; `PROMOS` solo se incluye si hay ítems visibles en esa categoría;
- `lunchStock` por plato del día, calculado con `excludeCartId` de la caja;
- `lunchMenuOpen = !isLunchCutoffPassed()`.

El menú del día se muestra en la barra superior de categorías del Mesero (commit `6e39e9c`) y se oculta cuando `lunchMenuOpen` es falso o no hay platos. Los platos sin cuota, agotados o totalmente apartados se bloquean en la UI con `LunchStockBadgeView`.

La API `/api/alita-sauces` solo alimenta la selección de salsas de Alitas Mixtas; el catálogo de salsas no viene en `getPosCatalog`.

### 4.3 Reglas de almuerzos: cupo, apartados y corte

Definiciones compartidas:

- Corte: `LUNCH_CUTOFF_MINUTES = 16 * 60`; `isLunchCutoffPassed` usa `zonedMinutes` de `America/La_Paz` (`packages/db/src/menu-day.ts:24`). A las 15:59 devuelve `false`; desde las 16:00, `true`.
- TTL de apartado: `HOLD_TTL_MIN = 20`; ventana de renovación: `RENEW_WINDOW_MIN = 6` (`lunch-holds.ts:25`).
- Fórmula de stock (`menu-day.ts:251`):
  - `heldOthers = heldTotal - heldMine`
  - `remaining = planned + ajustes - sold - heldOthers`
  - Por tanto, `remaining` **incluye** las unidades apartadas por la propia caja. Las unidades que la caja aún puede agregar son `addableUnits = remaining - heldByMe` (`packages/types/src/index.ts:271`).
- `assertLunchCapacity` (`lunch-holds.ts:277`) recibe la demanda total del carrito y la compara contra `remaining`; es correcto porque `remaining` ya incluye lo apartado por la misma caja y descuenta lo ajeno. Si el apartado propio venció, `heldMine = 0` y la demanda debe caber en el stock libre.
- `acquireLunchHold` (`lunch-holds.ts:39`) valida `cartId`, corte, entero ≥ 1, plato del día; en transacción recalcula stock excluyendo apartados ajenos, comprueba `myHeld + quantity <= remaining`, hace upsert de `LunchHold` y devuelve el estado recalculado.
- `consumeCartLunchHolds` se llama **dentro** de la transacción de creación/ronda después de insertar el pedido; borra todos los holds del `cartId` y las unidades pasan a contar como vendidas (`pos.ts:588`, `pos.ts:704`).
- `reconcileCartLunchHolds` (`lunch-holds.ts:182`): al reabrir, suelta holds que ya no están en el ticket, reduce los que sobran, pide de a uno los faltantes y devuelve `lost` con los platos que otra caja tomó. Si el corte ya pasó, libera todos los holds de la caja.
- `touchCartLunchHolds` renueva holds con poca vida; se invoca en cada `getPosCatalog` de la caja (por el polling del cliente).

Observaciones:

1. El comentario de `lunch-holds.ts:269` dice que `remaining` “excluye los propios apartados”, pero la fórmula y el resto del código demuestran que los **incluye**. La implementación es coherente; el comentario debe corregirse para evitar errores futuros.
2. `getPosCatalog` llama `touchCartLunchHolds` aun después del corte, por lo que puede renovar holds ya inutilizables. El efecto práctico es bajo (el menú ya está cerrado y no se vende), pero es una inconsistencia.
3. El control de cupo depende de que el cliente envíe correctamente `category` y `name` (ver F-01).

### 4.4 Carrito, variantes, promociones y BUBAS

- `PosTerminal` carga el catálogo y arma categorías visibles; `PROMOS` se maneja como categoría especial y solo aparece si hay ítems.
- Bebidas: el usuario elige tamaño, sabor, tipo de boba y toppings; la UI calcula un precio local solo para mostrar; el servidor lo recalcula.
- Platos: si tienen opciones/variantes, se abre un selector; Alitas Mixtas usa salsas desde `/api/alita-sauces`; los platos del día se agregan con `tapMenuDayItem`, que primero aparta una unidad.
- `deliveryType` se elige en la terminal (`MESA` / `LLEVAR`), se persiste en el borrador; con `LLEVAR` se oculta y no se exige mesa. En modo ronda, la modalidad se hereda del pedido original.
- Los IDs de línea del carrito se generan en el store a partir de los identificadores del catálogo; cantidades se limitan a mínimo 1 en la UI.

### 4.5 Creación de pedido

`createPosOrder(items, customerName?, deliveryType?, tableLabel?, cartId?)` (`pos.ts:492`):

1. Exige sesión/rol.
2. Rechaza carrito vacío.
3. Normaliza modalidad: `deliveryType ?? "MESA"`; solo acepta `MESA` o `LLEVAR`; exige mesa no vacía para `MESA`; guarda `tableLabel = null` para `LLEVAR`.
4. Resuelve `cartId` desde argumento o cookie de caja.
5. `priceOrderItems` valida cantidades (> 0, no necesariamente enteras), reconstruye precios y arma snapshots de ítems.
6. Busca el usuario en BD para asociar `Order.userId` (si el usuario ya no existe, lo deja `null`).
7. Transacción:
   - `assertLunchCapacity(tx, cartId, lunchDemand(items), todayKey())`;
   - `seq = max(seq) + 1`;
   - `orderDate = todayKey()`, `daySeq = max(daySeq de hoy) + 1`;
   - crea `Order` con `status: ACEPTADO`, total, tiempo estimado, ítems y toppings;
   - `consumeCartLunchHolds(tx, cartId)`.
8. Revalida `/`.
9. Imprime la comanda si hay impresora configurada; convierte excepciones en `printStatus = "failed"` sin revertir el pedido.
10. Devuelve `orderId`, `seq`, `daySeq`, `total` y `printStatus`.

No hay clave de idempotencia. `seq`/`daySeq` usan `max + 1` dentro de la transacción; las restricciones únicas de BD evitan números duplicados, pero no evitan pedidos duplicados por reintento manual.

### 4.6 Rondas

`addOrderRound(orderId, items, cartId?)` (`pos.ts:632`):

1. Exige sesión/rol y carrito no vacío.
2. Comprueba el pedido con `roundBlockReason` (`pos.ts:336`): bloquea anulado, entregado, cobrado (`paidAt`) o no `ACEPTADO`.
3. Repite la comprobación dentro de la transacción.
4. Valida cupo de almuerzo con `assertLunchCapacity` y consume holds en la misma transacción.
5. Incrementa `total`, actualiza `tiempoEstimado = max(actual, nuevo)` y crea solo los ítems nuevos.
6. Identifica los ítems nuevos por IDs para imprimir una comanda de ronda con `isRound: true`, total de la ronda y notas `null`.
7. Devuelve `total`, `roundTotal` y `printStatus`.

No existe una entidad “Ronda” ni número de ronda persistido; las rondas son ítems agregados al mismo pedido. La comanda de ronda imprime solo los ítems nuevos; la reimpresión posterior imprime todo el pedido.

### 4.7 Entrega

`deliverOrder(orderId)` (`pos.ts:749`):

- exige sesión/rol;
- rechaza inexistente, anulado, ya entregado o no `ACEPTADO`;
- actualiza con `updateMany` filtrando `status: ACEPTADO` y `deliveredAt: null`;
- pone `status: ENTREGADO` y `deliveredAt: new Date()`;
- si la actualización condicional no afecta filas, informa que el pedido cambió;
- no exige pago previo (`paidAt`) ni propiedad del pedido; es consistente con las decisiones operativas actuales (entrega antes del cobro y pedidos compartidos), pendientes de confirmación formal (D-04/D-05).

### 4.8 Pedidos abiertos, polling y reimpresión

- `getOpenOrders` (`pos.ts:477`) devuelve pedidos de hoy (`createdAt` dentro del día) con estado `RECIBIDO` o `ACEPTADO`, incluyendo ítems/toppings y datos del usuario; excluye reservas no confirmadas (`scheduledFor != null && !reservationConfirmed`).
- `OpenOrdersView` usa `daySeq ?? seq` para el número visible, busca por mesa/cliente/número y muestra modalidad (`Mesa`/`Para llevar`). Las etiquetas principales siguen siendo derivadas: `Cobrado · Por entregar`, `En preparación`, etc. (`open-orders-view.tsx:37`).
- `MeseroTerminal` hace polling cada 15 s solo con página visible, refresca el server component y vuelve a cargar pedidos; `roundTarget` se conserva solo si el pedido sigue `ACEPTADO`, sin pago y sin entrega.
- `reprintOrder` (`pos.ts:810`) exige sesión/rol, impresora configurada y pedido en `RECIBIDO` o `ACEPTADO`; imprime la comanda completa.

### 4.9 Impresión

- `lib/printing.ts` arma el texto de comanda (`formatComanda`) con encabezado, número visible de 3 dígitos (`daySeq ?? seq`), modalidad, mesa/cliente, detalle de ítems, toppings, notas, total y fecha.
- `printText` envía el trabajo por PowerShell a una impresora de Windows o a un archivo PNG virtual según configuración; usa timeout de 15 s y codificación segura (texto en base64).
- `getPrinterConfig` obtiene la configuración; si no existe, las acciones devuelven `not_configured` y la UI avisa sin reintentar el pedido.
- La fecha se formatea con `toLocaleString("es-BO", { dateStyle: "short", timeStyle: "short" })` sin `timeZone` explícito; las reservas usan `new Date(...).getHours()/getMinutes()` (`printing.ts:323`, `printing.ts:334`). Esto depende de la zona horaria del proceso servidor.

### 4.10 PWA

- `manifest.json`: modo `standalone`, orientación `portrait`, tema `#3b82f6`.
- `sw.js`: service worker pasivo que deja pasar las peticiones de red; no hay caché offline de catálogo/pedidos.
- `PwaInstallBanner` forma parte del flujo (no es `fixed` superpuesto) y usa áreas seguras; `ServiceWorkerRegister` registra el SW.
- No hay operación offline: si se cae la red, no se pueden crear pedidos ni consultar stock actualizado.

---

## 5. Modelo de datos y contratos compartidos relevantes

Sin pretender reproducir todo `schema.prisma`, el flujo de Mesero usa:

| Modelo / contrato | Campos / relaciones usadas | Observaciones |
|---|---|---|
| `User` | `id`, `username`, `name`, `role`, `active`, `password` | `active` solo se comprueba en login |
| `Order` | `seq`, `orderDate`, `daySeq`, `status`, `deliveryType`, `customerName`, `tableLabel`, `total`, `tiempoEstimado`, `userId`, `notes`, `scheduledFor`, `reservationConfirmed`, `acceptedAt`, `paidAt`, `deliveredAt` | Estados `RECIBIDO`, `ACEPTADO`, `ENTREGADO`, `ANULADO`; Mesero crea directo en `ACEPTADO` |
| `OrderItem` | IDs de catálogo (`menuItemId`, `menuItemOptionId`, `sizeId`, `flavorId`, `bobaTypeId`) y snapshots (`menuItemName`, `menuItemCategory`, `menuItemOptionName`, `menuItemDetail`, `flavorCategory`, nombres de tamaño/sabor/boba, `unitPrice`, `quantity`, `tiempoProduccion`) | Mesero ya puebla los IDs; el stock de almuerzos sigue agrupando por nombre |
| `OrderItemTopping` | `toppingId`, `toppingName`, `unitPrice` | Precio y nombre salen de BD |
| `LunchQuota` / ajustes | `menuItemId`, `date`, `planned`, `lowThreshold`, `adjusts.delta` | Definen cupo diario por plato |
| `LunchHold` | `menuItemId`, `date`, `cartId`, `quantity`, `expiresAt`; único por `(menuItemId, date, cartId)` | Apartado temporal por caja |
| `Size`, `Flavor`, `BobaType`, `Topping`, `DrinkPrice` | Disponibilidad y precios | Catálogo de bebidas |
| `MenuItem`, `MenuItemOption` | Disponibilidad, `activeDays`, `enMenuDelDia`, `menuDelDiaDate`, categoría, opciones con precio | Opciones de precio obligatorias según esquema |
| `Category` | `key`, `isActive`, `visibleInBar`, orden, color, icono, imagen | La barra de Mesero respeta la configuración de Admin |

Contratos en `@bbspos/types`:

- `Catalog`, `MenuItemView`, `DrinkSelection`, `MenuItemCartItem`, `DrinkCartItem`, `CartItem`.
- `LunchStockState` (`planned`, `sold`, `held`, `heldByMe`, `remaining`, `lowThreshold`), `addableUnits`, `isLunchItem`.
- `Order` serializado (sin IDs de catálogo internos, con nombres y precios para UI).
- Helpers de día/zona (`zonedWeekday`, etc.).

---

## 6. Puntos fuertes de diseño

1. **Separación de capas razonable para el tamaño del proyecto:** UI de terminal, store de carrito, server actions y reglas de dominio en `packages/db`.
2. **Precios y totales determinados en servidor**, incluido el costo de toppings y opciones.
3. **Reutilización real con Cajero** en hold/cupo, corte horario, badge de stock y contratos de tipos.
4. **Transacciones para creación/ronda:** pedido + consumo de holds + validación de cupo ocurren juntos.
5. **Buen manejo de condición de carrera en entrega** con actualización condicional.
6. **Manejo explícito de impresión** sin convertir un fallo de impresora en pérdida de pedido.
7. **Persistencia del borrador por usuario** con migración legacy y recuperación explícita.
8. **Polling acotado** a página visible, con revalidación de estado del objetivo de ronda.

---

## 7. Hallazgos y riesgos detallados

> Clasificación: los hallazgos son de revisión estática. “Alta” implica que la regla de negocio puede eludirse o el dato puede corromperse por una llamada autenticada manipulada o por una condición de carrera; no implica necesariamente explotación externa.

### F-01 (Alta) — El servidor confía en `category` y `name` del cliente para las reglas de almuerzo

**Evidencia:**

- `isLunchItem(item)` devuelve `true` solo si `item.kind === "MENU_ITEM" && item.category === "ALMUERZO"` (`packages/types/src/index.ts:333`).
- `lunchDemand(items)` filtra con `isLunchItem` y usa `item.name` para construir la demanda (`actions/pos.ts:77`).
- `priceOrderItems` valida el plato por `menuItemId` (existencia, `available`, día activo) pero guarda `menuItemName: item.name` y `menuItemCategory: item.category` desde el cliente (`pos.ts:259`).
- `assertLunchCapacity` recibe `nameById` desde esa demanda y `lunchStockRows` cuenta ventas por `menuItemName` (`lunch-holds.ts:290`, `menu-day.ts:208`).

**Consecuencia:** una llamada autenticada a `createPosOrder` o `addOrderRound` que envíe un plato del día con `category` distinta de `"ALMUERZO"` no activa `lunchDemand` y evade por completo el corte de las 16:00 y el control de cupo. Si mantiene la categoría pero cambia `name`, la validación busca ventas con ese nombre falso (normalmente 0), permitiendo exceder el cupo planificado. Además el snapshot histórico puede quedar con nombre/categoría falsos.

**Mitigación recomendada:** derivar en servidor `kind`, categoría, nombre y condición de almuerzo desde `MenuItem` en BD; no confiar en `item.category`/`item.name` para decisiones de negocio. Usar el `menuItemId` como clave de cupo y para snapshots. Validar que el plato `enMenuDelDia`/fecha corresponda.

### F-02 (Alta) — `syncLunchHolds` y `cartId` sin validación de integridad ni pertenencia

**Evidencia:**

- `syncLunchHolds(cartId, lines)` está expuesta como server action y solo exige sesión/rol (`actions/lunch-stock.ts`).
- `reconcileCartLunchHolds` (`lunch-holds.ts:182`) no valida que `lines[].quantity` sea entero ≥ 1 ni que `menuItemId` corresponda a un plato del día antes de actualizar holds existentes. Si un hold vigente de la caja tiene cantidad 2 y llega `quantity: -5`, la rama `hold.quantity > target` actualiza `quantity` a un valor negativo.
- Un `LunchHold` negativo se resta como `heldOthers` negativo en `lunchStockRows`, aumentando artificialmente `remaining` de todos los carritos.
- `cartId` proviene del cliente en `holdLunchUnits`, `unholdLunchUnits`, `syncLunchHolds`, `createPosOrder`, `addOrderRound` y `getPosCatalog`; no se comprueba que pertenezca a la sesión/dispositivo actual.
- `consumeCartLunchHolds(tx, effectiveCartId)` y `releaseCartLunchHolds` borran todos los holds de ese `cartId`; un usuario autenticado que conozca o adivine un `cartId` ajeno podría liberar sus apartados. La entropía UUID reduce la probabilidad, pero el diseño no ata el identificador a la sesión.

**Consecuencia:** corrupción del stock de almuerzos y liberación/consumo indebido de apartados mediante llamadas manipuladas; además, la UI no es la única barrera, pero el servidor tampoco valida el contrato de entrada.

**Mitigación recomendada:** validar en el borde servidor que `quantity` sea entero positivo y acotado, que los `menuItemId` existan y sean del día, y limitar el alcance de las operaciones al `cartId` de la sesión (o firmar el identificador y comprobar pertenencia). En `reconcileCartLunchHolds`, rechazar entradas inválidas en lugar de normalizarlas silenciosamente.

### F-03 (Alta) — Validación incompleta de platos con opciones y de bebidas

**Evidencia:**

- Para `MENU_ITEM`, `priceOrderItems` usa `dbItem.price` cuando `item.optionId` es nulo/ausente, aunque el plato tenga opciones (`pos.ts:242-252`). El esquema describe `MenuItemOption` como “opciones de un platillo con variantes de precio obligatorias”.
- `menuItemOptionId`, `menuItemName`, `menuItemCategory`, `menuItemOptionName`, `menuItemDetail` se guardan desde el cliente (`pos.ts:259-265`); no se verifica que el nombre/categoría/detalle correspondan al plato/opción de BD.
- Para bebidas, el servidor busca `DrinkPrice` por `category|sizeId|bobaTypeId` (`pos.ts:172-196`), pero no comprueba que el sabor pertenezca a esa categoría, ni que tamaño/sabor/boba sigan disponibles (`getPosCatalog` los filtra, pero la acción no). Los nombres de tamaño/sabor/boba se toman de `item.*.name`; `flavorCategory` se toma de `item.category`.
- No se comprueban duplicados de toppings ni cantidades enteras/máximas. Un `quantity` fraccionario o enorme puede provocar errores de BD o totales anómalos (el precio sí se recalcula, pero la cantidad no está acotada).

**Consecuencia:** un cliente manipulado puede vender un plato con variante al precio base, o una combinación de bebida deshabilitada/incoherente, y almacenar nombres/categorías que no coinciden con el catálogo. La UI normal no permite esto.

**Mitigación recomendada:** para platos con opciones, exigir `optionId` válido y perteneciente al plato; para bebidas, comprobar disponibilidad y pertenencia del sabor a la categoría; tomar todos los nombres snapshot de BD; validar `Number.isInteger(quantity)`, rango razonable, toppings únicos y límites de texto.

### F-04 (Media-Alta) — Sin idempotencia y numeración `max + 1` no atómica frente a concurrencia

**Evidencia:** `createPosOrder` y `addOrderRound` no reciben clave de solicitud; `seq` y `daySeq` se calculan con `findFirst({ orderBy: desc }) + 1` dentro de la transacción (`pos.ts:557-569`). Las restricciones únicas de `Order` protegen contra números duplicados, pero no contra dos pedidos idénticos creados por reintento tras una respuesta perdida.

**Consecuencia:**

- Si la red falla después del commit, el mesero reintenta manualmente y se crea un pedido duplicado.
- Dos creaciones concurrentes pueden leer el mismo máximo; una fallará por restricción única o bloqueo de SQLite y devolverá un error genérico. No hay reintento automático.

**Mitigación recomendada:** introducir clave de idempotencia por operación (con migración validada), devolver el pedido existente si la clave ya se procesó y no reimprimir automáticamente. Considerar un contador/secuencia atómico o reintento acotado ante colisión. Ya está identificado en M-08/Fase 3 de la propuesta.

### F-05 (Media) — Condiciones de carrera en la UI de apartados de almuerzo

**Evidencia:** en `pos-terminal.tsx`:

- `changeItemQuantity` (`pos-terminal.tsx:519`) lee `item.quantity` del render actual, espera `holdLunchUnits` y recién después actualiza el carrito con `target`. Los botones `+`/`-` solo están deshabilitados por `busy` (estado de envío), no por una operación de hold en curso (`pos-terminal.tsx:1652-1684`; el estado `busy` no se activa en `tapMenuDayItem`).
- Dos toques rápidos en `+` antes de que resuelva el primer hold calculan el mismo `nextQuantity`; se piden dos holds de +1 pero el carrito queda con una sola unidad agregada (hold huérfano hasta TTL/reconciliación).
- En decremento, si `unholdLunchUnits` falla, el `catch` ignora el error y el carrito igual se actualiza (`pos-terminal.tsx:538-550`), dejando un apartado de más en servidor hasta el TTL.
- `tapMenuDayItem` tampoco tiene estado pendiente por plato; un doble toque puede disparar dos holds y dos líneas, lo que suele ser intencional (dos unidades), pero no hay control de concurrencia explícito.

**Consecuencia:** apartados huérfanos, stock mostrado desincronizado y posibles rechazos al enviar; se recupera al vencer el TTL o con `syncLunchHolds`, pero la experiencia puede confundir.

**Mitigación recomendada:** serializar mutaciones de cantidad por línea/plato (cola o flag `pending` por ítem), deshabilitar controles mientras hay una operación de hold pendiente y, ante fallo de decremento, no actualizar el carrito o forzar reconciliación.

### F-06 (Media) — Cupo de almuerzos agrupado por nombre en lugar de `menuItemId`

**Evidencia:** `lunchSaleWhere` filtra `menuItemName: { in: names }` y `lunchStockRows` suma ventas por `sale.menuItemName` (`menu-day.ts:132-138`, `menu-day.ts:217-229`). Los comentarios (`menu-day.ts:196`) dicen que `OrderItem` no guarda `menuItemId`, pero el esquema actual y Mesero sí lo guardan (`pos.ts:260`).

**Consecuencia:**

- Dos platos con el mismo nombre (aunque tengan IDs distintos) comparten ventas y cupo.
- Un plato de carta con el mismo nombre que un plato del día también suma contra el cupo del almuerzo.
- Renombrar un plato hace que las ventas históricas del día no coincidan con su nuevo nombre.
- El cupo depende del nombre que envía el cliente (enlaza con F-01).

**Mitigación recomendada:** agrupar por `menuItemId` para pedidos nuevos y mantener un fallback por nombre solo para pedidos históricos sin ID; actualizar los comentarios y la documentación. Validar que platos con opciones/variantes de un plato del día se manejen correctamente en la demanda.

### F-07 (Media) — La sesión no revalida usuario activo y el rol ausente se vuelve `MESERO`

**Evidencia:**

- `lib/auth.ts` valida `user.active` solo en `authorize`; los callbacks `jwt`/`session` no vuelven a consultar BD.
- `lib/session.ts:5` confía en `session.user.role` del JWT.
- `lib/auth.ts:72` y `middleware.ts:24` usan `token.role ?? Role.MESERO`.

**Consecuencia:** desactivar o cambiar el rol de un usuario no invalida su sesión activa; un JWT sin rol se trata como `MESERO`. La cookie se convierte en cookie de navegador, pero sigue vigente hasta cerrar el navegador o hacer logout. En un POS compartido, el riesgo es acotado pero real.

**Mitigación recomendada:** revalidar `User.active` y rol en `getRequiredSession` (consulta mínima por ID) o mantener una versión de sesión/revocación; no asumir `MESERO` por defecto ante un token sin rol, salvo compatibilidad explícita.

### F-08 (Baja-Media) — Formato de hora dependiente de la zona horaria del servidor

**Evidencia:** `printing.ts:323` usa `toLocaleString("es-BO", { dateStyle, timeStyle })` sin `timeZone`; `printing.ts:334` usa `getHours()/getMinutes()` para reservas. El resto del sistema fija `America/La_Paz`.

**Consecuencia:** si el proceso Node corre en una zona distinta, la comanda impresa muestra una hora distinta a la operativa; afecta impresión de reservas y auditoría visual.

**Mitigación recomendada:** usar un formateador explícito con `timeZone: "America/La_Paz"` (o helpers compartidos existentes de `@bbspos/db`/tipos) en todos los textos impresos.

### F-09 (Baja-Media) — Contrato de entrada sin límites y snapshots desde el cliente

**Evidencia:** `customerName?.trim()`, `tableLabel?.trim()`, `menuItemDetail`, `categoryName`, nombres de bebidas y `notes` (en impresión) no tienen límites de longitud ni validación de caracteres; las cantidades no se acotan a entero/rango; los nombres snapshot de ítems y bebidas provienen del cliente (`pos.ts:222-225`, `pos.ts:260-265`, `pos.ts:573-575`). Los toppings sí usan nombre de BD.

**Consecuencia:** pedidos/comandas anómalos, errores de BD por cantidades no enteras, posible abuso de almacenamiento o de ancho de impresión; datos históricos inconsistentes.

**Mitigación recomendada:** validar y normalizar todos los campos en servidor, derivar nombres/categorías de BD y definir máximos operativos razonables.

### F-10 (Baja) — Limitaciones conocidas de impresión y ronda

**Evidencia y comportamiento actual:**

- Si la impresión falla o no hay impresora, la UI avisa una vez, pero al recargar la página no hay un aviso persistente; la comanda se puede reimprimir desde Pedidos mientras el pedido siga `RECIBIDO`/`ACEPTADO`.
- `reprintOrder` reimprime la comanda completa del pedido; no existe reimpresión exclusiva de una ronda.
- `roundTarget` no se persiste: al recargar durante una ronda, el borrador vuelve como pedido nuevo.
- La ambigüedad de impresión (la impresora pudo recibir datos aunque el cliente reciba error) puede duplicar una comanda si se reimprime sin verificar; es una limitación del transporte.

**Mitigación recomendada:** definir si se requiere estado persistido de impresión/aviso, reimpresión por ronda y persistencia de intención de ronda; documentar el procedimiento operativo.

### F-11 (Informativa) — Decisiones de negocio aún no cerradas formalmente

El código actual implementa las recomendaciones de la auditoría, pero varias requieren confirmación operativa:

- **D-03:** Mesero crea pedidos directamente en `ACEPTADO` y sin aceptación de cocina.
- **D-04:** todos los usuarios con acceso ven y operan todos los pedidos abiertos; no hay filtro por propietario.
- **D-05:** se puede entregar antes de cobrar; `deliverOrder` no exige `paidAt`.
- **D-06/D-07:** hold de 20 min, renovación automática y corte duro 16:00; no hay ajustes de cupo desde Mesero; no hay excepciones.
- **D-08:** comanda combinada con detalle completo y numeración visible de 3 dígitos; sin separación por estación.
- **D-09:** BUBAS respeta la configuración de Admin; no hay excepción forzada.
- **D-10:** etiquetas de Pedidos siguen siendo derivadas (“En preparación”, “Cobrado · Por entregar”); no se separaron formalmente estado/pago/entrega.
- **D-11/D-12:** mesa como texto libre y cliente como nombre libre; sin modelo de mesas ni cuenta corriente.

### F-12 (Informativa) — Deriva documental

- El informe de Fase 1 afirma que Mesero no muestra almuerzos y que no se tocaron `packages/db`/`types`; eso correspondía a esa fase, pero puede confundir a un lector del estado actual, donde sí existen menú del día, holds y corte.
- El comentario de `lunch-holds.ts:269` sobre `remaining` es incorrecto respecto de la implementación.
- El comentario de `menu-day.ts:196` sobre `OrderItem` sin `menuItemId` está desactualizado.

---

## 8. Preguntas sugeridas para la revisión de ChatGPT

1. **Prioridad de corrección:** ¿F-01/F-02/F-03 deben considerarse bloqueantes para producción, dado que los usuarios son personal autenticado y la UI normal no envía esos payloads? ¿O basta mitigación operativa temporal?
2. **Diseño de autorización de holds:** ¿conviene ligar `cartId` a la sesión firmada, mover el `cartId` a una cookie/httpOnly o mantenerlo como UUID de dispositivo con validaciones de entrada? ¿Qué impacto tiene en múltiples pestañas del mismo mesero?
3. **Idempotencia:** ¿qué esquema mínimo recomendarían para `Order`/rondas en SQLite/Prisma (tabla de claves de solicitud, clave única por operación, payload hash) y cómo manejar la reimpresión automática sin duplicar comandas?
4. **Modelo de stock de almuerzos:** ¿migrar todas las consultas de ventas a `menuItemId` con fallback por nombre para legado es suficiente, o hace falta una tabla de consumo por jornada? ¿Cómo tratar platos con opciones/variantes en el cupo?
5. **Concurrencia de holds:** ¿la combinación de transacciones Prisma/SQLite y `max + 1` requiere un mecanismo de secuencia distinto? ¿Qué patrón recomiendan para serializar toques rápidos en la UI?
6. **Sesión/roles:** ¿es aceptable que el JWT no revalide `active` en cada acción o debería hacerse una consulta mínima a BD? ¿Cómo manejar la compatibilidad de tokens sin `role` sin convertirla en escalada?
7. **Alcance funcional:** ¿las decisiones D-03/D-04/D-05/D-10 deben formalizarse antes de seguir con Fase 3, o pueden mantenerse como supuestos actuales? ¿Qué falta para que el reporte de avance pueda considerarse “cerrado”?
8. **Pruebas:** ¿qué matriz mínima de pruebas E2E y de integración recomiendan para holds, corte 16:00, modalidad, rondas, impresión y sesiones, dado que `apps/mesero` no tiene tests propios?

---

## 9. Conclusión técnica

Mesero tiene una base funcional sólida para el alcance de Fase 1 y Fase 2: el flujo principal está implementado con separación razonable de responsabilidades, precios recalculados en servidor, reglas de almuerzo compartidas y manejo explícito de impresión. La compilación de tipos y el lint de la app pasan en el estado revisado.

El principal déficit no está en la UI sino en **la confianza del servidor en el payload del cliente** para las reglas de mayor impacto (condición de almuerzo, cupo, holds y opciones de precio), junto con la **falta de idempotencia** y algunas **condiciones de carrera en la UI**. Corregir F-01, F-02 y F-03 y decidir el enfoque de F-04 son los pasos recomendados antes de considerar la aplicación lista para un piloto amplio o producción.
