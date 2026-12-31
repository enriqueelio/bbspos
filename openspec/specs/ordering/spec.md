# Ordering Specification

## Purpose

Gestiona los pedidos del restaurante: creación de un pedido desde el carrito del cliente, persistencia de sus bebidas con el precio capturado, y seguimiento de su estado por el personal del restaurante.

## Requirements

### Requirement: Creación de pedido desde el carrito

El sistema SHALL permitir crear un pedido con los ítems del carrito, pudiendo ser cada ítem una bebida (con su configuración: categoría, sabor, tamaño y tipo de boba, y sus toppings con precio capturado) o un platillo del menú (con su nombre, sección/categoría, su precio fijo capturado y, cuando aplique, su variante con el precio de la variante capturado), persistiendo en cada caso la cantidad, el precio unitario capturado y el total del pedido en bolivianos. El pedido SHALL aceptar además indicaciones especiales opcionales del cliente. Si el método de pago es `PENSION`, el pedido SHALL persistir `accountId` referenciando la `CustomerAccount` del pensionado, y el sistema SHALL validar que la cuenta exista y, si es `POSTPAGO`, que el consumo no exceda el `creditLimit`.

#### Scenario: Pedido creado con pago PENSION

- **WHEN** el cajero crea un pedido seleccionando "Cuenta Pensionado" y eligiendo un pensionado
- **THEN** el pedido se crea con `paymentMethod = PENSION`, `accountId` = `CustomerAccount.id` del pensionado, y el `balance` de la cuenta se actualiza atómicamente (aumenta la deuda en `POSTPAGO`, reduce el saldo en `PREPAGO`)

#### Scenario: Pedido PENSION rechazado por límite de crédito Postpago

- **WHEN** el cajero intenta crear un pedido `PENSION` para un pensionado `POSTPAGO` cuyo consumo excedería su `creditLimit`
- **THEN** el sistema rechaza la creación con un error que indica el límite y el saldo disponible, y no crea el pedido

#### Scenario: Pedido PENSION de un cliente sin cuenta

- **WHEN** se intenta crear un pedido `PENSION` para un cliente que no tiene `CustomerAccount`
- **THEN** el sistema rechaza la operación y no crea el pedido

#### Scenario: Pedido creado correctamente

- **WHEN** el cliente confirma el checkout con al menos un ítem en el carrito
- **THEN** el sistema crea el pedido con sus ítems (bebidas y/o platillos), el total calculado y un estado inicial, y vacía el carrito

#### Scenario: Checkout con carrito vacío

- **WHEN** el cliente intenta confirmar el checkout sin ítems en el carrito
- **THEN** el sistema rechaza la creación del pedido e informa que el carrito está vacío

#### Scenario: El pedido es inmutable en sus precios

- **WHEN** el catálogo cambia de precios después de creado un pedido
- **THEN** el pedido conserva los precios unitarios que tenía al momento de su creación, tanto para bebidas como para platillos

#### Scenario: Línea de platillo persistida en el pedido

- **WHEN** el carrito incluye un platillo del Menú del Día o de la carta
- **THEN** el ítem del pedido persiste el nombre del platillo, su sección/categoría, el precio fijo capturado y la cantidad, y se muestra correctamente en la comanda y en el listado de pedidos

#### Scenario: Línea de platillo con variante persistida

- **WHEN** el carrito incluye un platillo de la carta con variante elegida (ej: Milanesa de Res)
- **THEN** el ítem del pedido persiste además el nombre de la variante y el precio de la variante capturado al momento de la venta

#### Scenario: Pedido con indicaciones especiales

- **WHEN** el cliente envía el pedido con indicaciones especiales escritas
- **THEN** el pedido persiste las indicaciones y estas se muestran en la comanda y en la tarjeta expandida de la cola

### Requirement: Validación de disponibilidad y vigencia de platos

Al cotizar o crear o editar un pedido desde las terminales de cajero y mesero, el servidor SHALL validar cada plato del catálogo contra su registro en la base de datos: SHALL exigir que exista, que esté disponible (`available = true`) y que su vigencia `activeDays` incluya el día local actual en `America/La_Paz` (vacío o nulo significa todos los días). Cuando el ítem incluya una variante (`optionId`), SHALL exigir que esa variante pertenezca al plato seleccionado. Si alguna validación falla, el sistema SHALL rechazar la operación con un error claro y SHALL NOT crear ni modificar el pedido.

#### Scenario: Plato fuera de su día rechazado

- **WHEN** se intenta agregar o crear un pedido con una promo que no está vigente para el día local actual
- **THEN** el servidor rechaza la solicitud indicando que el producto no está disponible hoy y el pedido no se crea ni se modifica

#### Scenario: Plato no disponible rechazado

- **WHEN** se intenta cotizar o guardar un pedido con un plato marcado como no disponible
- **THEN** el servidor rechaza la operación y no persiste el ítem

#### Scenario: Variante ajena al plato rechazada

- **WHEN** un ítem envía una variante que no pertenece al plato indicado
- **THEN** el servidor rechaza la operación con un error de precio inválido y no crea el pedido

### Requirement: Cantidades de extras en bebidas

Cada `OrderItemTopping` SHALL persistir una cantidad entera positiva (`qty`) además del `toppingId`, nombre y precio unitario. Un mismo topping SHALL aparecer una sola vez por `OrderItem`; el sistema SHALL rechazar extras duplicados. El total de la bebida SHALL calcularse como `(precio base + Σ precio unitario del topping × qty) × quantity del OrderItem`, y el ingreso de extras SHALL seguir la misma fórmula. Los pedidos históricos sin cantidad SHALL interpretarse con `qty = 1` mediante el valor por defecto de la base de datos. Los terminales que no ofrezcan selector de cantidad por extra (Mesero y tienda) SHALL registrar cada topping con `qty = 1`.

#### Scenario: Extra con cantidad mayor a uno

- **WHEN** se crea un pedido con una bebida de 35 Bs, Explosiva ×1 de 5 Bs y Tapioca ×2 de 4 Bs cada una
- **THEN** la base guarda dos filas de topping, una con `qty = 1` y otra con `qty = 2`, y el total de la bebida es 48 Bs

#### Scenario: Cantidad multiplicada por unidades del producto

- **WHEN** un `OrderItem` de bebida tiene `quantity = 2` y Tapioca ×2 de 4 Bs
- **THEN** el total del ítem incluye `2 × (base + 8 Bs)` y el ingreso de extras del pedido suma `2 × 8 Bs`

#### Scenario: Extra duplicado rechazado

- **WHEN** una petición de creación de pedido envía dos veces el mismo `toppingId` en una bebida
- **THEN** el servidor rechaza el pedido y no guarda ni el pedido ni sus ítems

#### Scenario: Cantidad de extra inválida rechazada

- **WHEN** una petición envía `qty` cero, negativa, decimal, no numérica o ausente en un topping
- **THEN** el servidor rechaza el pedido sin persistir datos

#### Scenario: El servidor recalcula desde el catálogo

- **WHEN** el cliente envía un precio manipulado para un topping con `qty = 2`
- **THEN** el servidor ignora el precio recibido, guarda el precio vigente de la base y calcula el total usando ese precio × 2

#### Scenario: Histórico sin cantidad

- **WHEN** existen `OrderItemTopping` creados antes de la columna `qty`
- **THEN** la migración les asigna `qty = 1` y los cálculos, comandas y reportes los tratan como una unidad

#### Scenario: Terminal sin selector de cantidad

- **WHEN** un pedido se crea desde Mesero o la tienda
- **THEN** cada topping seleccionado se guarda con `qty = 1` y el total conserva el comportamiento previo

### Requirement: Identificación del pedido

El sistema SHALL asignar a cada pedido un identificador único, registrar la fecha y hora de creación y asignar dos secuencias: `seq`, que es un contador global único que nunca se reinicia, y `daySeq`, que comienza en 1 al inicio de cada día local (`America/La_Paz`) y se incrementa con cada pedido de ese día. El número visible del ticket SHALL ser `daySeq` y, solo cuando un pedido histórico no lo tenga, `seq` como respaldo. La secuencia diaria SHALL ser única por día y el sistema SHALL evitar asignar dos veces el mismo número dentro de la misma jornada.

#### Scenario: Pedido identificable

- **WHEN** se consulta un pedido
- **THEN** el sistema devuelve su identificador único, su fecha de creación y sus secuencias global y diaria

#### Scenario: Número de secuencia diario

- **WHEN** un pedido se crea después de otro el mismo día
- **THEN** el sistema le asigna el siguiente `daySeq` del día (1, 2, 3, ...) sin importar el `seq` global

#### Scenario: Reinicio diario de la secuencia visible

- **WHEN** se crea el primer pedido de un día nuevo
- **THEN** su `daySeq` es 1, independientemente del último número del día anterior

#### Scenario: Número visible del ticket

- **WHEN** el sistema muestra el número del pedido en tickets, cola, comandas y reimpresiones
- **THEN** usa `daySeq` y, si ese pedido histórico no tiene `daySeq`, usa `seq` como respaldo

### Requirement: Estados de pedido

El sistema SHALL mantener el estado de cada pedido dentro de una secuencia definida: `RECIBIDO` (comanda impresa esperando en caja), `ACEPTADO` (pago registrado por el cajero) y `ENTREGADO` (bebidas entregadas al cliente), además del estado terminal `ANULADO`. Todo pedido SHALL pasar obligatoriamente por `ACEPTADO` antes de poder entregarse, sin retrocesos ni saltos de estado. El sistema SHALL permitir anular un pedido desde cualquier estado como transición terminal irreversible, registrando el motivo y el momento de la anulación.

#### Scenario: Avance de estado

- **WHEN** el personal del restaurante registra el pago de un pedido recibido y luego entrega las bebidas
- **THEN** el estado del pedido avanza de `RECIBIDO` a `ACEPTADO` y luego a `ENTREGADO`

#### Scenario: No retroceder de estado

- **WHEN** el personal intenta regresar un pedido a un estado anterior
- **THEN** el sistema rechaza la transición

#### Scenario: Entrega sin pago bloqueada

- **WHEN** el personal intenta entregar un pedido que sigue en `RECIBIDO` sin registrar su pago
- **THEN** el sistema rechaza la operación e indica que primero debe registrarse el pago

#### Scenario: Pedido anulado no avanza

- **WHEN** el personal intenta marcar como entregado un pedido en estado `ANULADO`
- **THEN** el sistema rechaza la transición y el estado permanece en `ANULADO`

#### Scenario: Anulación de un pedido

- **WHEN** el personal anula un pedido indicando el motivo
- **THEN** el pedido pasa al estado anulado con su motivo y momento registrados, y no puede volver a ningún otro estado

### Requirement: Registro de pago del pedido

El sistema SHALL permitir al cajero aceptar un pedido en estado `RECIBIDO` registrando el método de pago elegido por el cliente, únicamente **Efectivo** o **QR**, junto con la fecha de pago y el usuario responsable; el pedido pasa a `ACEPTADO`. El cajero puede registrar un pago simple (un método) o un pago dividido (dos métodos con montos explícitos que sumen el total). Los pedidos con `paymentMethod = PENSION` se crean directamente en `ACEPTADO` (ya "pagados" a cuenta) y llevan `accountId`; no pasan por esta acción de aceptación posterior.

#### Scenario: Aceptación con Efectivo

- **WHEN** el cajero registra el pago de un pedido recibido seleccionando Efectivo
- **THEN** el pedido pasa a `ACEPTADO` con método Efectivo, fecha de pago y responsable registrados

#### Scenario: Aceptación con QR

- **WHEN** el cajero registra el pago de un pedido recibido seleccionando QR
- **THEN** el pedido pasa a `ACEPTADO` con método QR, fecha de pago y responsable registrados

#### Scenario: Pago dividido

- **WHEN** el cajero acepta un pedido usando la opción de cobro dividido, indicando dos métodos distintos y montos que sumen el total
- **THEN** el sistema registra ambos métodos de pago con sus montos y marca el pedido como `ACEPTADO`

#### Scenario: Aceptación exige método

- **WHEN** el cajero intenta aceptar un pedido sin seleccionar un método de pago válido
- **THEN** el sistema rechaza la operación

#### Scenario: Pago dividido con montos inválidos

- **WHEN** el cajero intenta registrar un pago dividido pero los montos no suman el total, los métodos son iguales, o alguno es cero
- **THEN** el sistema rechaza la operación y muestra un mensaje de error descriptivo

#### Scenario: Pedido PENSION ya nace ACEPTADO

- **WHEN** se crea un pedido con `paymentMethod = PENSION` y `accountId` válido
- **THEN** el pedido se crea directamente con `status = ACEPTADO`, `paidAt = now()`, y `accountId` referenciando la `CustomerAccount`

### Requirement: Listado de pedidos en el admin

El sistema SHALL mostrar al personal del restaurante la lista de pedidos con sus bebidas, toppings, totales, estado y antigüedad, permitiendo filtrar por estado.

#### Scenario: Listado con filtro por estado

- **WHEN** el admin consulta los pedidos filtrando por un estado
- **THEN** el sistema devuelve únicamente los pedidos en ese estado

#### Scenario: Detalle de un pedido

- **WHEN** el admin selecciona un pedido
- **THEN** el sistema muestra sus bebidas con configuración, toppings, cantidades, precios unitarios y total

### Requirement: Anulación de un pedido por el admin

El sistema SHALL permitir al admin anular un pedido mediante un diálogo flotante de confirmación donde se pide el motivo, persistir el motivo, la fecha/hora y el usuario que ejecutó la anulación, y ocultar las acciones secundarias (Descontar/Anular) una vez anulado.

#### Scenario: Anulación confirmada con motivo

- **WHEN** el admin selecciona Anular, escribe el motivo obligatorio en el diálogo flotante y confirma
- **THEN** el sistema cambia el pedido a `ANULADO`, guarda `cancelReason`, `cancelledAt` y `canceledById`, y la tarjeta muestra "Anulado por: {usuario} ({rol}) · Motivo: {motivo} · {fecha/hora}"

#### Scenario: Anulación sin motivo

- **WHEN** el admin intenta confirmar la anulación sin haber escrito un motivo
- **THEN** el sistema deshabilita la confirmación hasta que el motivo esté presente

#### Scenario: Pedido anulado sin acciones secundarias

- **WHEN** un pedido está en estado `ANULADO`
- **THEN** la tarjeta oculta los botones Descontar y Anular; solo conserva acciones permitidas como "Reimprimir comanda"

### Requirement: Consumo de la cantidad diaria de almuerzos al crear y anular pedidos

Todo pedido que incluya unidades de un plato del Menú del Día SHALL consumirlas de la cantidad disponible de la jornada en que ese plato se produce: la jornada de la fecha pactada cuando el pedido es una reserva, y la jornada de creación del pedido en cualquier otro caso. El consumo SHALL derivarse de los ítems del pedido, de modo que se compute igual sin importar desde qué terminal, rol o dispositivo se creó el pedido.

Anular un pedido SHALL restituir automáticamente las unidades que ese pedido consumió en la jornada correspondiente, devolviendo la cantidad disponible al valor que tendría si el pedido nunca se hubiera creado, y sin que el personal deba corregir la cantidad a mano.

#### Scenario: La venta descuenta la cantidad del día

- **WHEN** se crea un pedido con tres unidades de un plato del Menú del Día
- **THEN** la cantidad disponible de ese plato para la jornada disminuye en tres

#### Scenario: La reserva descuenta en su fecha

- **WHEN** se crea un pedido reserva con unidades de un plato del Menú del Día para una fecha posterior
- **THEN** las unidades se descuentan de la cantidad disponible de esa fecha y no de la del día de creación

#### Scenario: La anulación restituye

- **WHEN** un pedido con unidades de un plato del Menú del Día es anulado
- **THEN** la cantidad disponible del plato vuelve a incluir esas unidades

#### Scenario: La entrega no restituye

- **WHEN** un pedido con unidades de un plato del Menú del Día se marca como entregado
- **THEN** la cantidad disponible del plato no cambia, porque las unidades se consumieron al crearse el pedido

#### Scenario: Venta desde otra terminal

- **WHEN** un pedido con unidades de un plato del Menú del Día se crea desde una terminal distinta a la del cajero que programa la cantidad
- **THEN** esa venta también descuenta de la cantidad disponible de la jornada

#### Scenario: Venta desde el POS del mesero

- **WHEN** un pedido con unidades de un plato del Menú del Día se crea desde el POS del mesero, que no muestra contadores ni aparta unidades
- **THEN** el sistema comprueba el cupo de todas formas al guardar y rechaza el pedido si ya no alcanza, contando como tomado lo que cualquier caja tenga apartado

### Requirement: El pedido se rechaza si el cupo ya no alcanza

Al guardar un pedido, el sistema SHALL comprobar, dentro de la misma transacción que lo crea o actualiza, que la cantidad disponible de cada plato del Menú del Día incluido en el pedido alcanza para la jornada donde va a contar la venta, y SHALL rechazar el pedido si no alcanza. La comprobación SHALL excluir de lo vendido el pedido que se está editando, para que sus ítems anteriores no se cuenten dos veces, y SHALL considerar el apartado propio de la caja como disponible porque esas unidades ya son suyas.

Un rechazo por cupo SHALL informar al cajero qué plato se quedó sin unidades y SHALL distinguirse de un fallo técnico, para que la interfaz lo muestre como aviso de cantidad y no como un error genérico al cobrar.

#### Scenario: El cupo se agota entre el alta y el cobro

- **WHEN** una caja tiene un plato en su ticket y, antes de cobrar, otra caja agota las unidades que quedaban
- **THEN** al guardar el pedido el sistema lo rechaza e informa que ese plato ya no queda, sin crear el pedido

#### Scenario: Editar un pedido no cuenta sus propias unidades dos veces

- **WHEN** se actualiza un pedido ya registrado para cambiar sus unidades de un plato del Menú del Día
- **THEN** la comprobación de cupo no cuenta como vendidas las unidades que ese mismo pedido ya tenía, y solo exige el incremento

#### Scenario: La reserva se valida contra su fecha

- **WHEN** se guarda un pedido reserva con un plato del Menú del Día para una fecha en la que ese plato no tiene cantidad programada
- **THEN** el sistema rechaza el pedido e informa que el plato no tiene cantidad asignada para esa fecha

### Requirement: Descuento a un pedido por el admin

El sistema SHALL permitir al admin aplicar un descuento mediante un diálogo flotante de confirmación con monto y motivo, persistir quién lo aplicó, y reflejar el saldo y el monto descontado en la tarjeta.

#### Scenario: Descuento confirmado con motivo

- **WHEN** el admin selecciona Descontar, ingresa el monto y el motivo obligatorio en el diálogo y confirma
- **THEN** el sistema reduce el `total`, incrementa `discountAmount`, guarda `discountReason`, `discountedAt` y `discountedById`, y la tarjeta muestra el saldo junto a "Descuento de {monto}"

#### Scenario: Descuento sin motivo

- **WHEN** el admin intenta confirmar el descuento sin haber escrito el motivo
- **THEN** el sistema deshabilita la confirmación hasta que el motivo esté presente

### Requirement: Gestos y desbordamiento táctil en la terminal de tablet

El sistema SHALL fijar la terminal del mesero a la altura visible de la pantalla (`100dvh`), bloquear el pull-to-refresh del navegador y evitar el rebote del desbordamiento vertical para que la interfaz se comporte como una app nativa en tablet.

#### Scenario: Interfaz fija a pantalla completa

- **WHEN** el mesero usa la terminal en una tablet
- **THEN** el contenedor raíz ocupa exactamente la altura visible (`h-dvh` con `overflow:hidden` en el cuerpo) y el contenido interno hace scroll sin mostrar barras de navegación flotantes

#### Scenario: Sin recarga por deslizamiento accidental

- **WHEN** el mesero desliza hacia abajo en el catálogo
- **THEN** la página no se recarga (pull-to-refresh desactivado vía `overscroll-behavior-y: none`) y el avance del pedido actual no se pierde

### Requirement: Despliegue del QR de pago en la confirmación

El sistema SHALL mostrar el QR de pago configurado en la pantalla de confirmación del pedido, junto al número de pedido, cuando exista un QR de pago activo.

#### Scenario: Confirmación con QR configurado

- **WHEN** el cliente confirma un pedido y existe un QR de pago activo
- **THEN** la pantalla de confirmación muestra el QR de pago junto al número de pedido para que el cliente pueda escanearlo y pagar

#### Scenario: Confirmación sin QR configurado

- **WHEN** el cliente confirma un pedido y no hay un QR de pago activo
- **THEN** la pantalla de confirmación se muestra sin QR de pago

### Requirement: Atribución del pedido al personal

El sistema SHALL registrar el usuario del personal que procesa cada pedido para permitir reportes de rendimiento por usuario.

#### Scenario: Pedido atribuido automáticamente

- **WHEN** un miembro del personal autenticado crea o procesa un pedido
- **THEN** el pedido queda asociado a ese usuario sin acción manual adicional

### Requirement: Registro del método de pago

El sistema SHALL permitir registrar en el pedido el método de pago con el que se cobró entre los métodos habilitados por el negocio.

#### Scenario: Cobro con método registrado

- **WHEN** el personal marca el cobro de un pedido indicando el método utilizado
- **THEN** el pedido queda asociado a ese método de pago para el cierre de caja

### Requirement: Descuentos con trazabilidad

El sistema SHALL permitir aplicar un descuento a un pedido registrando su monto y motivo, y SHALL reflejarlo en el total del pedido.

#### Scenario: Descuento aplicado con motivo

- **WHEN** el personal aplica un descuento indicando monto y motivo
- **THEN** el total del pedido se ajusta y quedan registrados el descuento, su motivo y el usuario responsable

### Requirement: Cambio de tipo de entrega de un pedido en cola

El sistema SHALL permitir al personal cambiar el tipo de entrega (`MESA`, `LLEVAR` o `DELIVERY`) de un pedido en cola mientras el pedido esté en estado `RECIBIDO` o `ACEPTADO`, de modo que un pedido tomado como "Para llevar" pueda reencaminarse a "Delivery" cuando el cliente lo pide después por teléfono. El sistema SHALL rechazar el cambio cuando el pedido ya esté `ENTREGADO`, `ANULADO` o con un tipo de entrega no válido, y SHALL persistir el nuevo tipo en el campo `deliveryType`.

#### Scenario: Cambio de llevar a delivery

- **WHEN** el personal abre el menú de tipo de entrega de un pedido `LLEVAR` en estado `RECIBIDO` o `ACEPTADO` y selecciona `DELIVERY`
- **THEN** el sistema actualiza el `deliveryType` del pedido a `DELIVERY` y la tarjeta de la cola refleja el nuevo tipo con su icono y animación

#### Scenario: Las alternativas excluyen el tipo actual

- **WHEN** el personal abre el menú de tipo de entrega de un pedido con tipo actual X
- **THEN** el menú ofrece únicamente las otras dos modalidades (si X = `LLEVAR` ofrece `MESA` o `DELIVERY`; si X = `DELIVERY` ofrece `MESA` o `LLEVAR`; si X = `MESA` ofrece `LLEVAR` o `DELIVERY`) y nunca la opción ya vigente

#### Scenario: Cambio bloqueado en pedido entregado o anulado

- **WHEN** el personal intenta cambiar el tipo de entrega de un pedido en estado `ENTREGADO` o `ANULADO`
- **THEN** el sistema rechaza la operación indicando que el pedido ya finalizó y el menú aparece deshabilitado

#### Scenario: Tipo de entrega no válido

- **WHEN** el sistema recibe un valor de tipo de entrega que no es `MESA`, `LLEVAR` ni `DELIVERY`
- **THEN** el sistema rechaza la actualización sin modificar el pedido

#### Scenario: El cambio se refleja tras el guardado

- **WHEN** el personal confirma el cambio de tipo de entrega
- **THEN** la cola se refresca y la tarjeta muestra el icono, el color y la animación correspondientes al nuevo tipo
