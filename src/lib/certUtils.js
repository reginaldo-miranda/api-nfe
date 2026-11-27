import fs from 'fs';
import path from 'path';
import forge from 'node-forge';

/**
 * Resolve o caminho do certificado .pfx no disco.
 */
export function resolveCertPath(certPath) {
  if (!certPath) return null;
  if (fs.existsSync(certPath)) return path.resolve(certPath);

  const certsDir = process.env.CERTS_DIR || path.resolve(process.cwd(), 'certs');
  const candidates = [
    path.resolve(process.cwd(), certPath),
    path.resolve(certsDir, path.basename(certPath)),
    path.resolve(certsDir, certPath)
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }

  return path.resolve(process.cwd(), certPath);
}

/**
 * Lê e valida um certificado digital A1 (.pfx), retornando metadados de validade.
 */
export function getCertInfo(certPath, password = '') {
  if (!certPath) {
    return { exists: false, message: 'Caminho do certificado não informado' };
  }

  const resolved = resolveCertPath(certPath);
  if (!fs.existsSync(resolved)) {
    return { exists: false, resolvedPath: resolved, message: 'Arquivo do certificado não encontrado no disco' };
  }

  try {
    const pfxBuffer = fs.readFileSync(resolved);
    const p12Asn1 = forge.asn1.fromDer(pfxBuffer.toString('binary'));
    const p12 = forge.pkcs12.pkcs12FromAsn1(p12Asn1, password || '');

    const certBag = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag];
    if (!certBag || !certBag.length) {
      return { exists: true, error: 'Nenhum certificado encontrado dentro do arquivo PFX' };
    }

    const cert = certBag[0].cert;
    const notAfter = cert.validity.notAfter;
    const notBefore = cert.validity.notBefore;
    const now = new Date();
    const vencido = now > notAfter;
    const diasRestantes = Math.ceil((notAfter.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));

    const pad = (n) => String(n).padStart(2, '0');
    const dataValidadeFormatada = `${pad(notAfter.getDate())}/${pad(notAfter.getMonth() + 1)}/${notAfter.getFullYear()} às ${pad(notAfter.getHours())}:${pad(notAfter.getMinutes())}`;

    const cnAttr = cert.subject.attributes.find((a) => a.name === 'commonName');
    const titular = cnAttr ? cnAttr.value : '';

    return {
      exists: true,
      valido: !vencido,
      vencido,
      dataValidade: notAfter.toISOString(),
      dataValidadeFormatada,
      dataInicioValidade: notBefore.toISOString(),
      diasRestantes,
      titular,
      caminhoArquivo: resolved
    };
  } catch (err) {
    return {
      exists: true,
      error: `Senha incorreta ou arquivo de certificado inválido (${err.message})`
    };
  }
}

/**
 * Extrai chave privada PEM, certificado PEM e certificado limpo (Base64) de um .pfx.
 */
export function extractPfxCredentials(certPath, password = '') {
  const resolved = resolveCertPath(certPath);
  if (!resolved || !fs.existsSync(resolved)) {
    throw new Error(`Certificado não encontrado em: ${resolved || certPath}`);
  }

  const pfxBuffer = fs.readFileSync(resolved);
  const p12Asn1 = forge.asn1.fromDer(pfxBuffer.toString('binary'));
  const p12 = forge.pkcs12.pkcs12FromAsn1(p12Asn1, password || '');

  const shroudedBags = p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag });
  let keyBag = shroudedBags[forge.pki.oids.pkcs8ShroudedKeyBag]?.[0];

  if (!keyBag) {
    const simpleBags = p12.getBags({ bagType: forge.pki.oids.keyBag });
    keyBag = simpleBags[forge.pki.oids.keyBag]?.[0];
  }

  if (!keyBag || !keyBag.key) {
    throw new Error('Chave privada não encontrada no arquivo do certificado (.pfx)');
  }

  const certBags = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag];
  if (!certBags || !certBags.length) {
    throw new Error('Certificado X509 não encontrado no arquivo (.pfx)');
  }

  const privateKeyPem = forge.pki.privateKeyToPem(keyBag.key);
  const certificatePem = forge.pki.certificateToPem(certBags[0].cert);
  const certificateBase64 = certificatePem
    .replace(/-----BEGIN CERTIFICATE-----/g, '')
    .replace(/-----END CERTIFICATE-----/g, '')
    .replace(/\s/g, '');

  return { privateKeyPem, certificatePem, certificateBase64, resolvedPath: resolved };
}
