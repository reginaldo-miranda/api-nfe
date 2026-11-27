import { SignedXml } from 'xml-crypto';
import { extractPfxCredentials } from '../lib/certUtils.js';

/**
 * Assinador XMLDSig padrão SEFAZ (RSA-SHA1 + C14N) para NFe, NFC-e, Eventos e Inutilização.
 */
class XmlSigner {
  /**
   * Assina um XML apontando para a tag alvo (ex: 'infNFe', 'infEvento', 'infInut').
   */
  sign(xml, pfxPath, password, targetTag = 'infNFe') {
    const { privateKeyPem, certificateBase64 } = extractPfxCredentials(pfxPath, password);

    const idRegex = new RegExp(`<${targetTag}[^>]*\\sId="([^"]+)"`, 'i');
    const idMatch = xml.match(idRegex);
    const referenceUri = idMatch ? `#${idMatch[1]}` : '';

    const sig = new SignedXml();
    sig.signatureAlgorithm = 'http://www.w3.org/2000/09/xmldsig#rsa-sha1';
    sig.canonicalizationAlgorithm = 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315';
    sig.privateKey = privateKeyPem;
    sig.keyInfoProvider = {
      getKeyInfo: () => `<KeyInfo><X509Data><X509Certificate>${certificateBase64}</X509Certificate></X509Data></KeyInfo>`
    };

    sig.addReference({
      xpath: `//*[local-name(.)='${targetTag}']`,
      uri: referenceUri,
      transforms: [
        'http://www.w3.org/2000/09/xmldsig#enveloped-signature',
        'http://www.w3.org/TR/2001/REC-xml-c14n-20010315'
      ],
      digestAlgorithm: 'http://www.w3.org/2000/09/xmldsig#sha1'
    });

    sig.computeSignature(xml);
    let signed = sig.getSignedXml();

    if (!signed.includes('<KeyInfo>')) {
      const keyInfo = `<KeyInfo><X509Data><X509Certificate>${certificateBase64}</X509Certificate></X509Data></KeyInfo>`;
      signed = signed.replace('</Signature>', `${keyInfo}</Signature>`);
    }

    return signed;
  }
}

export default new XmlSigner();
