# Reporte de avance y estado actual: BBSPOS Mesero

**Fecha de corte:** 2026-12-28  
**Aplicación:** `apps/mesero` (puerto 3003)  
**Documento hermano:** [INFORME_CODIGO_FUENTE_MESERO.md](./INFORME_CODIGO_FUENTE_MESERO.md)  
**Objetivo:** informar qué está implementado, qué falta, qué se validó y qué riesgos deben resolverse antes de avanzar, en un formato apto para revisión de ChatGPT.

---

## 1. Resumen ejecutivo

| Dimensión | Estado |
|---|---|
| Fase 1 (continuidad y ergonomía) | Implementada y commiteada (`c36889d`, `6c7f65c`) |
| Fase 2 (modalidad, almuerzos, corte 16:00, roles) | Implementada y commiteada (`8f5a5e1`), más menú del día en barra (`6e39e9c`) |
| Tipo de cambio | Fase 1 sin cambios de esquema; Fase 2 sin migraciones, pero con cambios en `packages/types`, `packages/ui`, `packages/db` y apps |
| Verificación estática actual (2026-12-28) | `typecheck` y `lint` de Mesero: OK |
| Verificación funcional/E2E del build Fase 2 | Pendiente (no ejecutada en navegador/tablet) |
| Pruebas automatizadas propias de Mesero | No existen |
| Fase 3 (idempotencia, estaciones, polling, impresión robusta) | Pendiente / condicionada |
| Riesgo principal | El servidor confía en campos del cliente para reglas de almuerzo y opciones de precio (ver informe de código F-01/F-02/F-03) |
| Estado Git | Commits de fases creados; sin `git push`; el árbol global tiene cambios ajenos de cierre de caja y documentación sin trackear |

**Conclusión breve:** el alcance funcional de Fase 1 y Fase 2 está codificado y pasa las comprobaciones estáticas, pero antes de un piloto amplio o producción conviene cerrar las brechas de validación de servidor (F-01 a F-03), definir el enfoque de idempotencia y ejecutar la validación E2E/tablet pendiente. El detalle técnico de cada hallazgo está en el informe hermano.

---

## 2. Línea base y evidencia existente

### 2.1 Commits recientes de Mesero

| Commit | Descripción |
|---|---|
| `6e39e9c` | `feat(mesero): menú del día en barra superior de categorías` |
| `8f5a5e1` | `feat(mesero): fase 2 - modalidad MESA/LLEVAR, stock/holds, corte 16:00 y roles` |
| `6c7f65c` | `feat(mesero): mostrar precios de variantes en tarjetas y corregir altura en tablet antigua` |
| `c36889d` | `feat(mesero): fase 1 de terminal y scroll táctil de categorías` |

### 2.2 Documentos de referencia

- `docs/auditoria-mesero-2026-12-23/AUDITORIA_BBSPOS_MESERO.md`
- `docs/auditoria-mesero-2026-12-23/PROPUESTA_MEJORA_BBSPOS_MESERO.md` (criterios M-01 a M-10 y fases)
- `docs/auditoria-mesero-2026-12-23/PREGUNTAS_FUNCIONALES_PENDIENTES.md` (D-01 a D-12)
- `docs/auditoria-mesero-2026-12-23/MATRIZ_COMPARACION_MESERO_ACTUAL_VS_PROPUESTA.md`
- `docs/auditoria-mesero-2026-12-23/REPORTE_PRUEBAS_TABLET_SCROLL_HORIZONTAL.md`
- `docs/auditoria-mesero-2026-12-23/evidencia-fase1/`
- `docs/auditoria-mesero-2026-12-23/evidencia-tablet-2026-12-24/`
- `docs/auditoria-mesero-2026-12-23/evidencia-fase2/IMPLEMENTACION_FASE2_BBSPOS_MESERO.md`
- `IMPLEMENTACION_FASE1_BBSPOS_MESERO.md`

### 2.3 Validaciones registradas en los informes de fase

| Fase | Validación | Resultado registrado |
|---|---|---|
| Fase 1 | `tsc --noEmit` y `eslint` de Mesero | OK, sin errores ni warnings |
| Fase 1 | `next build` de Mesero | OK; Next.js 15.5.23; 6/6 páginas estáticas |
| Fase 1 | Pruebas funcionales/visuales con Playwright y evidencia en tablet | Registradas en `evidencia-fase1` y `evidencia-tablet-2026-12-24` |
| Fase 2 | `corepack pnpm -r typecheck` | OK en los 8 proyectos |
| Fase 2 | `corepack pnpm -r lint` | OK; solo warnings preexistentes en store/admin |
| Fase 2 | `corepack pnpm --filter @bbspos/mesero build` | OK; compilación exitosa; rutas `/`, `/login`, `/api/alita-sauces`, auth |
| Fase 2 | `corepack pnpm --filter @bbspos/db verify:lunch` | OK; stock y apartados de almuerzos |
| Fase 2 | Prueba pura de `isLunchCutoffPassed` | 15:59 → `false`; 16:00 → `true` (America/La_Paz) |
| Fase 2 | Validación post-build local en 3003 | `/api/alita-sauces` sin sesión → HTTP 401; `/` → 307 a `/login`; `/login` → 200 |
| Fase 2 | `git diff --check` | Sin errores de whitespace |

### 2.4 Verificación ejecutada para este reporte (2026-12-28)

```powershell
corepack pnpm --filter @bbspos/mesero typecheck   # exit 0
corepack pnpm --filter @bbspos/mesero lint        # exit 0
```

No se ejecutó en esta revisión: build, E2E, prueba en tablet física ni `verify:lunch`.

---

## 3. Avance por criterio de la propuesta (M-01 a M-10)

Estados usados: **Implementado**, **Parcial**, **Pendiente**. “Implementado” significa que el código y la evidencia documental cubren el alcance descrito, no necesariamente que esté validado en producción.

| ID | Mejora | Estado | Evidencia actual | Brechas / notas |
|---|---|---|---|---|
| M-01 | Persistencia segura del pedido en curso | Implementado | `pos-cart-store.ts`: clave por `ownerId`, versión, migración legacy, recuperación, descarte, limpieza explícita; `mesero-terminal.tsx` propaga `userId` | Sin caducidad de borradores; `roundTarget` no se persiste; si `localStorage` falla no hay aviso de cuota; no hay borrador multi-pestaña coordinado |
| M-02 | Tipos de pedido flexibles y validación | Implementado (MESA/LLEVAR) | Selector de modalidad en terminal; persistencia en borrador; validación de servidor; mesa obligatoria solo en MESA; comanda y Pedidos muestran modalidad | `DELIVERY` queda fuera por decisión; no se puede cambiar modalidad desde la ronda; falta confirmación formal de D-01/D-02 |
| M-03 | Cupo de almuerzos: visibilidad y apartado | Implementado con brecha de integridad | `getPosCatalog` devuelve `lunchStock`; badge compartido; `holdLunchUnits`/`unholdLunchUnits`/`syncLunchHolds`; holds con TTL 20 min; consumo en transacción; reconciliación al abrir | F-01/F-02 permiten eludir o corromper el cupo desde llamadas manipuladas; F-05 condición de carrera en toques rápidos; F-06 conteo por nombre; sin E2E de concurrencia |
| M-04 | Regla horaria del Menú del Día | Implementado con brecha alta | `LUNCH_CUTOFF_MINUTES = 960`; `isLunchCutoffPassed` en `America/La_Paz`; validación en creación/ronda; catálogo devuelve `lunchMenuOpen`; UI oculta/bloquea | F-01 permite eludir el corte si se falsifica `category`; falta formalizar D-07 y probar 15:59/16:00 contra el servidor; `touchCartLunchHolds` renueva holds después del corte (efecto bajo) |
| M-05 | Comanda completa y separación por estación | Parcial | Comanda incluye `menuItemDetail`, toppings, notas y numeración `daySeq ?? seq` de 3 dígitos; `printStatus` llega al cliente | No hay separación por estación (decisión D-08 pendiente; actualmente comanda combinada); aviso de fallo no persiste tras recargar; reimpresión imprime pedido completo, no solo ronda |
| M-06 | Ticket compacto y controles táctiles | Implementado en código; validación física pendiente | Barra de categorías horizontal desplazable, grilla de dos columnas, hoja de detalle, barra inferior compacta, controles táctiles, confirmación de “Limpiar”, selector de variantes visible, precios de variantes en tarjetas | Conviene confirmar en tablet/teléfono reales objetivos táctiles, teclado virtual, solapamientos y comportamiento con 19+ categorías |
| M-07 | Ergonomía móvil y banner PWA | Implementado en código; validación física pendiente | Banner integrado al flujo, `viewportFit: "cover"`, áreas seguras, manifest standalone, service worker pasivo | Sin modo offline; instalación y notch/área segura sin confirmar en dispositivo real; falta revisar si el banner cumple el estilo deseado en todos los casos |
| M-08 | Robustez de envío, impresión y autorización | Parcial | Guarda centralizada `getRequiredSession` + `hasOrderAccess` en todas las acciones; `/api/alita-sauces` protegida; `printStatus` devuelto; UI advierte “No lo envíes de nuevo” | **Sin idempotencia** en creación/rondas (F-04); `seq`/`daySeq` con `max + 1`; sesión no revalida `active` (F-07); aviso de impresión no persistente; error de impresión ambiguo documentado |
| M-09 | Pestaña Pedidos y terminología | Parcial | Número visible `daySeq ?? seq`; búsqueda; modalidad Mesa/Para llevar; acciones de ronda/entrega/reimpresión; polling | Etiquetas siguen derivadas (“En preparación”, “Cobrado · Por entregar”); no se separaron formalmente estado/pago/entrega (D-10); no hay agrupación/rotulación por “Ronda N”; pedidos compartidos por todos |
| M-10 | Eficiencia de actualización de Pedidos | Pendiente | Polling cada 15 s solo con página visible; refresco tras acciones | No se separó conteo de detalle ni se midió payload; `getOpenOrders` sigue trayendo todos los pedidos abiertos con ítems aunque la pestaña activa sea “Nuevo pedido” |

### 3.1 Detalle de lo implementado en Fase 1

- **Persistencia por usuario:** el carrito se guarda bajo `bbspos-pos-cart:<userId>`, se migra la clave legacy y se muestra aviso de borrador recuperado.
- **Comanda:** se añadió `menuItemDetail`; numeración impresa y visible alineadas en 3 dígitos; resultado de impresión tipado.
- **UI:** encabezado/pestañas compactas, categorías con scroll horizontal, catálogo de dos columnas, selector de variantes, hoja de ticket con detalle.
- **PWA:** banner dentro del flujo y áreas seguras.

### 3.2 Detalle de lo implementado en Fase 2

- **Modalidad:** `MESA` por defecto; `LLEVAR` oculta mesa; mesa obligatoria en `MESA`; servidor normaliza y rechaza valores inválidos; `LLEVAR` guarda `tableLabel = null`.
- **Almuerzos:** stock consultado y mostrado en Mesero con el mismo badge que Cajero; platos sin cuota, agotados o totalmente apartados quedan bloqueados; apartado al agregar, liberación al reducir/quitar/limpiar/descartar, reconciliación al abrir, TTL y renovación.
- **Corte 16:00:** regla única en `packages/db`, usada por Mesero/Cajero/Store; validación en servidor en creación y ronda; catálogo expone `lunchMenuOpen`.
- **Sesión/roles:** `getRequiredSession` centralizado; `hasOrderAccess` reutilizado; API de salsas protegida.
- **Pedidos:** refresco inmediato tras crear/ronda y polling de 15 s con página visible.

---

## 4. Decisiones funcionales D-01 a D-12: estado

La auditoría dejó estas decisiones como preguntas de negocio. El código actual aplica varias recomendaciones; conviene que el negocio las confirme explícitamente para que el reporte de avance no dependa de supuestos.

| ID | Decisión | Comportamiento actual del código | Estado de formalización |
|---|---|---|---|
| D-01 | Modalidades habilitadas | Solo `MESA` y `LLEVAR`; `DELIVERY` fuera | Aplicado según recomendación; confirmación formal no registrada |
| D-02 | Modalidad por defecto y selector | `MESA` por defecto; selector compacto en terminal; se persiste; visible en Pedidos/comanda | Aplicado según recomendación; falta validación con meseros en piloto |
| D-03 | Estado inicial del pedido de Mesero | Nace `ACEPTADO`; sin aceptación de cocina | Comportamiento actual; confirmar política |
| D-04 | Pedidos abiertos compartidos o propios | Todos los usuarios con acceso ven y operan todos los pedidos abiertos | Comportamiento actual; confirmar si se requiere privacidad/filtro en servidor |
| D-05 | Entrega antes o después del cobro | Se permite entregar sin `paidAt`; solo exige `ACEPTADO` y no entregado | Comportamiento actual; confirmar política por modalidad |
| D-06 | Stock/apartados/permisos | Mesero consulta y aparta con holds de 20 min; no ajusta cupos; platos sin cuota no se venden | Aplicado según recomendación; confirmar responsable de cupos |
| D-07 | Corte de las 16:00 | Bloqueo duro en servidor para jornada actual, sin excepciones en Mesero | Aplicado según recomendación; confirmar alcance (sobre todo para fechas futuras/reservas) |
| D-08 | Formato de comanda y numeración | Comanda combinada con detalle completo y numeración de 3 dígitos; sin separación por estación | Parcial: detalle/numeración aplicados; separación por estación pendiente de confirmación de cocina |
| D-09 | Excepción BUBAS | Se respeta la configuración de Admin; no hay excepción forzada | Aplicado según recomendación; confirmar si BUBAS debe ser regla fija |
| D-10 | Terminología de estados/pago/entrega | Quedan etiquetas derivadas anteriores (“En preparación”, “Cobrado · Por entregar”); modalidad sí se muestra | Pendiente de decisión y de implementación si se elige separar dimensiones |
| D-11 | Modelo de mesas y ocupación | Mesa como texto libre | Fuera del alcance actual; sin cambios |
| D-12 | Cliente registrado y cuenta corriente | Nombre de cliente libre; sin asociación ni cuenta corriente | Fuera del alcance actual; sin cambios |

---

## 5. Brechas y riesgos priorizados

El detalle técnico y las referencias de código están en `INFORME_CODIGO_FUENTE_MESERO.md` (sección 7).

### Prioridad alta (antes de piloto amplio o producción)

1. **F-01 — Almuerzo confiando en `category`/`name` del cliente.**
   - Riesgo: eludir el corte de las 16:00 o el cupo mediante una llamada autenticada manipulada; snapshots falsos.
   - Acción: derivar condición de almuerzo, categoría y nombre desde `MenuItem` en BD; usar `menuItemId` como clave.
2. **F-02 — `syncLunchHolds` y `cartId` sin validación de integridad/pertenencia.**
   - Riesgo: holds con cantidades negativas que inflan el stock, o liberación de holds ajenos.
   - Acción: validar enteros positivos acotados, platos del día y pertenencia del `cartId` a la sesión; rechazar entradas inválidas.
3. **F-03 — Opciones de plato opcionales y disponibilidad de bebidas no verificada.**
   - Riesgo: vender plato con variante al precio base o combinaciones deshabilitadas; nombres/categorías snapshots desde cliente.
   - Acción: exigir `optionId` cuando el plato tiene opciones; verificar disponibilidad y coherencia de sabor/categoría; derivar nombres de BD; validar cantidades enteras y rangos.

### Prioridad media (siguiente iteración)

4. **F-04 — Idempotencia y `seq`/`daySeq`.** Requiere decisión y probable migración; es el ítem pendiente más importante de M-08/Fase 3. Hasta entonces, el procedimiento operativo es “ante error, revisar Pedidos antes de reenviar”, pero no es garantía.
5. **F-05 — Condición de carrera en toques rápidos de almuerzos.** Serializar mutaciones por línea/plato y deshabilitar controles durante la operación de hold.
6. **F-06 — Cupo por nombre.** Migrar el conteo a `menuItemId` con fallback legacy; actualizar comentarios/documentación.
7. **F-07 — Sesión no revalida `active`.** Revalidar en `getRequiredSession` o mecanismo de revocación; revisar el fallback `role ?? MESERO`.
8. **Completar validación E2E/tablet de Fase 2** con el build actual: modalidad, stock/holds concurrentes, corte 16:00, liberación de holds, refresco de pedidos, roles.

### Prioridad baja / condicionada

9. **F-08 — Zona horaria en impresión.** Usar formateador explícito `America/La_Paz`.
10. **F-09 — Límites de entrada y snapshots.** Validar longitudes, cantidades y toppings duplicados.
11. **F-10 / M-05 / M-08 — Impresión robusta.** Aviso persistente, reimpresión por ronda, posible estado persistido de impresión; separación por estación solo si cocina lo confirma (D-08).
12. **M-09 — Terminología de Pedidos.** Implementar separación estado/pago/entrega si se aprueba D-10; evaluar “Ronda N”.
13. **M-10 — Polling.** Medir antes de optimizar; separar conteo de detalle solo si hay impacto.
14. **Pruebas automatizadas.** Agregar pruebas unitarias/integración en `packages/db`/`packages/types` para reglas críticas y pruebas E2E de Mesero; hoy Mesero no tiene tests propios.

---

## 6. Plan sugerido para la siguiente etapa

### Etapa A — Endurecimiento de reglas de servidor (sin migración)

1. Corregir F-01: recalcular desde BD la condición de almuerzo, nombre, categoría y opciones.
2. Corregir F-02: validar cantidades, platos y pertenencia de `cartId` en holds.
3. Corregir F-03: exigir opciones obligatorias, validar disponibilidad/coherencia de bebidas y snapshots desde BD.
4. Agregar pruebas de integración de estas reglas (incluyendo payloads inválidos).
5. Re-ejecutar `typecheck`, `lint`, `verify:lunch`, build de Mesero y pruebas E2E/tablet.

### Etapa B — Confiabilidad y concurrencia

1. Definir e implementar F-04 (idempotencia + manejo de colisiones de `seq`/`daySeq`) con migración validada desde cero y sobre copia, según `AGENTS.md`.
2. Corregir F-05 (serialización de holds en UI) y F-07 (revalidación de sesión).
3. Migrar F-06 (cupo por `menuItemId` con fallback) y actualizar documentación.

### Etapa C — Decisiones de negocio y eficiencia

1. Formalizar D-03, D-04, D-05, D-07, D-08 y D-10; implementar lo que cambie respecto del comportamiento actual.
2. Abordar M-09/M-10 y avisos persistentes de impresión según prioridad medida.
3. Completar pruebas en dispositivo real y documentar resultados.

---

## 7. Preguntas para la revisión de ChatGPT

1. ¿El estado de avance de Fase 1/Fase 2 está bien delimitado o falta algún criterio de aceptación de la propuesta original que debamos marcar como no cumplido?
2. ¿La priorización propuesta (F-01/F-02/F-03 antes que idempotencia F-04) es la adecuada para un POS interno, o F-04 debería ser bloqueante de producción por el riesgo de pedidos duplicados en red móvil?
3. ¿Cómo conviene registrar formalmente las decisiones D-01 a D-12 para que el informe de avance y el código no dependan de supuestos?
4. ¿Qué evidencia mínima de pruebas (E2E, concurrencia, tablet, impresora) debería exigirse antes de considerar cerrada Fase 2?
5. ¿Qué cambios de arquitectura recomendarían para que el servidor sea la única fuente de verdad en almuerzos, holds y precios sin duplicar lógica entre Mesero y Cajero?
6. ¿Hay riesgos no detectados en `pos-terminal.tsx` (UI), `pos-cart-store.ts` (persistencia) o en la convivencia de server actions con el polling de 15 s?

---

## 8. Conclusión

**Avance:** Fase 1 y Fase 2 están implementadas en código y commiteadas. Mesero ya ofrece persistencia del borrador por usuario, comanda con detalle y numeración consistente, UI táctil compacta, PWA básica, modalidad MESA/LLEVAR, stock y apartado de almuerzos con TTL, corte de las 16:00 en zona horaria correcta, guardas de sesión/rol y resultado de impresión visible. La verificación estática actual (`typecheck` y `lint`) pasa.

**Pendiente crítico:** el servidor todavía confía en campos del cliente para reglas de negocio centrales (F-01/F-02/F-03), no hay idempotencia (F-04), hay carreras en la UI de holds (F-05) y falta la validación E2E/tablet del build de Fase 2. Además, las etiquetas de Pedidos y la separación por estación no están cerradas (M-05/M-09), y el proyecto no tiene pruebas automatizadas propias de Mesero.

**Recomendación:** tratar Fase 1/2 como “implementadas con observaciones” y no como “listas para producción” hasta completar la Etapa A y la validación E2E; luego definir el alcance de Fase 3 (idempotencia, terminología y eficiencia).
