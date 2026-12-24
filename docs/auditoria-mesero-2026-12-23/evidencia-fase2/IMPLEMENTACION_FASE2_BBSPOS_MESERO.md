# Implementación Fase 2 — BBSPOS Mesero

Fecha: 2026-12-24

## 1. Resumen ejecutivo

Se implementó la Fase 2 aprobada de BBSPOS Mesero con estas capacidades:

- **M-02 / D-01 / D-02:** modalidad `MESA` / `LLEVAR` en Mesero, con selector compacto, persistencia del borrador, mesa obligatoria solo para `MESA`, ocultamiento de mesa en `LLEVAR` y validación de servidor.
- **M-03 / D-06:** consulta de stock de almuerzos del día en Mesero y apartado de unidades mediante holds/TTL existentes, sin exponer ajuste de cupos. Los platos sin cuota programada o agotados se muestran no disponibles.
- **M-04 / D-07:** corte duro de almuerzos a las 16:00 `America/La_Paz`, validado en servidor y consumido por Mesero y Cajero. Se rechazan nuevas creaciones de pedidos y rondas con almuerzos tras el corte de la jornada actual.
- **M-08:** validación centralizada de sesión y rol en las acciones de Mesero y en `GET /api/alita-sauces`.
- **Integración compartida:** reglas puras y presentación de stock movidas a `packages/types`, `packages/db` y `packages/ui`; Cajero y Store consumen el nuevo contrato del catálogo.

No se crearon migraciones, cambios de esquema Prisma, dependencias ni estados persistidos nuevos. No se duplicó la cola/impresión ni se añadió lógica offline. No se modificó la impresora compartida.

## 2. Decisiones y alcance aplicados

| Decisión | Implementación |
|---|---|
| D-01 / D-02 | Mesero admite únicamente `MESA` y `LLEVAR`. El selector está en la terminal, el borrador persiste la modalidad y el servidor rechaza valores distintos. `LLEVAR` oculta el campo de mesa y no guarda `tableLabel`. |
| D-06 | Mesero muestra stock de almuerzos y aparta unidades usando `acquireLunchHold` / holds con TTL ya existentes. No hay controles de ajuste de cupos. |
| D-07 | Corte a las 16:00 de `America/La_Paz` mediante `isLunchCutoffPassed` y `LunchCutoffError`. La UI deshabilita almuerzos y el servidor vuelve a validar antes de crear pedidos o rondas. El corte solo aplica a la jornada actual (`date === zonedDateKey()`). |
| D-08 | Se conserva la comanda combinada con detalle completo y numeración de 3 dígitos (`daySeq ?? seq`) de Fase 1. No se duplicó el mecanismo de impresión. |
| D-09 | Se mantiene el respeto a la configuración de Administración para `BUBAS`; no se agregó lógica especial ni categorías forzadas. |
| M-08 | `getRequiredSession` comprueba sesión y permiso de pedidos; las acciones de Mesero usan esta guarda y `/api/alita-sauces` devuelve `401` sin sesión válida. |

## 3. Archivos modificados y nuevos

### 3.1 Paquetes compartidos

| Archivo | Cambio |
|---|---|
| `packages/types/src/index.ts` | Expone `Catalog.lunchMenuOpen` (o contrato equivalente de apertura del menú del día) y `addableUnits` como regla pura de unidades apartables (`remaining - heldByMe`). |
| `packages/db/src/menu-day.ts` | Agrega `LUNCH_CUTOFF_MINUTES = 16 * 60` e `isLunchCutoffPassed(now)` con zona `America/La_Paz`. |
| `packages/db/src/lunch-holds.ts` | Agrega `LunchCutoffError` y guardas de corte en `acquireLunchHold`, `reconcileCartLunchHolds` y `assertLunchCapacity` para impedir crear/retener/consumir almuerzos tras el corte de la jornada actual. |
| `packages/ui/src/components/lunch-stock-badge.tsx` | Nuevo componente compartido: `lunchStockBadgeInfo`, `LunchStockBadgeView` y `LunchStockBadgeButton`. |
| `packages/ui/src/index.ts` | Exporta los componentes/helpers de stock de almuerzos. |

### 3.2 Mesero

| Archivo | Cambio |
|---|---|
| `apps/mesero/lib/cart-id.ts` | Nuevo. Define la clave de `localStorage`, el nombre de cookie y `mirrorCartIdCookie` para alinear la identidad de caja del carrito entre cliente y servidor. |
| `apps/mesero/actions/lunch-stock.ts` | Nuevo. Server actions para consultar stock, apartar (`holdLunchUnits`), liberar (`unholdLunchUnits`) y sincronizar holds (`syncLunchHolds`). |
| `apps/mesero/lib/session.ts` | Endurece `getRequiredSession` validando que el rol tenga acceso a pedidos mediante `hasOrderAccess`. |
| `apps/mesero/app/actions/auth.ts` | `ensureOrderAccess` reutiliza `hasOrderAccess` en lugar de mantener una lista de roles local. |
| `apps/mesero/app/api/alita-sauces/route.ts` | Protege el endpoint con `getRequiredSession`; sin sesión válida responde `401 { error: "No autorizado" }`. |
| `apps/mesero/actions/pos.ts` | `getPosCatalog` incluye ítems del Menú del Día con stock por carrito, `lunchMenuOpen` y mantiene `ALMUERZO` fuera de categorías; `createPosOrder` y `addOrderRound` validan modalidad, mesa, identidad de caja, capacidad de almuerzos y consumen holds dentro de la transacción. |
| `apps/mesero/components/pos/pos-cart-store.ts` | Persiste `deliveryType` con valor por defecto `MESA`; normaliza borradores antiguos; expone `cartId`, `setDeliveryType`, `getPosState`; incluye modalidad y mantiene compatibilidad legacy. |
| `apps/mesero/components/pos/pos-terminal.tsx` | Integra selector de modalidad, Menú del Día con badge de stock, bloqueos de ítems, sincronización de holds al agregar/ajustar/quitar/limpiar, campos de mesa condicionados y envío de modalidad/cartId. |
| `apps/mesero/components/pos/mesero-terminal.tsx` | Refresca pedidos cada 15 s solo cuando la pestaña está visible; libera holds al iniciar o cancelar una ronda antes de limpiar el carrito. |
| `apps/mesero/components/pos/open-orders-view.tsx` | Muestra la modalidad en tarjetas/confirmación y la incluye en el filtro/etiqueta de pedidos abiertos. |

### 3.3 Cajero y Store

| Archivo | Cambio |
|---|---|
| `apps/cajero/actions/pos.ts` | El catálogo de Cajero consume `lunchMenuOpen` calculado en servidor en lugar de depender de un reloj local. |
| `apps/cajero/components/pos/pos-terminal.tsx` | Elimina el cálculo local de las 16:00 y usa `lunchMenuOpen` del catálogo; conserva el resto de la UI y reglas de Caja. |
| `apps/cajero/components/pos/lunch-stock-badge.tsx` | Usa el componente compartido `@bbspos/ui`; sin lógica duplicada. |
| `apps/cajero/lib/lunch-stock.ts` | Reexporta `addableUnits` desde `@bbspos/types`. |
| `apps/store/lib/catalog.ts` | Expone `lunchMenuOpen` en el catálogo de Store. |

## 4. Comportamiento implementado

### 4.1 Modalidad `MESA` / `LLEVAR`

- El borrador de Mesero tiene `deliveryType` siempre definido, con `MESA` como valor por defecto.
- Borradores previos sin el campo se normalizan a `MESA`; valores legacy desconocidos no habilitan `DELIVERY`.
- El selector compacto se muestra en la terminal de Mesero; en modo ronda se muestra la modalidad heredada del pedido sin permitir cambiarla.
- En `LLEVAR` se oculta el input de mesa y el servidor guarda `tableLabel: null`.
- En `MESA` la mesa es obligatoria y se valida tanto en cliente como en servidor.
- `createPosOrder` y `addOrderRound` validan la modalidad recibida; un valor inválido devuelve `"La modalidad seleccionada no está disponible."`.
- Si falta mesa en `MESA`, la acción devuelve `"Indica la mesa antes de enviar el pedido."`.
- El ticket, la barra inferior, el diálogo de detalle y las tarjetas de pedidos abiertos muestran la modalidad. Las comandas nuevas y las rondas heredan el tratamiento existente de tipo/modalidad.

### 4.2 Stock y apartado de almuerzos

- `getPosCatalog` entrega al cliente los ítems del día con su stock y el estado `lunchMenuOpen`.
- La UI muestra un badge de stock por plato y bloquea la acción cuando no quedan unidades, ya están todas apartadas o el plato no tiene cuota programada.
- Al agregar un almuerzo se crea/actualiza un hold asociado al `cartId` del navegador; al ajustar cantidad o eliminar la línea se libera la diferencia.
- Al limpiar el carrito o cancelar/iniciar ronda, Mesero sincroniza los holds con lista vacía para no dejar unidades retenidas.
- `holdLunchUnits` falla con `"El ticket no tiene identidad de caja. Recarga la página."` cuando falta la identidad del carrito.
- El TTL existente de holds sigue siendo la red de seguridad ante cierres abruptos o fallos de red.
- Mesero no expone controles de administración de cupos ni puede modificar la cuota del menú.

### 4.3 Corte de las 16:00

- `isLunchCutoffPassed` evalúa la hora en `America/La_Paz` usando el minuto 16:00 como límite duro.
- El catálogo devuelve `lunchMenuOpen: false` tras el corte; la UI de Mesero bloquea los almuerzos.
- Cajero y Store reciben el mismo estado calculado por el servidor.
- Las escrituras de holds, conciliación y capacidad lanzan `LunchCutoffError` tras el corte para la jornada actual; esto cubre creación de pedidos y rondas con almuerzos aunque el cliente haya quedado con una vista previa antigua.
- El corte se limita a la fecha comercial actual; pedidos/reservas de fechas futuras no quedan bloqueados por la hora de hoy.

### 4.4 Sesión y roles

- `getRequiredSession` valida la sesión y el permiso de rol; las acciones de Mesero que crean pedidos, consultan catálogo con stock o manipulan holds requieren una sesión válida con acceso a pedidos.
- `/api/alita-sauces` deja de ser accesible sin sesión válida y responde `401`.
- `ensureOrderAccess` comparte la misma regla de roles de `session.ts`, reduciendo duplicación.

### 4.5 Refresco de pedidos abiertos

- `MeseroTerminal` actualiza pedidos y llama `router.refresh()` cada 15 segundos solo cuando la pestaña está visible.
- Los holds de almuerzos se sincronizan al montar la terminal y se liberan al limpiar el carrito o al iniciar/cancelar una ronda.

## 5. Exclusiones y compatibilidad respetadas

- No se agregaron migraciones Prisma, columnas, tablas, datos semilla ni cambios de esquema.
- No se agregaron dependencias nuevas.
- No se rediseñó la apariencia general de Mesero ni se tocaron las pantallas de Administración o cocina.
- No se implementó offline nuevo, cola local de envío ni cambios en el service worker.
- No se duplicó la cola de impresión ni se modificó el contrato de impresión.
- No se alteraron estados de pedido, reglas de pago/entrega, numeración ni el flujo de Caja.
- No se habilitó `DELIVERY` en Mesero.
- Los archivos ajenos a la tarea (`apps/store/public/images/menu/category-bebida.webp`, el contenido previo de `docs/auditoria-mesero-2026-12-23/` y `indicaciones/`) no se incluyeron en cambios de implementación; este informe es el único archivo nuevo de documentación de esta entrega.

## 6. Verificaciones ejecutadas

### 6.1 Comandos

```powershell
corepack pnpm -r typecheck
# Resultado: OK en los 8 proyectos del workspace.

corepack pnpm -r lint
# Resultado: OK. Warnings preexistentes en store/admin; sin errores.
# Warning de Cajero en lunch-stock-badge.tsx corregido previamente.

corepack pnpm --filter @bbspos/mesero lint
# Resultado: OK.

corepack pnpm --filter @bbspos/cajero lint
# Resultado: OK.

corepack pnpm --filter @bbspos/db verify:lunch
# Resultado: OK; comprobaciones de stock de almuerzos y de holds/TTL.

corepack pnpm --filter @bbspos/mesero build
# Resultado: OK; Next.js 15.5.23, compilación exitosa en 9.2s,
# 6/6 páginas estáticas generadas, rutas /, /login, /api/alita-sauces y auth.

git diff --check
# Resultado: OK; solo avisos de normalización LF/CRLF, sin errores de whitespace.
```

### 6.2 Prueba pura del corte

Se ejecutó una comprobación aislada de `isLunchCutoffPassed` para la zona `America/La_Paz`:

- `15:59` → `false`
- `16:00` → `true`

### 6.3 Verificación de base de datos

`verify:lunch` se ejecutó contra la base de desarrollo y creó/eliminó sus propios datos de prueba sin tocar platos reales. Pasaron las comprobaciones de stock y apartados de almuerzos.

### 6.4 Validación post-build en producción local

- Se detuvo únicamente el servidor de Mesero en el puerto `3003` y se verificó que el puerto quedara libre.
- Se ejecutó el build de producción de Mesero y se levantó nuevamente con el script de producción (`scripts\_prod-launch.bat`); el log `%TEMP%\bbspos-mesero-prod.log` confirmó `Ready`.
- `curl http://127.0.0.1:3003/api/alita-sauces` sin cookie/sesión devolvió `HTTP 401` con `{"error":"No autorizado"}`.
- `curl http://127.0.0.1:3003/` devolvió `HTTP 307` hacia `/login?callbackUrl=%2F`; siguiendo la redirección, `/login` respondió `HTTP 200`.

### 6.5 Pruebas no ejecutadas

- No se realizaron pruebas visuales/E2E en navegador ni en la tablet física durante esta fase.
- No se probó el endpoint con una cookie de sesión inválida/expirada desde navegador; sí se verificó el `401` sin credenciales.
- No se probó el flujo real de creación de pedido con almuerzo antes/después de las 16:00 contra el servidor productivo.
- No se reconstruyeron ni reiniciaron Cajero, Store ni Administración; solo se actualizó el build de Mesero según el alcance solicitado.
- No se hizo `git push`; queda pendiente de confirmación del usuario.

## 7. Criterios de aceptación: estado

- [x] `MESA` es el valor por defecto del borrador y `LLEVAR` está disponible en Mesero.
- [x] La modalidad persiste en el borrador y se normaliza en cargas legacy.
- [x] `LLEVAR` oculta mesa y guarda `tableLabel` nulo; `MESA` exige mesa.
- [x] El servidor valida modalidad y mesa; no confía solo en la UI.
- [x] El catálogo de Mesero muestra stock de almuerzos del día sin exponer ajuste de cupos.
- [x] Los platos sin cuota, agotados o totalmente apartados quedan bloqueados.
- [x] Agregar, ajustar, quitar, limpiar y cancelar ronda sincronizan holds/TTL.
- [x] El corte de las 16:00 se calcula en `America/La_Paz` y se aplica en servidor a Mesero/Cajero/Store.
- [x] Las acciones de Mesero y `/api/alita-sauces` validan sesión/rol.
- [x] `typecheck`, `lint`, `verify:lunch` y `next build` de Mesero pasaron en el estado actual.
- [x] Build de producción de Mesero reiniciado en `3003`; API responde `401` sin sesión y la raíz redirige a `/login` con `200`.
- [ ] Validación funcional/visual en navegador y tablet con el build nuevo ya servido en `3003`.
- [x] Commit selectivo de la Fase 2 creado sin archivos ajenos.
- [ ] `git push` (no realizado; pendiente de confirmación del usuario).

## 8. Riesgos y pendientes

- **Verificación E2E pendiente:** falta probar en tablet/navegador el build nuevo ya servido en `3003` (selector de modalidad, stock del Menú del Día, bloqueo de almuerzos tras 16:00, liberación de holds y refresco de pedidos).
- **Alcance del despliegue:** solo se reconstruyó y reinició Mesero en `3003`. Cajero, Store y Administración siguen sirviendo sus builds previos; para desplegar en ellas los cambios de `packages/types`/`packages/ui` y el nuevo catálogo compartido se requiere reconstruirlas y reiniciarlas en una tarea aparte.
- **Selector dentro de la hoja de detalle:** la modalidad se muestra en la hoja de detalle; el cambio se realiza desde la terminal al cerrar la hoja. Si el criterio exige cambiarla sin cerrar la hoja, puede añadirse un control adicional dentro del diálogo en una iteración posterior.
- **Prueba de carrera de holds:** las liberaciones de holds al limpiar/cancelar se ejecutan con `await` antes de limpiar el carrito; conviene cubrir en E2E la interacción rápida entre limpiar y volver a agregar almuerzos.
- **Estado de Git:** el commit selectivo incluye este informe (`docs/auditoria-mesero-2026-12-23/evidencia-fase2/IMPLEMENTACION_FASE2_BBSPOS_MESERO.md`) y excluye el resto de `docs/auditoria-mesero-2026-12-23/`, `category-bebida.webp` e `indicaciones/`; no se ejecutó `git push`.

## 9. Conclusión

La Fase 2 quedó implementada en código y validada a nivel de tipos, lint, reglas puras de corte, verificación de stock/holds en base de datos, build de producción de Mesero y comprobaciones HTTP post-build. Falta la validación visual/E2E en tablet/navegador sobre el build nuevo y, si el usuario lo confirma, el `git push`. No se modificó el esquema ni la infraestructura de impresión.
