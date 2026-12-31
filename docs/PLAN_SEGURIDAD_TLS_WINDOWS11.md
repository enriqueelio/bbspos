# Plan de seguridad TLS para BBSPOS en Windows 11

## 1. Situación de seguridad encontrada

- El repositorio tenía certificados y una clave privada versionados bajo `scripts/https-proxy/` (`192.168.1.10+2*.pem`, `192.168.1.30+2*.pem`, `192.168.123.216+2*.pem`).
- Esa clave privada debe considerarse comprometida porque estuvo en el historial de Git. Aunque se elimine del índice, el historial conserva el contenido: **no reutilizar esos certificados ni esa CA para la instalación nueva**.
- El proxy anterior podía quedar disponible sin TLS o con material incompleto. El proxy nuevo carga TLS de forma obligatoria y se niega a escuchar si falta o es inválido.

## 2. Medidas aplicadas en el repositorio

- Se dejó de versionar `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*.crt`, `*.csr`, `*.jks`, `certs/`, `tls/` y `scripts/https-proxy/*+2*` mediante `.gitignore`.
- Se retiraron del índice los PEM que estaban versionados (los archivos locales pueden seguir existiendo en el disco de esta PC; no se usan).
- Los certificados nuevos se generan fuera del repo, por defecto en `<dataDir>\config\tls`:
  - `server.pem`
  - `server-key.pem`
  - `rootCA.pem` (copia pública para distribuir)
- `rootCA-key.pem` queda solo en el CAROOT de mkcert (`mkcert -CAROOT`) y no se copia al repo ni a la carpeta TLS.
- `scripts/https-proxy/proxy.mjs` y `scripts/https-proxy.mjs`:
  - exigen certificado, clave y CA;
  - validan vigencia, SAN del host y correspondencia certificado/clave/CA;
  - no hacen *fallback* a HTTP;
  - fallan antes de abrir puertos si el material TLS no es válido.

## 3. Generar los certificados en la PC nueva

Requisitos: Node en PATH, `mkcert.exe` disponible (el repo incluye una copia o se puede instalar mkcert) y `server.config.json` con el host correcto.

```powershell
# Ver el host configurado (debe ser la IP o nombre de la PC nueva)
Get-Content server.config.json

# Generar TLS para el host configurado; agregar nombres e IP reales de la PC nueva
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\setup-tls.ps1 `
  -HostName 192.168.1.30 `
  -DnsName bubba.local,localhost `
  -IpAddress 192.168.1.30,127.0.0.1
```

Notas:

- `-HostName` por defecto sale de `server.config.json`; los SAN por defecto son `bubba.local`, `localhost` y `127.0.0.1`. Si el host es una IP o las tablets entran por IP, **pasar esa IP en `-IpAddress` y en `-HostName`** para que quede en el SAN.
- Si se ejecuta desde una sesión PowerShell, los arreglos se pasan como `-DnsName bubba.local,localhost`; si se invoca con `powershell -File`, una lista separada por comas puede llegar como un único string y fallar en mkcert. En ese caso usar un solo valor por parámetro o ejecutar `setup-tls.ps1` dentro de PowerShell.
- `-Force` regenera y mueve los archivos existentes a `backup-AAAAMMDD-HHMMSS`; sin `-Force` falla si ya existen archivos en la carpeta TLS.
- `-InstallCA` instala la CA de mkcert en el almacén del usuario actual de Windows. No es obligatorio para el servidor, pero es útil para acceder desde navegadores de la PC.
- `-SkipAcl` evita tocar permisos; sin `-SkipAcl`, el script restringe la clave privada al usuario actual, administradores, SYSTEM y la cuenta local `bbspos` si existe. Si `bbspos` todavía no existe, avisa y hay que ajustar ACL o volver a ejecutar con `-Force` después de crearla.
- Ejecutar en la PC nueva con la cuenta `bbspos` creada; no copiar la clave privada al repo ni a correo/chat.

## 4. Validar el material TLS

```powershell
node scripts\check-tls.mjs
node scripts\check-tls.mjs --host=192.168.1.30 --json
node scripts\check-tls.mjs --now=2030-01-01T00:00:00Z
```

`check-tls.mjs` devuelve código 0 solo si:

- certificado y clave existen y se corresponden;
- la CA existe y firmó el certificado (salvo `--allow-missing-ca`, solo para diagnóstico);
- el certificado está vigente a la fecha evaluada;
- el SAN cubre el host solicitado.

Si falla, el proxy no debe levantarse. Revisar el mensaje, no saltar la validación con `--allow-missing-ca` en producción.

## 5. Instalar la CA en tablets, celulares y equipos clientes

La CA pública es `C:\bbspos-data\config\tls\rootCA.pem` (o la ruta que corresponda a `BBSPOS_TLS_DIR`). **Nunca distribuir `rootCA-key.pem`.**

- **Windows (clientes/PC):** importar `rootCA.pem` en “Entidades de certificación raíz de confianza” del equipo o usuario.
- **Android:** copiar `rootCA.pem`, abrir Ajustes > Seguridad > Cifrado y credenciales > Instalar certificado > Certificado de CA; seguir el asistente. El nombre de la CA debe ser reconocible para el negocio.
- **iOS/iPadOS:** transferir el perfil, instalarlo en Ajustes > General > VPN y gestión de dispositivos, y luego habilitar la confianza en Ajustes > General > Información > Ajustes de confianza de certificados.
- **Navegadores con almacén propio** (por ejemplo Firefox en algunos equipos): importar la CA también en el navegador si no usa el almacén del sistema.

La CA pública puede compartirse por red local; la clave privada de la CA no. Si la CA se pierde o se filtra, generar una CA nueva y reinstalar la CA en todos los dispositivos.

## 6. Puertos, firewall y proxy

- El proxy HTTPS debe escuchar en los puertos configurados en `server.config.json` (`https.store`, `https.admin`, `https.cajero`, `https.mesero`, por defecto 8443-8446).
- Las apps Next escuchan en HTTP local (`127.0.0.1`/red según configuración) en 3000-3003; el acceso de tablets debe ir por HTTPS al proxy, no directo a los puertos HTTP.
- Abrir en el Firewall de Windows solo los puertos HTTPS necesarios desde la red privada; no exponer 3000-3003 innecesariamente.
- Verificar que las URLs usadas en tablets apunten al host/IP que está en el certificado y que la CA esté instalada en cada dispositivo.

## 7. Evidencia de pruebas realizada

En directorios temporales, sin tocar la CA del sistema ni el proxy de producción:

- `setup-tls.ps1` generó un certificado para `192.168.1.30` con SAN `192.168.1.30`, `bubba.local`, `localhost`, `127.0.0.1`; el certificado vence el 2029-03-31.
- `check-tls.mjs` aceptó el certificado válido y rechazó host incorrecto, fecha futura (vencido), fecha pasada (aún no válido) y directorio TLS faltante.
- El proxy se negó a iniciar sin material TLS.

## 8. Rotación y respuesta ante incidentes

1. Si se sospecha filtración de la clave privada del servidor: generar certificado nuevo con `setup-tls.ps1 -Force`, validar con `check-tls.mjs` y reiniciar el proxy en ventana de mantenimiento.
2. Si se filtra la clave de la CA: generar una CA nueva (borrar/renombrar CAROOT o usar un CAROOT nuevo), generar certificados nuevos, reinstalar la CA en todos los dispositivos y retirar la CA vieja.
3. No reutilizar los PEM antiguos que estaban en Git.
4. No versionar nunca `rootCA-key.pem`, claves privadas ni archivos de configuración con secretos.

## 9. Pendiente en la PC nueva

- Generar el certificado con la IP/nombre definitivos de la PC nueva.
- Ejecutar `check-tls.mjs` con el host real.
- Instalar la CA en cada tablet/celular y probar HTTPS en cada app.
- Probar el proxy con TLS real y confirmar que no hay fallback HTTP.
- Confirmar ACL de `server-key.pem` para la cuenta `bbspos`.
- Repetir las pruebas negativas completas de `check-tls.mjs` (CA faltante, CA incorrecta, clave no correspondiente, certificado malformado, salida JSON) si se necesita evidencia literal; en la tanda de desarrollo algunos resultados quedaron truncados.
