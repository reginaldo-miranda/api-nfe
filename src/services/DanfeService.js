import puppeteer from 'puppeteer';
import QRCode from 'qrcode';

function extractTag(xml, tag) {
  const m = xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`));
  return m ? m[1].trim() : '';
}

function extractItems(xml) {
  const items = [];
  const regex = /<det[^>]*>([\s\S]*?)<\/det>/g;
  let match;
  while ((match = regex.exec(xml)) !== null) {
    const block = match[1];
    items.push({
      codigo: extractTag(block, 'cProd'),
      descricao: extractTag(block, 'xProd'),
      ncm: extractTag(block, 'NCM'),
      cfop: extractTag(block, 'CFOP'),
      unidade: extractTag(block, 'uCom'),
      qtd: Number(extractTag(block, 'qCom') || 0).toFixed(2),
      vUnit: Number(extractTag(block, 'vUnCom') || 0).toFixed(2),
      vTotal: Number(extractTag(block, 'vProd') || 0).toFixed(2)
    });
  }
  return items;
}

function formatKey(key) {
  return String(key || '').replace(/(\d{4})(?=\d)/g, '$1 ');
}

function buildNfceHtml(doc, xml) {
  const emitNome = extractTag(xml, 'xNome');
  const cnpj = extractTag(xml, 'CNPJ');
  const qrUrl = extractTag(xml, 'qrCode');
  const vNF = Number(extractTag(xml, 'vNF') || doc.valorTotal || 0).toFixed(2);
  const items = extractItems(xml);

  const rows = items.map((it) => `
    <tr>
      <td>${it.descricao}<br/><small>${it.codigo} | ${it.qtd} ${it.unidade} x ${it.vUnit}</small></td>
      <td style="text-align:right">${it.vTotal}</td>
    </tr>
  `).join('');

  return {
    qrUrl,
    html: `<!DOCTYPE html>
<html><head><meta charset="utf-8"/>
<style>
  body { font-family: monospace; font-size: 11px; width: 280px; margin: 0 auto; color: #111; }
  h2, p { margin: 2px 0; text-align: center; }
  table { width: 100%; border-collapse: collapse; margin: 8px 0; }
  td { padding: 3px 0; border-bottom: 1px dashed #ccc; vertical-align: top; }
  .total { font-size: 14px; font-weight: bold; display: flex; justify-content: space-between; margin: 8px 0; }
  .key { font-size: 9px; word-break: break-all; text-align: center; margin-top: 6px; }
  .qr { text-align: center; margin-top: 8px; }
</style></head>
<body>
  <h2>${emitNome || doc.empresa?.razaoSocial || 'EMITENTE'}</h2>
  <p>CNPJ: ${cnpj || doc.empresa?.cnpj}</p>
  <p>DANFE NFC-e - Documento Auxiliar</p>
  <p><strong>${doc.status === 'CONTINGENCIA' ? 'EMITIDA EM CONTINGENCIA' : `Protocolo: ${doc.protocolo || '-'}`}</strong></p>
  <hr/>
  <table>${rows}</table>
  <div class="total"><span>TOTAL R$</span><span>${vNF}</span></div>
  <p>NFC-e nº ${doc.numero} | Série ${doc.serie}</p>
  <div class="key">${formatKey(doc.chaveAcesso)}</div>
  <div class="qr">{{QRCODE_IMG}}</div>
</body></html>`
  };
}

function buildNfeA4Html(doc, xml) {
  const emitNome = extractTag(xml, 'xNome');
  const cnpj = extractTag(xml, 'CNPJ');
  const natOp = extractTag(xml, 'natOp');
  const vNF = Number(extractTag(xml, 'vNF') || doc.valorTotal || 0).toFixed(2);
  const items = extractItems(xml);

  const rows = items.map((it) => `
    <tr>
      <td>${it.codigo}</td>
      <td>${it.descricao}</td>
      <td>${it.ncm}</td>
      <td>${it.cfop}</td>
      <td>${it.unidade}</td>
      <td style="text-align:right">${it.qtd}</td>
      <td style="text-align:right">${it.vUnit}</td>
      <td style="text-align:right">${it.vTotal}</td>
    </tr>
  `).join('');

  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"/>
<style>
  body { font-family: Arial, sans-serif; font-size: 11px; margin: 20px; color: #111; }
  .box { border: 1px solid #333; padding: 8px; margin-bottom: 10px; }
  .header { display: flex; justify-content: space-between; align-items: center; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  th, td { border: 1px solid #444; padding: 4px 6px; font-size: 10px; }
  th { background: #f3f3f3; text-align: left; }
</style></head>
<body>
  <div class="box header">
    <div>
      <strong>${emitNome || doc.empresa?.razaoSocial || 'EMITENTE'}</strong><br/>
      CNPJ: ${cnpj || doc.empresa?.cnpj}<br/>
      Natureza: ${natOp}
    </div>
    <div style="text-align:right">
      <strong>DANFE NF-e (Mod. 55)</strong><br/>
      Nº ${doc.numero} | Série ${doc.serie}<br/>
      Protocolo: ${doc.protocolo || '-'}
    </div>
  </div>
  <div class="box">
    <strong>Chave de Acesso:</strong> ${formatKey(doc.chaveAcesso)}
  </div>
  <table>
    <thead>
      <tr><th>Cód</th><th>Descrição</th><th>NCM</th><th>CFOP</th><th>UN</th><th>Qtd</th><th>V. Unit</th><th>V. Total</th></tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>
  <div class="box" style="margin-top:10px; text-align:right; font-size:13px;">
    <strong>VALOR TOTAL DA NOTA: R$ ${vNF}</strong>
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
        : { format: 'A4', printBackground: true, margin: { top: '10mm', bottom: '10mm', left: '10mm', right: '10mm' } };
      return await page.pdf(pdfOptions);
    } finally {
      await browser.close();
    }
  }
}

export default new DanfeService();
