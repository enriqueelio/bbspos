import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { ROOT, resolveRuntimePaths } from "./bbspos-paths.mjs";

export const TLS_FILE_NAMES = {
  cert: "server.pem",
  key: "server-key.pem",
  ca: "rootCA.pem",
};

function readServerHost(root = ROOT) {
  const cfgPath = path.join(root, "server.config.json");
  if (!fs.existsSync(cfgPath)) return null;
  try {
    const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
    return typeof cfg.host === "string" && cfg.host.trim() ? cfg.host.trim() : null;
  } catch {
    return null;
  }
}

export function resolveTlsPaths({ root = ROOT, env = process.env, tlsDir, cert, key, ca } = {}) {
  const paths = resolveRuntimePaths(env);
  const dir = path.resolve(tlsDir || env.BBSPOS_TLS_DIR?.trim() || paths.tlsDir);
  return {
    dir,
    cert: path.resolve(cert || env.BBSPOS_TLS_CERT_FILE?.trim() || path.join(dir, TLS_FILE_NAMES.cert)),
    key: path.resolve(key || env.BBSPOS_TLS_KEY_FILE?.trim() || path.join(dir, TLS_FILE_NAMES.key)),
    ca: path.resolve(ca || env.BBSPOS_TLS_CA_FILE?.trim() || path.join(dir, TLS_FILE_NAMES.ca)),
  };
}

export function resolveServerHost({ root = ROOT, env = process.env } = {}) {
  const host = env.SERVER_HOST?.trim() || readServerHost(root);
  if (!host) {
    throw new Error(
      "No se pudo resolver el host del servidor. Define host en server.config.json o exporta SERVER_HOST.",
    );
  }
  return host;
}

export function validateTlsMaterial({
  certPath,
  keyPath,
  caPath,
  host,
  requireCa = true,
  now = new Date(),
} = {}) {
  if (!certPath || !keyPath) throw new Error("Faltan las rutas de certificado y clave TLS.");
  if (!fs.existsSync(certPath)) {
    throw new Error(`No existe el certificado TLS: ${certPath}. Ejecuta scripts\\setup-tls.ps1.`);
  }
  if (!fs.existsSync(keyPath)) {
    throw new Error(`No existe la clave privada TLS: ${keyPath}. Ejecuta scripts\\setup-tls.ps1.`);
  }

  let cert;
  try {
    cert = new crypto.X509Certificate(fs.readFileSync(certPath));
  } catch (err) {
    throw new Error(
      `Certificado TLS invalido (${certPath}): ${err instanceof Error ? err.message : err}`,
    );
  }

  let privateKey;
  try {
    privateKey = crypto.createPrivateKey(fs.readFileSync(keyPath));
  } catch (err) {
    throw new Error(
      `Clave privada TLS invalida (${keyPath}): ${err instanceof Error ? err.message : err}`,
    );
  }

  const certSpki = cert.publicKey.export({ type: "spki", format: "der" });
  const keySpki = crypto.createPublicKey(privateKey).export({ type: "spki", format: "der" });
  if (certSpki.length !== keySpki.length || !crypto.timingSafeEqual(certSpki, keySpki)) {
    throw new Error("El certificado TLS y la clave privada no corresponden entre si.");
  }

  if (cert.ca) {
    throw new Error(`El archivo ${certPath} es una CA, no un certificado de servidor.`);
  }

  const validFrom = new Date(cert.validFrom);
  const validTo = new Date(cert.validTo);
  if (Number.isNaN(validFrom.getTime()) || Number.isNaN(validTo.getTime())) {
    throw new Error(`El certificado TLS tiene fechas invalidas: ${certPath}`);
  }
  if (now < validFrom) {
    throw new Error(`El certificado TLS aun no es valido (desde ${cert.validFrom}): ${certPath}`);
  }
  if (now > validTo) {
    throw new Error(`El certificado TLS esta vencido (vencio ${cert.validTo}): ${certPath}`);
  }

  if (!host || !String(host).trim()) throw new Error("Falta el host a validar en TLS.");
  const cleanHost = String(host).trim();
  const hostMatches = net.isIP(cleanHost)
    ? cert.checkIP(cleanHost)
    : cert.checkHost(cleanHost);
  if (!hostMatches) {
    throw new Error(
      `El certificado TLS no cubre ${cleanHost}. SAN actual: ${cert.subjectAltName || "(ninguno)"}. ` +
        "Regenera el certificado con scripts\\setup-tls.ps1 -Force.",
    );
  }

  let ca = null;
  if (caPath && fs.existsSync(caPath)) {
    try {
      ca = new crypto.X509Certificate(fs.readFileSync(caPath));
    } catch (err) {
      throw new Error(
        `CA TLS invalida (${caPath}): ${err instanceof Error ? err.message : err}`,
      );
    }
    if (!ca.ca) {
      throw new Error(`El archivo ${caPath} no es un certificado de CA.`);
    }
    const caFrom = new Date(ca.validFrom);
    const caTo = new Date(ca.validTo);
    if (now < caFrom) {
      throw new Error(`La CA TLS aun no es valida (desde ${ca.validFrom}): ${caPath}`);
    }
    if (now > caTo) {
      throw new Error(`La CA TLS esta vencida (vencio ${ca.validTo}): ${caPath}`);
    }
    if (!cert.verify(ca.publicKey)) {
      throw new Error(
        "El certificado TLS no fue firmado por la CA configurada. Regenera ambos con setup-tls.ps1.",
      );
    }
  } else if (requireCa) {
    throw new Error(
      `No existe la CA TLS: ${caPath || "(sin ruta)"}. Copia rootCA.pem o ejecuta scripts\\setup-tls.ps1.`,
    );
  }

  const daysRemaining = Math.floor((validTo.getTime() - now.getTime()) / 86_400_000);
  return {
    cert,
    ca,
    key: privateKey,
    info: {
      host: cleanHost,
      certPath,
      keyPath,
      caPath: ca ? caPath : null,
      subject: cert.subject,
      issuer: cert.issuer,
      subjectAltName: cert.subjectAltName || null,
      validFrom: cert.validFrom,
      validTo: cert.validTo,
      daysRemaining,
      keyMatches: true,
      chainVerified: Boolean(ca),
    },
  };
}

export function loadTlsMaterial(options = {}) {
  const paths = resolveTlsPaths(options);
  const host = options.host || resolveServerHost(options);
  const result = validateTlsMaterial({
    ...paths,
    certPath: paths.cert,
    keyPath: paths.key,
    caPath: paths.ca,
    host,
    requireCa: options.requireCa !== false,
    now: options.now,
  });
  return {
    ...result,
    host,
    paths,
    keyPem: fs.readFileSync(paths.key),
    certPem: fs.readFileSync(paths.cert),
  };
}
