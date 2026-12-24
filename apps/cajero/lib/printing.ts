import { spawn } from "child_process";
import {
  getPrinterSettings,
  prisma,
  printVirtualPng,
  type PrintJobMeta,
  type PrinterSettings,
} from "@bbspos/db";
import {
  type CashCloseRecord,
  type CashierDailyData,
  formatDurationMinutes,
  KitchenStation,
  PaymentMethodLabel,
} from "@bbspos/types";

export type { PrintJobMeta, PrinterSettings };

/** Configuración activa de la impresora (BD, con respaldo printing.json). */
export function getPrinterConfig(): Promise<PrinterSettings | null> {
  return getPrinterSettings();
}

function runPowerShell(script: string, input?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      { windowsHide: true },
    );

    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("La impresora tardó demasiado en responder."));
    }, 15_000);

    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve(stdout);
      } else {
        reject(
          new Error(stderr.trim() || `PowerShell salió con código ${code}.`),
        );
      }
    });

    if (input !== undefined) child.stdin.write(input);
    child.stdin.end();
  });
}

const TICKET_FONT_PT = 12;

// Modo debug del gavetero: al cobrar en EFECTIVO marca el ticket con una línea
// testigo e imprime el suceso en consola, para validar la lógica condicional
// sin el gavetero físico. Poner `true` solo mientras se prueba en local.
const DRAWER_DEBUG = false;
const DRAWER_MARKER = "*** [TEST: GAVETERO ABIERTO] ***";

/** Despacha un ticket: si el driver activo es "virtual-png" se renderiza la
 *  comanda como imagen PNG en la carpeta configurada; si es una impresora de
 *  Windows se envía por ese medio con letra grande y negritas, ajustada
 *  para que la línea más larga quepa en el ancho imprimible del driver.
 *  `openDrawer` antepone el pulso ESC/POS de gavetero (ESC p, pin 2) al corte:
 *  SOLO el cajero lo activa al cobrar en EFECTIVO; las comandas de cocina y
 *  cualquier otro ticket jamás llevan ese comando. */
export async function printText(
  settings: PrinterSettings,
  text: string,
  job?: PrintJobMeta,
  openDrawer = false,
): Promise<void> {
  if (settings.driver === "virtual-png") {
    await printVirtualPng(settings, text, job);
    return;
  }
  const printerName = settings.printerName;
  if (!printerName) {
    throw new Error("Falta el nombre de la impresora de Windows.");
  }
  const safeName = printerName.replace(/'/g, "''");
  // Testigo impreso: solo cuando se abre el gavetero (openDrawer true). Si es
  // false o indefinido (comandas de cocina, QR, tarjeta...) el ticket sale en
  // blanco, sin línea testigo y sin log de consola.
  if (openDrawer && DRAWER_DEBUG) {
    text += (text.length > 0 && !text.endsWith("\n") ? "\n" : "") + DRAWER_MARKER + "\n";
  }
  const b64 = Buffer.from(text, "utf8").toString("base64");
  const script = [
    "Add-Type -AssemblyName System.Drawing",
    `$raw = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}'))`,
    "$raw = $raw.Replace([string][char]13, '')",
    "$lines = $raw.Split([char]10)",
    "$maxLen = 1",
    "foreach ($l in $lines) { if ($l.Length -gt $maxLen) { $maxLen = $l.Length } }",
    "$doc = New-Object System.Drawing.Printing.PrintDocument",
    `$doc.PrinterSettings.PrinterName = '${safeName}'`,
    "$doc.DefaultPageSettings.Landscape = $false",
    // Ancho imprimible real: el PaperSize por defecto del driver (la LR2000
    // expone "Print width 72mm" = 284 hundredths). No se crea un tamaño
    // ficticio de 80mm; si el default no es de rollo se elige el form del
    // driver más cercano al rollo configurado.
    "$targetW = " + Math.round((settings.paperWidthMm || 80) / 25.4 * 100),
    "$paperW = 0",
    "$defaultW = $doc.DefaultPageSettings.PaperSize.Width",
    "if ($defaultW -ge 220 -and $defaultW -le 340) { $paperW = $defaultW }",
    "else {",
    "  $best = $null; $bestD = [int]::MaxValue",
    "  foreach ($ps in $doc.PrinterSettings.PaperSizes) {",
    "    if ($ps.Width -ge 220 -and $ps.Width -le 340) { $d = [Math]::Abs($ps.Width - $targetW); if ($d -lt $bestD) { $best = $ps; $bestD = $d } }",
    "  }",
    "  if ($best -ne $null) { $doc.DefaultPageSettings.PaperSize = $best; $paperW = $best.Width }",
    "  elseif ($defaultW -gt 0) { $paperW = $defaultW }",
    "  else { $paperW = $targetW; $doc.DefaultPageSettings.PaperSize = New-Object System.Drawing.Printing.PaperSize('Custom', $paperW, 10000) }",
    "}",
    "$margins = New-Object System.Drawing.Printing.Margins(2, 2, 2, 2)",
    "$doc.DefaultPageSettings.Margins = $margins",
    "$probeG = [System.Drawing.Graphics]::FromImage((New-Object System.Drawing.Bitmap(10, 10)))",
    "$fmt = [System.Drawing.StringFormat]::GenericTypographic",
    "$fProbe = New-Object System.Drawing.Font('Consolas', 12, [System.Drawing.FontStyle]::Bold)",
    "$cw = $probeG.MeasureString(([string]'0' * 20), $fProbe, 0, $fmt).Width / 20",
    // px de la sonda -> hundredths-of-inch: unidad homogénea con $paperW.
    "$cwH = $cw / $probeG.DpiX * 100",
    // 2% de holgura sobre el ancho del form + 5% extra contra la zona muerta
    // del borde derecho (el cabezal no imprime el milímetro extremo).
    `$availW = ($paperW - 4) * 0.98`,
    `$safeWidth = $availW * 0.95`,
    `$size = [Math]::Min([double]${TICKET_FONT_PT}, [double]($safeWidth / ($maxLen * $cwH) * 12))`,
    "if ($size -lt 4) { $size = [double]4 }",
    "$font = New-Object System.Drawing.Font('Consolas', $size, [System.Drawing.FontStyle]::Bold)",
    "$script:i = 0",
    "$handler = [System.Drawing.Printing.PrintPageEventHandler]{",
    "  param($sender, $e)",
    "  $y = $e.MarginBounds.Top",
    "  $h = $font.GetHeight($e.Graphics)",
    "  while ($script:i -lt $lines.Count -and ($y + $h) -le $e.MarginBounds.Bottom) {",
    "    $e.Graphics.DrawString($lines[$script:i], $font, [System.Drawing.Brushes]::Black, $e.MarginBounds.Left, $y)",
    "    $y += $h",
    "    $script:i++",
    "  }",
    "  $e.HasMorePages = ($script:i -lt $lines.Count)",
    "}",
    "$doc.add_PrintPage($handler)",
    "try { $doc.Print() } finally { $doc.remove_PrintPage($handler) }",
    // El texto viaja como trabajo GDI y el driver no emite ESC/POS: el corte se
    // envía como un segundo trabajo RAW al mismo puerto (feed + GS V B, parcial).
    "try {",
    "  Add-Type @'",
    "using System;",
    "using System.Runtime.InteropServices;",
    "public class TicketRawCut {",
    "  [DllImport(\"winspool.drv\", CharSet=CharSet.Unicode, SetLastError=true)] public static extern bool OpenPrinter(string n, out IntPtr h, IntPtr d);",
    "  [DllImport(\"winspool.drv\", SetLastError=true)] public static extern bool ClosePrinter(IntPtr h);",
    "  [DllImport(\"winspool.drv\", CharSet=CharSet.Unicode, SetLastError=true)] public static extern bool StartDocPrinter(IntPtr h, int l, ref DocInfo d);",
    "  [DllImport(\"winspool.drv\", SetLastError=true)] public static extern bool EndDocPrinter(IntPtr h);",
    "  [DllImport(\"winspool.drv\", SetLastError=true)] public static extern bool StartPagePrinter(IntPtr h);",
    "  [DllImport(\"winspool.drv\", SetLastError=true)] public static extern bool EndPagePrinter(IntPtr h);",
    "  [DllImport(\"winspool.drv\", SetLastError=true)] public static extern bool WritePrinter(IntPtr h, IntPtr b, int c, out int w);",
    "  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public struct DocInfo {",
    "    [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;",
    "    [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;",
    "    [MarshalAs(UnmanagedType.LPWStr)] public string pDatatype;",
    "  }",
    "}",
    "'@",
    "  $hCut = [IntPtr]::Zero",
    `  if ([TicketRawCut]::OpenPrinter('${safeName}', [ref]$hCut, [IntPtr]::Zero)) {`,
    "    $dci = New-Object TicketRawCut+DocInfo",
    "    $dci.pDocName = 'corte'; $dci.pDatatype = 'RAW'",
    "    [TicketRawCut]::StartDocPrinter($hCut, 1, [ref]$dci) | Out-Null",
    "    [TicketRawCut]::StartPagePrinter($hCut) | Out-Null",
    "    $cut = [byte[]](" + (openDrawer ? "0x1B, 0x70, 0x00, 0x19, 0xFA, " : "") + "0x1B, 0x64, 0x00, 0x1D, 0x56, 0x42, 0x00)",
    "    $pCut = [Runtime.InteropServices.Marshal]::AllocHGlobal($cut.Length)",
    "    [Runtime.InteropServices.Marshal]::Copy($cut, 0, $pCut, $cut.Length)",
    "    $nCut = 0",
    "    [TicketRawCut]::WritePrinter($hCut, $pCut, $cut.Length, [ref]$nCut) | Out-Null",
    "    [Runtime.InteropServices.Marshal]::FreeHGlobal($pCut)",
    "    [TicketRawCut]::EndPagePrinter($hCut) | Out-Null",
    "    [TicketRawCut]::EndDocPrinter($hCut) | Out-Null",
    "    [TicketRawCut]::ClosePrinter($hCut) | Out-Null",
    "  }",
    "} catch { }",
  ].join("\n");
  await runPowerShell(script);
  if (openDrawer && DRAWER_DEBUG) {
    console.log("🗄️ [GAVETERO] Comando de apertura ejecutado");
  }
}

/** Abre el gavetero (pulso RAW ESC p, pin 2 ~50 ms) sin imprimir texto ni
 *  cortar papel. Se dispara SOLO al cobrar un pedido en EFECTIVO en caja;
 *  las comandas de cocina y cualquier otro ticket jamás pasan por aquí.
 *  Con `DRAWER_DEBUG` activo, en vez del pulso suelto se imprime un slip de
 *  prueba con la línea testigo + corte + pulso, para validar sin gavetero. */
export async function openCashDrawer(settings: PrinterSettings): Promise<void> {
  if (settings.driver === "virtual-png") return;
  const printerName = settings.printerName;
  if (!printerName) {
    throw new Error("Falta el nombre de la impresora de Windows.");
  }
  if (DRAWER_DEBUG) {
    await printText(settings, "", { title: "gavetero" }, true);
    return;
  }
  const safeName = printerName.replace(/'/g, "''");
  const script = [
    "try {",
    "  Add-Type @'",
    "using System;",
    "using System.Runtime.InteropServices;",
    "public class TicketRawDrawer {",
    "  [DllImport(\"winspool.drv\", CharSet=CharSet.Unicode, SetLastError=true)] public static extern bool OpenPrinter(string n, out IntPtr h, IntPtr d);",
    "  [DllImport(\"winspool.drv\", SetLastError=true)] public static extern bool ClosePrinter(IntPtr h);",
    "  [DllImport(\"winspool.drv\", CharSet=CharSet.Unicode, SetLastError=true)] public static extern bool StartDocPrinter(IntPtr h, int l, ref DocInfo d);",
    "  [DllImport(\"winspool.drv\", SetLastError=true)] public static extern bool EndDocPrinter(IntPtr h);",
    "  [DllImport(\"winspool.drv\", SetLastError=true)] public static extern bool StartPagePrinter(IntPtr h);",
    "  [DllImport(\"winspool.drv\", SetLastError=true)] public static extern bool EndPagePrinter(IntPtr h);",
    "  [DllImport(\"winspool.drv\", SetLastError=true)] public static extern bool WritePrinter(IntPtr h, IntPtr b, int c, out int w);",
    "  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public struct DocInfo {",
    "    [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;",
    "    [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;",
    "    [MarshalAs(UnmanagedType.LPWStr)] public string pDatatype;",
    "  }",
    "}",
    "'@",
    "  $hCut = [IntPtr]::Zero",
    `  if ([TicketRawDrawer]::OpenPrinter('${safeName}', [ref]$hCut, [IntPtr]::Zero)) {`,
    "    $dci = New-Object TicketRawDrawer+DocInfo",
    "    $dci.pDocName = 'gavetero'; $dci.pDatatype = 'RAW'",
    "    [TicketRawDrawer]::StartDocPrinter($hCut, 1, [ref]$dci) | Out-Null",
    "    [TicketRawDrawer]::StartPagePrinter($hCut) | Out-Null",
    "    $pulse = [byte[]](0x1B, 0x70, 0x00, 0x19, 0xFA)",
    "    $pCut = [Runtime.InteropServices.Marshal]::AllocHGlobal($pulse.Length)",
    "    [Runtime.InteropServices.Marshal]::Copy($pulse, 0, $pCut, $pulse.Length)",
    "    $nCut = 0",
    "    [TicketRawDrawer]::WritePrinter($hCut, $pCut, $pulse.Length, [ref]$nCut) | Out-Null",
    "    [Runtime.InteropServices.Marshal]::FreeHGlobal($pCut)",
    "    [TicketRawDrawer]::EndPagePrinter($hCut) | Out-Null",
    "    [TicketRawDrawer]::EndDocPrinter($hCut) | Out-Null",
    "    [TicketRawDrawer]::ClosePrinter($hCut) | Out-Null",
    "  }",
    "} catch { }",
  ].join("\n");
  await runPowerShell(script);
}

// La térmica puede no manejar acentos ni símbolos: versión ASCII segura.
function toAscii(text: string): string {
  return text
    .replace(/·/g, "-")
    .replace(/[áà]/g, "a")
    .replace(/[éè]/g, "e")
    .replace(/[íì]/g, "i")
    .replace(/[óò]/g, "o")
    .replace(/[úù]/g, "u")
    .replace(/ñ/g, "n")
    .replace(/ü/g, "u")
    .replace(/[ÁÀ]/g, "A")
    .replace(/[ÉÈ]/g, "E")
    .replace(/[ÍÌ]/g, "I")
    .replace(/[ÓÒ]/g, "O")
    .replace(/[ÚÙ]/g, "U")
    .replace(/Ñ/g, "N")
    .replace(/Ü/g, "U");
}

interface ComandaItem {
  sizeName: string | null;
  flavorName: string | null;
  flavorCategory?: string | null;
  bobaTypeName: string | null;
  menuItemName: string | null;
  menuItemCategory?: string | null;
  menuItemOptionName: string | null;
  menuItemDetail: string | null;
  unitPrice: number;
  quantity: number;
  toppings: { toppingName: string; unitPrice: number }[];
}

/** OrderItem de Prisma (con toppings) convertido a la forma de la comanda. */
export function toComandaItem(item: ComandaItem): ComandaItem {
  return {
    sizeName: item.sizeName,
    flavorName: item.flavorName,
    flavorCategory: item.flavorCategory ?? null,
    bobaTypeName: item.bobaTypeName,
    menuItemName: item.menuItemName,
    menuItemCategory: item.menuItemCategory ?? null,
    menuItemOptionName: item.menuItemOptionName,
    menuItemDetail: item.menuItemDetail,
    unitPrice: item.unitPrice,
    quantity: item.quantity,
    toppings: item.toppings.map((t) => ({
      toppingName: t.toppingName,
      unitPrice: t.unitPrice,
    })),
  };
}

type ComandaDeliveryType = "MESA" | "LLEVAR" | "DELIVERY";

interface ComandaOrder {
  seq: number | null;
  daySeq: number | null;
  tableLabel?: string | null;
  customerName: string | null;
  notes: string | null;
  deliveryType: ComandaDeliveryType | null;
  createdAt: Date;
  total: number;
  items: ComandaItem[];
  /** Hora pactada de una reserva (se imprime "Reserva: HH:MM" bajo el tipo). */
  scheduledFor?: Date | null;
  /** Minutos antes de la hora pactada para avisar de la reserva. */
  reserveLeadMin?: number | null;
}

// Ancho de la comanda en columnas de texto.
// Se subió de 30 a 34 para que el precio quepa en la misma línea que el ítem.
// El tamaño de letra se escala dinámicamente para que las 34 col entren en el
// ancho imprimible que reporta el driver; si la letra queda muy chica, bajá
// este número (32 o 30) — fórmula en printText: Math.Min(12, $availW/($maxLen*$cwH)*12).
const WIDTH = 34;

function repeat(ch: string, count: number): string {
  return ch.repeat(Math.max(0, count));
}

function truncate(text: string, width: number): string {
  return text.length <= width
    ? toAscii(text)
    : `${toAscii(text).slice(0, Math.max(0, width - 1))}.`;
}

function centered(text: string): string {
  const t = truncate(text, WIDTH);
  const pad = Math.max(0, Math.floor((WIDTH - t.length) / 2));
  return `${repeat(" ", pad)}${t}`;
}

function row(left: string, right: string): string {
  const l = truncate(left, WIDTH - 1);
  const r = truncate(right, WIDTH - 1);
  const space = WIDTH - l.length - r.length;
  if (space < 1) return truncate(`${l} ${r}`, WIDTH);
  return `${l}${repeat(" ", space)}${r}`;
}

// Fila con precio individual alineado a la derecha, con puntos de relleno.
function pricedRow(label: string, price: number, indent = 0): string {
  const right = money(price);
  const prefix = repeat(" ", indent);
  const l = truncate(`${prefix}${label}`, WIDTH - right.length - 1);
  const dots = WIDTH - l.length - right.length;
  const fill = dots >= 1 ? repeat(".", Math.max(1, dots)) : " ";
  return `${l}${fill}${right}`;
}

const SIZE_SHORT: Record<string, string> = { Grande: "G", Extragrande: "XG" };
const BOBA_SHORT: Record<string, string> = { Tapioca: "Tap", Explosivas: "Expl" };

// Arma la línea del ítem usando abreviaturas de tamaño y boba para
// que quepa el nombre del sabor junto al precio.
function itemLabel(flavorName: string, sizeName: string, bobaTypeName: string): string {
  const size = SIZE_SHORT[sizeName] ?? sizeName;
  const boba = BOBA_SHORT[bobaTypeName] ?? bobaTypeName;
  return `${flavorName} ${size} - ${boba}`;
}

function wrap(text: string, width: number): string[] {
  const words = toAscii(text).split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const w = word.length > width ? `${word.slice(0, width - 1)}.` : word;
    const candidate = current ? `${current} ${w}` : w;
    if (candidate.length <= width) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [""];
}

/** Formatea la comanda como texto plano para impresora de tickets. Con
 *  `station` se imprime solo esa estación (los ítems ya vienen filtrados) y el
 *  encabezado lo indica. `sharedStations` indica que el pedido se reparte
 *  entre Cocina y Cafetería; solo en ese caso se imprime el subtotal por
 *  estación además del total general. */
export function formatComanda(
  order: ComandaOrder,
  station?: KitchenStation,
  sharedStations = false,
): string {
  const lines: string[] = [];

  const numberLabel = String(order.daySeq ?? order.seq ?? 0).padStart(3, "0");
  lines.push(repeat("=", WIDTH));
  lines.push(centered("BIBOSI"));
  lines.push(
    centered(
      station ? `COMANDA ${station} #${numberLabel}` : `COMANDA #${numberLabel}`,
    ),
  );
  lines.push(repeat("=", WIDTH));

  if (order.tableLabel) {
    lines.push(...wrap(`Mesa: ${order.tableLabel}`, WIDTH));
  }
  if (order.customerName) {
    lines.push(...wrap(`Cliente: ${order.customerName}`, WIDTH));
  }
  lines.push(
    row(
      "Fecha:",
      new Date(order.createdAt).toLocaleString("es-BO", {
        dateStyle: "short",
        timeStyle: "short",
      }),
    ),
  );

  if (order.deliveryType) {
    lines.push(row("Tipo:", order.deliveryType));
  }
  if (order.scheduledFor) {
    const d = new Date(order.scheduledFor);
    const hh = `${String(d.getHours()).padStart(2, "0")}:${String(
      d.getMinutes(),
    ).padStart(2, "0")}`;
    lines.push(row("Reserva:", hh));
    if ((order.reserveLeadMin ?? 0) > 0) {
      lines.push(row("Avisar:", `${order.reserveLeadMin} min antes`));
    }
  }
  lines.push(repeat("-", WIDTH));

  for (const item of order.items) {
    const quantityLabel = item.quantity > 1 ? `${item.quantity}x ` : "";
    const baseLabel = item.menuItemName
      ? `${quantityLabel}${item.menuItemName}${
          item.menuItemOptionName ? ` (${item.menuItemOptionName})` : ""
        }`
      : `${quantityLabel}${itemLabel(
          item.flavorName ?? "",
          item.sizeName ?? "",
          item.bobaTypeName ?? "",
        )}`;
    lines.push(pricedRow(baseLabel, item.unitPrice * item.quantity));
    // Detalle elegido por el cajero: salsas de las Alitas Mixtas, etc.
    if (item.menuItemDetail) {
      lines.push(...wrap(`  ${item.menuItemDetail}`, WIDTH));
    }
    const toppingGroups = new Map<string, { count: number; total: number }>();
    for (const topping of item.toppings) {
      const g = toppingGroups.get(topping.toppingName) ?? { count: 0, total: 0 };
      g.count += 1;
      g.total += topping.unitPrice;
      toppingGroups.set(topping.toppingName, g);
    }
    for (const [name, g] of toppingGroups) {
      const label = g.count > 1 ? `${g.count}x + ${name}` : `+ ${name}`;
      lines.push(pricedRow(label, g.total, 1));
    }
  }

  if (order.notes) {
    lines.push(...wrap(`Indicaciones: ${order.notes}`, WIDTH));
  }

  lines.push(repeat("-", WIDTH));
  if (station && sharedStations) {
    const stationTotal = order.items.reduce(
      (sum, item) => sum + comandaItemTotal(item),
      0,
    );
    lines.push(pricedRow(`SUBTOTAL ${station}`, stationTotal));
    lines.push(pricedRow("TOTAL GENERAL", order.total));
  } else {
    lines.push(pricedRow("TOTAL", order.total));
  }
  lines.push(repeat("=", WIDTH));

  return `${lines.join("\n")}\n`;
}

function comandaItemTotal(item: ComandaItem): number {
  const toppings = item.toppings.reduce((sum, t) => sum + t.unitPrice, 0);
  return (item.unitPrice + toppings) * item.quantity;
}

/** Imprime las comandas del pedido separadas por estación. Devuelve cuántas
 *  salieron: una por cada estación que tenga productos (0 a 2). Los platos usan
 *  la estación configurada en su categoría (Cocina por defecto); las bebidas
 *  armadas van siempre a Cafetería. */
export async function printComandas(
  settings: PrinterSettings,
  order: ComandaOrder,
  job: PrintJobMeta,
  openDrawer = false,
): Promise<number> {
  const categories = await prisma.category.findMany({
    select: { key: true, station: true },
  });
  const stationByCategory = new Map<string, KitchenStation>(
    categories.map((c) => [
      c.key,
      c.station === KitchenStation.CAFETERIA
        ? KitchenStation.CAFETERIA
        : KitchenStation.COCINA,
    ]),
  );

  const grouped: Record<KitchenStation, ComandaItem[]> = {
    COCINA: [],
    CAFETERIA: [],
  };
  for (const item of order.items) {
    const station = item.menuItemName
      ? (stationByCategory.get(item.menuItemCategory ?? "") ?? KitchenStation.COCINA)
      : KitchenStation.CAFETERIA;
    grouped[station].push(item);
  }

  const sharedStations =
    grouped[KitchenStation.COCINA].length > 0 &&
    grouped[KitchenStation.CAFETERIA].length > 0;
  let printed = 0;
  for (const station of [KitchenStation.COCINA, KitchenStation.CAFETERIA]) {
    const items = grouped[station];
    if (items.length === 0) continue;
    await printText(
      settings,
      formatComanda({ ...order, items }, station, sharedStations),
      {
        ...job,
        title:
          station === KitchenStation.COCINA
            ? "comanda-cocina"
            : "comanda-cafeteria",
      },
      openDrawer && printed === 0,
    );
    printed++;
  }
  return printed;
}

function money(n: number): string {
  return `Bs ${n}`;
}

/** Formatea el reporte del día del cajero como texto para impresora de tickets. */
export function formatReportText(
  data: CashierDailyData,
  myName: string,
): string {
  const lines: string[] = [];

  lines.push(repeat("=", WIDTH));
  lines.push(centered("BIBOSI"));
  lines.push(centered("REPORTE DEL DIA"));
  lines.push(repeat("=", WIDTH));

  lines.push(row("Fecha:", data.date));
  lines.push(row("Ingresos:", money(data.revenueTotal)));
  lines.push(row("Entregados:", String(data.deliveredOrders)));
  lines.push(row("Ticket prom.:", money(data.avgTicket)));
  lines.push(
    row(
      "Tiempo prom.:",
      data.avgDeliveryMinutes !== null
        ? formatDurationMinutes(data.avgDeliveryMinutes)
        : "-",
    ),
  );

  lines.push(repeat("-", WIDTH));
  lines.push(centered("MI RENDIMIENTO"));
  lines.push(row("Nombre:", truncate(myName, WIDTH - 8)));
  lines.push(row("Entregados:", String(data.myDeliveredOrders)));
  lines.push(
    row(
      "Tiempo prom.:",
      data.myAvgDeliveryMinutes !== null
        ? formatDurationMinutes(data.myAvgDeliveryMinutes)
        : "-",
    ),
  );

  lines.push(repeat("-", WIDTH));
  lines.push(centered("METODOS DE PAGO"));
  if (data.paymentBreakdown.length === 0) {
    lines.push("Sin pagos registrados hoy.");
  } else {
    for (const p of data.paymentBreakdown) {
      lines.push(row(PaymentMethodLabel[p.method] ?? p.method, money(p.revenue)));
      lines.push(`   (${p.orders} pedido${p.orders !== 1 ? "s" : ""})`);
    }
  }

  lines.push(repeat("=", WIDTH));

  return `${lines.join("\n")}\n`;
}

function diffLabel(diff: number): string {
  if (diff < 0) return `Faltante: ${money(Math.abs(diff))}`;
  return "Sin faltante";
}

/** Formatea el ticket resumen de un cierre de caja para impresora térmica. */
export function formatCashCloseText(record: CashCloseRecord): string {
  const lines: string[] = [];

  lines.push(repeat("=", WIDTH));
  lines.push(centered("BIBOSI"));
  lines.push(centered("CIERRE DE CAJA"));
  lines.push(repeat("=", WIDTH));

  const closed = new Date(record.closedAt);
  const localTime = `${String(closed.getHours()).padStart(2, "0")}:${String(
    closed.getMinutes(),
  ).padStart(2, "0")}`;
  lines.push(row("Fecha:", record.date));
  lines.push(row("Hora:", localTime));
  lines.push(row("Cajero:", truncate(record.userName, WIDTH - 8)));
  if (record.reopenedAt) {
    const reopened = new Date(record.reopenedAt);
    const reopenedTime = `${String(reopened.getHours()).padStart(2, "0")}:${String(
      reopened.getMinutes(),
    ).padStart(2, "0")}`;
    lines.push(row("Reabierto:", reopenedTime));
    if (record.reopenedByName) {
      lines.push(row("Por:", truncate(record.reopenedByName, WIDTH - 5)));
    }
    if (record.reopenReason) {
      lines.push(...wrap(`Motivo: ${record.reopenReason}`, WIDTH));
    }
  }

  lines.push(repeat("-", WIDTH));
  lines.push(centered("ARQUEO DE EFECTIVO"));
  for (const d of record.denominations) {
    if (d.count <= 0) continue;
    lines.push(pricedRow(`${money(d.value)} x ${d.count}`, d.value * d.count));
  }
  lines.push(repeat("-", WIDTH));
  lines.push(pricedRow("TOTAL CONTADO", record.countedCash));

  lines.push(repeat("-", WIDTH));
  lines.push(centered("MOVIMIENTOS DE CAJA"));
  if (record.movements.length === 0) {
    lines.push(centered("Sin movimientos"));
  } else {
    for (const m of record.movements) {
      const label =
        m.source === "AUTO_CLOSE"
          ? "Excedente auto"
          : `${m.type === "INGRESO" ? "+" : "-"} ${truncate(m.concept, 18)}`;
      lines.push(pricedRow(label, m.amount));
    }
  }
  lines.push(pricedRow("(+) Ingresos manuales", record.cashIncome));
  lines.push(pricedRow("(-) Egresos manuales", record.cashExpense));

  lines.push(repeat("-", WIDTH));
  lines.push(centered("CONTRASTE DEL SISTEMA"));
  lines.push(
    pricedRow(
      "Esperado antes ajuste",
      record.expectedCash - record.autoSurplus,
    ),
  );
  lines.push(pricedRow("Esperado ajustado", record.expectedCash));
  lines.push(row("Efectivo contado:", money(record.countedCash)));
  lines.push(diffLabel(record.diffCash));
  lines.push(pricedRow("QR (validar banco)", record.systemQr));
  if (record.systemCard > 0) {
    lines.push(pricedRow("Tarjeta", record.systemCard));
  }
  lines.push(
    pricedRow("Pensionados (consumos)", record.pensionSales),
  );
  if (record.rechargeCash > 0 || record.rechargeQr > 0) {
    lines.push(pricedRow("Recargas pension Ef.", record.rechargeCash));
    lines.push(pricedRow("Recargas pension QR", record.rechargeQr));
  }

  lines.push(repeat("=", WIDTH));
  if (record.notes) {
    lines.push(...wrap(`Nota: ${record.notes}`, WIDTH));
    lines.push(repeat("-", WIDTH));
  }
  lines.push(centered("Firma cajero:"));
  lines.push("");
  lines.push(centered("Firma supervisor:"));

  return `${lines.join("\n")}\n`;
}
