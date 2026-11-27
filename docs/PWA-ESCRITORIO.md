# PWA de escritorio — Cajero y Admin

El cajero y el admin se pueden instalar como **aplicación de Windows** (ventana
propia, sin barra del navegador) usando Edge/Chrome. Es una PWA **solo
instalable**: funciona con conexión al servidor, **no** guarda pedidos ni
sesiones para uso sin red.

## Qué incluye

- `apps/<app>/public/manifest.json`: nombre, colores, íconos y modo `standalone`.
- `apps/<app>/public/sw.js`: service worker **mínimo**. Solo cachea estáticos
  (`/_next/static`, íconos, fuentes, imágenes). **Nunca** cachea HTML, RSC,
  `/api/*` ni respuestas autenticadas.
- Componentes compartidos en `packages/ui/src/components/pwa/`:
  `PwaRegister` (registra el SW en producción), `PwaUpdatePrompt` (avisa de una
  versión nueva) y `PwaInstallButton` (botón "Instalar").
- Íconos: `apps/<app>/public/icon.svg` + PNG generados. Regenerar con
  `corepack pnpm pwa:icons` (requiere `sharp`, ya incluido).

## Requisitos

1. **Build de producción.** El service worker está desactivado en `next dev`.
2. **Contexto seguro.** Se instala desde `http://localhost:3002` (localhost
   cuenta como seguro) o desde HTTPS. Para tablets en la LAN, usá el proxy
   HTTPS (`corepack pnpm proxy`) e instalá desde
   `https://<host>:8445` (cajero) / `https://<host>:8444` (admin).

## Compilar (una vez por versión)

Con los dev servers **cerrados** (para no chocar con la carpeta `.next`):

```bat
scripts\build-prod.bat
```

## Instalar en Windows

Cajero:

```bat
scripts\instalar-pwa-cajero.bat
```

Admin:

```bat
scripts\instalar-pwa-admin.bat
```

El script levanta el servidor de producción si hace falta y abre Edge en una
**ventana normal** (no en modo app), para que aparezca la opción de instalar:

1. Clic en el ícono **Instalar** de la barra de direcciones, en el botón
   **"Instalar Cajero"** / **"Instalar Admin"** de la página, o en el menú `⋯`
   → **Aplicaciones** → **Instalar este sitio como aplicación**.
2. Aceptá. Queda un acceso en el menú Inicio.

Importante: una ventana abierta en modo `--app` **no** es una PWA instalada y su
barra de título no toma el color del tema. Instalá la app y abrila desde el menú
Inicio: la barra usa `theme_color` (oscuro, igual al fondo de la app).

## Iniciar los servidores

```bat
scripts\start-cajero.bat    rem puerto 3002
scripts\start-admin.bat     rem puerto 3001
scripts\prod-all.bat        rem ambos
```

Logs: `%TEMP%\bbspos-<app>-prod.log`.

## Autoarranque al iniciar sesión

El script `scripts\pwa-autostart.ps1` levanta el/los servidor(es) en producción
(ventana minimizada) y abre la **PWA instalada** si encuentra su acceso directo
en el menú Inicio; si no está instalada, cae a modo `--app` (barra sin tematizar)
y avisa por consola.

```powershell
# Solo cajero (por defecto)
powershell -ExecutionPolicy Bypass -File scripts\pwa-autostart.ps1 -App cajero

# Ambos
powershell -ExecutionPolicy Bypass -File scripts\pwa-autostart.ps1 -App both
```

Para registrarlo al iniciar sesión, crea el acceso directo en la carpeta Inicio:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\pwa-autostart.ps1 -App cajero -Install
```

Quita el autoarranque borrando el acceso desde `Win+R` → `shell:startup`.

## Actualizar

- El contenido (HTML/RSC/API) **no** se cachea: al recargar siempre viene del
  servidor.
- Si cambiás `sw.js` (p. ej. subís la versión del caché), la app muestra
  "nueva versión disponible" y el usuario decide cuándo aplicar. No se recarga
  sola para no interrumpir una venta o un cierre.
- Tras un nuevo deploy, volvé a correr `build-prod.bat` y reiniciá los
  servidores de producción.

## Problemas comunes

- **No aparece el botón instalar / no hay service worker:** estás en `next dev`
  o el build no es de producción. Usá `build-prod.bat` + `start-*.bat`.
- **El navegador pide HTTPS:** instalá desde `http://localhost` o desde el proxy
  HTTPS; una IP por HTTP no es contexto seguro.
- **Error al compilar por `.next`:** cerrá los dev servers (ventanas de
  `dev-*.bat`) y reintentá.
- **`/manifest.json` o `/sw.js` redirigen a login:** el middleware debe
  excluirlos (ya está configurado en `middleware.ts`).
- **La barra de título sale blanca:** estás en una ventana `--app`, no en la PWA
  instalada. Instalala con `instalar-pwa-*.bat`; la barra toma `theme_color`
  (oscuro).
- **No aparece el ícono Instalar:** Edge exige unos segundos de uso e interacción
  antes de ofrecer la instalación. Recargá con F5, interactuá con la página y
  esperá; o usá el menú `⋯` → **Aplicaciones** → **Instalar este sitio como
  aplicación**. Esa vía funciona aunque el aviso automático no aparezca.
