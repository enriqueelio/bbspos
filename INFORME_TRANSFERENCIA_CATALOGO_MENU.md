# Informe de transferencia de catálogo y menú - BBSPOS

Fecha de corte: 2026-12-31
Origen del bundle: copia temporal consistente de la base de producción actual; nunca se modificó `C:\bbspos-data\bbspos.db`.

## 1. Decisión de negocio

La PC nueva se instala con **base limpia migrada + catálogo transferido**. No se copia la base operativa completa de la PC anterior porque contiene datos que no deben pasar a la instalación nueva:

| Se transfiere | No se transfiere |
|---------------|------------------|
| Categorías de menú | Usuarios (`User`) |
| Salsas de alita (`AlitaSauce`) | Pedidos, ítems y pagos |
| Tamaños (`Size`) | Cierres de caja |
| Tipos de boba (`BobaType`) | Clientes y cuentas corrientes |
| Sabores (`Flavor`) | Puntos de fidelidad / historial |
| Relaciones sabor-categoría (`FlavorCategoryLink`) | Reservas y apartados de almuerzo (`LunchHold`, cuotas, ajustes) |
| Toppings (`Topping`) | Logs, auditoría y datos temporales |
| Precios de bebida (`DrinkPrice`) | `PrinterConfig`, `PaymentConfig`, `CustomerBenefitRule` |
| Productos de menú (`MenuItem`, `MenuItemOption`) | Configuración de impresoras, pagos y beneficios de cliente |
| Imágenes y multimedia del catálogo | Base operativa completa |

Los modelos de usuarios, ventas, caja, clientes, lealtad, reservas y configuración sensible se configuran desde cero en la PC nueva.

## 2. Contenido verificado en el bundle de referencia

Extraído de una copia consistente de la base actual:

| Tabla | Registros |
|-------|-----------|
| `Category` | 20 |
| `AlitaSauce` | 6 |
| `Size` | 2 |
| `BobaType` | 2 |
| `Flavor` | 18 |
| `FlavorCategoryLink` | 19 |
| `Topping` | 2 |
| `DrinkPrice` | 12 |
| `MenuItem` | 345 |
| `MenuItemOption` | 58 |
| **Medios** | **49 archivos, 99,708,777 bytes** |

Hash del catálogo de referencia: `64d33041cd1939f34192e5214cce7f5db9a7a35cf32db27e7ce05cefd3cc5ba0`.

La base operativa de origen tiene además datos que **no** deben aparecer en la PC nueva: 4 usuarios, 23 pedidos, 51 ítems de pedido, 3 cierres de caja, 1 cliente, 35 registros de cuota de almuerzo, 56 ajustes y 2 holds.

## 3. Formato del bundle

El bundle contiene:

- `catalog.json`: tablas de catálogo y resumen;
- manifiesto con versión de formato, hashes SHA-256, tamaño y lista de medios;
- copia de los archivos multimedia referenciados por el catálogo;
- metadatos para verificar integridad y rutas relativas seguras.

Los scripts están en `packages/db/scripts/`:

- `lib/catalog-transfer.mjs`: lógica común;
- `export-catalog.mjs`: genera el bundle;
- `import-catalog.mjs`: importa en una base migrada;
- `verify-catalog-transfer.mjs`: verifica base destino y medios contra el manifiesto.

## 4. Exportar el catálogo (PC de origen)

Recomendación: hacerlo sobre una copia consistente de la base, no mientras hay actividad de ventas en el sistema. El script trabaja con una instantánea consistente de SQLite, pero operativamente conviene generar el bundle en una ventana sin ventas y verificar el resultado.

```powershell
# Bundle nuevo en una carpeta vacía o inexistente; --force solo si se quiere sobrescribir uno existente
node packages\db\scripts\export-catalog.mjs --out=C:\ruta\bundle-catalogo --db=C:\ruta\copia-bbpos.db

# Alternativa con la configuración del entorno (no apuntar a producción si no se requiere)
corepack pnpm --filter @bbspos/db catalog:export -- --out=C:\ruta\bundle-catalogo
```

Verificar el bundle en origen antes de transportarlo:

```powershell
node packages\db\scripts\verify-catalog-transfer.mjs --bundle=C:\ruta\bundle-catalogo --db=C:\ruta\copia-bbpos.db --public-dir=C:\ruta\public-origen
```

Transportar el bundle por un medio confiable (USB/disco cifrado o red local) y conservar el original hasta terminar la puesta en marcha.

## 5. Importar en la PC nueva

Requisitos:

1. Base nueva con todas las migraciones aplicadas (`prisma migrate deploy`).
2. Cuatro apps compiladas si se van a usar de inmediato.
3. Carpeta pública objetivo localizada (`apps/store/public`, `apps/cajero/public`, etc. según corresponda; el importador recibe `--public-dir`).
4. Servicios de BBSPOS detenidos durante la importación.

Comandos de referencia:

```powershell
# Primera importación sobre base limpia (con filas base de migraciones/seed)
node packages\db\scripts\import-catalog.mjs `
  --bundle=C:\ruta\bundle-catalogo `
  --db=C:\bbspos-data\bbspos.db `
  --public-dir=C:\bbspos\apps\store\public `
  --replace `
  --confirm-replace=REEMPLAZAR

# Verificación posterior
node packages\db\scripts\verify-catalog-transfer.mjs `
  --bundle=C:\ruta\bundle-catalogo `
  --db=C:\bbspos-data\bbspos.db `
  --public-dir=C:\bbspos\apps\store\public
```

Notas importantes:

- La base recién migrada **no está vacía** (conserva filas de migraciones y catálogo mínimo). Por eso la importación correcta sobre una base limpia usa `--replace --confirm-replace=REEMPLAZAR`.
- Sin `--replace`, si el destino ya tiene datos de catálogo u operativos, el importador se niega.
- La confirmación debe ser exactamente `REEMPLAZAR`; cualquier otro valor se rechaza.
- Antes de reemplazar, el importador crea un respaldo de la base objetivo y de los medios que va a sobrescribir.
- No ejecutar `pnpm db:seed` después de importar el catálogo: sobrescribiría o duplicaría datos del catálogo.
- Si se importa sobre una base con ventas o usuarios, el script debe rechazarlo; no forzar la importación en ese caso.

## 6. Verificación e integridad

`verify-catalog-transfer.mjs` valida:

- que la base destino exista y tenga las tablas esperadas;
- que los registros de cada tabla de catálogo coincidan con el manifiesto;
- que los archivos multimedia existan, coincidan en tamaño y hash;
- que no haya medios referenciados faltantes;
- que no haya diferencias de contenido en `catalog.json`; se añadió la comparación exacta de `catalogSha256` para detectar alteraciones semánticas que mantengan el mismo tamaño.

## 7. Pruebas realizadas

### 7.1 Positivas

- Exportación completa de las 10 tablas y 49 medios; resumen y hash registrados.
- Importación sobre base migrada limpia con reemplazo y verificación posterior correcta.
- Importación con conflicto de medio (`slide-1.svg` preexistente con otro contenido): se creó respaldo de base y de medios, se reemplazó el archivo y la verificación posterior pasó.
- La verificación base contra el bundle de referencia dio código 0.

### 7.2 Negativas

| Prueba | Resultado |
|--------|-----------|
| Medio de destino alterado respecto del bundle | `verify` exit 1: `Multimedia distinta en destino: images/slide-1.svg`; al restaurar el original, exit 0. |
| `catalog.json` alterado semánticamente (`Category[0].name = HACK_CATEGORY`) sin cambiar tamaño | `verify` exit 1: `Manifiesto: hash distinto en Category`; `import` exit 1 por `catalogSha256` no coincidente. |
| Byte extra agregado a un medio del bundle | `import` exit 1: `Tamano incorrecto para images/slide-1.svg`. |
| Medio faltante en el bundle | `import` exit 1: `Falta el archivo multimedia: images/slide-1.svg`. |
| Importación sobre base con datos operativos sin flags | Rechazada: `El catalogo destino ya tiene datos...`. |
| Confirmación incorrecta (`--confirm-replace=NO`) | Rechazada. |

La prueba explícita de un manifiesto con ruta `../` no quedó registrada de forma concluyente por un error de ruta en el script de prueba inicial; el código aplica `assertSafeRelativePath`. Repetir esta prueba en la PC nueva es parte de la aceptación recomendada.

## 8. Qué verificar en la PC nueva

1. Comparar los conteos de tablas del catálogo con la tabla de la sección 2 (o con el bundle definitivo que se genere).
2. Confirmar que no existen usuarios, pedidos, cierres de caja, clientes, lealtad, reservas ni holds importados.
3. Confirmar que no existen filas de `PrinterConfig`, `PaymentConfig` ni `CustomerBenefitRule` provenientes del origen.
4. Verificar que todas las imágenes del catálogo cargan en las apps y que los medios no referenciados del origen no se hayan incluido.
5. Ejecutar `verify-catalog-transfer.mjs` después de la importación y nuevamente antes de abrir.
6. Exportar un bundle nuevo desde la PC nueva como respaldo del catálogo ya instalado.

## 9. Restauración del catálogo

Para volver a importar un bundle en una base ya operativa:

- hacer respaldo de la base y de los medios;
- detener servicios;
- usar `--replace --confirm-replace=REEMPLAZAR` solo si se desea reemplazar todo el catálogo;
- importar (`import-catalog.mjs` hace respaldo previo);
- verificar con `verify-catalog-transfer.mjs`;
- arrancar servicios.

Esta operación no restaura ventas, usuarios ni caja; solo el catálogo y sus medios.
