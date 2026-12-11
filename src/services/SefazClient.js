import https from 'https';
import axios from 'axios';
import { extractPfxCredentials } from '../lib/certUtils.js';

const SVRS_ENDPOINTS = {
  homologacao: {
    '65': {
      autorizacao: 'https://nfce-homologacao.svrs.rs.gov.br/ws/NfeAutorizacao/NFeAutorizacao4.asmx',
      retAutorizacao: 'https://nfce-homologacao.svrs.rs.gov.br/ws/NfeRetAutorizacao/NFeRetAutorizacao4.asmx',
      evento: 'https://nfce-homologacao.svrs.rs.gov.br/ws/recepcaoevento/recepcaoevento4.asmx',
      inutilizacao: 'https://nfce-homologacao.svrs.rs.gov.br/ws/nfeinutilizacao/nfeinutilizacao4.asmx',
      qrCode: 'http://nfce-homologacao.svrs.rs.gov.br/qrcode/nfce/QRCode',
      urlChave: 'https://nfce-homologacao.svrs.rs.gov.br/qrcode/nfce/Consulta'
    },
    '55': {
      autorizacao: 'https://nfe-homologacao.svrs.rs.gov.br/ws/NfeAutorizacao/NFeAutorizacao4.asmx',
      retAutorizacao: 'https://nfe-homologacao.svrs.rs.gov.br/ws/NfeRetAutorizacao/NFeRetAutorizacao4.asmx',
      evento: 'https://nfe-homologacao.svrs.rs.gov.br/ws/recepcaoevento/recepcaoevento4.asmx',
      inutilizacao: 'https://nfe-homologacao.svrs.rs.gov.br/ws/nfeinutilizacao/nfeinutilizacao4.asmx'
    }
  },
  producao: {
    '65': {
      autorizacao: 'https://nfce.svrs.rs.gov.br/ws/NfeAutorizacao/NFeAutorizacao4.asmx',
      retAutorizacao: 'https://nfce.svrs.rs.gov.br/ws/NfeRetAutorizacao/NFeRetAutorizacao4.asmx',
      evento: 'https://nfce.svrs.rs.gov.br/ws/recepcaoevento/recepcaoevento4.asmx',
      inutilizacao: 'https://nfce.svrs.rs.gov.br/ws/nfeinutilizacao/nfeinutilizacao4.asmx',
      qrCode: 'https://nfce.svrs.rs.gov.br/qrcode/nfce/QRCode',
      urlChave: 'https://nfce.svrs.rs.gov.br/qrcode/nfce/Consulta'
    },
    '55': {
      autorizacao: 'https://nfe.svrs.rs.gov.br/ws/NfeAutorizacao/NFeAutorizacao4.asmx',
      retAutorizacao: 'https://nfe.svrs.rs.gov.br/ws/NfeRetAutorizacao/NFeRetAutorizacao4.asmx',
      evento: 'https://nfe.svrs.rs.gov.br/ws/recepcaoevento/recepcaoevento4.asmx',
      inutilizacao: 'https://nfe.svrs.rs.gov.br/ws/nfeinutilizacao/nfeinutilizacao4.asmx'
    }
  }
};

const SP_ENDPOINTS = {
  homologacao: {
    '65': {
      autorizacao: 'https://homologacao.nfce.fazenda.sp.gov.br/ws/NFeAutorizacao4.asmx',
      retAutorizacao: 'https://homologacao.nfce.fazenda.sp.gov.br/ws/NFeRetAutorizacao4.asmx',
      evento: 'https://homologacao.nfce.fazenda.sp.gov.br/ws/NFeRecepcaoEvento4.asmx',
      inutilizacao: 'https://homologacao.nfce.fazenda.sp.gov.br/ws/NFeInutilizacao4.asmx',
      qrCode: 'https://www.homologacao.nfce.fazenda.sp.gov.br/qrcode',
      urlChave: 'https://www.homologacao.nfce.fazenda.sp.gov.br/consulta'
    },
    '55': {
      autorizacao: 'https://homologacao.nfe.fazenda.sp.gov.br/ws/nfeautorizacao4.asmx',
      retAutorizacao: 'https://homologacao.nfe.fazenda.sp.gov.br/ws/nferetautorizacao4.asmx',
      evento: 'https://homologacao.nfe.fazenda.sp.gov.br/ws/nferecepcaoevento4.asmx',
      inutilizacao: 'https://homologacao.nfe.fazenda.sp.gov.br/ws/nfeinutilizacao4.asmx'
    }
  },
  producao: {
    '65': {
      autorizacao: 'https://nfce.fazenda.sp.gov.br/ws/NFeAutorizacao4.asmx',
      retAutorizacao: 'https://nfce.fazenda.sp.gov.br/ws/NFeRetAutorizacao4.asmx',
      evento: 'https://nfce.fazenda.sp.gov.br/ws/NFeRecepcaoEvento4.asmx',
      inutilizacao: 'https://nfce.fazenda.sp.gov.br/ws/NFeInutilizacao4.asmx',
      qrCode: 'https://www.nfce.fazenda.sp.gov.br/qrcode',
      urlChave: 'https://www.nfce.fazenda.sp.gov.br/consulta'
    },
    '55': {
      autorizacao: 'https://nfe.fazenda.sp.gov.br/ws/nfeautorizacao4.asmx',
      retAutorizacao: 'https://nfe.fazenda.sp.gov.br/ws/nferetautorizacao4.asmx',
      evento: 'https://nfe.fazenda.sp.gov.br/ws/nferecepcaoevento4.asmx',
      inutilizacao: 'https://nfe.fazenda.sp.gov.br/ws/nfeinutilizacao4.asmx'
    }
  }
};

export function getSefazEndpoints(uf, ambiente = 'homologacao', modelo = '65') {
  const env = ambiente === 'producao' ? 'producao' : 'homologacao';
  const mod = String(modelo) === '55' ? '55' : '65';
  const ufUpper = String(uf || 'RS').toUpperCase().trim();
  const table = ufUpper === 'SP' ? SP_ENDPOINTS : SVRS_ENDPOINTS;
  return table[env][mod];
}

function buildSoapEnvelope(wsdlNamespace, innerXml) {
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<soap12:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soap12="http://www.w3.org/2003/05/soap-envelope">',
    '<soap12:Body>',
    `<nfeDadosMsg xmlns="${wsdlNamespace}">${innerXml}</nfeDadosMsg>`,
    '</soap12:Body>',
    '</soap12:Envelope>'
  ].join('');
}

export function parseAuthorizationResponse(xmlResp) {
  const cStatLote = (xmlResp.match(/<retEnviNFe[^>]*>[\s\S]*?<cStat>(\d+)<\/cStat>/) || [])[1] || null;
  if (cStatLote === '104') {
    const fullProtMatch = xmlResp.match(/(<protNFe\b[^>]*>[\s\S]*?<\/protNFe>)/);
    const protMatch = xmlResp.match(/<protNFe[^>]*>[\s\S]*?<infProt>([\s\S]*?)<\/infProt>/);
    if (protMatch) {
      const infProt = protMatch[1];
      const cStat = (infProt.match(/<cStat>(\d+)<\/cStat>/) || [])[1] || null;
      const xMotivo = (infProt.match(/<xMotivo>(.*?)<\/xMotivo>/) || [])[1] || 'Sem motivo';
      const nProt = (infProt.match(/<nProt>(\d+)<\/nProt>/) || [])[1] || '';
      return {
        status: cStat === '100' ? 'AUTORIZADO' : 'REJEITADO',
        cStat,
        protocolo: nProt,
        motivo: xMotivo,
        protNFeXml: fullProtMatch ? fullProtMatch[1] : null,
        rawResponse: xmlResp
      };
    }
  }

  const xMotivo = (xmlResp.match(/<xMotivo>(.*?)<\/xMotivo>/) || [])[1];
  const fault = (xmlResp.match(/<faultstring>(.*?)<\/faultstring>/) || [])[1];
  const reason = (xmlResp.match(/<s:Text[^>]*>(.*?)<\/s:Text>/) || [])[1];
  const cStat = (xmlResp.match(/<cStat>(\d+)<\/cStat>/) || [])[1] || null;

  return {
    status: cStat === '100' ? 'AUTORIZADO' : 'REJEITADO',
    cStat,
    protocolo: '',
    motivo: xMotivo || fault || reason || 'Erro desconhecido na resposta SEFAZ',
    rawResponse: xmlResp
  };
}

function parseEventResponse(xmlResp) {
  const cStat = (xmlResp.match(/<infEvento[^>]*>[\s\S]*?<cStat>(\d+)<\/cStat>/) || [])[1]
    || (xmlResp.match(/<cStat>(\d+)<\/cStat>/) || [])[1]
    || null;
  const xMotivo = (xmlResp.match(/<infEvento[^>]*>[\s\S]*?<xMotivo>(.*?)<\/xMotivo>/) || [])[1]
    || (xmlResp.match(/<xMotivo>(.*?)<\/xMotivo>/) || [])[1]
    || 'Sem motivo';
  const nProt = (xmlResp.match(/<nProt>(\d+)<\/nProt>/) || [])[1] || '';

  const ok = cStat === '135' || cStat === '136' || cStat === '102';
  return {
    status: ok ? 'AUTORIZADO' : 'REJEITADO',
    cStat,
    protocolo: nProt,
    motivo: xMotivo,
    rawResponse: xmlResp
  };
}

class SefazClient {
  async postSoap(url, soapAction, envelope, pfxPath, password, timeoutMs = 15000) {
    const { privateKeyPem, certificatePem } = extractPfxCredentials(pfxPath, password);
    const agent = new https.Agent({
      cert: certificatePem,
      key: privateKeyPem,
      rejectUnauthorized: false
    });

    const response = await axios.post(url, envelope, {
      headers: {
        'Content-Type': `application/soap+xml; charset=utf-8; action="${soapAction}"`
      },
      httpsAgent: agent,
      timeout: timeoutMs
    });

    return response.data;
  }

  async autorizar(xmlNfe, { uf, ambiente, modelo, pfxPath, password }) {
    const endpoints = getSefazEndpoints(uf, ambiente, modelo);
    const idLote = String(Date.now()).slice(-10);
    const cleanNfe = xmlNfe.replace(/<\?xml[^?]*\?>/g, '').trim();
    const inner = `<enviNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><idLote>${idLote}</idLote><indSinc>1</indSinc>${cleanNfe}</enviNFe>`;
    const envelope = buildSoapEnvelope('http://www.portalfiscal.inf.br/nfe/wsdl/NFeAutorizacao4', inner);

    try {
      const xmlResp = await this.postSoap(
        endpoints.autorizacao,
        'http://www.portalfiscal.inf.br/nfe/wsdl/NFeAutorizacao4/nfeAutorizacaoLote',
        envelope,
        pfxPath,
        password
      );
      return parseAuthorizationResponse(xmlResp);
    } catch (err) {
      return {
        status: 'ERRO_COMUNICACAO',
        cStat: null,
        protocolo: '',
        motivo: err.message
      };
    }
  }

  async enviarEvento(xmlEvento, { uf, ambiente, modelo, pfxPath, password }) {
    const endpoints = getSefazEndpoints(uf, ambiente, modelo);
    const cleanEvt = xmlEvento.replace(/<\?xml[^?]*\?>/g, '').trim();
    const envelope = buildSoapEnvelope('http://www.portalfiscal.inf.br/nfe/wsdl/NFeRecepcaoEvento4', cleanEvt);

    try {
      const xmlResp = await this.postSoap(
        endpoints.evento,
        'http://www.portalfiscal.inf.br/nfe/wsdl/NFeRecepcaoEvento4/nfeRecepcaoEvento',
        envelope,
        pfxPath,
        password
      );
      return parseEventResponse(xmlResp);
    } catch (err) {
      return {
        status: 'ERRO_COMUNICACAO',
        cStat: null,
        protocolo: '',
        motivo: err.message
      };
    }
  }

  async inutilizar(xmlInut, { uf, ambiente, modelo, pfxPath, password }) {
    const endpoints = getSefazEndpoints(uf, ambiente, modelo);
    const cleanInut = xmlInut.replace(/<\?xml[^?]*\?>/g, '').trim();
    const envelope = buildSoapEnvelope('http://www.portalfiscal.inf.br/nfe/wsdl/NFeInutilizacao4', cleanInut);

    try {
      const xmlResp = await this.postSoap(
        endpoints.inutilizacao,
        'http://www.portalfiscal.inf.br/nfe/wsdl/NFeInutilizacao4/nfeInutilizacaoNF',
        envelope,
        pfxPath,
        password
      );
      return parseEventResponse(xmlResp);
    } catch (err) {
      return {
        status: 'ERRO_COMUNICACAO',
        cStat: null,
        protocolo: '',
        motivo: err.message
      };
    }
  }
}

export default new SefazClient();
