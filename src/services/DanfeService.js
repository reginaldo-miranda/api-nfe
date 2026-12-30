import puppeteer from 'puppeteer';
import QRCode from 'qrcode';

const TPAG_LABELS = {
  '01': 'Dinheiro',
  '02': 'Cheque',
  '03': 'Cartão de Crédito',
  '04': 'Cartão de Débito',
  '05': 'Crédito Loja',
  '10': 'Vale Alimentação',
  '11': 'Vale Refeição',
  '12': 'Vale Presente',
  '13': 'Vale Combustível',
  '15': 'Boleto Bancário',
  '16': 'Depósito Bancário',
  '17': 'PIX',
  '18': 'Transferência / Carteira Digital',
  '19': 'Fidelidade / Cashback',
  '90': 'Sem Pagamento',
  '99': 'Outros'
};

const FRETE_LABELS = {
  '0': '0 - EMITENTE',
  '1': '1 - DESTINATARIO',
  '2': '2 - TERCEIROS',
  '3': '3 - PROPRIO REMET.',
  '4': '4 - PROPRIO DEST.',
  '9': '9 - SEM FRETE'
};

const CODE128_PATTERNS = [
  '212222','222122','222221','121223','121322','131222','122213','122312','132212','221213',
  '221312','231212','112232','122132','122231','113222','123122','123221','223211','221132',
  '221231','213212','223112','312131','311222','321122','321221','312212','322112','322211',
  '212123','212321','232121','111323','131123','131321','112313','132113','132311','211313',
  '231113','231311','112133','112331','132131','113123','113321','133121','313121','211331',
  '231131','213113','213311','213131','311123','311321','331121','312113','312311','332111',
  '314111','221411','431111','111224','111422','121124','121421','141122','141221','112214',
  '112412','122114','122411','142112','142211','241211','221114','413111','241112','134111',
  '111242','121142','121241','114212','124112','124211','411212','421112','421211','212141',
  '214121','412121','111143','111341','131141','114113','114311','411113','411311','113141',
  '114131','311141','411131','211412','211214','211232','2331112'
];

function buildCode128Svg(value) {
  const raw = String(value || '').replace(/\s+/g, '');
  if (!raw) return '';

  const codes = [];
  const isAllEvenDigits = /^\d+$/.test(raw) && raw.length % 2 === 0;
  if (isAllEvenDigits) {
    codes.push(105); // Start C
    for (let i = 0; i < raw.length; i += 2) {
      codes.push(Number(raw.slice(i, i + 2)));
    }
  } else {
    codes.push(104); // Start B
    for (let i = 0; i < raw.length; i++) {
      const c = raw.charCodeAt(i) - 32;
      codes.push(c >= 0 && c <= 95 ? c : 0);
    }
  }

  let checksum = codes[0];
  for (let i = 1; i < codes.length; i++) {
    checksum += codes[i] * i;
  }
  codes.push(checksum % 103);
  codes.push(106); // Stop

  const bars = [];
  let x = 0;
  for (const code of codes) {
    const pattern = CODE128_PATTERNS[code];
    for (let i = 0; i < pattern.length; i++) {
      const w = Number(pattern[i]);
      if (i % 2 === 0) {
        bars.push(`<rect x="${x}" y="0" width="${w}" height="38" fill="#000"/>`);
      }
      x += w;
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${x} 38" preserveAspectRatio="none" style="width:100%;height:34px;display:block;">${bars.join('')}</svg>`;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatMoney(value, decimals = 2) {
  return Number(value || 0).toLocaleString('pt-BR', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  });
}

function formatKey(key) {
  return String(key || '').replace(/(\d{4})(?=\d)/g, '$1 ');
}

function formatNfeNumber(num) {
  const padded = String(num || 0).replace(/\D/g, '').padStart(9, '0');
  return padded.replace(/(\d{3})(\d{3})(\d{3})/, '$1.$2.$3');
}

function formatSerie(serie) {
  return String(serie ?? 0).replace(/\D/g, '').padStart(3, '0');
}

function formatDoc(doc) {
  const digits = String(doc || '').replace(/\D/g, '');
  if (digits.length === 14) {
    return digits.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
  }
  if (digits.length === 11) {
    return digits.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
  }
  return doc || '';
}

function formatCep(cep) {
  const digits = String(cep || '').replace(/\D/g, '');
  if (digits.length === 8) {
    return digits.replace(/^(\d{5})(\d{3})$/, '$1-$2');
  }
  return cep || '';
}

function formatDateBr(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return String(isoStr).slice(0, 10);
  return d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
}

function formatTimeBr(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo' });
}

function formatDateTimeNowBr() {
  const d = new Date();
  return `${d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })} ${d.toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo' })}`;
}

function extractTag(xml, tag) {
  const m = String(xml || '').match(new RegExp(`<${tag}(?=[\\s>])[^>]*>([\\s\\S]*?)<\\/${tag}>`));
  return m ? m[1].trim() : '';
}

function extractSection(xml, tag) {
  const m = String(xml || '').match(new RegExp(`<${tag}(?=[\\s>])[^>]*>([\\s\\S]*?)<\\/${tag}>`));
  return m ? m[0] : '';
}

function extractItems(xml) {
  const items = [];
  const regex = /<det[^>]*>([\s\S]*?)<\/det>/g;
  let match;
  while ((match = regex.exec(String(xml || ''))) !== null) {
    const block = match[1];
    const prod = extractSection(block, 'prod') || block;
    const imposto = extractSection(block, 'imposto') || block;
    const icms = extractSection(imposto, 'ICMS') || imposto;
    const ipi = extractSection(imposto, 'IPI') || '';
    const ibscbs = extractSection(imposto, 'IBSCBS');
    const gIbsCbs = ibscbs ? extractSection(ibscbs, 'gIBSCBS') : '';

    const vProd = Number(extractTag(prod, 'vProd') || 0);
    const vDesc = Number(extractTag(prod, 'vDesc') || 0);

    items.push({
      codigo: extractTag(prod, 'cProd'),
      descricao: extractTag(prod, 'xProd'),
      ncm: extractTag(prod, 'NCM'),
      cst: extractTag(icms, 'CSOSN') || extractTag(icms, 'CST'),
      cfop: extractTag(prod, 'CFOP'),
      unidade: extractTag(prod, 'uCom'),
      qtd: Number(extractTag(prod, 'qCom') || 0),
      vUnit: Number(extractTag(prod, 'vUnCom') || 0),
      vDesc,
      vTotal: vProd,
      vLiquido: Number((vProd - vDesc).toFixed(2)),
      vBC: Number(extractTag(icms, 'vBC') || 0),
      vICMS: Number(extractTag(icms, 'vICMS') || 0),
      pICMS: Number(extractTag(icms, 'pICMS') || 0),
      vIPI: Number(extractTag(ipi, 'vIPI') || 0),
      pIPI: Number(extractTag(ipi, 'pIPI') || 0),
      ibsCbs: ibscbs
        ? {
            cst: extractTag(ibscbs, 'CST'),
            cClassTrib: extractTag(ibscbs, 'cClassTrib'),
            vBC: Number(extractTag(gIbsCbs, 'vBC') || 0),
            vIBS: Number(extractTag(gIbsCbs, 'vIBS') || 0),
            vCBS: Number(extractTag(extractSection(gIbsCbs, 'gCBS'), 'vCBS') || 0)
          }
        : null
    });
  }
  return items;
}

function extractPayments(xml) {
  const pagSection = extractSection(xml, 'pag');
  if (!pagSection) return { pagamentos: [], troco: 0 };

  const pagamentos = [];
  const regex = /<detPag[^>]*>([\s\S]*?)<\/detPag>/g;
  let match;
  while ((match = regex.exec(pagSection)) !== null) {
    const block = match[1];
    const tPag = extractTag(block, 'tPag').padStart(2, '0');
    const vPag = Number(extractTag(block, 'vPag') || 0);
    pagamentos.push({
      codigo: tPag,
      label: TPAG_LABELS[tPag] || `Forma ${tPag}`,
      valor: vPag
    });
  }

  return {
    pagamentos,
    troco: Number(extractTag(pagSection, 'vTroco') || 0)
  };
}

function extractTotals(xml, doc) {
  const icmsTot = extractSection(xml, 'ICMSTot');
  const ibsTot = extractSection(xml, 'IBSCBSTot');
  const isTot = extractSection(xml, 'ISTot');
  const issqnTot = extractSection(xml, 'ISSQNtot');

  return {
    vBC: Number(extractTag(icmsTot, 'vBC') || 0),
    vICMS: Number(extractTag(icmsTot, 'vICMS') || 0),
    vBCST: Number(extractTag(icmsTot, 'vBCST') || 0),
    vST: Number(extractTag(icmsTot, 'vST') || 0),
    vProd: Number(extractTag(icmsTot, 'vProd') || 0),
    vFrete: Number(extractTag(icmsTot, 'vFrete') || 0),
    vSeg: Number(extractTag(icmsTot, 'vSeg') || 0),
    vDesc: Number(extractTag(icmsTot, 'vDesc') || 0),
    vOutro: Number(extractTag(icmsTot, 'vOutro') || 0),
    vIPI: Number(extractTag(icmsTot, 'vIPI') || 0),
    vNF: Number(extractTag(icmsTot, 'vNF') || doc.valorTotal || 0),
    vServ: issqnTot ? Number(extractTag(issqnTot, 'vServ') || 0) : 0,
    vBCISS: issqnTot ? Number(extractTag(issqnTot, 'vBC') || 0) : 0,
    vISS: issqnTot ? Number(extractTag(issqnTot, 'vISS') || 0) : 0,
    vIS: isTot ? Number(extractTag(isTot, 'vIS') || 0) : 0,
    hasIbsCbs: Boolean(ibsTot),
    vBCIBSCBS: ibsTot ? Number(extractTag(ibsTot, 'vBCIBSCBS') || 0) : 0,
    vIBSUF: ibsTot ? Number(extractTag(extractSection(ibsTot, 'gIBSUF'), 'vIBSUF') || 0) : 0,
    vIBSMun: ibsTot ? Number(extractTag(extractSection(ibsTot, 'gIBSMun'), 'vIBSMun') || 0) : 0,
    vIBS: ibsTot ? Number(extractTag(extractSection(ibsTot, 'gIBS'), 'vIBS') || 0) : 0,
    vCBS: ibsTot ? Number(extractTag(extractSection(ibsTot, 'gCBS'), 'vCBS') || 0) : 0,
    vNFTot: Number(extractTag(xml, 'vNFTot') || 0)
  };
}

function extractTransport(xml) {
  const transp = extractSection(xml, 'transp');
  const transporta = extractSection(transp, 'transporta');
  const veic = extractSection(transp, 'veicTransp');
  const vol = extractSection(transp, 'vol');
  const modFrete = extractTag(transp, 'modFrete') || '9';

  return {
    modFreteLabel: FRETE_LABELS[modFrete] || modFrete,
    nome: extractTag(transporta, 'xNome'),
    doc: extractTag(transporta, 'CNPJ') || extractTag(transporta, 'CPF'),
    endereco: extractTag(transporta, 'xEnder'),
    municipio: extractTag(transporta, 'xMun'),
    uf: extractTag(transporta, 'UF'),
    ie: extractTag(transporta, 'IE'),
    placa: extractTag(veic, 'placa'),
    veicUf: extractTag(veic, 'UF'),
    rntc: extractTag(veic, 'RNTC'),
    qVol: extractTag(vol, 'qVol'),
    esp: extractTag(vol, 'esp'),
    marca: extractTag(vol, 'marca'),
    nVol: extractTag(vol, 'nVol'),
    pesoB: extractTag(vol, 'pesoB'),
    pesoL: extractTag(vol, 'pesoL')
  };
}

function buildReformaSummaryLines(totals) {
  if (!totals.hasIbsCbs && totals.vIS <= 0) return [];
  const lines = [];
  if (totals.hasIbsCbs) {
    lines.push(`Base CBS: R$ ${formatMoney(totals.vBCIBSCBS)} | Valor CBS: R$ ${formatMoney(totals.vCBS)}`);
    lines.push(`Base IBS: R$ ${formatMoney(totals.vBCIBSCBS)} | Valor IBS: R$ ${formatMoney(totals.vIBS)}`);
  }
  if (totals.vIS > 0) {
    lines.push(`Imposto Seletivo (IS): R$ ${formatMoney(totals.vIS)}`);
  }
  return lines;
}

export function buildNfceHtml(doc, xml) {
  const emit = extractSection(xml, 'emit');
  const enderEmit = extractSection(emit, 'enderEmit');
  const dest = extractSection(xml, 'dest');
  const ide = extractSection(xml, 'ide');

  const emitNome = extractTag(emit, 'xNome') || doc.empresa?.razaoSocial || 'EMITENTE';
  const cnpj = extractTag(emit, 'CNPJ') || doc.empresa?.cnpj || '';
  const ie = extractTag(emit, 'IE') || doc.empresa?.inscricaoEstadual || '';
  const fone = extractTag(enderEmit, 'fone') || doc.empresa?.telefone || '';
  const logradouro = extractTag(enderEmit, 'xLgr') || doc.empresa?.logradouro || '';
  const numeroEnd = extractTag(enderEmit, 'nro') || doc.empresa?.numero || '';
  const bairro = extractTag(enderEmit, 'xBairro') || doc.empresa?.bairro || '';
  const municipio = extractTag(enderEmit, 'xMun') || doc.empresa?.cidade || '';
  const uf = extractTag(enderEmit, 'UF') || doc.empresa?.uf || '';
  const endLinha1 = [logradouro, numeroEnd, bairro].filter(Boolean).join(', ');
  const endLinha2 = [municipio, uf].filter(Boolean).join(', ');

  const qrUrl = extractTag(xml, 'qrCode');
  const items = extractItems(xml);
  const totals = extractTotals(xml, doc);
  const { pagamentos, troco } = extractPayments(xml);
  const infCpl = extractTag(extractSection(xml, 'infAdic'), 'infCpl');
  const reformaLines = buildReformaSummaryLines(totals);

  const destDoc = extractTag(dest, 'CPF') || extractTag(dest, 'CNPJ');
  const destNome = extractTag(dest, 'xNome');
  const dhEmi = extractTag(ide, 'dhEmi') || doc.dhEmissao;
  const tpAmb = extractTag(ide, 'tpAmb') || (doc.ambiente === 'producao' ? '1' : '2');
  const isHomologacao = tpAmb === '2' || doc.ambiente === 'homologacao';
  const isContingencia = doc.status === 'CONTINGENCIA' || extractTag(ide, 'tpEmis') === '9';

  const rows = items.map((it) => {
    const ibsInfo = it.ibsCbs
      ? `<div class="sub-tax">CBS: R$ ${formatMoney(it.ibsCbs.vCBS)} | IBS: R$ ${formatMoney(it.ibsCbs.vIBS)}</div>`
      : '';
    const descLine = it.vDesc > 0 ? ` | Desc: -${formatMoney(it.vDesc)}` : '';
    return `
      <tr>
        <td>
          <div>${escapeHtml(it.codigo)} ${escapeHtml(it.descricao)}</div>
          <div class="sub-row">
            <span>${formatMoney(it.qtd, 4)} ${escapeHtml(it.unidade)} ${formatMoney(it.vUnit, 4)}${descLine}</span>
            <span class="num">${formatMoney(it.vTotal)}</span>
          </div>
          ${ibsInfo}
        </td>
      </tr>
    `;
  }).join('');

  const pagamentoRows = pagamentos.map((p) => `
    <div class="line-row">
      <span>${escapeHtml(p.label)}</span>
      <span>${formatMoney(p.valor)}</span>
    </div>
  `).join('');

  const trocoRow = troco > 0
    ? `<div class="line-row"><span>Troco</span><span>${formatMoney(troco)}</span></div>`
    : '';

  const reformaHtml = reformaLines.length > 0
    ? `<div class="reforma-box"><strong>Tributos 2027 (IBS/CBS):</strong><br/>${reformaLines.map(escapeHtml).join('<br/>')}</div>`
    : '';

  const infCplHtml = infCpl
    ? `<p class="small-left">${escapeHtml(infCpl)}</p>`
    : '';

  const consumidorHtml = destDoc
    ? `<p class="center">CONSUMIDOR: ${escapeHtml(formatDoc(destDoc))}${destNome ? ` - ${escapeHtml(destNome)}` : ''}</p>`
    : '<p class="center">CONSUMIDOR NÃO IDENTIFICADO</p>';

  const logoHtml = doc.empresa?.logo
    ? `<img src="${escapeHtml(doc.empresa.logo)}" alt="Logo" style="max-width:52px;max-height:52px;object-fit:contain;margin-right:6px;" />`
    : '';

  return {
    qrUrl,
    html: `<!DOCTYPE html>
<html><head><meta charset="utf-8"/>
<style>
  body { font-family: Arial, Helvetica, sans-serif; font-size: 10.5px; width: 280px; margin: 0 auto; color: #111; }
  p { margin: 2px 0; text-align: center; }
  .emit-wrap { display: flex; align-items: flex-start; text-align: center; margin-bottom: 4px; }
  .emit-info { flex: 1; font-size: 10px; line-height: 1.25; }
  .homolog-banner { background: #ccc; font-weight: bold; text-align: center; padding: 3px 4px; margin: 4px 0; font-size: 10px; }
  .conting-banner { background: #eee; border: 1px solid #333; font-weight: bold; text-align: center; padding: 2px 4px; margin: 4px 0; font-size: 9.5px; }
  .items-hdr { font-size: 9.5px; font-weight: bold; margin-top: 4px; border-bottom: 1px dashed #666; padding-bottom: 2px; }
  .items-hdr-sub { display: flex; justify-content: space-between; padding-left: 16px; }
  .center { text-align: center; }
  .small-left { text-align: left; font-size: 9px; margin: 4px 0; }
  .muted { font-size: 9px; color: #333; }
  .divider { border-top: 1px dashed #666; margin: 5px 0; }
  table { width: 100%; border-collapse: collapse; margin: 2px 0 4px; }
  td { padding: 2px 0; vertical-align: top; font-size: 10px; }
  .sub-row { display: flex; justify-content: space-between; padding-left: 16px; }
  .num { font-weight: normal; white-space: nowrap; }
  .sub-tax { font-size: 8.5px; color: #222; padding-left: 16px; }
  .line-row { display: flex; justify-content: space-between; font-size: 10.5px; margin: 1.5px 0; }
  .total { font-size: 11.5px; font-weight: bold; display: flex; justify-content: space-between; margin: 3px 0 5px; }
  .reforma-box { font-size: 9px; border: 1px dashed #666; padding: 4px; margin: 5px 0; text-align: left; }
  .key { font-size: 8.5px; word-break: break-all; text-align: center; margin-top: 4px; }
  .qr { text-align: center; margin: 6px 0; }
</style></head>
<body>
  <div class="emit-wrap">
    ${logoHtml}
    <div class="emit-info">
      <div>CNPJ: ${escapeHtml(formatDoc(cnpj))} ${escapeHtml(emitNome)}</div>
      ${ie ? `<div>IE: ${escapeHtml(ie)}</div>` : ''}
      ${endLinha1 ? `<div>${escapeHtml(endLinha1)}</div>` : ''}
      ${endLinha2 ? `<div>${escapeHtml(endLinha2)}</div>` : ''}
      ${fone ? `<div>Fone: ${escapeHtml(fone)}</div>` : ''}
    </div>
  </div>
  <p>Documento Auxiliar da Nota Fiscal de Consumidor Eletrônica</p>
  ${isHomologacao ? '<div class="homolog-banner">EMITIDA EM AMBIENTE DE HOMOLOGAÇÃO -<br/>SEM VALOR FISCAL</div>' : ''}
  ${isContingencia ? '<div class="conting-banner">EMITIDA EM CONTINGÊNCIA</div>' : ''}
  <div class="items-hdr">
    <div>CÓDIGO &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; DESCRIÇÃO</div>
    <div class="items-hdr-sub"><span>QTD &nbsp; UN &nbsp; VL.UNIT</span><span>VL.TOTAL</span></div>
  </div>
  <table>${rows}</table>
  <div class="line-row"><span>Qtde. Total de Itens</span><span>${items.length}</span></div>
  <div class="line-row"><span>Valor Total R$</span><span>${formatMoney(totals.vProd)}</span></div>
  <div class="line-row"><span>Descontos R$</span><span>- ${formatMoney(totals.vDesc)}</span></div>
  <div class="line-row"><span>Frete R$</span><span>${formatMoney(totals.vFrete)}</span></div>
  <div class="line-row"><span>Seguro R$</span><span>${formatMoney(totals.vSeg)}</span></div>
  <div class="line-row"><span>Outros Valores R$</span><span>${formatMoney(totals.vOutro)}</span></div>
  <div class="total"><span>Valor a Pagar R$</span><span>${formatMoney(totals.vNF)}</span></div>
  ${pagamentos.length > 0 ? `<div class="line-row" style="margin-top:4px;"><span>FORMA DE PAGAMENTO</span><span>VALOR PAGO R$</span></div>${pagamentoRows}${trocoRow}` : ''}
  ${reformaHtml}
  ${infCplHtml}
  <div class="qr">{{QRCODE_IMG}}</div>
  ${consumidorHtml}
  <p class="muted">Nr.: ${escapeHtml(String(doc.numero || '').padStart(8, '0'))} | Série ${escapeHtml(formatSerie(doc.serie))} | ${escapeHtml(formatDateBr(dhEmi))}</p>
  <p class="muted">${isContingencia ? 'Pendente de autorização SEFAZ' : `Protocolo: ${escapeHtml(doc.protocolo || '-')}`}</p>
  <div class="key">${escapeHtml(formatKey(doc.chaveAcesso))}</div>
</body></html>`
  };
}

export function buildNfeA4Html(doc, xml) {
  const emit = extractSection(xml, 'emit');
  const enderEmit = extractSection(emit, 'enderEmit');
  const dest = extractSection(xml, 'dest');
  const enderDest = extractSection(dest, 'enderDest');
  const ide = extractSection(xml, 'ide');

  const emitNome = extractTag(emit, 'xNome') || doc.empresa?.razaoSocial || 'EMITENTE';
  const emitCnpj = extractTag(emit, 'CNPJ') || doc.empresa?.cnpj || '';
  const emitIe = extractTag(emit, 'IE') || doc.empresa?.inscricaoEstadual || '';
  const emitIest = extractTag(emit, 'IEST') || '';
  const emitIm = extractTag(emit, 'IM') || doc.empresa?.inscricaoMunicipal || '';
  const emitCrt = extractTag(emit, 'CRT') || doc.empresa?.crt || '1';
  const emitFone = extractTag(enderEmit, 'fone') || doc.empresa?.telefone || '';
  const emitEmail = doc.empresa?.email || '';
  const emitEndLinha1 = [
    extractTag(enderEmit, 'xLgr') || doc.empresa?.logradouro,
    extractTag(enderEmit, 'nro') || doc.empresa?.numero,
    extractTag(enderEmit, 'xBairro') || doc.empresa?.bairro
  ].filter(Boolean).join(', ');
  const emitEndLinha2 = [
    [extractTag(enderEmit, 'xMun') || doc.empresa?.cidade, extractTag(enderEmit, 'UF') || doc.empresa?.uf].filter(Boolean).join(' - '),
    formatCep(extractTag(enderEmit, 'CEP') || doc.empresa?.cep) ? `CEP: ${formatCep(extractTag(enderEmit, 'CEP') || doc.empresa?.cep)}` : ''
  ].filter(Boolean).join(' - ');

  const natOp = extractTag(ide, 'natOp') || 'VENDA DE MERCADORIA';
  const tpNF = extractTag(ide, 'tpNF') || '1';
  const tpAmb = extractTag(ide, 'tpAmb') || (doc.ambiente === 'producao' ? '1' : '2');
  const isHomologacao = tpAmb === '2' || doc.ambiente === 'homologacao';
  const dhEmi = extractTag(ide, 'dhEmi') || doc.dhEmissao;
  const dhSaiEnt = extractTag(ide, 'dhSaiEnt') || dhEmi;

  const destNome = extractTag(dest, 'xNome') || '-';
  const destDoc = extractTag(dest, 'CNPJ') || extractTag(dest, 'CPF') || '';
  const destIe = extractTag(dest, 'IE') || '';
  const destFone = extractTag(enderDest, 'fone') || '';
  const destLgr = [extractTag(enderDest, 'xLgr'), extractTag(enderDest, 'nro')].filter(Boolean).join(', ');
  const destBairro = extractTag(enderDest, 'xBairro');
  const destMun = extractTag(enderDest, 'xMun');
  const destUf = extractTag(enderDest, 'UF');
  const destCep = formatCep(extractTag(enderDest, 'CEP'));

  const items = extractItems(xml);
  const totals = extractTotals(xml, doc);
  const transp = extractTransport(xml);
  const infCpl = extractTag(extractSection(xml, 'infAdic'), 'infCpl');
  const reformaLines = buildReformaSummaryLines(totals);
  const barcodeSvg = buildCode128Svg(doc.chaveAcesso);
  const numFmt = formatNfeNumber(doc.numero);
  const serieFmt = formatSerie(doc.serie);

  const rows = items.map((it) => {
    const ibsDesc = it.ibsCbs
      ? `<div class="item-tax">Base CBS: R$ ${formatMoney(it.ibsCbs.vBC)} Valor: ${formatMoney(it.ibsCbs.vCBS)} | Base IBS: R$ ${formatMoney(it.ibsCbs.vBC)} Valor: ${formatMoney(it.ibsCbs.vIBS)}</div>`
      : '';
    return `
      <tr>
        <td>${escapeHtml(it.codigo)}</td>
        <td>${escapeHtml(it.descricao)}${ibsDesc}</td>
        <td class="ctr">${escapeHtml(it.ncm)}</td>
        <td class="ctr">${escapeHtml(it.cst)}</td>
        <td class="ctr">${escapeHtml(it.cfop)}</td>
        <td class="ctr">${escapeHtml(it.unidade)}</td>
        <td class="num">${formatMoney(it.qtd, 4)}</td>
        <td class="num">${formatMoney(it.vUnit, 4)}</td>
        <td class="num">${formatMoney(it.vDesc)}</td>
        <td class="num">${formatMoney(it.vLiquido)}</td>
        <td class="num">${formatMoney(it.vBC)}</td>
        <td class="num">${formatMoney(it.vICMS)}</td>
        <td class="num">${formatMoney(it.vIPI)}</td>
        <td class="num">${formatMoney(it.pICMS)}</td>
        <td class="num">${formatMoney(it.pIPI)}</td>
      </tr>
    `;
  }).join('');

  const compTextParts = [];
  if (emitCrt === '1' || emitCrt === '4') {
    const simplesMsg = 'DOCUMENTO EMITIDO POR ME OU EPP OPTANTE PELO SIMPLES NACIONAL NÃO GERA DIREITO A CRÉDITO FISCAL DE ICMS E IPI';
    if (!infCpl.toUpperCase().includes('OPTANTE PELO SIMPLES NACIONAL')) {
      compTextParts.push(simplesMsg);
    }
  }
  if (infCpl) compTextParts.push(infCpl);
  if (reformaLines.length > 0) compTextParts.push(...reformaLines);
  const compHtml = compTextParts.length > 0
    ? compTextParts.map(escapeHtml).join('<br/>')
    : '';

  const logoHtml = doc.empresa?.logo
    ? `<img src="${escapeHtml(doc.empresa.logo)}" alt="Logo" style="max-width:64px;max-height:48px;object-fit:contain;margin-right:8px;" />`
    : '';

  const dhProtocolo = formatDateBr(dhEmi) ? `${formatDateBr(dhEmi)} ${formatTimeBr(dhEmi)}`.trim() : '';
  const protocoloTexto = doc.protocolo
    ? `${doc.protocolo}${dhProtocolo ? ` ${dhProtocolo}` : ''}`
    : '-';

  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"/>
<style>
  @page { size: A4 portrait; margin: 7mm; background: #ffffff; }
  * { box-sizing: border-box; }
  html, body { background: #ffffff !important; color: #111; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: 8.5px; margin: 0; position: relative; }
  .watermark {
    position: fixed; top: 44%; left: 50%; transform: translate(-50%, -50%) rotate(-32deg);
    font-size: 54px; font-weight: bold; color: rgba(0, 0, 0, 0.08);
    letter-spacing: 4px; white-space: nowrap; pointer-events: none; z-index: 999;
  }
  .canhoto { width: 100%; border-collapse: collapse; margin-bottom: 6px; }
  .canhoto td { border: 1px solid #000; padding: 3px 5px; font-size: 7.5px; vertical-align: top; }
  .section-hdr { font-size: 7.5px; font-weight: bold; text-transform: uppercase; margin: 4px 0 2px; }
  .grid-table { width: 100%; border-collapse: collapse; }
  .grid-table td { border: 1px solid #000; padding: 2px 4px; vertical-align: top; }
  .lbl { font-size: 6.5px; text-transform: uppercase; color: #222; line-height: 1.1; display: block; }
  .val { font-size: 8.5px; font-weight: bold; margin-top: 1px; display: block; min-height: 10px; }
  .val-num { font-size: 8.5px; font-weight: bold; margin-top: 1px; display: block; text-align: right; min-height: 10px; }
  .items-table { width: 100%; border-collapse: collapse; }
  .items-table th, .items-table td { border: 1px solid #000; padding: 2px 3px; font-size: 7.5px; vertical-align: top; }
  .items-table th { background: #f3f3f3; text-align: center; font-size: 6.5px; text-transform: uppercase; }
  .items-table td.num { text-align: right; white-space: nowrap; }
  .items-table td.ctr { text-align: center; white-space: nowrap; }
  .item-tax { font-size: 7px; color: #222; margin-top: 1px; }
  .footer-print { display: flex; justify-content: space-between; font-size: 7px; margin-top: 4px; color: #333; }
</style></head>
<body>
  ${isHomologacao ? '<div class="watermark">SEM VALOR FISCAL</div>' : ''}

  <table class="canhoto">
    <tr>
      <td colspan="2">
        Recebemos de <strong>${escapeHtml(emitNome)}</strong> os produtos e/ou serviços constantes da NFe indicada ao lado.<br/>
        Emissão: ${escapeHtml(formatDateBr(dhEmi) || '-')} &nbsp; Dest/Reme: ${escapeHtml(destNome)} &nbsp; Valor Total: ${formatMoney(totals.vNF)}
      </td>
      <td rowspan="2" style="width:120px; text-align:center; vertical-align:middle; font-size:9px;">
        <strong>NF-e</strong><br/>
        <strong>Nº ${escapeHtml(numFmt)}</strong><br/>
        <strong>Série ${escapeHtml(serieFmt)}</strong>
      </td>
    </tr>
    <tr>
      <td style="width:140px; height:24px;"><span class="lbl">DATA DO RECEBIMENTO</span></td>
      <td><span class="lbl">IDENTIFICAÇÃO E ASSINATURA DO RECEBEDOR</span></td>
    </tr>
  </table>

  <table class="grid-table">
    <tr>
      <td style="width:42%; padding:5px;">
        <div style="display:flex; align-items:center;">
          ${logoHtml}
          <div>
            <div style="font-size:10.5px; font-weight:bold; margin-bottom:2px;">${escapeHtml(emitNome)}</div>
            <div style="font-size:8px; line-height:1.3;">
              ${escapeHtml(emitEndLinha1)}<br/>
              ${escapeHtml(emitEndLinha2)}<br/>
              ${emitFone ? `Fone: ${escapeHtml(emitFone)}<br/>` : ''}
              ${emitEmail ? `${escapeHtml(emitEmail)}` : ''}
            </div>
          </div>
        </div>
      </td>
      <td style="width:16%; text-align:center; padding:4px;">
        <div style="font-size:11px; font-weight:bold;">DANFE</div>
        <div style="font-size:7px;">Documento Auxiliar da<br/>Nota Fiscal Eletrônica</div>
        <div style="display:flex; justify-content:center; align-items:center; gap:6px; margin:4px 0;">
          <div style="text-align:left; font-size:7px;">0 - ENTRADA<br/>1 - SAÍDA</div>
          <div style="border:1px solid #000; padding:2px 6px; font-size:11px; font-weight:bold;">${escapeHtml(tpNF)}</div>
        </div>
        <div style="font-size:8.5px; font-weight:bold;">Nº ${escapeHtml(numFmt)}</div>
        <div style="font-size:8px; font-weight:bold;">SÉRIE ${escapeHtml(serieFmt)}</div>
        <div style="font-size:8px; font-weight:bold;">FOLHA 1/1</div>
      </td>
      <td style="width:42%; padding:4px;">
        <div style="margin-bottom:3px;">${barcodeSvg}</div>
        <span class="lbl">CHAVE DE ACESSO</span>
        <div style="font-size:8px; font-weight:bold; text-align:center; margin:2px 0;">${escapeHtml(formatKey(doc.chaveAcesso))}</div>
        <div style="font-size:7px; text-align:center; line-height:1.2;">
          Consulta de autenticidade no portal nacional da NF-e<br/>
          www.nfe.fazenda.gov.br/portal ou no site da Sefaz autorizadora
        </div>
      </td>
    </tr>
  </table>

  <table class="grid-table" style="margin-top:-1px;">
    <tr>
      <td style="width:58%;"><span class="lbl">NATUREZA DA OPERAÇÃO</span><span class="val">${escapeHtml(natOp)}</span></td>
      <td style="width:42%;"><span class="lbl">PROTOCOLO DE AUTORIZAÇÃO DE USO</span><span class="val" style="text-align:center;">${escapeHtml(protocoloTexto)}</span></td>
    </tr>
  </table>
  <table class="grid-table" style="margin-top:-1px;">
    <tr>
      <td style="width:34%;"><span class="lbl">INSCRIÇÃO ESTADUAL</span><span class="val">${escapeHtml(emitIe || '-')}</span></td>
      <td style="width:34%;"><span class="lbl">INSCRIÇÃO ESTADUAL DO SUBSTITUTO TRIBUTÁRIO</span><span class="val">${escapeHtml(emitIest)}</span></td>
      <td style="width:32%;"><span class="lbl">CNPJ</span><span class="val">${escapeHtml(formatDoc(emitCnpj))}</span></td>
    </tr>
  </table>

  <div class="section-hdr">DESTINATÁRIO / REMETENTE</div>
  <table class="grid-table">
    <tr>
      <td style="width:58%;"><span class="lbl">NOME / RAZÃO SOCIAL</span><span class="val">${escapeHtml(destNome)}</span></td>
      <td style="width:24%;"><span class="lbl">CNPJ / CPF</span><span class="val">${escapeHtml(formatDoc(destDoc) || '-')}</span></td>
      <td style="width:18%;"><span class="lbl">DATA DA EMISSÃO</span><span class="val" style="text-align:center;">${escapeHtml(formatDateBr(dhEmi) || '-')}</span></td>
    </tr>
  </table>
  <table class="grid-table" style="margin-top:-1px;">
    <tr>
      <td style="width:46%;"><span class="lbl">ENDEREÇO</span><span class="val">${escapeHtml(destLgr || '-')}</span></td>
      <td style="width:22%;"><span class="lbl">BAIRRO / DISTRITO</span><span class="val">${escapeHtml(destBairro || '-')}</span></td>
      <td style="width:14%;"><span class="lbl">CEP</span><span class="val" style="text-align:center;">${escapeHtml(destCep || '-')}</span></td>
      <td style="width:18%;"><span class="lbl">DATA DA SAÍDA</span><span class="val" style="text-align:center;">${escapeHtml(formatDateBr(dhSaiEnt) || '-')}</span></td>
    </tr>
  </table>
  <table class="grid-table" style="margin-top:-1px;">
    <tr>
      <td style="width:42%;"><span class="lbl">MUNICÍPIO</span><span class="val">${escapeHtml(destMun || '-')}</span></td>
      <td style="width:6%;"><span class="lbl">UF</span><span class="val" style="text-align:center;">${escapeHtml(destUf || '-')}</span></td>
      <td style="width:16%;"><span class="lbl">TELEFONE / FAX</span><span class="val">${escapeHtml(destFone)}</span></td>
      <td style="width:18%;"><span class="lbl">INSCRIÇÃO ESTADUAL</span><span class="val">${escapeHtml(destIe)}</span></td>
      <td style="width:18%;"><span class="lbl">HORA DA SAÍDA</span><span class="val" style="text-align:center;">${escapeHtml(formatTimeBr(dhSaiEnt))}</span></td>
    </tr>
  </table>

  <div class="section-hdr">CÁLCULO DO IMPOSTO</div>
  <table class="grid-table">
    <tr>
      <td style="width:18%;"><span class="lbl">BASE DE CÁLCULO DO ICMS</span><span class="val-num">${formatMoney(totals.vBC)}</span></td>
      <td style="width:18%;"><span class="lbl">VALOR DO ICMS</span><span class="val-num">${formatMoney(totals.vICMS)}</span></td>
      <td style="width:22%;"><span class="lbl">BASE DE CÁLCULO DO ICMS SUBSTITUIÇÃO</span><span class="val-num">${formatMoney(totals.vBCST)}</span></td>
      <td style="width:20%;"><span class="lbl">VALOR DO ICMS SUBSTITUIÇÃO</span><span class="val-num">${formatMoney(totals.vST)}</span></td>
      <td style="width:22%;"><span class="lbl">VALOR TOTAL DOS PRODUTOS</span><span class="val-num">${formatMoney(totals.vProd)}</span></td>
    </tr>
  </table>
  <table class="grid-table" style="margin-top:-1px;">
    <tr>
      <td style="width:15%;"><span class="lbl">VALOR DO FRETE</span><span class="val-num">${formatMoney(totals.vFrete)}</span></td>
      <td style="width:15%;"><span class="lbl">VALOR DO SEGURO</span><span class="val-num">${formatMoney(totals.vSeg)}</span></td>
      <td style="width:15%;"><span class="lbl">DESCONTO</span><span class="val-num">${formatMoney(totals.vDesc)}</span></td>
      <td style="width:19%;"><span class="lbl">OUTRAS DESPESAS ACESSÓRIAS</span><span class="val-num">${formatMoney(totals.vOutro)}</span></td>
      <td style="width:14%;"><span class="lbl">VALOR DO IPI</span><span class="val-num">${formatMoney(totals.vIPI)}</span></td>
      <td style="width:22%;"><span class="lbl">VALOR TOTAL DA NOTA</span><span class="val-num">${formatMoney(totals.vNF)}</span></td>
    </tr>
  </table>

  <div class="section-hdr">TRANSPORTADOR / VOLUMES TRANSPORTADOS</div>
  <table class="grid-table">
    <tr>
      <td style="width:40%;"><span class="lbl">NOME / RAZÃO SOCIAL</span><span class="val">${escapeHtml(transp.nome)}</span></td>
      <td style="width:14%;"><span class="lbl">FRETE POR CONTA</span><span class="val">${escapeHtml(transp.modFreteLabel)}</span></td>
      <td style="width:12%;"><span class="lbl">CÓDIGO ANTT</span><span class="val">${escapeHtml(transp.rntc)}</span></td>
      <td style="width:12%;"><span class="lbl">PLACA DO VEÍCULO</span><span class="val">${escapeHtml(transp.placa)}</span></td>
      <td style="width:4%;"><span class="lbl">UF</span><span class="val">${escapeHtml(transp.veicUf)}</span></td>
      <td style="width:18%;"><span class="lbl">CNPJ / CPF</span><span class="val">${escapeHtml(formatDoc(transp.doc))}</span></td>
    </tr>
  </table>
  <table class="grid-table" style="margin-top:-1px;">
    <tr>
      <td style="width:46%;"><span class="lbl">ENDEREÇO</span><span class="val">${escapeHtml(transp.endereco)}</span></td>
      <td style="width:30%;"><span class="lbl">MUNICÍPIO</span><span class="val">${escapeHtml(transp.municipio)}</span></td>
      <td style="width:6%;"><span class="lbl">UF</span><span class="val">${escapeHtml(transp.uf)}</span></td>
      <td style="width:18%;"><span class="lbl">INSCRIÇÃO ESTADUAL</span><span class="val">${escapeHtml(transp.ie)}</span></td>
    </tr>
  </table>
  <table class="grid-table" style="margin-top:-1px;">
    <tr>
      <td style="width:14%;"><span class="lbl">QUANTIDADE</span><span class="val">${escapeHtml(transp.qVol)}</span></td>
      <td style="width:18%;"><span class="lbl">ESPÉCIE</span><span class="val">${escapeHtml(transp.esp)}</span></td>
      <td style="width:18%;"><span class="lbl">MARCA</span><span class="val">${escapeHtml(transp.marca)}</span></td>
      <td style="width:18%;"><span class="lbl">NUMERAÇÃO</span><span class="val">${escapeHtml(transp.nVol)}</span></td>
      <td style="width:16%;"><span class="lbl">PESO BRUTO</span><span class="val-num">${transp.pesoB ? formatMoney(transp.pesoB, 3) : ''}</span></td>
      <td style="width:16%;"><span class="lbl">PESO LÍQUIDO</span><span class="val-num">${transp.pesoL ? formatMoney(transp.pesoL, 3) : ''}</span></td>
    </tr>
  </table>

  <div class="section-hdr">DADOS DOS PRODUTOS / SERVIÇOS</div>
  <table class="items-table">
    <thead>
      <tr>
        <th rowspan="2">CÓDIGO<br/>PRODUTO</th>
        <th rowspan="2">DESCRIÇÃO DO PRODUTO / SERVIÇO</th>
        <th rowspan="2">NCM/SH</th>
        <th rowspan="2">CSOSN /<br/>CST</th>
        <th rowspan="2">CFOP</th>
        <th rowspan="2">UNID.</th>
        <th rowspan="2">QTDE.</th>
        <th rowspan="2">VALOR<br/>UNITÁRIO</th>
        <th rowspan="2">VALOR<br/>DESCONTO</th>
        <th rowspan="2">VALOR<br/>LÍQUIDO</th>
        <th rowspan="2">BASE DE<br/>CÁLC. ICMS</th>
        <th rowspan="2">VALOR<br/>ICMS</th>
        <th rowspan="2">VALOR<br/>IPI</th>
        <th colspan="2">ALÍQUOTA %</th>
      </tr>
      <tr>
        <th>ICMS</th><th>IPI</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>

  <div class="section-hdr">CÁLCULO DO ISSQN</div>
  <table class="grid-table">
    <tr>
      <td style="width:28%;"><span class="lbl">INSCRIÇÃO MUNICIPAL</span><span class="val">${escapeHtml(emitIm)}</span></td>
      <td style="width:24%;"><span class="lbl">VALOR TOTAL DOS SERVIÇOS</span><span class="val-num">${formatMoney(totals.vServ)}</span></td>
      <td style="width:24%;"><span class="lbl">BASE DE CÁLCULO DO ISSQN</span><span class="val-num">${formatMoney(totals.vBCISS)}</span></td>
      <td style="width:24%;"><span class="lbl">VALOR TOTAL DO ISSQN</span><span class="val-num">${formatMoney(totals.vISS)}</span></td>
    </tr>
  </table>

  <div class="section-hdr">DADOS ADICIONAIS</div>
  <table class="grid-table">
    <tr>
      <td style="width:62%; height:72px;">
        <span class="lbl">INFORMAÇÕES COMPLEMENTARES</span>
        <div style="font-size:7.5px; line-height:1.35; margin-top:2px;">${compHtml}</div>
      </td>
      <td style="width:38%; height:72px;">
        <span class="lbl">RESERVADO AO FISCO</span>
      </td>
    </tr>
  </table>

  <div class="footer-print">
    <span>DATA E HORA DA IMPRESSÃO: ${escapeHtml(formatDateTimeNowBr())}</span>
    <span>${escapeHtml(emitNome)}</span>
  </div>
</body></html>`;
}

class DanfeService {
  async generatePdfBuffer(doc) {
    const xml = doc.xmlConteudo || '';
    let html;

    if (doc.modelo === '65') {
      const built = buildNfceHtml(doc, xml);
      let qrImgTag = '';
      if (built.qrUrl) {
        const dataUrl = await QRCode.toDataURL(built.qrUrl, { width: 160, margin: 1 });
        qrImgTag = `<img src="${dataUrl}" alt="QRCode NFC-e" />`;
      }
      html = built.html.replace('{{QRCODE_IMG}}', qrImgTag);
    } else {
      html = buildNfeA4Html(doc, xml);
    }

    const browser = await puppeteer.launch({
      headless: 'new',
      executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
      args: ['--no-sandbox', '--disable-setuid-sandbox']
    });

    try {
      const page = await browser.newPage();
      await page.setContent(html, { waitUntil: 'networkidle0' });
      const pdfOptions = doc.modelo === '65'
        ? { width: '80mm', printBackground: true, margin: { top: '4mm', bottom: '4mm', left: '3mm', right: '3mm' } }
        : { format: 'A4', printBackground: true, margin: { top: '7mm', bottom: '7mm', left: '7mm', right: '7mm' } };
      return await page.pdf(pdfOptions);
    } finally {
      await browser.close();
    }
  }
}

export default new DanfeService();
