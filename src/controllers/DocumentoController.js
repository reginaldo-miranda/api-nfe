import prisma from '../lib/prisma.js';
import documentService from '../services/DocumentService.js';
import danfeService from '../services/DanfeService.js';
import { extractQrCodeUrl } from '../services/XmlBuilder.js';

function formatDocSummary(doc) {
  const { xmlConteudo, payloadOriginal, ...resumo } = doc;
  return {
    ...resumo,
    qrCodeUrl: doc.modelo === '65' ? extractQrCodeUrl(xmlConteudo) : null
  };
}

async function emitirPorModelo(req, res, modelo) {
  try {
    const { empresaCnpj, empresaId, ...payload } = req.body || {};
    const empresaRef = empresaId || empresaCnpj || req.headers['x-empresa-cnpj'];
    if (!empresaRef) {
      return res.status(400).json({ error: 'Informe empresaCnpj ou empresaId.' });
    }

    const sistemaOrigem = req.headers['x-sistema-origem'] || req.apiClient?.nome || 'externo';
    const result = await documentService.emitir({
      empresaRef,
      modelo,
      payload,
      sistemaOrigem
    });

    return res.status(result.idempotent ? 200 : 201).json({
      idempotent: result.idempotent,
      documento: formatDocSummary(result.documento)
    });
  } catch (err) {
    if (err.statusCode === 422) {
      return res.status(422).json({
        error: err.message,
        codigo: err.codigo || 'VALIDACAO',
        camposFaltantes: err.camposFaltantes || []
      });
    }
    return res.status(400).json({ error: err.message });
  }
}

export const emitirNfce = (req, res) => emitirPorModelo(req, res, '65');
export const emitirNfe = (req, res) => emitirPorModelo(req, res, '55');

export async function listarDocumentos(req, res) {
  try {
    const { empresaCnpj, modelo, status, limit = 50 } = req.query;
    const where = {};
    if (modelo) where.modelo = String(modelo);
    if (status) where.status = String(status);
    if (empresaCnpj) {
      where.empresa = { cnpj: String(empresaCnpj).replace(/\D/g, '') };
    }

    const docs = await prisma.documentoFiscal.findMany({
      where,
      take: Math.min(Number(limit) || 50, 200),
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        empresaId: true,
        sistemaOrigem: true,
        idempotencyKey: true,
        modelo: true,
        serie: true,
        numero: true,
        chaveAcesso: true,
        ambiente: true,
        tipoEmissao: true,
        status: true,
        protocolo: true,
        motivo: true,
        cStat: true,
        valorTotal: true,
        tentativas: true,
        dhEmissao: true,
        createdAt: true
      }
    });
    res.json(docs);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function buscarDocumento(req, res) {
  try {
    const { chaveOuId } = req.params;
    const doc = await prisma.documentoFiscal.findFirst({
      where: { OR: [{ id: chaveOuId }, { chaveAcesso: chaveOuId }] },
      include: { eventos: true }
    });
    if (!doc) return res.status(404).json({ error: 'Documento não encontrado.' });

    res.json(formatDocSummary(doc));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function baixarXml(req, res) {
  try {
    const { chaveOuId } = req.params;
    const doc = await prisma.documentoFiscal.findFirst({
      where: { OR: [{ id: chaveOuId }, { chaveAcesso: chaveOuId }] }
    });
    if (!doc || !doc.xmlConteudo) return res.status(404).json({ error: 'XML não encontrado.' });

    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Disposition', `inline; filename="${doc.chaveAcesso}.xml"`);
    res.send(doc.xmlConteudo);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function baixarPdf(req, res) {
  try {
    const { chaveOuId } = req.params;
    const doc = await prisma.documentoFiscal.findFirst({
      where: { OR: [{ id: chaveOuId }, { chaveAcesso: chaveOuId }] },
      include: { empresa: true }
    });
    if (!doc) return res.status(404).json({ error: 'Documento não encontrado.' });

    const pdf = await danfeService.generatePdfBuffer(doc);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${doc.chaveAcesso}.pdf"`);
    res.send(pdf);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function cancelarDocumento(req, res) {
  try {
    const { chaveOuId } = req.params;
    const { justificativa } = req.body || {};
    if (!justificativa || String(justificativa).trim().length < 15) {
      return res.status(400).json({ error: 'Justificativa de cancelamento deve ter no mínimo 15 caracteres.' });
    }
    const result = await documentService.enviarEvento({
      chaveOuId,
      tipoEvento: 'CANCELAMENTO',
      justificativa
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
}

export async function cartaCorrecao(req, res) {
  try {
    const { chaveOuId } = req.params;
    const { correcao } = req.body || {};
    if (!correcao || String(correcao).trim().length < 15) {
      return res.status(400).json({ error: 'Texto da Carta de Correção deve ter no mínimo 15 caracteres.' });
    }
    const result = await documentService.enviarEvento({
      chaveOuId,
      tipoEvento: 'CCE',
      correcao
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
}

export async function inutilizarNumeracao(req, res) {
  try {
    const { empresaCnpj, empresaId, modelo = '65', serie = 1, numeroInicial, numeroFinal, justificativa } = req.body || {};
    const empresaRef = empresaId || empresaCnpj;
    if (!empresaRef || !numeroInicial || !numeroFinal || !justificativa) {
      return res.status(400).json({ error: 'Informe empresaCnpj/empresaId, numeroInicial, numeroFinal e justificativa.' });
    }
    const result = await documentService.inutilizarNumeracao({
      empresaRef,
      modelo,
      serie,
      numeroInicial,
      numeroFinal,
      justificativa
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
}

export async function retentarContingencia(req, res) {
  try {
    const { chaveOuId } = req.params;
    const updated = await documentService.retentarContingencia(chaveOuId);
    res.json(formatDocSummary(updated));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
}
