/**
 * Calculadora tributária flexível para itens de NFC-e (65) e NF-e (55).
 * Aceita códigos fiscais explícitos por item e calcula bases, impostos e rateios,
 * aplicando defaults seguros do regime da empresa quando omitidos.
 */

function round2(val) {
  return Number((Number(val) || 0).toFixed(2));
}

function distributeTotal(globalAmount, itemSubtotals) {
  if (!globalAmount || globalAmount <= 0 || itemSubtotals.length === 0) {
    return itemSubtotals.map(() => 0);
  }
  const sum = itemSubtotals.reduce((acc, v) => acc + v, 0);
  if (sum <= 0) return itemSubtotals.map(() => 0);

  let accumulated = 0;
  return itemSubtotals.map((sub, idx) => {
    if (idx === itemSubtotals.length - 1) {
      return round2(globalAmount - accumulated);
    }
    const share = round2(globalAmount * (sub / sum));
    accumulated += share;
    return share;
  });
}

// Vigência automática da Reforma Tributária 2027 (01/01/2027 00:00:00 BRT -03:00)
const REFORMA_2027_START_MS = Date.parse('2027-01-01T00:00:00-03:00');

export function isReforma2027Active(empresa = {}, payload = {}, referenceDate = new Date()) {
  const isHomologacao = empresa?.ambiente !== 'producao';
  if (isHomologacao && (payload?.simular2027 === true || process.env.FORCE_REFORMA_2027 === 'true')) {
    return true;
  }
  const ts = referenceDate instanceof Date ? referenceDate.getTime() : new Date(referenceDate).getTime();
  return Number.isFinite(ts) && ts >= REFORMA_2027_START_MS;
}

export function calculateDocumentTaxes(payload, empresa, options = {}) {
  const itens = payload.itens || [];
  if (itens.length === 0) {
    throw new Error('O documento fiscal precisa ter pelo menos 1 item.');
  }

  const is2027 = options.is2027 !== undefined
    ? Boolean(options.is2027)
    : isReforma2027Active(empresa, payload, options.referenceDate);

  const crt = String(empresa.crt || '1');
  const isSimplesOrMei = crt === '1' || crt === '4';
  const subtotals = itens.map((it) => round2(Number(it.quantidade) * Number(it.precoUnitario)));

  const freteGlobal = Number(payload.valorFrete || 0);
  const seguroGlobal = Number(payload.valorSeguro || 0);
  const descontoGlobal = Number(payload.valorDesconto || 0);
  const outroGlobal = Number(payload.valorOutros || payload.deliveryFee || 0);

  const freteRates = distributeTotal(freteGlobal, subtotals);
  const segRates = distributeTotal(seguroGlobal, subtotals);
  const descRates = distributeTotal(descontoGlobal, subtotals);
  const outroRates = distributeTotal(outroGlobal, subtotals);

  const totals = {
    vProd: 0,
    vFrete: 0,
    vSeg: 0,
    vDesc: 0,
    vOutro: 0,
    vBC: 0,
    vICMS: 0,
    vPIS: 0,
    vCOFINS: 0,
    vIPI: 0,
    vNF: 0,
    vBCIBSCBS: 0,
    vDifIBSUF: 0,
    vIBSUF: 0,
    vDifIBSMun: 0,
    vIBSMun: 0,
    vIBS: 0,
    vDifCBS: 0,
    vCBS: 0,
    vIS: 0,
    vNFTot: 0,
    hasIbsCbs: false,
    hasIs: false,
    is2027
  };

  const calculatedItems = itens.map((item, idx) => {
    const qCom = Number(item.quantidade);
    const vUnCom = Number(item.precoUnitario);
    const vProd = subtotals[idx];
    const vFrete = item.valorFrete !== undefined ? round2(item.valorFrete) : freteRates[idx];
    const vSeg = item.valorSeguro !== undefined ? round2(item.valorSeguro) : segRates[idx];
    const vDesc = item.valorDesconto !== undefined ? round2(item.valorDesconto) : descRates[idx];
    const vOutro = item.valorOutros !== undefined ? round2(item.valorOutros) : outroRates[idx];

    const baseItem = round2(vProd + vFrete + vSeg + vOutro - vDesc);

    // ICMS
    const origem = String(item.origem ?? '0');
    const csosn = String(item.csosn || '102').replace(/\D/g, '').padStart(3, '0');
    const icmsCst = String(item.icmsCst || (isSimplesOrMei ? '' : '00')).replace(/\D/g, '');
    const pICMS = Number(item.icmsAliquota || 0);
    const vBC = !isSimplesOrMei && pICMS > 0 ? baseItem : 0;
    const vICMS = vBC > 0 ? round2(vBC * (pICMS / 100)) : 0;

    // PIS / COFINS
    const pisCst = String(item.pisCst || (isSimplesOrMei ? '49' : '01'));
    const pPIS = Number(item.pisAliquota || 0);
    const vBCPIS = pPIS > 0 ? baseItem : (pisCst === '49' ? vProd : 0);
    const vPIS = pPIS > 0 ? round2(vBCPIS * (pPIS / 100)) : 0;

    const cofinsCst = String(item.cofinsCst || (isSimplesOrMei ? '49' : '01'));
    const pCOFINS = Number(item.cofinsAliquota || 0);
    const vBCCOFINS = pCOFINS > 0 ? baseItem : (cofinsCst === '49' ? vProd : 0);
    const vCOFINS = pCOFINS > 0 ? round2(vBCCOFINS * (pCOFINS / 100)) : 0;

    // IPI (opcional, comum em NF-e 55)
    const pIPI = Number(item.ipiAliquota || 0);
    const vIPI = pIPI > 0 ? round2(baseItem * (pIPI / 100)) : 0;

    // Reforma Tributária (IBS/CBS/IS - NT 2025.002)
    let ibsCst = String(item.ibsCst || empresa.defaultIbsCst || '410').replace(/\D/g, '').padStart(3, '0').slice(0, 3);
    let ibsClassTrib = String(item.ibsClassTrib || empresa.defaultIbsClassTrib || '410031').replace(/\D/g, '').padStart(6, '0').slice(0, 6);
    if (ibsClassTrib.length >= 3 && !ibsClassTrib.startsWith(ibsCst)) {
      if (['000', '010', '200', '410', '500', '999'].includes(ibsClassTrib.slice(0, 3))) {
        ibsCst = ibsClassTrib.slice(0, 3);
      } else {
        ibsClassTrib = ibsCst + ibsClassTrib.slice(3);
      }
    }

    const pIBSUF = Number(item.ibsAliquota || 0);
    const pIBSMun = Number(item.ibsMunAliquota || 0);
    const pCBS = Number(item.cbsAliquota || 0);
    const pIS = Number(item.isAliquota || 0);

    // Imposto Seletivo (IS) - vigente a partir de 2027 (ou em homologação quando simular2027=true)
    const includeIs = is2027 && pIS > 0;
    const vIS = includeIs ? round2(baseItem * (pIS / 100)) : 0;

    // Base de cálculo IBS/CBS: em 2027 usa baseItem + vIS (LC 214/2025); em 2026 mantém compatibilidade com vProd
    const vBCIBSCBS = is2027 ? round2(baseItem + vIS) : vProd;

    const pDifIBSUF = Number(item.ibsUfDifAliquota || 0);
    const pRedIBSUF = Number(item.ibsUfRedAliquota || 0);
    const pIBSUFEfet = pRedIBSUF > 0 ? round2(pIBSUF * (1 - pRedIBSUF / 100)) : pIBSUF;
    const vIBSUFBruto = pIBSUF > 0 ? round2(vBCIBSCBS * (pIBSUFEfet / 100)) : 0;
    const vDifIBSUF = pDifIBSUF > 0 ? round2(vIBSUFBruto * (pDifIBSUF / 100)) : 0;
    const vIBSUF = round2(vIBSUFBruto - vDifIBSUF);

    const pDifIBSMun = Number(item.ibsMunDifAliquota || 0);
    const pRedIBSMun = Number(item.ibsMunRedAliquota || 0);
    const pIBSMunEfet = pRedIBSMun > 0 ? round2(pIBSMun * (1 - pRedIBSMun / 100)) : pIBSMun;
    const vIBSMunBruto = pIBSMun > 0 ? round2(vBCIBSCBS * (pIBSMunEfet / 100)) : 0;
    const vDifIBSMun = pDifIBSMun > 0 ? round2(vIBSMunBruto * (pDifIBSMun / 100)) : 0;
    const vIBSMun = round2(vIBSMunBruto - vDifIBSMun);

    const vIBS = round2(vIBSUF + vIBSMun);

    const pDifCBS = Number(item.cbsDifAliquota || 0);
    const pRedCBS = Number(item.cbsRedAliquota || 0);
    const pCBSEfet = pRedCBS > 0 ? round2(pCBS * (1 - pRedCBS / 100)) : pCBS;
    const vCBSBruto = pCBS > 0 ? round2(vBCIBSCBS * (pCBSEfet / 100)) : 0;
    const vDifCBS = pDifCBS > 0 ? round2(vCBSBruto * (pDifCBS / 100)) : 0;
    const vCBS = round2(vCBSBruto - vDifCBS);

    // Em 2027: CRT 1/4 (Simples/MEI) só destaca IBS/CBS se optar (reformaAtiva=true) ou informar alíquota > 0.
    // CRT 2/3 em 2027 (ou reformaAtiva=true com alíquota/regra): destaca conforme LC 214/2025.
    const hasExplicitReformaRate = pIBSUF > 0 || pIBSMun > 0 || pCBS > 0;
    const includeIbsCbs = is2027
      ? ((!isSimplesOrMei && Boolean(empresa.reformaAtiva || hasExplicitReformaRate)) || Boolean(empresa.reformaAtiva && hasExplicitReformaRate) || hasExplicitReformaRate)
      : (Boolean(empresa.reformaAtiva) && (!isSimplesOrMei || hasExplicitReformaRate));

    if (includeIs) {
      totals.hasIs = true;
      totals.vIS = round2(totals.vIS + vIS);
    }

    if (includeIbsCbs) {
      totals.hasIbsCbs = true;
      totals.vBCIBSCBS = round2(totals.vBCIBSCBS + vBCIBSCBS);
      totals.vDifIBSUF = round2(totals.vDifIBSUF + vDifIBSUF);
      totals.vIBSUF = round2(totals.vIBSUF + vIBSUF);
      totals.vDifIBSMun = round2(totals.vDifIBSMun + vDifIBSMun);
      totals.vIBSMun = round2(totals.vIBSMun + vIBSMun);
      totals.vIBS = round2(totals.vIBS + vIBS);
      totals.vDifCBS = round2(totals.vDifCBS + vDifCBS);
      totals.vCBS = round2(totals.vCBS + vCBS);
    }

    const vItem = round2(baseItem + vIPI + vIS);
    totals.vNFTot = round2(totals.vNFTot + vItem);

    totals.vProd = round2(totals.vProd + vProd);
    totals.vFrete = round2(totals.vFrete + vFrete);
    totals.vSeg = round2(totals.vSeg + vSeg);
    totals.vDesc = round2(totals.vDesc + vDesc);
    totals.vOutro = round2(totals.vOutro + vOutro);
    totals.vBC = round2(totals.vBC + vBC);
    totals.vICMS = round2(totals.vICMS + vICMS);
    totals.vPIS = round2(totals.vPIS + vPIS);
    totals.vCOFINS = round2(totals.vCOFINS + vCOFINS);
    totals.vIPI = round2(totals.vIPI + vIPI);

    return {
      nItem: idx + 1,
      codigo: String(item.codigo || item.productId || idx + 1),
      ean: item.ean || 'SEM GTIN',
      descricao: item.descricao || item.nomeProduto || 'Produto',
      ncm: String(item.ncm || '00000000').replace(/\D/g, '').padStart(8, '0').slice(0, 8),
      cest: item.cest ? String(item.cest).replace(/\D/g, '') : '',
      cfop: String(item.cfop || '5102').replace(/\D/g, '') || '5102',
      unidade: item.unidade || 'UN',
      qCom,
      vUnCom,
      vProd,
      vFrete,
      vSeg,
      vDesc,
      vOutro,
      vItem,
      impostos: {
        isSimplesOrMei,
        origem,
        csosn,
        icmsCst,
        pICMS,
        vBC,
        vICMS,
        pisCst,
        pPIS,
        vBCPIS,
        vPIS,
        cofinsCst,
        pCOFINS,
        vBCCOFINS,
        vCOFINS,
        pIPI,
        vIPI,
        includeIs,
        isCst: String(item.isCst || '000').replace(/\D/g, '').padStart(3, '0').slice(0, 3),
        isClassTrib: String(item.isClassTrib || '000001').replace(/\D/g, '').padStart(6, '0').slice(0, 6),
        vBCIS: baseItem,
        pIS,
        vIS,
        includeIbsCbs,
        vBCIBSCBS,
        ibsCst,
        ibsClassTrib,
        pIBSUF,
        pIBSUFEfet,
        pDifIBSUF,
        vDifIBSUF,
        pRedIBSUF,
        vIBSUF,
        pIBSMun,
        pIBSMunEfet,
        pDifIBSMun,
        vDifIBSMun,
        pRedIBSMun,
        vIBSMun,
        vIBS,
        pCBS,
        pCBSEfet,
        pDifCBS,
        vDifCBS,
        pRedCBS,
        vCBS
      }
    };
  });

  totals.vNF = round2(totals.vProd + totals.vFrete + totals.vSeg + totals.vOutro + totals.vIPI - totals.vDesc);
  if (!totals.hasIs && !totals.hasIbsCbs) {
    totals.vNFTot = totals.vNF;
  }

  return { items: calculatedItems, totals };
}
