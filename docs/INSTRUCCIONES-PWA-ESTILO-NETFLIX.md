# Instrucciones para una IA: rediseñar la PWA del Cajero con estética Netflix

> **Destinatario:** otra IA / agente de código.
> **Objetivo:** llevar la PWA instalable **BBSPOS Cajero — Mostrador** a una
> apariencia cinematográfica oscura inspirada en Netflix (fondo casi negro,
> navegación superior translúcida, *billboard*, filas de tarjetas con hover,
> tipografía grande y contraste alto), **sin romper la operación de caja**.
>
> **Referencia visual:** captura de la ventana instalada
> `BBSPOS Cajero — Mostrador` (barra de título negra, contenido casi negro,
> acento verde esmeralda). El resultado debe sentirse como una app de streaming,
> no como un formulario.

---

## 0. Reglas que NO se negocian

1. **Solo presentación.** No toques lógica de negocio, `actions/`, Prisma,
   `lib/`, middleware, impresión ni el flujo de cobro/entrega.
2. **La semántica manda sobre la estética.** El proyecto ya definió un código de
   color operativo (ver `indicaciones/theme-colors.txt`):
   - azul/acento → acción de venta,
   - verde → despacho / pagado / éxito,
   - ámbar → demora / prevención,
   - rojo → destructivo / anulado / error.
   Netflix aporta **superficies, jerarquía, movimiento y composición**, no
   reemplaza el significado de los colores. Puedes cambiar el *tono* del acento,
   pero no su *significado*.
3. **Densidad de caja.** El equipo corre en un monitor de **1440×900** (19",
   mouse + teclado) y debe seguir usable en **1280×1024** sin scroll horizontal.
   Un *hero* gigante está prohibido: el catálogo debe seguir visible en la
   primera pantalla. Ver `docs/monitor-cajero-19pulgadas-1440x900.md`.
4. **Accesibilidad.** Foco visible, targets ≥ 40×40 px (ideal 44), contraste AA,
   `prefers-reduced-motion`, y ninguna información crítica solo por hover.
5. **PWA intacta.** No cambies el service worker ni agregues caché de HTML/RSC/
   API. La app es instalable pero **no offline** (ver `docs/PWA-ESCRITORIO.md`).
   Solo se ajustan colores del manifest y del *chrome* de la ventana.
6. **Tickets y reportes imprimibles** conservan su diseño de papel. No apliques
   tokens oscuros a `.print-report-area`.

---

## 1. Stack y archivos que vas a tocar

| Archivo | Para qué |
|---|---|
| `apps/cajero/app/globals.css` | Tokens HSL (`:root`), base, animaciones, `color-scheme` |
| `packages/config/src/tailwind.ts` | Paleta `nf-*` y radios compartidos |
| `apps/cajero/public/manifest.json` | `theme_color`, `background_color`, nombre corto |
| `apps/cajero/app/layout.tsx` | `viewport.themeColor`, `colorScheme`, clases del `<body>` |
| `apps/cajero/app/page.tsx` | Shell de Venta (`main`), `Header` |
| `apps/cajero/components/pos/pos-terminal.tsx` | Layout de 3 columnas |
| `apps/cajero/components/pos/pos-category-bar.tsx` | Barra de categorías (tabs) |
| `apps/cajero/components/pos/pos-carta-grid.tsx` | Tarjetas de producto |
| `apps/cajero/components/pos/pos-ticket-panel.tsx` | Panel de ticket/cobro |
| `apps/cajero/components/queue-view.tsx` | Cola de pedidos |
| `apps/cajero/app/login/page.tsx` + `login-form.tsx` | Pantalla de acceso |
| `packages/ui/src/components/pwa/pwa-install-button.tsx` | Botón flotante "Instalar" |
| `packages/ui/src/components/pwa/pwa-update-prompt.tsx` | Aviso de nueva versión |

Stack: **Next.js App Router + React + Tailwind** con preset compartido
`@bbspos/config/tailwind` y variables CSS en formato HSL (`hsl(var(--x))`).
No hay librería de componentes de terceros más allá de las primitivas locales
de `packages/ui`.

---

## 2. Sistema de color

### 2.1 Reemplaza el bloque `:root` de `apps/cajero/app/globals.css`

Sustituye los valores actuales (líneas ~5–33) por esta paleta. Mantén el formato
`H S% L%` sin `hsl()` porque el preset ya lo envuelve.

```css
:root {
  color-scheme: dark;

  /* Base Netflix */
  --background: 0 0% 5%;          /* #0d0d0d  lienzo */
  --foreground: 0 0% 96%;         /* #f5f5f5  texto principal */
  --card: 0 0% 8%;                /* #141414  superficie de panel */
  --card-foreground: 0 0% 96%;
  --popover: 0 0% 11%;            /* #1c1c1c  superficie elevada */
  --popover-foreground: 0 0% 96%;

  /* Acento de marca (esmeralda BBSPOS) */
  --primary: 160 84% 39%;         /* #10b981 */
  --primary-foreground: 0 0% 100%;
  --ring: 160 84% 39%;

  --secondary: 0 0% 16%;          /* #292929 */
  --secondary-foreground: 0 0% 96%;
  --muted: 0 0% 14%;
  --muted-foreground: 0 0% 63%;   /* #a3a3a3 */
  --accent: 0 0% 18%;
  --accent-foreground: 0 0% 96%;

  /* Señales semánticas (no cambiar de significado) */
  --success: 160 84% 39%;
  --success-foreground: 0 0% 100%;
  --warning: 38 92% 50%;
  --warning-foreground: 0 0% 8%;
  --destructive: 357 92% 47%;     /* #e50914  rojo Netflix */
  --destructive-foreground: 0 0% 100%;

  --border: 0 0% 16%;
  --input: 0 0% 16%;
  --radius: 0.5rem;               /* Netflix es más cuadrado que 12px */
  --font-sans: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto,
    Arial, sans-serif;

  /* Tokens propios del lenguaje Netflix (usar en clases nf-*) */
  --nf-bg: #0d0d0d;
  --nf-surface: #141414;
  --nf-raised: #1f1f1f;
  --nf-line: rgba(255, 255, 255, 0.08);
  --nf-line-strong: rgba(255, 255, 255, 0.18);
  --nf-text: #f5f5f5;
  --nf-muted: #a3a3a3;
  --nf-accent: #10b981;           /* CTA principal (marca) */
  --nf-accent-hover: #059669;
  --nf-red: #e50914;
  --nf-red-hover: #f6121d;
  --nf-gold: #e6b450;
  --nf-scrim: linear-gradient(
    180deg,
    rgba(13, 13, 13, 0) 0%,
    rgba(13, 13, 13, 0.65) 55%,
    #0d0d0d 100%
  );
  --nf-shadow-card: 0 18px 40px -12px rgba(0, 0, 0, 0.85);
}
```

> **Modo "Netflix puro" (opcional):** si el cliente quiere el rojo como acento
> de marca, cambia solo `--nf-accent: #e50914; --nf-accent-hover: #f6121d;` y
> deja el verde reservado para despacho/pagado. Documenta la decisión en el
> commit. No cambies `--success`.

### 2.2 Extiende el preset compartido

En `packages/config/src/tailwind.ts`, dentro de `theme.extend.colors`, agrega
(esto es aditivo y no rompe admin/store):

```ts
nf: {
  bg: "var(--nf-bg)",
  surface: "var(--nf-surface)",
  raised: "var(--nf-raised)",
  line: "var(--nf-line)",
  "line-strong": "var(--nf-line-strong)",
  text: "var(--nf-text)",
  muted: "var(--nf-muted)",
  accent: "var(--nf-accent)",
  "accent-hover": "var(--nf-accent-hover)",
  red: "var(--nf-red)",
  gold: "var(--nf-gold)",
},
```

Y baja `borderRadius.lg` a `var(--radius)` (ya lo hace) para que las tarjetas
queden en 8 px, no en 12 px.

### 2.3 Tabla de migración de clases

El código actual usa `slate-*` y `emerald-*` a mano. Reemplaza por tokens para
que el tema sea coherente:

| Actual | Nuevo |
|---|---|
| `bg-slate-950` | `bg-nf-bg` |
| `bg-slate-900` | `bg-nf-surface` |
| `bg-slate-800` / `bg-slate-800/40` | `bg-nf-raised` / `bg-white/5` |
| `border-slate-800` / `border-slate-700` | `border-nf-line` / `border-nf-line-strong` |
| `text-slate-50` / `text-white` | `text-nf-text` |
| `text-slate-400` / `text-slate-300` | `text-nf-muted` |
| `text-emerald-400` | `text-nf-accent` |
| `bg-emerald-700` / `bg-emerald-600` | `bg-nf-accent` / `hover:bg-nf-accent-hover` |
| `border-amber-500/50 bg-amber-500/10` | `border-nf-gold/40 bg-nf-gold/10` |
| `bg-red-500/10 border-red-500/50` | `bg-nf-red/10 border-nf-red/50` |

Hazlo con búsqueda/reemplazo por archivo, no a ciegas en todo el monorepo.
Empieza por `apps/cajero` y `packages/ui` (solo los componentes PWA).

---

## 3. Chrome de la ventana PWA

### 3.1 `apps/cajero/public/manifest.json`

```json
{
  "name": "BBSPOS Cajero — Mostrador",
  "short_name": "BBSPOS",
  "description": "Terminal de caja: ventas, entregas, movimientos y cierre de caja.",
  "start_url": "/",
  "scope": "/",
  "display": "standalone",
  "display_override": ["window-controls-overlay", "standalone"],
  "orientation": "landscape",
  "background_color": "#0d0d0d",
  "theme_color": "#0d0d0d",
  "lang": "es",
  "dir": "ltr",
  "categories": ["business", "productivity"],
  "icons": [
    { "src": "/icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any" },
    { "src": "/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any" },
    { "src": "/icon-maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable" },
    { "src": "/icon.svg", "sizes": "any", "type": "image/svg+xml", "purpose": "any" }
  ]
}
```

`theme_color` y `background_color` son los que pintan la barra de título y el
arranque de la ventana instalada. Deben coincidir con `--nf-bg` para que no
haya destello blanco.

> `display_override: ["window-controls-overlay"]` es opcional. Si lo usas, la
> app debe reservar espacio para los botones de ventana y marcar una región
> arrastrable (`app-region: drag`). Si no vas a implementar eso, **elimina** esa
> línea y deja solo `"standalone"`.

### 3.2 `apps/cajero/app/layout.tsx`

```tsx
export const viewport: Viewport = {
  themeColor: "#0d0d0d",
  colorScheme: "dark",
};
```

Y el `<body>`:

```tsx
<body className="h-dvh overflow-hidden bg-nf-bg font-sans text-nf-text antialiased">
```

### 3.3 `apps/cajero/app/globals.css` (base)

Dentro de `@layer base`:

```css
html, body { background: var(--nf-bg); }
::selection { background: color-mix(in srgb, var(--nf-accent) 40%, transparent); color: #fff; }
:focus-visible { outline: 2px solid var(--nf-accent); outline-offset: 2px; }
```

Mantén el `@media print` tal cual está.

---

## 4. Composición: "streaming" a densidad de caja

La PWA de caja **no** debe convertirse en una landing. El lenguaje Netflix se
aplica así:

```
┌──────────────────────────────────────────────────────────────┐
│  BBSPOS  [Cajero]   Venta  Reporte  Cierre      [🔍] [👤]     │  top bar 56px
├───────────────┬──────────────────────────────────────────────┤
│  EN COLA      │  BILLBOARD de categoría (16:5, 120–150px)     │
│  (rail       │  ─────────────────────────────────────────── │
│   vertical)   │  CON AGUA   ▸ fila horizontal de tarjetas    │
│  22%          │  CON LECHE  ▸ fila horizontal de tarjetas    │
│               │  ESPECIALES ▸ fila horizontal de tarjetas    │
├───────────────┼──────────────────────────────────────────────┤
│  TICKET       │  (el catálogo sigue scrolleando)             │
│  EN CURSO     │                                              │
│  27%          │                                              │
└───────────────┴──────────────────────────────────────────────┘
```

- **Columna 1 (22%)**: cola de pedidos como *rail* vertical de tarjetas
  "Continue Watching".
- **Columna 2 (27%)**: ticket como panel de detalle (tipo modal de título de
  Netflix): póster/encabezado, metadatos, líneas, CTA grande.
- **Columna 3 (resto)**: catálogo como superficie de exploración: billboard
  compacto + filas horizontales por categoría.

No cambies los anchos en `%` de `pos-terminal.tsx` (22% / 27% / resto): ya
están calibrados para 1440×900.

### 4.1 Top bar (reemplaza `Header` en `apps/cajero/app/page.tsx:303`)

```tsx
<header className="sticky top-0 z-40 flex h-14 shrink-0 items-center gap-4 border-b border-nf-line bg-nf-bg/85 px-4 backdrop-blur-md">
  <div className="flex shrink-0 items-center gap-2">
    <span className="text-lg font-black tracking-tight text-nf-accent">BBSPOS</span>
    <span className="rounded-sm bg-nf-accent px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-widest text-black">
      {role === "MESERO" ? "Mesero" : "Cajero"}
    </span>
  </div>

  <nav className="flex items-center gap-1 text-sm text-nf-muted" aria-label="Secciones">
    {/* tabs existentes; el activo: */}
    <a className="rounded-sm px-2 py-1 font-semibold text-nf-text" aria-current="page">Venta</a>
  </nav>

  <div className="ml-auto flex shrink-0 items-center gap-3">
    <SettingsMenu printableOrders={printableOrders} />
    <span className="text-sm font-semibold text-nf-text">{name}</span>
    <SignOutButton />
  </div>
</header>
```

Reglas: fondo translúcido + `backdrop-blur`, borde inferior de 1 px, sin sombra
en reposo. La marca usa el acento; el rojo no se usa aquí.

### 4.2 Billboard de categoría (nuevo, dentro de la columna 3)

No es un hero de 400 px. Es una franja de **120–150 px** con degradado, el nombre
de la categoría activa y un contador. Si hay imagen de categoría, úsala como
fondo con `object-cover`; si no, un degradado esmeralda→negro.

```tsx
<div className="relative mx-4 mt-3 overflow-hidden rounded-lg border border-nf-line">
  <div className="absolute inset-0 bg-gradient-to-br from-emerald-900/50 via-nf-raised to-nf-bg" />
  <div className="absolute inset-0" style={{ background: "var(--nf-scrim)" }} />
  <div className="relative flex min-h-[132px] flex-col justify-end p-4">
    <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-nf-accent">
      Categoría
    </p>
    <h1 className="mt-1 text-2xl font-black leading-tight text-nf-text">
      {categoriaActiva}
    </h1>
    <p className="mt-1 text-xs text-nf-muted">
      {n} productos disponibles
    </p>
  </div>
</div>
```

### 4.3 Filas horizontales (rails)

Cada categoría es una fila con scroll horizontal, `scroll-snap` y sin barra
visible. El título va fuera del scroller.

```tsx
<section aria-labelledby={`rail-${cat.key}`} className="pt-4">
  <h2
    id={`rail-${cat.key}`}
    className="px-4 text-sm font-bold text-nf-text"
  >
    {cat.name}
  </h2>
  <div className="flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-3 pt-2 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
    {items.map((item) => <ProductCard key={item.id} item={item} />)}
  </div>
</section>
```

### 4.4 Tarjeta de producto (la pieza signature)

Reemplaza el botón plano de `pos-carta-grid.tsx` por una tarjeta tipo póster con
hover cinematográfico. Mantén el comportamiento (`onClick`, `disabled`, estados
de stock y el `LunchStockBadge`).

```tsx
<button
  type="button"
  onClick={() => onPick(item)}
  disabled={blocked}
  className="group relative w-[172px] shrink-0 snap-start overflow-hidden rounded-md border border-nf-line bg-nf-raised text-left transition duration-200 ease-out hover:z-10 hover:scale-[1.06] hover:border-nf-line-strong hover:shadow-[var(--nf-shadow-card)] focus-visible:scale-[1.06] disabled:cursor-not-allowed disabled:opacity-50"
>
  {/* "Póster" 16:10 */}
  <div className="relative aspect-[16/10] w-full bg-gradient-to-br from-emerald-900/40 via-nf-raised to-black">
    <span className="absolute left-2 top-2 rounded-sm bg-black/60 px-1.5 py-0.5 font-mono text-[10px] font-bold text-nf-accent">
      {item.code ?? "—"}
    </span>
  </div>

  <div className="p-2.5">
    <p className="line-clamp-2 text-[13px] font-semibold leading-tight text-nf-text">
      {item.name}
    </p>
    <p className="mt-1 font-mono text-sm font-bold text-nf-accent">
      {formatPrice(item.price)}
    </p>
  </div>

  {/* Overlay tipo Netflix: aparece al hover/focus */}
  <div className="pointer-events-none absolute inset-x-0 bottom-0 translate-y-2 bg-gradient-to-t from-black/95 via-black/70 to-transparent p-2 opacity-0 transition duration-200 group-hover:pointer-events-auto group-hover:translate-y-0 group-hover:opacity-100 group-focus-visible:translate-y-0 group-focus-visible:opacity-100">
    <span className="text-[11px] font-semibold text-white">Agregar al ticket</span>
  </div>
</button>
```

Reglas de la tarjeta:
- ancho fijo 168–176 px, `shrink-0`, `snap-start`;
- radio 6–8 px (no 12);
- `hover:scale` máximo **1.06**; nunca más;
- transición 150–200 ms `ease-out`;
- el precio siempre visible, no solo en hover;
- si está bloqueada/agotada, conserva el badge y el estado, solo baja opacidad.

### 4.5 Cola de pedidos como "ranking"

En `queue-view.tsx`, dale a cada pedido el número de turno gigante y desaturado
al costado (como el ranking de Netflix), y una barra de estado a la izquierda:

```tsx
<article className="relative overflow-hidden rounded-md border border-nf-line bg-nf-surface p-3 pl-4">
  <span
    aria-hidden
    className="absolute -right-1 -top-3 select-none font-black leading-none text-white/[0.06]"
    style={{ fontSize: 64 }}
  >
    {String(order.daySeq ?? order.seq).padStart(3, "0")}
  </span>
  <span className="absolute inset-y-0 left-0 w-1 bg-nf-accent" />
  {/* contenido actual: cliente, estado, total, acciones */}
</article>
```

Colores de estado (no cambiar):
- `RECIBIDO` → acento/azul (venta),
- `ACEPTADO` → `--success`,
- demora > 10 min → `--warning`,
- `ANULADO` / error → `--destructive`.

### 4.6 Panel de ticket como "detalle de título"

En `pos-ticket-panel.tsx` (línea ~276):

- superficie `bg-nf-surface`, borde `border-nf-line`, sin sombra;
- encabezado con el nombre del cliente en `text-lg font-black`;
- líneas separadas por `border-nf-line`, cantidad en `font-mono`;
- total en `text-2xl font-black` y acento;
- CTA "Enviar y cobrar" a ancho completo, 48 px de alto, `bg-nf-accent
  hover:bg-nf-accent-hover text-black font-black uppercase tracking-wide
  rounded-md`;
- el botón destructivo (limpiar/anular) en `bg-nf-red/10 text-nf-red
  border-nf-red/50`;
- los inputs: `bg-black/40 border-nf-line focus:border-nf-accent`, radio 6 px.

### 4.7 Login

Fondo `bg-nf-bg` con un degradado radial muy sutil desde el centro
(`radial-gradient(1200px 600px at 50% 0%, rgba(16,185,129,.10), transparent)`),
logo BBSPOS grande en acento, formulario en una tarjeta `bg-nf-surface` de 360 px,
borde 1 px, sin sombra dramática. Botón primario igual que el CTA de ticket.

### 4.8 Avisos PWA

- `PwaInstallButton`: deja el botón flotante abajo a la derecha, pero con
  `rounded-full`, `bg-nf-surface/95`, `border-nf-line`, `backdrop-blur`, y el
  punto/ícono en `text-nf-accent`. Mantén `z-[100]`.
- `PwaUpdatePrompt`: barra inferior centrada, `bg-nf-surface/95`,
  `border-nf-line`, `backdrop-blur`; "Actualizar" en `bg-nf-accent
  text-black font-bold`; "Después" fantasma.

---

## 5. Tipografía y movimiento

- Familia: la del sistema (la actual). No cargues fuentes nuevas; el objetivo es
  arranque instantáneo en la caja.
- Escala: título de billboard 24–28 px `font-black`; títulos de fila 13–14 px
  `font-bold`; tarjeta 13 px; metadatos 11 px `uppercase tracking-wide`;
  precios y cantidades `font-mono tabular-nums`.
- Netflix no usa mayúsculas en todo: reserva `uppercase` para etiquetas y
  badges.
- Movimiento: `transition duration-200 ease-out`; hover de tarjeta
  `scale-[1.06]`; entrada de filas con un fade/translate de 160 ms. Nada de
  parallax ni autoplay.
- Respeta `prefers-reduced-motion`: ya existe el bloque global en
  `globals.css`; no lo elimines.

---

## 6. Orden de implementación (hazlo en este orden)

1. **Tokens**: `globals.css` + `packages/config/src/tailwind.ts`.
2. **Chrome**: `manifest.json`, `layout.tsx` (`viewport`, `<body>`).
3. **Top bar**: `Header` en `page.tsx`.
4. **Catálogo**: billboard + rails + tarjeta en `pos-terminal.tsx`,
   `pos-category-bar.tsx`, `pos-carta-grid.tsx`.
5. **Cola**: tarjetas/ranking en `queue-view.tsx`.
6. **Ticket**: panel y CTA en `pos-ticket-panel.tsx`.
7. **Login**.
8. **Avisos PWA** en `packages/ui`.
9. **Reporte y Cierre**: solo superficie, bordes y tipografía; no toques
   `.print-report-area` ni el layout de impresión.
10. **QA visual** a 1440×900 y 1280×1024.

Haz un commit por bloque (o una rama `ui/netflix-theme`) para poder revertir.

---

## 7. Verificación obligatoria

Ejecuta y deja constancia:

```bat
corepack pnpm --filter @bbspos/cajero typecheck
corepack pnpm --filter @bbspos/cajero lint
corepack pnpm --filter @bbspos/cajero build
```

Y para probar la PWA instalada (build de producción + servidor):

```bat
scripts\build-prod.bat
scripts\start-cajero.bat
```

Revisa en la ventana instalada (no en `next dev`):

- [ ] La barra de título es negra (`#0d0d0d`), sin destello blanco al abrir.
- [ ] El fondo llega hasta los bordes; no hay bandas `slate` visibles.
- [ ] A 1440×900 se ven la cola, el ticket y al menos **una fila completa** de
      productos sin scroll vertical inicial.
- [ ] A 1280×1024 no hay scroll horizontal ni solapamientos.
- [ ] Hover de tarjeta: escala suave, sin saltos ni recortes del badge.
- [ ] Foco por teclado visible en tarjetas, tabs y CTA.
- [ ] Contraste AA en texto principal y precios.
- [ ] Cola: los 4 estados siguen siendo distinguibles por color **y** texto.
- [ ] Ticket: CTA principal inequívoco; destructivo en rojo.
- [ ] "Instalar" y "Nueva versión" se ven coherentes con el tema.
- [ ] Reporte impreso y ticket imprimible siguen en blanco y negro.
- [ ] Sin errores en consola ni warnings de hidratación.

---

## 8. Do / Don't

**Do**
- Usa tokens (`nf-*` / HSL vars), no hex sueltos en componentes.
- Mantén la densidad: el look se gana con contraste, tipografía y jerarquía.
- Usa `backdrop-blur` solo en capas flotantes (top bar, avisos).
- Conserva el código de color operativo (venta/despacho/demora/error).
- Deja el rojo Netflix para destructivo o como acento opcional documentado.

**Don't**
- No pongas un hero de pantalla completa que empuje el catálogo fuera de vista.
- No uses `hover` como único canal de información.
- No agregues sombras a superficies en reposo (solo hover/flotantes).
- No cambies anchos de columna ni el orden de los paneles.
- No toques `sw.js`, `middleware.ts`, `actions/`, Prisma ni la impresión.
- No cargues imágenes pesadas ni fuentes externas para "parecer Netflix".
- No apliques glassmorphism excesivo ni degradados decorativos en toda la UI.

---

## 9. Criterio de aceptación final

La PWA debe leerse como una app de streaming oscura: negro casi puro, un solo
acento de marca, tipografía contundente, filas de tarjetas con hover contenido y
un panel de detalle claro; y al mismo tiempo un cajero debe poder tomar, cobrar y
entregar un pedido con la misma velocidad y precisión que antes. Si la estética
compromete la operación, gana la operación.
