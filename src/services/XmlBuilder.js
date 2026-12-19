import crypto from 'crypto';
import { create } from 'xmlbuilder2';
import { getSefazEndpoints } from './SefazClient.js';

const UF_CODES = {
  AC: '12', AL: '27', AP: '16', AM: '13', BA: '29', CE: '23',
  DF: '53', ES: '32', GO: '52', MA: '21', MT: '51', MS: '50',
  MG: '31', PA: '15', PB: '25', PR: '41', PE: '26', PI: '22',
  RJ: '33', RN: '24', RS: '43', RO: '11', RR: '14', SC: '42',
  SP: '35', SE: '28', TO: '17'
};

export function getUfCode(empresa) {
  const ibge = String(empresa.ibge || '').replace(/\D/g, '');
  if (ibge.length >= 2) return ibge.slice(0, 2);
  return UF_CODES[String(empresa.uf || 'RS').toUpperCase().trim()] || '43';
}

export function sanitizeText(value) {
  if (!value) return '';
  return String(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9\s.,/-]/g, '')
    .trim();
}

export function formatSefazDate(date = new Date()) {
  const d = new Date(date);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }).formatToParts(d);
  const get = (type) => parts.find((p) => p.type === type)?.value ?? '00';
  const hour = get('hour') === '24' ? '00' : get('hour');
  return `${get('year')}-${get('month')}-${get('day')}T${hour}:${get('minute')}:${get('second')}-03:00`;
}

export function generateAccessKey({ empresa, modelo, serie, numero, tipoEmissao = '1', date = new Date() }) {
  const cUF = getUfCode(empresa);
  const d = new Date(date);
  const aamm = `${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}`;
  const cnpj = String(empresa.cnpj || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase().padStart(14, '0');
  const mod = String(modelo).padStart(2, '0');
  const ser = String(serie).replace(/\D/g, '').padStart(3, '0');
  const nNF = String(numero).replace(/\D/g, '').padStart(9, '0');
  const tpEmis = String(tipoEmissao);
  const cNF = String(crypto.randomInt(0, 99999999)).padStart(8, '0');

  const keyBase = `${cUF}${aamm}${cnpj}${mod}${ser}${nNF}${tpEmis}${cNF}`;
  const weights = [2, 3, 4, 5, 6, 7, 8, 9];
  let sum = 0;
  for (let i = 0; i < keyBase.length; i++) {
    const ch = keyBase.charAt(keyBase.length - 1 - i);
    const val = /[0-9]/.test(ch) ? parseInt(ch, 10) : (ch.charCodeAt(0) - 48);
    sum += val * weights[i % 8];
  }
  const rem = sum % 11;
  const dv = (rem === 0 || rem === 1) ? 0 : 11 - rem;
  return `${keyBase}${dv}`;
}

function tHas2027Reforma(totals) {
  return Boolean(totals?.is2027 && (totals?.hasIbsCbs || totals?.hasIs));
}

export function buildDocumentXml({ empresa, modelo, serie, numero, payload, taxes, tipoEmissao = '1', dhContingencia = null, justificativa = null }) {
  const mod = String(modelo) === '55' ? '55' : '65';
  const isNfce = mod === '65';
  const tpAmb = empresa.ambiente === 'producao' ? '1' : '2';
  const cUF = getUfCode(empresa);
  const cleanIbge = String(empresa.ibge || '').replace(/\D/g, '');
  if (cleanIbge.length < 7) {
    throw new Error(`Código IBGE inválido para a empresa (${empresa.ibge}).`);
  }

  const now = new Date();
  const accessKey = generateAccessKey({ empresa, modelo: mod, serie, numero, tipoEmissao, date: now });
  const dhEmi = formatSefazDate(now);

  const root = create({ version: '1.0', encoding: 'UTF-8' })
    .ele('NFe', { xmlns: 'http://www.portalfiscal.inf.br/nfe' })
    .ele('infNFe', { Id: `NFe${accessKey}`, versao: '4.00' });

  const ide = root.ele('ide');
  ide.ele('cUF').txt(cUF).up();
  ide.ele('cNF').txt(accessKey.slice(35, 43)).up();
  ide.ele('natOp').txt(sanitizeText(payload.naturezaOperacao || (isNfce ? 'VENDA AO CONSUMIDOR' : 'VENDA DE MERCADORIA')).slice(0, 60)).up();
  ide.ele('mod').txt(mod).up();
  ide.ele('serie').txt(String(serie)).up();
  ide.ele('nNF').txt(String(numero)).up();
  ide.ele('dhEmi').txt(dhEmi).up();
  ide.ele('tpNF').txt(String(payload.tipoOperacao ?? '1')).up();
  ide.ele('idDest').txt(String(payload.idDest ?? '1')).up();
  ide.ele('cMunFG').txt(cleanIbge).up();
  ide.ele('tpImp').txt(isNfce ? '4' : '1').up();
  ide.ele('tpEmis').txt(String(tipoEmissao)).up();
  ide.ele('cDV').txt(accessKey.slice(43, 44)).up();
  ide.ele('tpAmb').txt(tpAmb).up();
  ide.ele('finNFe').txt(String(payload.finalidade ?? '1')).up();
  ide.ele('indFinal').txt(isNfce ? '1' : String(payload.consumidorFinal ?? '1')).up();
  ide.ele('indPres').txt(String(payload.presenca ?? '1')).up();
  ide.ele('indIntermed').txt('0').up();
  ide.ele('procEmi').txt('0').up();
  ide.ele('verProc').txt('api_nfe-1.0.0').up();
  if (tipoEmissao === '9' && dhContingencia) {
    ide.ele('dhCont').txt(formatSefazDate(dhContingencia)).up();
    ide.ele('xJust').txt(sanitizeText(justificativa || 'Indisponibilidade de comunicacao com a SEFAZ').slice(0, 255)).up();
  }
  ide.up();

  // Emitente
  const emit = root.ele('emit');
  emit.ele('CNPJ').txt(String(empresa.cnpj).replace(/[^A-Za-z0-9]/g, '').toUpperCase()).up();
  emit.ele('xNome').txt(sanitizeText(empresa.razaoSocial).slice(0, 60)).up();
  if (empresa.nomeFantasia) {
    emit.ele('xFant').txt(sanitizeText(empresa.nomeFantasia).slice(0, 60)).up();
  }
  const enderEmit = emit.ele('enderEmit');
  enderEmit.ele('xLgr').txt(sanitizeText(empresa.logradouro) || 'Rua Principal').up();
  enderEmit.ele('nro').txt(sanitizeText(empresa.numero) || 'SN').up();
  if (empresa.complemento) enderEmit.ele('xCpl').txt(sanitizeText(empresa.complemento).slice(0, 60)).up();
  enderEmit.ele('xBairro').txt(sanitizeText(empresa.bairro) || 'Centro').up();
  enderEmit.ele('cMun').txt(cleanIbge).up();
  enderEmit.ele('xMun').txt(sanitizeText(empresa.cidade)).up();
  enderEmit.ele('UF').txt(String(empresa.uf).toUpperCase().slice(0, 2)).up();
  enderEmit.ele('CEP').txt(String(empresa.cep).replace(/\D/g, '').padStart(8, '0')).up();
  enderEmit.ele('cPais').txt('1058').up();
  enderEmit.ele('xPais').txt('BRASIL').up();
  enderEmit.up();

  const cleanIe = String(empresa.inscricaoEstadual || '').replace(/\D/g, '');
  if (cleanIe) emit.ele('IE').txt(cleanIe).up();
  emit.ele('CRT').txt(String(empresa.crt || '1')).up();
  emit.up();

  // Destinatário (obrigatório em NF-e 55; opcional em NFC-e 65)
  const destPayload = payload.destinatario || payload.cliente;
  const destDocRaw = destPayload ? String(destPayload.cnpj || destPayload.cpf || destPayload.documento || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase() : '';
  if (!isNfce && (destDocRaw.length !== 11 && destDocRaw.length !== 14)) {
    throw new Error('NF-e (modelo 55) exige CPF (11 dígitos) ou CNPJ (14 dígitos) válido do destinatário.');
  }
  if (destPayload && (destDocRaw.length === 11 || destDocRaw.length === 14)) {
    const doc = destDocRaw;
    if (doc.length === 11 || doc.length === 14) {
      const dest = root.ele('dest');
      dest.ele(doc.length === 11 ? 'CPF' : 'CNPJ').txt(doc).up();
      const nomeDest = tpAmb === '2'
        ? 'NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL'
        : (sanitizeText(destPayload.nome || destPayload.razaoSocial).slice(0, 60) || 'CONSUMIDOR');
      dest.ele('xNome').txt(nomeDest).up();

      if (!isNfce && destPayload.endereco) {
        const end = destPayload.endereco;
        const enderDest = dest.ele('enderDest');
        enderDest.ele('xLgr').txt(sanitizeText(end.logradouro)).up();
        enderDest.ele('nro').txt(sanitizeText(end.numero || 'SN')).up();
        enderDest.ele('xBairro').txt(sanitizeText(end.bairro || 'Centro')).up();
        enderDest.ele('cMun').txt(String(end.ibge || cleanIbge).replace(/\D/g, '')).up();
        enderDest.ele('xMun').txt(sanitizeText(end.cidade || empresa.cidade)).up();
        enderDest.ele('UF').txt(String(end.uf || empresa.uf).toUpperCase()).up();
        enderDest.ele('CEP').txt(String(end.cep || empresa.cep).replace(/\D/g, '').padStart(8, '0')).up();
        enderDest.ele('cPais').txt('1058').up();
        enderDest.ele('xPais').txt('BRASIL').up();
        enderDest.up();
      }

      const indIEDest = String(destPayload.indIEDest || (destPayload.inscricaoEstadual ? '1' : '9'));
      dest.ele('indIEDest').txt(indIEDest).up();
      if (indIEDest === '1' && destPayload.inscricaoEstadual) {
        dest.ele('IE').txt(String(destPayload.inscricaoEstadual).replace(/\D/g, '')).up();
      }
      dest.up();
    }
  }

  // Itens
  for (const item of taxes.items) {
    const det = root.ele('det', { nItem: String(item.nItem) });
    const prod = det.ele('prod');
    prod.ele('cProd').txt(sanitizeText(item.codigo).slice(0, 60)).up();
    prod.ele('cEAN').txt(item.ean).up();
    const xProd = (tpAmb === '2' && item.nItem === 1)
      ? 'NOTA FISCAL EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL'
      : sanitizeText(item.descricao).slice(0, 120);
    prod.ele('xProd').txt(xProd).up();
    prod.ele('NCM').txt(item.ncm).up();
    if (item.cest) prod.ele('CEST').txt(item.cest).up();
    prod.ele('CFOP').txt(item.cfop).up();
    prod.ele('uCom').txt(sanitizeText(item.unidade).slice(0, 6) || 'UN').up();
    prod.ele('qCom').txt(item.qCom.toFixed(4)).up();
    prod.ele('vUnCom').txt(item.vUnCom.toFixed(10)).up();
    prod.ele('vProd').txt(item.vProd.toFixed(2)).up();
    prod.ele('cEANTrib').txt(item.ean).up();
    prod.ele('uTrib').txt(sanitizeText(item.unidade).slice(0, 6) || 'UN').up();
    prod.ele('qTrib').txt(item.qCom.toFixed(4)).up();
    prod.ele('vUnTrib').txt(item.vUnCom.toFixed(10)).up();
    if (item.vFrete > 0) prod.ele('vFrete').txt(item.vFrete.toFixed(2)).up();
    if (item.vSeg > 0) prod.ele('vSeg').txt(item.vSeg.toFixed(2)).up();
    if (item.vDesc > 0) prod.ele('vDesc').txt(item.vDesc.toFixed(2)).up();
    if (item.vOutro > 0) prod.ele('vOutro').txt(item.vOutro.toFixed(2)).up();
    prod.ele('indTot').txt('1').up();
    prod.up();

    const imp = item.impostos;
    const imposto = det.ele('imposto');
    const icms = imposto.ele('ICMS');
    if (imp.isSimplesOrMei) {
      const tag = imp.csosn === '500' ? 'ICMSSN500' : 'ICMSSN102';
      const sn = icms.ele(tag);
      sn.ele('orig').txt(imp.origem).up();
      sn.ele('CSOSN').txt(imp.csosn).up();
      sn.up();
    } else {
      const icms00 = icms.ele('ICMS00');
      icms00.ele('orig').txt(imp.origem).up();
      icms00.ele('CST').txt(imp.icmsCst || '00').up();
      icms00.ele('modBC').txt('3').up();
      icms00.ele('vBC').txt(imp.vBC.toFixed(2)).up();
      icms00.ele('pICMS').txt(imp.pICMS.toFixed(4)).up();
      icms00.ele('vICMS').txt(imp.vICMS.toFixed(2)).up();
      icms00.up();
    }
    icms.up();

    const pis = imposto.ele('PIS').ele(imp.pisCst === '49' ? 'PISOutr' : 'PISAliq');
    pis.ele('CST').txt(imp.pisCst).up();
    pis.ele('vBC').txt(imp.vBCPIS.toFixed(2)).up();
    pis.ele('pPIS').txt(imp.pPIS.toFixed(4)).up();
    pis.ele('vPIS').txt(imp.vPIS.toFixed(2)).up();
    pis.up().up();

    const cofins = imposto.ele('COFINS').ele(imp.cofinsCst === '49' ? 'COFINSOutr' : 'COFINSAliq');
    cofins.ele('CST').txt(imp.cofinsCst).up();
    cofins.ele('vBC').txt(imp.vBCCOFINS.toFixed(2)).up();
    cofins.ele('pCOFINS').txt(imp.pCOFINS.toFixed(4)).up();
    cofins.ele('vCOFINS').txt(imp.vCOFINS.toFixed(2)).up();
    cofins.up().up();

    if (imp.includeIs) {
      const isEl = imposto.ele('IS');
      isEl.ele('CSTIS').txt(imp.isCst).up();
      isEl.ele('cClassTribIS').txt(imp.isClassTrib).up();
      isEl.ele('vBCIS').txt(imp.vBCIS.toFixed(2)).up();
      isEl.ele('pIS').txt(imp.pIS.toFixed(4)).up();
      isEl.ele('vIS').txt(imp.vIS.toFixed(2)).up();
      isEl.up();
    }

    if (imp.includeIbsCbs) {
      const ibscbs = imposto.ele('IBSCBS');
      ibscbs.ele('CST').txt(imp.ibsCst).up();
      ibscbs.ele('cClassTrib').txt(imp.ibsClassTrib).up();
      const g = ibscbs.ele('gIBSCBS');
      g.ele('vBC').txt(imp.vBCIBSCBS.toFixed(2)).up();

      const gIbsUf = g.ele('gIBSUF');
      gIbsUf.ele('pIBSUF').txt(imp.pIBSUF.toFixed(4)).up();
      if (imp.pDifIBSUF > 0) {
        gIbsUf.ele('gDif').ele('pDif').txt(imp.pDifIBSUF.toFixed(4)).up().ele('vDif').txt(imp.vDifIBSUF.toFixed(2)).up().up();
      }
      if (imp.pRedIBSUF > 0) {
        gIbsUf.ele('gRed').ele('pRedAliq').txt(imp.pRedIBSUF.toFixed(4)).up().ele('pAliqEfet').txt(imp.pIBSUFEfet.toFixed(4)).up().up();
      }
      gIbsUf.ele('vIBSUF').txt(imp.vIBSUF.toFixed(2)).up().up();

      const gIbsMun = g.ele('gIBSMun');
      gIbsMun.ele('pIBSMun').txt(imp.pIBSMun.toFixed(4)).up();
      if (imp.pDifIBSMun > 0) {
        gIbsMun.ele('gDif').ele('pDif').txt(imp.pDifIBSMun.toFixed(4)).up().ele('vDif').txt(imp.vDifIBSMun.toFixed(2)).up().up();
      }
      if (imp.pRedIBSMun > 0) {
        gIbsMun.ele('gRed').ele('pRedAliq').txt(imp.pRedIBSMun.toFixed(4)).up().ele('pAliqEfet').txt(imp.pIBSMunEfet.toFixed(4)).up().up();
      }
      gIbsMun.ele('vIBSMun').txt(imp.vIBSMun.toFixed(2)).up().up();

      g.ele('vIBS').txt(imp.vIBS.toFixed(2)).up();

      const gCbs = g.ele('gCBS');
      gCbs.ele('pCBS').txt(imp.pCBS.toFixed(4)).up();
      if (imp.pDifCBS > 0) {
        gCbs.ele('gDif').ele('pDif').txt(imp.pDifCBS.toFixed(4)).up().ele('vDif').txt(imp.vDifCBS.toFixed(2)).up().up();
      }
      if (imp.pRedCBS > 0) {
        gCbs.ele('gRed').ele('pRedAliq').txt(imp.pRedCBS.toFixed(4)).up().ele('pAliqEfet').txt(imp.pCBSEfet.toFixed(4)).up().up();
      }
      gCbs.ele('vCBS').txt(imp.vCBS.toFixed(2)).up().up();

      g.up().up();
    }

    imposto.up();
    if (tHas2027Reforma(taxes.totals)) {
      det.ele('vItem').txt(item.vItem.toFixed(2)).up();
    }
    det.up();
  }

  // Totais
  const t = taxes.totals;
  const total = root.ele('total');
  const icmsTot = total.ele('ICMSTot');
  icmsTot.ele('vBC').txt(t.vBC.toFixed(2)).up();
  icmsTot.ele('vICMS').txt(t.vICMS.toFixed(2)).up();
  icmsTot.ele('vICMSDeson').txt('0.00').up();
  icmsTot.ele('vFCP').txt('0.00').up();
  icmsTot.ele('vBCST').txt('0.00').up();
  icmsTot.ele('vST').txt('0.00').up();
  icmsTot.ele('vFCPST').txt('0.00').up();
  icmsTot.ele('vFCPSTRet').txt('0.00').up();
  icmsTot.ele('vProd').txt(t.vProd.toFixed(2)).up();
  icmsTot.ele('vFrete').txt((isNfce ? 0 : t.vFrete).toFixed(2)).up();
  icmsTot.ele('vSeg').txt(t.vSeg.toFixed(2)).up();
  icmsTot.ele('vDesc').txt(t.vDesc.toFixed(2)).up();
  icmsTot.ele('vII').txt('0.00').up();
  icmsTot.ele('vIPI').txt(t.vIPI.toFixed(2)).up();
  icmsTot.ele('vIPIDevol').txt('0.00').up();
  icmsTot.ele('vPIS').txt(t.vPIS.toFixed(2)).up();
  icmsTot.ele('vCOFINS').txt(t.vCOFINS.toFixed(2)).up();
  icmsTot.ele('vOutro').txt(t.vOutro.toFixed(2)).up();
  icmsTot.ele('vNF').txt(t.vNF.toFixed(2)).up();
  icmsTot.up();

  if (t.hasIs) {
    total.ele('ISTot').ele('vIS').txt(t.vIS.toFixed(2)).up().up();
  }

  if (t.hasIbsCbs) {
    const ibsTot = total.ele('IBSCBSTot');
    ibsTot.ele('vBCIBSCBS').txt(t.vBCIBSCBS.toFixed(2)).up();
    const gIbs = ibsTot.ele('gIBS');
    gIbs.ele('gIBSUF').ele('vDif').txt((t.vDifIBSUF || 0).toFixed(2)).up().ele('vDevTrib').txt('0.00').up().ele('vIBSUF').txt(t.vIBSUF.toFixed(2)).up().up();
    gIbs.ele('gIBSMun').ele('vDif').txt((t.vDifIBSMun || 0).toFixed(2)).up().ele('vDevTrib').txt('0.00').up().ele('vIBSMun').txt(t.vIBSMun.toFixed(2)).up().up();
    gIbs.ele('vIBS').txt(t.vIBS.toFixed(2)).up();
    gIbs.ele('vCredPres').txt('0.00').up().ele('vCredPresCondSus').txt('0.00').up().up();
    ibsTot.ele('gCBS').ele('vDif').txt((t.vDifCBS || 0).toFixed(2)).up().ele('vDevTrib').txt('0.00').up().ele('vCBS').txt(t.vCBS.toFixed(2)).up().ele('vCredPres').txt('0.00').up().ele('vCredPresCondSus').txt('0.00').up().up();
    ibsTot.up();
  }

  if (t.hasIbsCbs || t.hasIs) {
    total.ele('vNFTot').txt(t.vNFTot.toFixed(2)).up();
  }
  total.up();

  // Transporte
  root.ele('transp').ele('modFrete').txt(isNfce ? '9' : String(payload.modFrete ?? '9')).up().up();

  // Pagamento
  const pag = root.ele('pag');
  const pagamentos = Array.isArray(payload.pagamentos) && payload.pagamentos.length > 0
    ? payload.pagamentos
    : [{ tipo: '01', valor: t.vNF }];

  for (const p of pagamentos) {
    const detPag = pag.ele('detPag');
    detPag.ele('tPag').txt(String(p.tipo || '01').padStart(2, '0')).up();
    detPag.ele('vPag').txt(Number(p.valor || 0).toFixed(2)).up();
    detPag.up();
  }
  pag.ele('vTroco').txt(Number(payload.troco || 0).toFixed(2)).up();
  pag.up();

  if (payload.informacoesAdicionais) {
    root.ele('infAdic').ele('infCpl').txt(sanitizeText(payload.informacoesAdicionais).slice(0, 2000)).up().up();
  }

  return {
    xmlContent: root.end({ prettyPrint: false }),
    accessKey,
    dhEmi
  };
}

export function attachNfceQrCode(signedXml, { empresa, accessKey, cscTokenPlain }) {
  const digestMatch = signedXml.match(/<DigestValue>(.*?)<\/DigestValue>/);
  if (!digestMatch) throw new Error('DigestValue não encontrado no XML assinado.');

  const cscToken = cscTokenPlain || 'TESTE';
  const cscId = String(empresa.cscId || '1').replace(/\D/g, '').replace(/^0+/, '') || '1';
  const tpAmb = empresa.ambiente === 'producao' ? '1' : '2';
  const endpoints = getSefazEndpoints(empresa.uf, empresa.ambiente, '65');

  const dhEmi = (signedXml.match(/<dhEmi>(.*?)<\/dhEmi>/) || [])[1] || '';
  const vNF = (signedXml.match(/<vNF>(.*?)<\/vNF>/) || [])[1] || '0.00';
  const digValHex56 = Buffer.from(digestMatch[1], 'utf-8').toString('hex').toUpperCase();
  const tpEmis = accessKey.charAt(34);

  const paramsArr = [accessKey, '2', tpAmb];
  if (tpEmis === '9') {
    const dia = (dhEmi.match(/-(\d{2})T/) || [])[1] || String(new Date().getDate()).padStart(2, '0');
    paramsArr.push(dia, vNF, digValHex56);
  }
  paramsArr.push(Number(cscId));

  const params = paramsArr.join('|');
  const hash = crypto.createHash('sha1').update(params + cscToken).digest('hex').toUpperCase();
  const qrCodeUrl = `${endpoints.qrCode}?p=${params}|${hash}`;
  const infNFeSupl = `<infNFeSupl><qrCode>${qrCodeUrl}</qrCode><urlChave>${endpoints.urlChave}</urlChave></infNFeSupl>`;

  const clean = signedXml.replace(/<\?xml[^?]*\?>/g, '').replace(/\n|\r/g, '').replace(/>\s+</g, '><').trim();
  const xmlWithSupl = clean.replace('</infNFe>', `</infNFe>${infNFeSupl}`);

  return { xmlWithSupl, qrCodeUrl };
}

export function buildNfeProcXml(signedXml, protNFeXml) {
  if (!signedXml || !protNFeXml) return signedXml;
  if (signedXml.includes('<nfeProc')) return signedXml;
  const cleanNfe = String(signedXml).replace(/<\?xml[^?]*\?>/g, '').trim();
  const cleanProt = String(protNFeXml).replace(/<\?xml[^?]*\?>/g, '').trim();
  return `<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">${cleanNfe}${cleanProt}</nfeProc>`;
}

export function extractQrCodeUrl(xml) {
  if (!xml) return null;
  const match = String(xml).match(/<qrCode>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/qrCode>/);
  return match ? match[1].trim() : null;
}

export function buildEventXml({ empresa, chaveAcesso, tipoEvento, sequencia = 1, protocolo = '', justificativa = '', correcao = '' }) {
  const cOrgao = getUfCode(empresa);
  const tpAmb = empresa.ambiente === 'producao' ? '1' : '2';
  const cnpj = String(empresa.cnpj).replace(/[^A-Za-z0-9]/g, '').toUpperCase().padStart(14, '0');
  const tpEvento = tipoEvento === 'CCE' ? '110110' : '110111';
  const nSeq = String(sequencia);
  const idEvt = `ID${tpEvento}${chaveAcesso}${nSeq.padStart(2, '0')}`;
  const dhEvento = formatSefazDate(new Date());

  const detEventoInner = tipoEvento === 'CCE'
    ? `<descEvento>Carta de Correcao</descEvento><xCorrecao>${sanitizeText(correcao).slice(0, 1000)}</xCorrecao><xCondUso>A Carta de Correcao e disciplinada pelo paragrafo 1o-A do art. 7o do Convenio S/N, de 15 de dezembro de 1970 e pode ser utilizada para regularizacao de erro ocorrido na emissao de documento fiscal, desde que o erro nao esteja relacionado com: I - as variaveis que determinam o valor do imposto tais como: base de calculo, aliquota, diferenca de preco, quantidade, valor da operacao ou da prestacao; II - a correcao de dados cadastrais que impliquem mudanca do remetente ou do destinatario; III - a data de emissao ou de saida.</xCondUso>`
    : `<descEvento>Cancelamento</descEvento><nProt>${protocolo}</nProt><xJust>${sanitizeText(justificativa).slice(0, 255)}</xJust>`;

  const xml = `<?xml version="1.0" encoding="UTF-8"?><envEvento xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.00"><idLote>${Date.now().toString().slice(-10)}</idLote><evento versao="1.00"><infEvento Id="${idEvt}"><cOrgao>${cOrgao}</cOrgao><tpAmb>${tpAmb}</tpAmb><CNPJ>${cnpj}</CNPJ><chNFe>${chaveAcesso}</chNFe><dhEvento>${dhEvento}</dhEvento><tpEvento>${tpEvento}</tpEvento><nSeqEvento>${nSeq}</nSeqEvento><verEvento>1.00</verEvento><detEvento versao="1.00">${detEventoInner}</detEvento></infEvento></evento></envEvento>`;
  return { xml, idEvt };
}

export function buildInutilizacaoXml({ empresa, modelo, serie, numeroInicial, numeroFinal, justificativa }) {
  const cUF = getUfCode(empresa);
  const ano = String(new Date().getFullYear()).slice(2);
  const cnpj = String(empresa.cnpj).replace(/[^A-Za-z0-9]/g, '').toUpperCase().padStart(14, '0');
  const mod = String(modelo).padStart(2, '0');
  const ser = String(serie).padStart(3, '0');
  const nIni = String(numeroInicial).padStart(9, '0');
  const nFin = String(numeroFinal).padStart(9, '0');
  const tpAmb = empresa.ambiente === 'producao' ? '1' : '2';
  const idInut = `ID${cUF}${ano}${cnpj}${mod}${ser}${nIni}${nFin}`;

  const xml = `<?xml version="1.0" encoding="UTF-8"?><inutNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><infInut Id="${idInut}"><tpAmb>${tpAmb}</tpAmb><xServ>INUTILIZAR</xServ><cUF>${cUF}</cUF><ano>${ano}</ano><CNPJ>${cnpj}</CNPJ><mod>${mod}</mod><serie>${ser}</serie><nNFIni>${nIni}</nNFIni><nNFFin>${nFin}</nNFFin><xJust>${sanitizeText(justificativa).slice(0, 255)}</xJust></infInut></inutNFe>`;
  return { xml, idInut };
}
