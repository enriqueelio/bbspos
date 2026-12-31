# Implementación Fase 1 — BBSPOS Mesero

Fecha: 2026-12-23

## 1. Resumen de lo implementado

Se implementó únicamente la Fase 1 solicitada en `indicaciones\PROMPT_IMPLEMENTACION_FASE1_BBSPOS_MESERO.md`:

- **M-01:** persistencia segura del pedido en curso por usuario autenticado, recuperación tras recarga, descarte seguro de datos inválidos y limpieza solo después de confirmación del servidor o acción explícita.
- **M-05:** detalle de producto en la comanda de Mesero, numeración visible de 3 dígitos con `daySeq ?? seq` y resultado de impresión devuelto al cliente para distinguir pedido registrado de impresión fallida/no configurada.
- **M-06:** encabezado compacto, pestañas compactas, categorías en barra horizontal desplazable, catálogo de dos columnas en móvil, selector de variantes visible y barra inferior compacta con hoja de detalle del pedido.
- **M-07:** banner PWA integrado al flujo normal (sin superposición), áreas seguras y `viewportFit: "cover"`.

Validaciones finales de Mesero:

- `corepack pnpm --filter @bbspos/mesero typecheck` → correcto.
- `corepack pnpm --filter @bbspos/mesero lint` → correcto.
- `corepack pnpm --filter @bbspos/mesero build` → correcto con Next.js 15.5.23.

No hubo migraciones, cambios de esquema, dependencias nuevas, cambios en paquetes compartidos ni cambios en Cajero, Administración o cocina.

## 2. Archivos modificados y motivo

Todos los cambios de implementación están dentro de `apps\mesero`.

| Archivo | Motivo |
|---|---|
| `apps\mesero\components\pos\pos-cart-store.ts` | M-01: almacenamiento versionado por `userId`, validación/normalización de productos, migración compatible de la clave anterior, `recovered`, `dismissRecovered`, `clearPosCart` y eliminación de `setPosDeliveryType`. |
| `apps\mesero\components\pos\mesero-terminal.tsx` | M-01: recibe y propaga `userId` a `usePosCart(userId)`. M-06: compacta paddings y pestañas con `min-h-11`. |
| `apps\mesero\components\pos\pos-terminal.tsx` | Integración de M-01, avisos de M-05 y cambios M-06/M-07: barra de categorías, catálogo, variantes, Bubbas, resumen compacto, barra inferior y hoja de detalle con `@bbspos/ui` (se usa `[&>button.absolute]:hidden` para ocultar solo la X automática del diálogo y conservar el `DialogClose` propio). |
| `apps\mesero\app\page.tsx` | Pasa `userId={session.user.id}`; encabezado compacto con `pt-safe`; banner PWA dentro del flujo flex de `main`. |
| `apps\mesero\components\pwa-install-banner.tsx` | M-07: de `fixed bottom-0` a elemento `shrink-0` en el flujo, texto compacto, botón `h-11`, `pb-safe` y tolerancia a fallos de `localStorage`. |
| `apps\mesero\app\layout.tsx` | `height: 100dvh` en `body` y `viewportFit: "cover"` para áreas seguras móviles. |
| `apps\mesero\app\globals.css` | Utilidades `.pt-safe`/`.pb-safe` con `env(safe-area-inset-*)` y `height: 100dvh` con fallback `100vh`. |
| `apps\mesero\components\sign-out-button.tsx` | Objetivo táctil de cierre de sesión de `h-10` a `h-11`. |
| `apps\mesero\actions\pos.ts` | M-05: elimina `todayMenuItems` del flujo de Mesero, filtra defensivamente `ALMUERZO`, agrega `menuItemDetail` a la comanda, devuelve `printStatus` en `createPosOrder` y `addOrderRound`. |
| `apps\mesero\lib\printing.ts` | M-05: incluye `menuItemDetail` envuelto e indentado en la comanda y cambia la numeración impresa a `daySeq ?? seq` con `padStart(3, "0")`, alineada con Cajero. |

Archivos nuevos de esta entrega:

- `IMPLEMENTACION_FASE1_BBSPOS_MESERO.md` (este informe).
- `docs\auditoria-mesero-2026-12-23\evidencia-fase1\*.png` (capturas de evidencia).

No modificados en esta tarea:

- `apps\mesero\components\pos\open-orders-view.tsx`: la pestaña Pedidos mantiene su semántica, estados y acciones. Este archivo ya figuraba como untracked antes de esta tarea y no fue editado.
- `apps\mesero\components\pos\mesero-terminal.tsx`: también ya figuraba como untracked antes de esta tarea; se modificó únicamente para propagar `userId` y compactar las pestañas.
- `apps\mesero\public\sw.js` y `manifest.json`: sin cambios.
- `packages\*`: sin diferencias contra el respaldo previo de la fase.
- `apps\cajero\*`, `apps\admin\*`, `apps\store\*`: sin cambios de esta tarea.
- Informes originales de `docs\auditoria-mesero-2026-12-23\`: no sobrescritos.

## 3. Comportamiento antes / después

| Área | Antes | Después |
|---|---|---|
| Borrador en curso | Clave global `bbspos-pos-cart`, lectura sin versión ni dueño; el montaje anterior de la terminal ejecutaba un borrado que podía eliminar el borrador al recargar. | Clave por usuario `bbspos-pos-cart:<userId>`; no se borra al montar; sobrevive recarga; se restaura con aviso no bloqueante; los datos inválidos se descartan; se limpia tras confirmación del servidor o `Limpiar` con confirmación. |
| Cambio de pestaña | Dependía del estado de la página/terminal. | El store permanece montado en `MeseroTerminal` y además se persiste en `localStorage`; el carrito y el total se conservan al alternar Nuevo pedido / Pedidos. |
| Comanda Mesero | `formatComanda` no incluía `menuItemDetail` y numeraba con 5 dígitos. | Incluye `menuItemDetail` envuelto debajo del producto, conservando toppings, notas, variantes y salsas; numera con `daySeq ?? seq` a 3 dígitos, igual que Cajero. |
| Resultado de impresión | La acción no informaba al cliente si la comanda se imprimió, no había impresora o falló. | `createPosOrder`/`addOrderRound` devuelven `printStatus`; la UI muestra toast si se imprimió o un aviso persistente con reimpresión si no; el carrito se limpia solo con pedido/ronda ya registrado. |
| Categorías | Varias filas de botones dentro del contenido. | Barra horizontal fija con scroll táctil, botón seleccionado auto-centrado, iconos/colores existentes del catálogo y sin categoría `ALMUERZO`. |
| Productos y variantes | Ticket expandido permanentemente; selector de variantes podía quedar fuera de vista. | Grilla de 2 columnas en móvil (`md:grid-cols-3`, `lg:grid-cols-4`), panel de variante con scroll al centro, cierre visible, salsas de Alitas Mixtas con contador y confirmación; Bubbas con resumen compacto y panel de resumen completo. |
| Ticket del pedido | Panel siempre visible que ocupaba espacio del catálogo. | Barra inferior compacta solo con productos; muestra cantidad/total y abre una hoja inferior con líneas, variantes, detalles, controles `−/+`, eliminar, mesa, cliente, total y acciones. |
| Banner PWA / áreas seguras | Banner fijo inferior con `z-50` podía tapar la barra o controles. | Banner como hermano en el flujo flex, debajo del contenido y sin superponerse; `pb-safe` en barra inferior, hoja y banner; `pt-safe` en encabezado. |

## 4. Aislamiento del borrador por usuario

- `apps\mesero\app\page.tsx` obtiene `session.user.id` con `getRequiredSession()` y lo pasa a `MeseroTerminal`.
- `MeseroTerminal` llama `usePosCart(userId)`.
- El store usa la clave `bbspos-pos-cart:${userId}` con payload versionado:

```json
{
  "version": 1,
  "ownerId": "user-id",
  "items": [],
  "customerName": "",
  "tableLabel": "",
  "deliveryType": "MESA"
}
```

- Al leer una clave versionada se exige `version === 1` y `ownerId === ownerId` del usuario actual; si no coincide, no se restaura.
- El borrador se hidrata en el efecto de `usePosCart(ownerId)`. Mientras el estado cargado pertenece a otro usuario, el hook devuelve un snapshot vacío, evitando mostrar datos del usuario anterior durante el cambio.
- La clave anterior sin dueño `bbspos-pos-cart` se lee una sola vez como formato legacy compatible; si el usuario actual no tiene clave propia y la clave legacy es válida, se migra a su clave versionada y se elimina la legacy.
- Si el JSON está corrupto, no es un objeto, no tiene `items` válidos o contiene elementos incompatibles, se ignora sin bloquear la aplicación. Los ítems inválidos se descartan individualmente; los ítems `ALMUERZO` se rechazan.
- `clearPosCart()` elimina únicamente la clave del usuario activo y limpia el snapshot.
- Cerrar sesión no borra la clave: cada usuario conserva su propio borrador y el siguiente usuario no puede leerlo.
- No se agregó caducidad automática ni lógica offline.

Limitaciones conocidas del aislamiento:

- `localStorage` es del origen/navegador; el aislamiento es entre usuarios del mismo navegador, no una garantía contra acceso físico o XSS. No se añadió cifrado ni almacenamiento seguro.
- La clave legacy sin dueño no puede atribuirse retroactivamente; se asigna al primer usuario autenticado que abra la terminal después de esta versión. Las claves versionadas posteriores sí quedan aisladas.
- `roundTarget` (pedido destino de una ronda) continúa siendo estado de componente y no se persiste en `localStorage`, igual que antes. Tras una recarga, los productos se recuperan como borrador normal, no como ronda en curso.

## 5. Creación del pedido vs resultado de impresión

### Servidor

- `actions/pos.ts` define `ComandaPrintStatus = "printed" | "not_configured" | "failed"` solo como valor de retorno; no se creó ningún estado persistido ni columna nueva.
- En `createPosOrder` y `addOrderRound`:
  1. El pedido o la ronda se guarda primero en la base de datos.
  2. Luego se intenta imprimir con `getPrinterConfig()` y `printOrderComanda()`.
  3. Si no hay configuración de impresora, devuelve `printStatus: "not_configured"`.
  4. Si la impresión se completa, devuelve `printStatus: "printed"`.
  5. Si la impresión lanza un error, se registra en consola y el pedido permanece creado; devuelve `printStatus: "failed"`.
- En `createPosOrder`, si con configuración de impresora no se encuentra el pedido recién creado para imprimir, se lanza un error controlado y el estado queda `failed`.

### Cliente

- En `submit()` de `pos-terminal.tsx`, después de una respuesta `ok: true`:
  - Se limpia el carrito tanto si `printStatus` es `"printed"` como si es `"failed"` o `"not_configured"`, porque el pedido/ronda ya está registrado.
  - Si fue `"printed"`, se muestra el toast de éxito habitual.
  - Si no fue `"printed"`, se muestra un aviso `role="alert"` que indica que el pedido/ronda fue registrado, que la impresión falló o no está configurada y explícitamente **"No lo envíes de nuevo; puedes reimprimir la comanda."**
  - El aviso ofrece **Reimprimir comanda**, que usa la acción existente `reprintOrder(orderId)`, y un botón Cerrar.
  - Un error de reimpresión se muestra dentro del mismo aviso sin crear ningún pedido nuevo.
- Si la acción devuelve `ok: false` (error de validación/servidor antes de confirmar), se muestra el error y **no se limpia el carrito**.
- Si la promesa lanza una excepción de red/timeout, se conserva el carrito y se muestra una advertencia indicando que el pedido podría haberse creado y que se revise Pedidos antes de reintentar.
- `reprintOrder` conserva las restricciones existentes: solo reimprime pedidos `RECIBIDO` o `ACEPTADO`, y falla con mensaje claro si no hay impresora configurada.

### Limitación no resuelta en Fase 1

- No existe idempotencia de creación ni un contrato que permita distinguir con certeza un timeout de red de un pedido ya guardado. Si el servidor crea el pedido pero la respuesta se pierde, el cliente conserva el carrito y muestra la advertencia para revisar Pedidos; un reintento manual podría duplicar el pedido. Resolverlo requiere cambios de servidor/BD fuera del alcance de esta fase.
- Una impresión puede fallar o quedar ambigua después de que la impresora recibió datos; `printStatus: "failed"` no garantiza que no haya salido papel. La reimpresión usa el mecanismo existente y podría duplicar una comanda en ese caso extremo.
- La reimpresión existente de una ronda imprime la comanda completa del pedido (`reprintOrder`), no solo los ítems de la ronda. No se modificó ese mecanismo por indicación de no alterar la cola/impresión ni las reglas actuales.

## 6. Cambios visuales

- **Encabezado:** una sola fila compacta con logo, `BBSPOS Mesero`, usuario truncado y botón Salir. `pt-safe` para notch/status bar.
- **Pestañas:** Nuevo pedido / Pedidos con contador; altura táctil `min-h-11`, menos padding vertical.
- **Barra de categorías:** horizontal, desplazable, sin varias filas; seleccionada con azul primario, icono y color existentes; efecto de auto-centrado con `scrollTo` suave; no fuerza `BUBAS` y excluye `ALMUERZO`.
- **Catálogo:** estado inicial instructivo "Toma el pedido"; grilla de 2 columnas en móvil, 3 en tablet (`md`) y 4 en escritorio (`lg`); tarjetas sin imágenes porque no se requirió ni se usó imagen de producto; altura táctil mínima 72 px en tarjetas, 44 px en controles.
- **Variantes:** panel visible bajo la categoría, scroll automático al centro (`scrollIntoView`), título "Configurando" y nombre del producto, X y Cancelar táctiles; para Alitas Mixtas se muestra contador `seleccionadas/requeridas` y el botón de confirmación indica cuántas salsas faltan.
- **Bubbas:** subcategorías horizontales; sabores en grilla; al elegir sabor se muestra resumen compacto "Producto en curso" con botón "Ver resumen" que desplaza al panel completo; tamaño, boba y extras con áreas táctiles de 44–48 px; cantidad y subtotal antes de confirmar.
- **Ticket:** barra inferior compacta con badge de cantidad, mesa o "Pedido en curso", total, botón Detalle y Enviar/Agregar ronda. La hoja de detalle usa `@bbspos/ui` `Dialog`, `DialogTitle`, `DialogDescription`, `DialogClose` y `DialogContent`; tiene encabezado fijo, cuerpo con scroll y pie fijo con Mesa/Cliente/Total/acciones.
- **Avisos:** banner de ronda compacto; avisos de recuperación e impresión no bloqueantes en el flujo superior; toast de éxito con ancho limitado al viewport (`w-[calc(100vw-2rem)] max-w-md`).
- **PWA y safe area:** banner de instalación dentro del `main` flex, sin `fixed`; `shrink-0`, `pb-safe`, botón Cerrar de 44 px; barra inferior y pie de la hoja con `pb-safe`; `body` y `main` con `100dvh`.

## 7. Exclusiones respetadas

- **Almuerzos / Menú del Día:** no aparece en el catálogo ni en la UI de Mesero; `getPosCatalog` ya no llama `todayMenuItems()`, devuelve `menuItems: []`, filtra `ALMUERZO` de categorías y `cartaItems`; el store también rechaza ítems `ALMUERZO`.
- No se agregó stock de almuerzos, cupos, apartados, reservas, holds, TTL ni corte de las 16:00.
- No se modificó la lógica de almuerzos de Cajero, Administración, base de datos ni otros módulos.
- **Modalidad:** no se agregó selector de modalidad; el envío de Mesero llama `createPosOrder(..., "MESA", mesa)`. Se conservan tipos legacy (`PosDeliveryType`, `createPosOrder` y comanda) por compatibilidad, pero la UI y el flujo nuevo no habilitan `LLEVAR` ni `DELIVERY`.
- No se cambiaron estados de pedido, reglas de pago, entrega, rondas ni permisos.
- No se cambió el destino del envío ni la integración con Caja/cocina.
- No se añadieron dependencias, endpoints nuevos ni migraciones/cambios Prisma.
- No se añadió funcionamiento offline, cola local de envío, caché de datos comerciales ni cambios en el service worker.
- No se modificó la pestaña Pedidos salvo lo indirectamente necesario por el contenedor/encabezado; `open-orders-view.tsx` no fue editado.

## 8. Pruebas ejecutadas y resultados exactos

### 8.1 Comandos reales del proyecto

Ejecutados en `C:\Users\lelio\Documents\bbspos`:

```powershell
corepack pnpm --filter @bbspos/mesero typecheck
# $ tsc --noEmit
# Resultado: exit 0, sin errores.

corepack pnpm --filter @bbspos/mesero lint
# $ eslint . --ext .ts,.tsx
# Resultado: exit 0, sin errores ni warnings.

corepack pnpm --filter @bbspos/mesero build
# Next.js 15.5.23
# ✓ Compiled successfully in 4.2s
# Linting and checking validity of types ...
# ✓ Generating static pages (6/6)
# Rutas: /, /_not-found, /api/alita-sauces, /api/auth/[...nextauth], /login
# Middleware 63.5 kB
```

El build final se ejecutó después de detener el servidor de prueba en el puerto 3003 y terminó correctamente.

### 8.2 Verificación de `formatComanda` (M-05)

Se ejecutó `formatComanda` con datos sintéticos usando `tsx` (sin tocar la base de datos) con `seq: 12345`, `daySeq: 42`, una Alitas Mixtas con `menuItemDetail`, topping extra, una bebida, nota y total. Resultado relevante:

- Cabecera: `COMANDA #042` (se usó `daySeq` antes que `seq`, con `padStart(3, "0")`).
- Detalle bajo el producto, envuelto e indentado:
  `Salsas: Agridulce, Buffalo sin` / `picante`.
- Se conservaron topping extra, bebida, indicaciones y total.

### 8.3 Pruebas funcionales y visuales con Playwright

Entorno: build de producción de Mesero servido en `http://localhost:3003/` con Next.js 15.5.23 y Chromium de Playwright. Fue emulación de navegador, no dispositivo físico. Se usó `http://127.0.0.2:3003/` únicamente para probar el banner PWA, ya que el código lo oculta en `localhost`/`127.0.0.1`.

Casos ejecutados:

- Login `mesero` / `mesero123`; carga del catálogo sin categoría de almuerzos/Menú del Día.
- **Alitas Mixtas:** selección de 6 unidades (40 Bs), 2/2 salsas (`Agridulce`, `Buffalo`), confirmación; barra inferior con 1 ítem y 40 Bs; hoja de detalle con `Detalle: Salsas: Agridulce, Buffalo` y aviso de mesa faltante.
- **Bubbas:** Capuchino, selección/preselección de Grande y Tapioca, resumen "Producto en curso", "Ver resumen", confirmación; el carrito combinado con Alitas Mixtas llegó a 60 Bs.
- **Persistencia:** recarga de la página con carrito existente; se mostró "Pedido en curso recuperado en este dispositivo." y se conservaron los productos y el total.
- **Aislamiento:** cerrar sesión de mesero y entrar con `admin` / `admin123`; no se mostró el carrito ni el aviso de recuperación del mesero. Las claves `localStorage` observadas fueron `bbspos-pos-cart:<userId>` por usuario; no se compartió el borrador.
- **Almacenamiento corrupto:** se reemplazó el contenido de la clave del carrito por JSON inválido y se recargó; la aplicación cargó sin error de página y sin restaurar datos inválidos.
- **Pestañas:** alternar Nuevo pedido / Pedidos conservó carrito y total.
- **Limpiar:** confirmación nativa "¿Limpiar todo el pedido en curso?"; al aceptar desaparecieron el carrito, la barra inferior y la hoja de detalle.
- **Anchuras 320, 360, 390 y 430 px:** en todas se cumplió `window.innerWidth === document.documentElement.scrollWidth === document.body.scrollWidth` (sin desbordamiento horizontal).
- **Tablet 768 px:** grilla de 3 columnas, sin desbordamiento horizontal (`scrollWidth = 768`).
- **Hoja de detalle a 320×640:** rectángulo `{x:0, y:124.5, width:320, height:515.5}`; botones Limpiar/Enviar a Caja dentro del viewport (`y: 579–627`); controles de cantidad/eliminar de 44×44 px.
- **Barra inferior a 320×640 con banner PWA:** banner `{x:0, y:541, width:320, height:99, bottom:640}`; botón Enviar `{x:233, y:473, width:75, height:56, bottom:529}`; sin solapamiento (`529 < 541`) y sin overflow horizontal.
- **Barra inferior a 360×780 con banner PWA:** banner `{top:681, bottom:780, height:99}`; botón Enviar `{top:613, bottom:669}`; sin solapamiento.
- **PWA banner:** visible en `http://127.0.0.2:3003/` a 320 y 360 px; botón Cerrar de 44 px; sin tapar barra ni envío.

Nota de entorno: durante la primera validación visual, un contexto de navegador con caché previa del service worker mostró `ChunkLoadError: Loading chunk 34 failed` después de recompilar. Se detuvo el `next start` anterior, se reinició con el build nuevo y se repitieron las pruebas en contexto aislado; todas pasaron. No se cambió `sw.js`.

### 8.4 Comparación de alcance

- Se comparó `apps\mesero` y `packages` contra el respaldo `C:\Users\lelio\AppData\Local\Temp\opencode\bbspos-fase1-before`.
- Cambios en `apps\mesero`: los archivos listados en la sección 2.
- `packages`: sin diferencias.
- No se modificaron archivos de `apps\cajero`, `apps\admin` ni `apps\store` en esta tarea.

## 9. Pruebas no realizadas y motivo

- **Teléfono/tablet físico y PWA instalada en standalone:** solo se usó Chromium con emulación de viewport; no hubo dispositivo real. No se probó la instalación PWA real ni iOS/Android standalone.
- **Teclado virtual real:** no se probó con teclado nativo de iOS/Android. El layout usa `100dvh` y la hoja `max-h-[90dvh]`, pero el ajuste real al abrir/cerrar teclado requiere dispositivo físico.
- **Impresión física y estados de impresión end-to-end:** no se creó un pedido/ronda real para no modificar la base de datos de desarrollo y porque no hay impresora configurada/validada en esta prueba. El camino de UI de error de impresión se verificó por revisión de código y el formato de comanda con una prueba aislada de `formatComanda`.
- **Fallo de red/timeout real antes o después de confirmar:** no se simuló un timeout de red extremo a extremo; está implementado el manejo por `try/catch` y el aviso, y documentada la limitación de idempotencia.
- **Reimpresión real:** no se ejecutó contra impresora; se verificó que la UI llama a `reprintOrder(orderId)` existente y conserva los mensajes de error.
- **Producto simple sin variantes:** no se hizo clic en un ítem de carta sin variantes en Playwright; el camino `tapCartaItem` con `options.length === 0` se revisó en código y compiló. Los flujos Bubbas y Alitas Mixtas sí se probaron.
- **Otras combinaciones de variantes:** solo se probó Alitas Mixtas (salsas) y Bubbas (tamaño, tipo de boba y extras); variantes simples de otros productos no se probaron una por una.
- **Regresión automatizada de Cajero/Administración/cocina:** no se ejecutaron suites de esas apps; el alcance de archivos modificados no las toca y `packages` quedó idéntico al respaldo. No hay script de tests en `apps\mesero\package.json`.
- **Configuración de Administración:** no se modificaron categorías/productos reales ni se probó el efecto de desactivar una categoría desde Administración; el orden y visibilidad se toman del catálogo ya existente.
- **Navegadores distintos de Chromium:** no se probó Safari, Firefox, WebKit iOS ni Samsung Internet.

## 10. Evidencia visual

Capturas guardadas en `docs\auditoria-mesero-2026-12-23\evidencia-fase1\`:

- `320-detalle-pedido.png`: hoja de detalle del pedido a 320 px, con total, controles y pie de acciones visibles.
- `320-banner-pwa-barra.png`: barra inferior, botón Enviar y banner PWA a 320×640 sin solapamiento.
- `360-banner-pwa-barra.png`: barra inferior y banner PWA a 360×780 sin solapamiento.
- `360-nuevo-pedido-bubbas.png`: pantalla Nuevo pedido en categoría Bubbas con sabores y resumen de producto.

Las capturas se revisaron visualmente; la identidad visual se mantiene en fondo oscuro, azul primario y controles grises.

## 11. Riesgos y pendientes

- **Idempotencia de creación:** un timeout después de que el servidor creó el pedido no puede distinguirse con el contrato actual; se conserva el carrito y se advierte revisar Pedidos. Requiere definición de backend/BD para Fase 2.
- **Ambigüedad de impresión:** un fallo de impresión puede ocurrir después de que la impresora haya recibido datos; `reprintOrder` podría duplicar una comanda. Es una limitación del transporte/impresora existente, no se cambió en esta fase.
- **Reimpresión de ronda:** el mecanismo existente reimprime la comanda completa del pedido, no una comanda exclusiva de la ronda agregada. Se dejó así por el alcance de no cambiar la infraestructura de impresión.
- **`roundTarget` no persistido:** si se recarga mientras se agrega una ronda, los productos se recuperan como borrador normal (no como ronda). Es el comportamiento previo del almacenamiento; conviene definir si se requiere persistir la intención de ronda en una fase posterior.
- **Almacenamiento no disponible:** si `localStorage` falla al escribir, el carrito sigue en memoria pero no sobrevive una recarga; no se añadió aviso de cuota.
- **Validación física:** falta confirmar en teléfono real el teclado virtual, el área segura con notch y la instalación/standalone PWA.
- **Selección de variantes simples y producto directo:** faltó una pasada manual adicional de esos caminos; no hay señal de error en compilación ni en los flujos Bubbas/Alitas Mixtas.
- **Estado de Git:** el repositorio tenía cambios locales previos del usuario; esta tarea no hizo commit ni descartó cambios ajenos.

## 12. Confirmación de no migraciones ni cambios de reglas comerciales

- No se crearon ni modificaron migraciones, `schema.prisma`, tablas, columnas ni datos de SQLite.
- No se añadieron dependencias ni paquetes nuevos.
- No se modificaron precios, impuestos, descuentos, stock, permisos, estados de pedido, reglas de pago/entrega/rondas ni integración con Caja o cocina.
- No se modificó `packages\db`, `packages\types`, `packages\ui` ni `packages\config` en esta fase.
- No se modificó Cajero, Administración ni otros módulos.
- Mesero no muestra ni gestiona almuerzos/Menú del Día.
- No se habilitaron `LLEVAR` ni `DELIVERY` en la interfaz de Mesero.
- No se agregó funcionalidad offline ni se tocó el service worker.

## 13. Criterios de aceptación: estado

### Continuidad

- [x] Pedido en curso sobrevive a recarga (Playwright, mismo usuario).
- [x] Se restaura para el mismo usuario (Playwright).
- [x] Otro usuario no puede ver el borrador anterior (Playwright y revisión de claves `ownerId`).
- [x] Almacenamiento corrupto no bloquea la app (Playwright con JSON inválido).
- [x] Cambiar pestañas no pierde el carrito (Playwright).
- [x] Error previo a confirmación conserva el pedido (revisión de `submit()`; no se forzó un fallo de red E2E).
- [x] Pedido confirmado limpia carrito aunque impresión falle (revisión de `submit()`; no se creó un pedido real E2E).
- [x] Limpiar requiere confirmación (Playwright).
- [x] No se añadió falsa promesa offline (sin cambios en SW; sin cola local).

### Comanda e impresión

- [x] Comanda incluye detalle disponible en datos existentes (`menuItemDetail`; prueba de `formatComanda`).
- [x] No pierde variantes, salsas, toppings ni notas (prueba de `formatComanda` y revisión de `toComandaItems`).
- [x] Numeración alineada con Caja/UI (`daySeq ?? seq`, 3 dígitos; comparado con `apps\cajero\lib\printing.ts`).
- [x] Mesero distingue pedido creado de impresión fallida/no configurada (implementación por `printStatus` y mensajes; verificación E2E con impresora pendiente).
- [x] Reimpresión usa mecanismo existente (`reprintOrder`; no probado contra impresora real).
- [x] Fallo de impresión no induce a crear otro pedido (mensaje explícito "No lo envíes de nuevo", carrito limpio si el pedido fue registrado).

### Ergonomía

- [x] Categorías navegables horizontalmente sin varias filas (Playwright y captura).
- [x] Se respeta configuración de Administración (catálogo server-side; sin cambios de categorías reales en la prueba).
- [x] Productos legibles y cómodos de tocar (capturas; tarjetas ≥ 72 px; controles ≥ 44 px).
- [x] Variantes siguen funcionando (Bubbas y Alitas Mixtas probados; variantes simples no probadas una a una).
- [x] Ticket consultable bajo demanda (barra + hoja; Playwright).
- [ ] Controles no quedan tapados por banner, teclado o área segura: banner y barra verificados en emulación 320/360; teclado virtual y dispositivo real pendientes.
- [x] No se altera innecesariamente la identidad visual (capturas revisadas).

### Exclusiones y no regresión

- [x] Mesero no muestra ni gestiona almuerzos/Menú del Día (UI/Playwright y filtros de servidor/store).
- [x] No se implementó stock, cupos, holds ni corte de las 16:00 para Mesero.
- [x] No se modificó el flujo de almuerzos de Cajero/Administración.
- [x] No se habilitó `LLEVAR` ni `DELIVERY` en la UI; envío fijo `MESA`.
- [x] No se cambiaron estados, pagos, entregas ni rondas.
- [x] No se añadieron migraciones ni cambios de esquema.
- [x] Cajero, Administración y cocina mantienen su comportamiento (sin archivos modificados en esas apps en esta tarea; `packages` sin diferencias contra el respaldo).

## 14. Punto que requiere aprobación antes de Fase 2

- Definir si se implementará idempotencia de creación de pedidos/rondas para eliminar el riesgo de duplicado ante timeout después de guardado; requiere cambios de contrato/backend/BD fuera de esta fase.
- Definir si `roundTarget` debe persistirse en el borrador para recuperar la intención de ronda tras recarga.
