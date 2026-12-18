# Lunch Menu Specification

## Purpose

Define el catálogo de platos del restaurante con una sección dedicada a "Almuerzos" y precios fijos, la bandera de Menú del Día con vigencia por jornada (auto-reset diario) y su visibilidad destacada en las terminales de mesero y cajero.

## Requirements

### Requirement: Gestión de platos con sección y precio fijo

El sistema SHALL mantener un catálogo de platos, cada uno con nombre, sección/categoría (por defecto `ALMUERZO`), precio fijo en bolivianos, una descripción opcional, un conjunto opcional de variantes de precio y disponibilidad, un conjunto opcional de días de la semana de vigencia (`activeDays`), y SHALL permitir al admin crear, editar, activar/desactivar y eliminar platos desde la gestión del menú. La gestión del menú del admin SHALL presentar los platos separados en dos bloques: **Almuerzos** (sección `ALMUERZO`, donde opera la bandera del Menú del Día) y **Platos a la carta** (las categorías activas de la carta, tomadas del catálogo de categorías administrable, incluida `PROMOS` cuando esté activa). El alta desde el bloque de almuerzos SHALL crear platos en la sección `ALMUERZO`; el alta desde el bloque de carta SHALL permitir elegir únicamente entre las categorías de la carta activas; la edición SHALL permitir mover un plato entre el bloque de almuerzos y cualquier categoría activa de la carta. Para un plato con variantes, cada variante SHALL tener su propio precio y el precio de exhibición del plato SHALL ser el menor de sus variantes. El sistema SHALL impedir asignar a un plato una categoría de la carta que esté desactivada o que no exista en el catálogo.

#### Scenario: Admin crea un plato

- **WHEN** el admin crea un plato desde el bloque de almuerzos o desde el bloque de platos a la carta, con nombre y precio fijo
- **THEN** el plato queda disponible en el bloque correspondiente de la gestión del menú y listo para ofrecerse en las terminales en su sección

#### Scenario: Admin inhabilita un plato

- **WHEN** el admin marca un plato como no disponible
- **THEN** el plato deja de ofrecerse en las terminales, aunque conserve su Menú del Día

#### Scenario: Precio fijo del plato

- **WHEN** una terminal ofrece un plato
- **THEN** el precio del plato es el definido en su registro, sin depender de matriz de precios ni modificadores

#### Scenario: Admin agrega descripción

- **WHEN** el admin edita un plato e ingresa una descripción
- **THEN** la descripción se guarda y se muestra junto al plato en las terminales

#### Scenario: Admin agrega variantes de precio

- **WHEN** el admin edita un plato y agrega variantes como Pollo/Res con precio propio
- **THEN** el plato se ofrece con un selector de variante y exhibe como precio el menor de sus variantes

#### Scenario: Variante elegida con su precio

- **WHEN** una terminal ofrece un plato con variantes
- **THEN** cada variante se cobra a su precio propio y el precio de exhibición es el menor entre ellas

#### Scenario: Admin mueve un plato de sección

- **WHEN** el admin edita un plato y cambia su sección entre `ALMUERZO` y una categoría activa de la carta
- **THEN** el plato pasa a gestionarse en el bloque correspondiente y se ofrece según las reglas de su nueva sección

#### Scenario: Categoría de carta desactivada no asignable

- **WHEN** el admin intenta asignar un plato a una categoría de la carta desactivada o inexistente en el catálogo
- **THEN** el sistema rechaza la asignación y el plato conserva su sección/`ALMUERZO` anterior

### Requirement: Vigencia de platos por día de la semana

El sistema SHALL permitir configurar en cada plato de la carta los días de la semana en que se ofrece mediante `activeDays`, almacenado como una lista de días ISO separados por coma (`1` lunes … `7` domingo). Un valor vacío o nulo, o la selección de los siete días, SHALL significar que el plato se ofrece todos los días. El editor de platos del admin SHALL mostrar un selector de lunes a domingo para cualquier plato de la carta y SHALL exigir al menos un día seleccionado; la fila del plato en la gestión del menú SHALL indicar los días cuando la vigencia esté restringida a menos de siete días. La vigencia SHALL evaluarse con la fecha local del negocio en `America/La_Paz`, de modo que un plato solo se ofrezca durante los días configurados.

#### Scenario: Admin restringe un plato a ciertos días

- **WHEN** el admin edita un plato de la carta y selecciona por ejemplo solo jueves
- **THEN** el plato se guarda con `activeDays` en `4`, la fila muestra que aplica solo el jueves y el plato solo se ofrece los jueves

#### Scenario: Todos los días se guarda sin restricción

- **WHEN** el admin selecciona los siete días o deja el plato con vigencia completa
- **THEN** el sistema guarda la vigencia como vacía/nula y el plato se ofrece todos los días

#### Scenario: Sin días seleccionados no se guarda

- **WHEN** el admin intenta guardar un plato sin ningún día seleccionado
- **THEN** el sistema rechaza el guardado y conserva la vigencia anterior

#### Scenario: La vigencia usa la fecha local del negocio

- **WHEN** se evalúa si un plato está vigente en un instante cercano al cambio de día
- **THEN** el día de la semana se calcula en `America/La_Paz`, no en la zona horaria del servidor ni del navegador

### Requirement: Promociones y categoría PROMOS

El sistema SHALL mantener la categoría `PROMOS` para ofrecer promociones configurables desde el panel del admin. El admin SHALL poder crear, editar, activar/desactivar y eliminar promociones como platos de la categoría `PROMOS`, con nombre, descripción opcional, precio, variantes opcionales con precio propio y días de vigencia (`activeDays`); no SHALL existir una restricción de contenido o de días que limite las promociones del admin a una promo predefinida. Las promociones SHALL ofrecerse en las terminales de cajero y mesero y en el catálogo público de la tienda únicamente cuando estén disponibles y el día local actual en `America/La_Paz` esté incluido en su vigencia, y las variantes se cobrarán a su precio propio.

La semilla inicial SHALL crear de forma idempotente la categoría `PROMOS` (nombre "Promos", ícono `Sparkles`, color `#F43F5E`, visible en la barra) y la promoción de los jueves "2 Milanesas de Pollo" a 60 Bs con vigencia `activeDays = '4'` y tres variantes a 60 Bs: "2 Napolitanas", "2 Milapizzas" y "Mixta (1 Napolitana + 1 Milapizza)".

#### Scenario: Promo visible solo en su día

- **WHEN** es jueves en `America/La_Paz` y la promo de los jueves está disponible
- **THEN** la categoría `PROMOS` y la promo aparecen en las terminales y en la tienda con sus tres variantes a 60 Bs

#### Scenario: Promo oculta fuera de su día

- **WHEN** es viernes en `America/La_Paz`
- **THEN** la promo de los jueves no se ofrece en las terminales ni en la tienda y la categoría `PROMOS` se oculta si no tiene otras promociones vigentes ese día

#### Scenario: Admin crea otra promo libremente

- **WHEN** el admin crea un plato en la categoría `PROMOS` con cualquier nombre, precio, variantes y días de vigencia
- **THEN** el sistema la guarda y la ofrece según esos datos sin limitarla a la promo inicial ni a un día predefinido

#### Scenario: Semilla idempotente de promociones

- **WHEN** la migración se ejecuta sobre una base donde la categoría `PROMOS` o la promo de los jueves ya existen
- **THEN** no se duplican ni se sobrescriben los cambios hechos por el admin

### Requirement: Menú del Día por jornada con auto-reset diario

El sistema SHALL mantener una bandera de Menú del Día por plato (`enMenuDelDia`) vigente únicamente para la jornada en que fue activada, de modo que al cambiar la fecha la bandera deje de aplicar automáticamente, sin limpieza manual ni procesos en segundo plano. La bandera SHALL estar disponible únicamente para platos de la categoría `ALMUERZO`.

#### Scenario: Admin agrega un plato al Menú del Día

- **WHEN** el admin activa la bandera de Menú del Día para un plato durante la jornada actual
- **THEN** el plato queda habilitado para ofrecerse como parte del Menú del Día en esa jornada

#### Scenario: El Menú del Día expira al cambiar la fecha

- **WHEN** transcurre la jornada y comienza una nueva fecha
- **THEN** los platos previamente habilitados dejan de figurar en el Menú del Día hasta que sean activados de nuevo por el admin

#### Scenario: Admin quita un plato del Menú del Día

- **WHEN** el admin desactiva la bandera de Menú del Día de un plato en la jornada actual
- **THEN** el plato deja de ofrecerse en el Menú del Día aunque siga disponible en el catálogo

#### Scenario: Solo almuerzos al Menú del Día

- **WHEN** el admin intenta activar la bandera de Menú del Día en un plato cuya categoría no es `ALMUERZO`
- **THEN** el sistema no permite la activación y el plato solo se ofrece como parte de la carta

### Requirement: Entrega de la carta fija a las terminales

El sistema SHALL entregar a las terminales de mesero y cajero —y al catálogo público de la tienda— únicamente los platos disponibles de la carta (aquellos cuya categoría está activa en el catálogo de categorías y es distinta de `ALMUERZO`) que además estén vigentes para el día local actual en `America/La_Paz` según su `activeDays`, cada uno con su nombre, descripción, categoría, precio (el menor de sus variantes si las tiene) y sus variantes; los platos de la carta no dependen de la bandera de Menú del Día y SHALL permanecer disponibles todos los días de su vigencia mientras su categoría permanezca activa. La categoría `PROMOS` SHALL entregarse solo cuando tenga al menos un plato disponible y vigente para el día actual. Al desactivar una categoría de la carta, sus platos SHALL dejar de entregarse a las terminales y dejar de consultarse, sin eliminarse del catálogo.

#### Scenario: La terminal muestra la carta

- **WHEN** el personal de mesero o cajero abre la sección de Carta en la terminal
- **THEN** la sección muestra los platos de la carta disponibles con su categoría, descripción, precio y variantes

#### Scenario: Plato de carta disponible pero no del día

- **WHEN** un plato de la carta está disponible y no tiene la bandera de Menú del Día vigente
- **THEN** el plato aparece igualmente en la sección de Carta (la bandera no aplica a la carta)

#### Scenario: Plato de la carta inhabilitado

- **WHEN** el admin marca como no disponible un plato de la carta
- **THEN** el plato deja de aparecer en la sección de Carta de las terminales

#### Scenario: Categoría de carta desactivada

- **WHEN** el admin desactiva una categoría de la carta con platos
- **THEN** esos platos dejan de entregarse a las terminales y al catálogo público hasta que la categoría vuelva a activarse

#### Scenario: Plato fuera de su día no se entrega

- **WHEN** un plato de la carta tiene `activeDays` que no incluye el día local actual en `America/La_Paz`
- **THEN** el plato no se entrega a las terminales ni al catálogo público, aunque esté disponible y su categoría esté activa

#### Scenario: Categoría PROMOS sin promos vigentes

- **WHEN** la categoría `PROMOS` está activa pero ninguna de sus promos disponibles está vigente para el día local actual
- **THEN** la categoría `PROMOS` no aparece en la barra del cajero, las pestañas del mesero ni el catálogo público

### Requirement: Entrega del Menú del Día a las terminales

El sistema SHALL entregar a las terminales de mesero y cajero —y al catálogo público de la tienda— únicamente los platos disponibles con la bandera de Menú del Día vigente para la jornada actual, cada uno con su precio fijo y con el estado de cantidad de la jornada: cuántas unidades se programaron para el día, cuántas se vendieron, cuántas hay apartadas en tickets en curso y cuántas quedan disponibles. La cantidad disponible SHALL descontar los apartados de las otras cajas y no los de la caja que consulta, de modo que las demás cajas vean esas unidades descontadas. Junto con ese valor, el sistema SHALL entregar a la caja que consulta cuántas de esas unidades tiene ella misma apartadas en su ticket, para que la terminal pueda mostrarle lo que todavía puede agregar. Cuando nadie ha programado una cantidad para ese plato en la jornada, el sistema SHALL entregarlo sin cantidad controlada. La cantidad SHALL corresponder a la jornada en que el plato se produce, de modo que un pedido reservado para otra fecha consuma la cantidad de esa otra fecha.

#### Scenario: La terminal muestra los platos del día

- **WHEN** el personal de mesero o cajero abre la sección de Almuerzos en la terminal
- **THEN** la sección muestra los platos disponibles con Menú del Día vigente para la jornada, su precio fijo y su cantidad disponible

#### Scenario: Plato disponible pero no del día

- **WHEN** un plato está disponible pero no tiene la bandera de Menú del Día vigente
- **THEN** el plato no aparece en la sección de Almuerzos de las terminales

#### Scenario: Sin platos del día

- **WHEN** no hay platos con Menú del Día vigente
- **THEN** la sección de Almuerzos no muestra platos en las terminales (se muestra vacía o se oculta)

#### Scenario: Plato del día sin cantidad

- **WHEN** un plato del Menú del Día no tiene cantidad asignada para la jornada actual
- **THEN** el sistema lo entrega a la terminal sin cantidad controlada, sus ventas no consumen ninguna cantidad de la jornada y la terminal del cajero no lo ofrece a la venta hasta que se le asigne una

### Requirement: Cantidad por jornada de los almuerzos del día

El sistema SHALL controlar, por plato del Menú del Día y por jornada, la cantidad de unidades que la cocina prepara para vender ese día. El sistema SHALL mantener tres valores: la cantidad **programada** (la que se cocina el día, sin número al principio), los **ajustes** manuales que el personal registra sobre ella y la cantidad **vendida**, que SHALL derivarse de los pedidos del día. La cantidad disponible SHALL ser la programada más la suma de los ajustes menos la vendida, y SHALL recalcularse a partir de los pedidos en lugar de mantenerse en un contador, de modo que nunca se desincronice.

La programación y los ajustes SHALL realizarse desde la app del cajero, por personal con sesión iniciada, sin requerir permisos especiales de administración, y cada ajuste SHALL quedar registrado con su monto, la fecha y hora, y el usuario que lo realizó. El sistema SHALL rechazar la programación o el ajuste de un plato que no pertenece al Menú del Día de la jornada, o de una jornada distinta a la actual.

El sistema SHALL impedir agregar al ticket en curso un plato cuya cantidad disponible haya llegado a cero o sea negativa, dejando disponible la vía para reponer unidades y rehabilitarlo. El bloqueo SHALL operar sobre el alta del plato en el ticket y SHALL sostenerse en el servidor, no solo en la pantalla: agregar un plato del Menú del Día al ticket SHALL apartar sus unidades para esa caja antes de agregarlo, y si ya no alcanzan, el servidor SHALL rechazar el alta y la línea no SHALL quedar en el ticket. La cantidad de cada jornada SHALL conservarse como histórico para poder comparar lo programado con lo vendido.

Las cantidades de la jornada y su comparación por jornada SHALL appartener exclusivamente a la app del cajero, que las programa, ajusta y muestra en la tarjeta de cada plato. La gestión de menú del admin SHALL limitarse a definir qué almuerzos se ofrecen en la jornada y a qué precio: no SHALL mostrar la cantidad programada, la vendida, la apartada ni la disponible, ni el histórico por jornada, y no SHALL ofrecer ninguna vía para programarlas o ajustarlas.

#### Scenario: El personal programa la cantidad del día

- **WHEN** el cajero define la cantidad de unidades de un plato del Menú del Día
- **THEN** el sistema registra la cantidad programada de esa jornada y la cantidad disponible del plato pasa a ser esa cantidad menos lo ya vendido

#### Scenario: El personal corrige un cálculo

- **WHEN** el cajero registra un ajuste sobre la cantidad disponible de un plato del día
- **THEN** la cantidad disponible del plato refleja el ajuste, queda registrado quién lo hizo, cuándo y con qué nota, y no se altera la cantidad ya vendida

#### Scenario: La cantidad baja con cada venta

- **WHEN** se crea un pedido que incluye unidades de un plato del Menú del Día
- **THEN** la cantidad disponible del plato para esa jornada disminuye en la cantidad de unidades vendidas

#### Scenario: La cantidad sube al anular un pedido

- **WHEN** un pedido que consumió unidades de un plato del Menú del Día es anulado
- **THEN** la cantidad disponible del plato para esa jornada se restituye automáticamente, sin que nadie tenga que corregirla a mano

#### Scenario: La reserva descuenta en su fecha

- **WHEN** un pedido reserva un plato del Menú del Día para una fecha distinta a la de su creación
- **THEN** la cantidad que se consume es la de la fecha pactada de la reserva

#### Scenario: Comienza una nueva jornada

- **WHEN** cambia la fecha y se activa un plato del Menú del Día para la nueva jornada
- **THEN** ese plato aparece sin cantidad y bloqueado para la venta hasta que el personal le asigne una, y la cantidad de la jornada anterior se conserva como histórico

#### Scenario: Se agota la cantidad

- **WHEN** la cantidad disponible de un plato del Menú del Día llega a cero o menos
- **THEN** el sistema informa que el plato se agotó, deja de agregarlo al ticket en curso y permite reponer unidades para volver a habilitarlo

#### Scenario: El admin consulta el día en curso

- **WHEN** el admin abre la gestión de almuerzos durante la jornada
- **THEN** ve el nombre, el precio y las acciones de cada plato del Menú del Día, y no ve la cantidad programada, la vendida, la apartada ni la disponible

#### Scenario: El admin compara jornadas

- **WHEN** el admin busca consultar el histórico de almuerzos por jornada
- **THEN** la gestión de menú no le ofrece esa comparación, aunque el histórico de cantidades de esas jornadas siga conservado

#### Scenario: El admin no programa cantidades

- **WHEN** el admin intenta cambiar la cantidad programada, la apartada o la disponible de un plato del Menú del Día
- **THEN** la interfaz no le ofrece ninguna vía para hacerlo y la jornada conserva las cantidades que fijó el cajero

#### Scenario: Ajuste sobre un plato que no es del Menú del Día

- **WHEN** el personal intenta programar o ajustar la cantidad de un plato que no pertenece al Menú del Día vigente
- **THEN** el sistema rechaza la operación y no altera ninguna cantidad

#### Scenario: El admin activa un almuerzo del día

- **WHEN** el admin activa un plato como parte del Menú del Día de la jornada
- **THEN** la activación no solicita monto ni cantidad de unidades, y el plato queda habilitado con el precio de su ficha de catálogo

### Requirement: Apartado de cupo por caja

El sistema SHALL apartar las unidades de un plato del Menú del Día para la caja que las metió a su ticket en curso, de modo que el primero que las agarre gane y dos cajas no puedan vender las mismas unidades. El apartado SHALL vivir en la base de datos (no en el navegador) y SHALL tener un vencimiento corto: si la caja no lo renueva, las unidades vuelven a estar libres sin que nadie limpie nada a mano.

Al agregar un plato del Menú del Día a un ticket de una caja, el sistema SHALL apartar las unidades para esa caja antes de confirmar la línea. Las demás cajas SHALL ver la cantidad disponible ya descontada. Si al apartarlas ya no alcanzan, el sistema SHALL rechazar el alta, no agregar la línea al ticket e informar al cajero que otra caja se las llevó.

Al aumentar la cantidad de un plato ya presente en el ticket, el sistema SHALL apartar la diferencia con la misma regla. Al bajar la cantidad o al quitar la línea, SHALL devolver las unidades apartadas. Al vaciar el ticket, SHALL soltar todos sus apartados. Al confirmar el pedido, los apartados de esa caja se SHALL convertir en unidades vendidas.

Un apartado vencido SHALL contar como unidad libre, y la caja que lo tenía SHALL poder volver a apartar unidades del mismo plato. Un ticket que se restaura del navegador SHALL reconciliarse con los apartados vigentes: lo que ya no está en el ticket se suelta, lo que falta se vuelve a pedir, y si otra caja se llevó alguna unidad, el sistema SHALL avisar al cajero para que quite esa línea antes de cobrar.

Una reserva pactada para una fecha distinta de la jornada vigente SHALL NOT apartar unidades de la jornada vigente, porque esa reserva no consume el cupo de hoy; su cupo SHALL validarse contra la fecha pactada al guardar el pedido.

#### Scenario: La primera caja aparta y la segunda ve el número Bajado

- **WHEN** una caja agrega un plato del Menú del Día a su ticket y otra caja tiene el POS abierto
- **THEN** la segunda caja ve la cantidad disponible de ese plato reducida en las unidades apartadas, y el número de la primera caja no cambia

#### Scenario: Dos cajas chocan por la última unidad

- **WHEN** dos cajas intentan apartar la última unidad disponible de un plato al mismo tiempo
- **THEN** el servidor acepta el apartado de una sola de ellas, rechaza el de la otra con un mensaje que la informa que otra caja se lo llevó, y esa segunda línea no queda en el ticket

#### Scenario: Nunca se superan las unidades programadas

- **WHEN** dos cajas van pidiendo unidades de un plato entre las dos
- **THEN** la suma de lo apartado por todas las cajas nunca excede la cantidad disponible para las demás, y una caja que ya tiene todas las unidades libres en su propio ticket no puede pedir una más

#### Scenario: Quitar la línea libera el cupo

- **WHEN** el cajero quita del ticket una línea de almuerzo, o le baja la cantidad, o limpia el ticket
- **THEN** las unidades correspondientes se liberan y vuelven a estar disponibles para las demás cajas

#### Scenario: Cobrar convierte el apartado en venta

- **WHEN** el cajero confirma el pedido
- **THEN** los apartados de esa caja se eliminan y esas unidades pasan a contar como vendidas, sin alterar la cantidad de la jornada más allá de la venta

#### Scenario: Un apartado sin renovación se libera solo

- **WHEN** una caja deja un plato en su ticket y no vuelve a abrir el POS
- **THEN** su apartado vence y las unidades vuelven a estar disponibles para las demás cajas sin intervención de nadie

#### Scenario: El POS se reabre con el ticket a medias

- **WHEN** el POS se reabre y el carrito del navegador tiene líneas de almuerzo
- **THEN** el sistema reconcilia los apartados con esas líneas, y si alguna ya no se puede apartar porque otra caja se la llevó, avisa al cajero para que la quite del ticket

#### Scenario: Todo lo que queda ya está en mi ticket

- **WHEN** una caja tiene en su ticket todas las unidades que quedan disponibles de un plato del Menú del Día
- **THEN** la tarjeta de ese plato deja de admitir más unidades y se marca como "En tu ticket", sin declararlo agotado, y vuelve a admitir unidades cuando el cajero libera alguna línea

### Requirement: Adición de platos del día al pedido desde la terminal

El sistema SHALL permitir a mesero y cajero agregar los platos del Menú del Día a la orden en curso como ítems de precio fijo, sin pasos intermedios de tamaño, sabor o topping.

#### Scenario: Mesero agrega un plato del día

- **WHEN** el mesero toca un plato del Menú del Día en la terminal
- **THEN** el plato se agrega al ticket en curso con su precio fijo y cantidad

#### Scenario: Cajero agrega un plato del día

- **WHEN** el cajero selecciona un plato del Menú del Día en la grilla
- **THEN** el plato se agrega al ticket en curso con su precio fijo y cantidad