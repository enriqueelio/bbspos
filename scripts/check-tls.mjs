#!/usr/bin/env node
import path from "node:path";
import {
  resolveServerHost,
  resolveTlsPaths,
  validateTlsMaterial,
} from "./lib/tls-config.mjs";

function parseArgs(argv) {
  const out = {
    hosts: [],
    json: false,
    requireCa: true,
    help: false,
  };
  for (const arg of argv) {
    if (arg === "--help" || arg === "-h") out.help = true;
    else if (arg === "--json") out.json = true;
    else if (arg === "--allow-missing-ca") out.requireCa = false;
    else if (arg.startsWith("--host=")) out.hosts.push(arg.slice("--host=".length));
    else if (arg.startsWith("--tls-dir=")) out.tlsDir = arg.slice("--tls-dir=".length);
    else if (arg.startsWith("--cert=")) out.cert = arg.slice("--cert=".length);
    else if (arg.startsWith("--key=")) out.key = arg.slice("--key=".length);
    else if (arg.startsWith("--ca=")) out.ca = arg.slice("--ca=".length);
    else if (arg.startsWith("--now=")) out.now = new Date(arg.slice("--now=".length));
    else {
      console.error(`[check-tls] argumento desconocido: ${arg}`);
      process.exit(2);
    }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
if (args.help) {
  console.log(`Uso: node scripts/check-tls.mjs [opciones]

Valida certificado, clave privada, vigencia, SAN del host, CA y correspondencia.
Sin --tls-dir usa BBSPOS_TLS_DIR o <dataDir>/config/tls.

Opciones:
  --tls-dir=RUTA          Carpeta TLS (server.pem, server-key.pem, rootCA.pem)
  --cert=RUTA             Ruta explicita del certificado
  --key=RUTA              Ruta explicita de la clave privada
  --ca=RUTA               Ruta explicita de la CA
  --host=NOMBRE           Host/IP a exigir en el SAN (repetible)
  --now=ISO               Fecha de evaluacion (pruebas)
  --allow-missing-ca      No exigir rootCA.pem (no recomendado en produccion)
  --json                  Salida JSON
  --help                  Esta ayuda`);
  process.exit(0);
}

try {
  const paths = resolveTlsPaths(args);
  const configuredHost = resolveServerHost();
  const hosts = args.hosts.length > 0 ? args.hosts : [configuredHost];
  let last = null;
  for (const host of hosts) {
    last = validateTlsMaterial({
      certPath: paths.cert,
      keyPath: paths.key,
      caPath: paths.ca,
      host,
      requireCa: args.requireCa,
      now: args.now,
    });
  }
  const report = {
    ok: true,
    hosts,
    configHost: configuredHost,
    tlsDir: paths.dir,
    ...last.info,
  };
  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`[check-tls] OK ${report.certPath}`);
    console.log(`[check-tls] Hosts: ${hosts.join(", ")}`);
    console.log(`[check-tls] Vigencia: ${report.validFrom} -> ${report.validTo} (${report.daysRemaining} dias)`);
    console.log(`[check-tls] Clave: corresponde | CA: ${report.caPath || "(omitida)"} | Cadena: ${report.chainVerified ? "OK" : "sin verificar"}`);
    if (report.daysRemaining < 30) {
      console.warn(`[check-tls] AVISO: el certificado vence en ${report.daysRemaining} dias. Renuevalo con setup-tls.ps1 -Force.`);
    }
  }
} catch (err) {
  const message = err instanceof Error ? err.message : String(err);
  if (args.json) {
    console.log(JSON.stringify({ ok: false, error: message, tlsDir: resolveTlsPaths(args).dir }, null, 2));
  } else {
    console.error(`[check-tls] ERROR: ${message}`);
  }
  process.exit(1);
}
