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

export function calculateDocumentTaxes(payload, empresa) {
  const itens = payload.itens || [];
  if (itens.length === 0) {
    throw new Error('O documento fiscal precisa ter pelo menos 1 item.');
  }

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
    vIBSUF: 0,
    vIBSMun: 0,
    vIBS: 0,
    vCBS: 0,
    vIS: 0,
    hasIbsCbs: false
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
    const pIBSMun = 0;
    const pCBS = Number(item.cbsAliquota || 0);
    const pIS = Number(item.isAliquota || 0);

    const vIBSUF = pIBSUF > 0 ? round2(vProd * (pIBSUF / 100)) : 0;
    const vIBSMun = 0;
    const vIBS = round2(vIBSUF + vIBSMun);
    const vCBS = pCBS > 0 ? round2(vProd * (pCBS / 100)) : 0;
    const vIS = pIS > 0 ? round2(vProd * (pIS / 100)) : 0;

    const includeIbsCbs = Boolean(empresa.reformaAtiva) && (!isSimplesOrMei || pIBSUF > 0 || pCBS > 0);
    if (includeIbsCbs) {
      totals.hasIbsCbs = true;
      totals.vBCIBSCBS = round2(totals.vBCIBSCBS + vProd);
      totals.vIBSUF = round2(totals.vIBSUF + vIBSUF);
      totals.vIBSMun = round2(totals.vIBSMun + vIBSMun);
      totals.vIBS = round2(totals.vIBS + vIBS);
      totals.vCBS = round2(totals.vCBS + vCBS);
      totals.vIS = round2(totals.vIS + vIS);
    }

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
        includeIbsCbs,
        ibsCst,
        ibsClassTrib,
        pIBSUF,
        vIBSUF,
        pIBSMun,
        vIBSMun,
        vIBS,
        pCBS,
        vCBS
      }
    };
  });

  totals.vNF = round2(totals.vProd + totals.vFrete + totals.vSeg + totals.vOutro + totals.vIPI - totals.vDesc);

  return { items: calculatedItems, totals };
}
