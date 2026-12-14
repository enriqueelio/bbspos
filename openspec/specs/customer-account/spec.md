# Customer Account Specification

## Purpose

Gestiona las cuentas corrientes de los pensionados: quién puede tener saldo, cómo se crea y se recarga, cómo se cobra a cuenta en el POS, cómo se consultan y auditan sus movimientos, y por qué el saldo obliga a mantener la cuenta activa. La existencia de una `CustomerAccount` es la única señal de que un cliente es pensionado.

## Requirements

### Requirement: Creación de la cuenta corriente

El sistema SHALL permitir crear una `CustomerAccount` vinculada a un `Customer` existente, definiendo `pensionType` (`PREPAGO` o `POSTPAGO`) y, para `POSTPAGO`, un `creditLimit` opcional (0 = sin límite). La cuenta SHALL nacer con `balance = 0` y `customerId` único: un cliente no puede tener más de una cuenta corriente. Solo los clientes con `CustomerAccount` SHALL considerarse pensionados y aparecer en el cobro a cuenta del cajero.

#### Scenario: Crear cuenta para un cliente existente

- **WHEN** el admin crea un pensionado o convierte un cliente de mostrador indicando `pensionType` y, si aplica, `creditLimit`
- **THEN** se crea la `CustomerAccount` con `balance = 0`, queda vinculada al cliente y este deja de aparecer entre los clientes de mostrador

#### Scenario: Rechazar una segunda cuenta

- **WHEN** se intenta crear una `CustomerAccount` para un `customerId` que ya tiene una
- **THEN** el sistema rechaza la operación con un error claro y no duplica la cuenta

#### Scenario: Convertir un cliente de mostrador

- **WHEN** el admin convierte en pensionado a un cliente que no tiene cuenta corriente
- **THEN** se crea su cuenta con la modalidad elegida y el cliente pasa a la gestión de pensionados conservando su identidad y su historial de lealtad

### Requirement: La cuenta corriente es exclusiva del pensionado

El sistema SHALL rechazar cualquier abono a la cuenta corriente de un cliente que no tenga `CustomerAccount`, y SHALL rechazar quitar la cuenta a un cliente cuyo saldo sea distinto de cero. La regla que sostiene ambas cosas es que un cliente sin cuenta corriente no tiene saldo y su saldo es siempre cero.

El rechazo SHALL ocurrir en el servidor, con un mensaje que explique qué hacer. La interfaz SHALL ocultar la acción de abono a los clientes sin cuenta, pero esa ocultación es una ayuda visual y no la garantía: una petición que llegue sin pasar por la interfaz también SHALL ser rechazada.

#### Scenario: Abono a un cliente de mostrador

- **WHEN** se intenta bonificar a un cliente que no tiene `CustomerAccount`
- **THEN** el sistema rechaza la operación, no modifica ningún saldo ni registra ningún movimiento, e indica que hay que convertirlo en pensionado antes de bonificarle

#### Scenario: Quitar la cuenta con saldo a favor

- **WHEN** se intenta desmarcar como pensionado a un cliente cuyo saldo es mayor que cero
- **THEN** el sistema rechaza la operación y explica que el saldo a favor se gasta en el mostrador, por lo que la cuenta debe seguir activa

#### Scenario: Quitar la cuenta con deuda

- **WHEN** se intenta desmarcar como pensionado a un cliente cuyo saldo es menor que cero
- **THEN** el sistema rechaza la operación y explica que la deuda se cobra en el mostrador, por lo que la cuenta debe seguir activa

#### Scenario: Cliente de mostrador sin cuenta

- **WHEN** se consulta la ficha de un cliente sin cuenta corriente
- **THEN** el sistema no ofrece ninguna acción de abono ni de cuenta corriente para ese cliente

### Requirement: Bonificación de saldo y pago de deuda

El sistema SHALL permitir bonificar la cuenta corriente de un pensionado con un monto entero positivo recibido en efectivo o QR, aumentar o reducir su saldo según corresponda, registrar el movimiento en el libro de la cuenta y contabilizarlo como ingreso real del día.

El tipo de movimiento SHALL decidirse por la modalidad de la cuenta: un pensionado `PREPAGO` genera una `RECARGA` de saldo y un pensionado `POSTPAGO` genera un `PAGO_DEUDA`. La bonificación no SHALL generar puntos, visitas ni gasto acumulado, porque los puntos se ganan al comprar y no al mover la cuenta corriente.

#### Scenario: Recarga a un pensionado prepago

- **WHEN** se bonifica a un pensionado `PREPAGO` con 1.000 Bs en efectivo
- **THEN** su saldo sube a 1.000 Bs, queda registrado como `RECARGA` con medio de pago efectivo, el monto cuenta como ingreso del día y sus puntos, visitas y gasto acumulado no cambian

#### Scenario: Pago de deuda de un pensionado postpago

- **WHEN** se bonifica a un pensionado `POSTPAGO` que tiene 290 Bs de deuda
- **THEN** el movimiento queda registrado como `PAGO_DEUDA`, el saldo sube 290 Bs hacia cero y sus puntos, visitas y gasto acumulado no cambian

#### Scenario: Bono de un monto no válido

- **WHEN** se intenta bonificar un monto cero o negativo
- **THEN** el sistema rechaza la operación sin modificar el saldo ni registrar movimientos

#### Scenario: Medio de pago no permitido en un abono

- **WHEN** se intenta registrar un abono con un medio distinto de efectivo o QR
- **THEN** el sistema rechaza la operación e indica que el abono debe registrarse en efectivo o QR

### Requirement: Límite de crédito para el postpago

El sistema SHALL validar que el consumo a cuenta de un pensionado `POSTPAGO` no haga que la deuda (`balance` negativo) supere en valor absoluto el `creditLimit` configurado, salvo que `creditLimit = 0`, que significa sin límite. Si el nuevo saldo excede el límite, la operación SHALL rechazarse con un mensaje claro que indique el límite y el saldo disponible.

#### Scenario: Consumo dentro del límite

- **WHEN** un pensionado `POSTPAGO` con `creditLimit = 500` y `balance = -200` consume 100 Bs
- **THEN** el nuevo saldo es -300 Bs y la operación se permite

#### Scenario: Consumo que excede el límite

- **WHEN** un pensionado `POSTPAGO` con `creditLimit = 500` y `balance = -450` intenta consumir 100 Bs
- **THEN** el sistema rechaza el cobro sin crear el pedido e informa que el límite fue excedido y cuánto saldo queda disponible

#### Scenario: Cuenta sin límite

- **WHEN** un pensionado `POSTPAGO` tiene `creditLimit = 0` y realiza un consumo
- **THEN** la operación se permite sin validar límite de crédito

### Requirement: Consumo del saldo en el cobro a cuenta

El sistema SHALL permitir cobrar un pedido contra la cuenta corriente de un pensionado, descontando el total del saldo y registrando el consumo en el libro de movimientos de esa cuenta. El cobro a cuenta no SHALL registrar ese consumo como ingreso de caja del día, porque esa plata ya entró cuando se bonificó la cuenta.

Solo SHALL aparecer en la lista de cobro a cuenta un cliente con `CustomerAccount`. Para un pensionado `PREPAGO`, el cobro SHALL exigir que el saldo cubra el total del pedido y SHALL rechazarse cuando no lo cubra, indicando cuánto falta y que hay que recargar en Administración. Para un pensionado `POSTPAGO`, el saldo SHALL poder quedar en deuda y el cobro SHALL rechazarse cuando la deuda resultante supere el límite de crédito configurado.

Consumir saldo de un pensionado `PREPAGO` SHALL contar como compra: SHALL sumar una visita, el total gastado y los puntos del pedido. Esta regla es la misma que aplica al resto de las compras en efectivo, QR o tarjeta. El consumo a cuenta de un pensionado `POSTPAGO` no SHALL sumar nada, porque su pago diferido ya es su beneficio.

#### Scenario: Consumo de saldo de un pensionado prepago

- **WHEN** se cobra a cuenta un pedido de 120 Bs contra un pensionado `PREPAGO` con 1.000 Bs de saldo
- **THEN** el pedido queda cobrado con `paymentMethod = PENSION` y `accountId`, el saldo pasa a 880 Bs, el consumo queda registrado en su libro, el pedido suma una visita, 120 Bs de gasto y 120 puntos, y el consumo no aparece como ingreso de caja del día

#### Scenario: Saldo insuficiente en un pensionado prepago

- **WHEN** se cobra a cuenta un pedido cuyo total supera el saldo disponible del pensionado `PREPAGO`
- **THEN** el sistema rechaza el cobro sin modificar el saldo ni el pedido, e indica cuánto saldo falta y que la recarga se hace en Administración

#### Scenario: Cliente sin cuenta en la lista de cobro a cuenta

- **WHEN** se abre la lista de clientes para el cobro a cuenta
- **THEN** solo aparecen los clientes con `CustomerAccount`, aunque algún cliente de mostrador tenga historial de compras

#### Scenario: Consumo de saldo de un pensionado postpago

- **WHEN** se cobra a cuenta un pedido de 120 Bs contra un pensionado `POSTPAGO` con 290 Bs de deuda
- **THEN** la deuda pasa a 410 Bs, el consumo queda registrado en su libro y el pedido no suma visitas, gasto ni puntos, porque su pago diferido ya es su beneficio

### Requirement: Consulta del libro de movimientos

El sistema SHALL permitir consultar el historial de movimientos de una `CustomerAccount` ordenado de forma descendente por fecha, mostrando el tipo (`RECARGA`, `PAGO_DEUDA` o `CONSUMO`), el monto, el medio de pago cuando aplique, la referencia al pedido cuando sea un consumo y la fecha y hora local de `America/La_Paz`.

#### Scenario: Ver los movimientos

- **WHEN** el admin abre los movimientos de un pensionado
- **THEN** ve las entradas con su tipo, monto formateado, medio de pago, pedido y fecha

### Requirement: Cierre de la cuenta corriente

El sistema SHALL permitir desmarcar a un cliente como pensionado eliminando su `CustomerAccount` únicamente cuando `balance = 0`. Si el saldo es positivo o negativo, SHALL rechazar la operación explicando que el saldo o la deuda debe saldarse primero. Al eliminar la cuenta, la cascada SHALL eliminar su libro de movimientos.

#### Scenario: Cerrar con saldo cero

- **WHEN** el admin desmarca a un pensionado con `balance = 0`
- **THEN** la `CustomerAccount` y su `CustomerLedger` se eliminan y el cliente queda solo como identidad y fidelidad

#### Scenario: Rechazar el cierre con saldo a favor

- **WHEN** el admin intenta desmarcar a un pensionado con 150 Bs de saldo
- **THEN** el sistema rechaza la operación e indica que ese saldo se gasta en el mostrador y debe llevarse a cero antes de desmarcar

#### Scenario: Rechazar el cierre con deuda

- **WHEN** el admin intenta desmarcar a un pensionado que debe 80 Bs
- **THEN** el sistema rechaza la operación e indica que la deuda se cobra en el mostrador y debe saldarse antes de desmarcar

### Requirement: Gestión de pensionados en el admin

El admin SHALL tener una ruta dedicada `/pensionados` con una tabla que muestre nombre, teléfono, modalidad (Prepago/Postpago), saldo (a favor o deuda), límite (solo Postpago, "Sin límite" si es 0) y las acciones de editar, recargar saldo o pagar deuda y ver movimientos. La ruta `/customers` SHALL mostrar solo clientes sin cuenta corriente y NO SHALL mostrar columnas financieras ni pensionados.

#### Scenario: Navegar a pensionados

- **WHEN** el admin entra a "Pensionados" desde el menú
- **THEN** se carga `/pensionados` con la tabla de cuentas corrientes

#### Scenario: Clientes sin columnas financieras

- **WHEN** el admin está en `/customers`
- **THEN** ve nombre, CI, teléfono, visitas, gasto, puntos, última visita y las acciones de editar, lealtad y convertir en pensionado, sin columnas de saldo ni límite

### Requirement: Auditoría de invariantes de la cuenta

El sistema SHALL ofrecer una verificación de solo lectura que detecte clientes sin cuenta con movimientos o saldo, cuentas cuyo libro no cuadre con el saldo, consumos a cuenta sin `accountId` y pedidos `PENSION` sin cuenta asociada, para poder validar la base real antes y después de un despliegue. La verificación SHALL poder ejecutarse sin modificar datos.

#### Scenario: Base consistente

- **WHEN** se ejecuta la verificación sobre una base consistente
- **THEN** el script reporta que no encontró inconsistencias y no escribe ningún dato

#### Scenario: Inconsistencia detectada

- **WHEN** existe un cliente sin cuenta con saldo o un pedido `PENSION` sin `accountId`
- **THEN** el script lo lista con su identificador y termina indicando cuántos casos encontró
