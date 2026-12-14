import fs from 'fs';
import path from 'path';
import axios from 'axios';
import prisma from '../lib/prisma.js';
import { decrypt } from '../lib/crypto.js';
import { getCertInfo } from '../lib/certUtils.js';
import { calculateDocumentTaxes } from './TaxCalculator.js';
import {
  buildDocumentXml,
  attachNfceQrCode,
  buildNfeProcXml,
  buildEventXml,
  buildInutilizacaoXml
} from './XmlBuilder.js';
import xmlSigner from './XmlSigner.js';
import sefazClient from './SefazClient.js';

function saveXmlToDisk(empresaCnpj, modelo, chave, xml) {
  const storageRoot = process.env.STORAGE_DIR || path.resolve(process.cwd(), 'storage');
  const now = new Date();
  const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const dir = path.join(storageRoot, empresaCnpj, `mod${modelo}`, ym);
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, `${chave}.xml`);
  fs.writeFileSync(filePath, xml, 'utf8');
  return filePath;
}

async function notifyWebhook(empresa, documento) {
  if (!empresa.webhookUrl) return;
  try {
    await axios.post(empresa.webhookUrl, {
      event: 'documento.atualizado',
      empresaCnpj: empresa.cnpj,
      documentoId: documento.id,
      idempotencyKey: documento.idempotencyKey,
      modelo: documento.modelo,
      chaveAcesso: documento.chaveAcesso,
      status: documento.status,
      protocolo: documento.protocolo,
      motivo: documento.motivo
    }, { timeout: 5000 });
  } catch (err) {
    console.warn(`[Webhook] Falha ao notificar ${empresa.webhookUrl}: ${err.message}`);
  }
}

class ValidationError extends Error {
  constructor(message, codigo, camposFaltantes = []) {
    super(message);
    this.name = 'ValidationError';
    this.statusCode = 422;
    this.codigo = codigo;
    this.camposFaltantes = camposFaltantes;
  }
}

function validateDestinatarioNfe(payload) {
  const dest = payload?.destinatario || {};
  const end = dest.endereco || {};
  const faltantes = [];

  const cpf = String(dest.cpf || '').replace(/\D/g, '');
  const cnpj = String(dest.cnpj || '').replace(/\D/g, '');
  const cpfValido = cpf.length === 11 && !/^0+$/.test(cpf);
  const cnpjValido = cnpj.length === 14 && !/^0+$/.test(cnpj);
  if (!cpfValido && !cnpjValido) {
    faltantes.push({ campo: 'destinatario.cpfCnpj', label: 'CPF ou CNPJ' });
  }

  const nome = String(dest.nome || '').trim();
  if (!nome || nome.length < 2 || nome.toUpperCase() === 'CONSUMIDOR FINAL') {
    faltantes.push({ campo: 'destinatario.nome', label: 'Nome / Razão Social' });
  }

  const logradouro = String(end.logradouro || '').trim();
  if (!logradouro || logradouro.toLowerCase() === 'nao informado' || logradouro.toLowerCase() === 'não informado') {
    faltantes.push({ campo: 'destinatario.endereco.logradouro', label: 'Logradouro (Rua/Av.)' });
  }

  const numero = String(end.numero || '').trim();
  if (!numero) {
    faltantes.push({ campo: 'destinatario.endereco.numero', label: 'Número do endereço' });
  }

  const bairro = String(end.bairro || '').trim();
  if (!bairro) {
    faltantes.push({ campo: 'destinatario.endereco.bairro', label: 'Bairro' });
  }

  const cidade = String(end.cidade || '').trim();
  if (!cidade) {
    faltantes.push({ campo: 'destinatario.endereco.cidade', label: 'Cidade / Município' });
  }

  const uf = String(end.uf || '').trim();
  if (uf.length !== 2) {
    faltantes.push({ campo: 'destinatario.endereco.uf', label: 'UF (Estado)' });
  }

  const cep = String(end.cep || '').replace(/\D/g, '');
  if (cep.length !== 8) {
    faltantes.push({ campo: 'destinatario.endereco.cep', label: 'CEP (8 dígitos)' });
  }

  const ibge = String(end.ibge || '').replace(/\D/g, '');
  if (ibge.length !== 7) {
    faltantes.push({ campo: 'destinatario.endereco.ibge', label: 'Código IBGE do Município (7 dígitos)' });
  }

  if (faltantes.length > 0) {
    const lista = faltantes.map(f => f.label).join(', ');
    throw new ValidationError(
      `Dados obrigatórios do destinatário incompletos para NF-e (modelo 55): ${lista}.`,
      'DESTINATARIO_INCOMPLETO',
      faltantes
    );
  }
}

class DocumentService {
  async resolveEmpresa(cnpjOrId) {
    const clean = String(cnpjOrId || '').replace(/\D/g, '');
    const empresa = await prisma.empresa.findFirst({
      where: {
        OR: [
          { id: String(cnpjOrId || '') },
          { cnpj: clean }
        ]
      }
    });
    if (!empresa) throw new Error('Empresa não encontrada.');
    if (!empresa.ativo) throw new Error('Empresa inativa.');
    return empresa;
  }

  validateCert(empresa) {
    if (!empresa.certificadoPath) {
      throw new Error('Certificado digital A1 não configurado para esta empresa.');
    }
    const senha = decrypt(empresa.certificadoSenhaEnc);
    const info = getCertInfo(empresa.certificadoPath, senha);
    if (!info.exists || info.error) {
      throw new Error(info.error || info.message || 'Certificado A1 inválido.');
    }
    if (info.vencido) {
      throw new Error(`Certificado digital A1 vencido em ${info.dataValidadeFormatada}.`);
    }
    return { senha, certPath: info.caminhoArquivo };
  }

  /**
   * Aloca o próximo número fiscal de forma transacional por (empresa, modelo, serie).
   */
  async allocateNextNumber(empresaId, modelo, serie = 1) {
    return prisma.$transaction(async (tx) => {
      const existing = await tx.sequenciaFiscal.findUnique({
        where: { empresaId_modelo_serie: { empresaId, modelo, serie } }
      });

      if (!existing) {
        const created = await tx.sequenciaFiscal.create({
          data: { empresaId, modelo, serie, ultimoNumero: 1 }
        });
        return created.ultimoNumero;
      }

      const updated = await tx.sequenciaFiscal.update({
        where: { id: existing.id },
        data: { ultimoNumero: { increment: 1 } }
      });
      return updated.ultimoNumero;
    });
  }

  async emitir({ empresaRef, modelo, payload, sistemaOrigem = 'externo' }) {
    const mod = String(modelo) === '55' ? '55' : '65';
    const empresa = await this.resolveEmpresa(empresaRef);
    const idempotencyKey = String(payload.idempotencyKey || '');
    if (!idempotencyKey) {
      throw new Error('Campo obrigatório: idempotencyKey');
    }

    // Idempotência: retorna o registro existente se já foi autorizado/contingência/cancelado.
    // Se a tentativa anterior foi REJEITADO ou ERRO_COMUNICACAO, permite reprocessar após correção.
    const existing = await prisma.documentoFiscal.findUnique({
      where: { empresaId_idempotencyKey: { empresaId: empresa.id, idempotencyKey } }
    });
    if (existing && !['REJEITADO', 'ERRO_COMUNICACAO'].includes(existing.status)) {
      return { idempotent: true, documento: existing };
    }

    if (mod === '55') {
      validateDestinatarioNfe(payload);
    }

    const { senha, certPath } = this.validateCert(empresa);
    const serie = Number(payload.serie || 1);
    const numero = await this.allocateNextNumber(empresa.id, mod, serie);
    const taxes = calculateDocumentTaxes(payload, empresa);

    const forceContingency = Boolean(payload.forcarContingencia);
    const canAutoContingency = mod === '65' && (payload.autoContingency ?? empresa.autoContingency);

    let tipoEmissao = forceContingency && mod === '65' ? '9' : '1';
    let dhContingencia = forceContingency ? new Date() : null;
    let justificativa = forceContingency ? (payload.justificativa || 'Contingencia solicitada pelo sistema') : null;

    const built = buildDocumentXml({
      empresa,
      modelo: mod,
      serie,
      numero,
      payload,
      taxes,
      tipoEmissao,
      dhContingencia,
      justificativa
    });

    let signedXml = xmlSigner.sign(built.xmlContent, certPath, senha, 'infNFe');
    let finalXml = signedXml;
    if (mod === '65') {
      const cscTokenPlain = decrypt(empresa.cscTokenEnc);
      finalXml = attachNfceQrCode(signedXml, { empresa, accessKey: built.accessKey, cscTokenPlain }).xmlWithSupl;
    }

    let status = 'CONTINGENCIA';
    let protocolo = null;
    let motivo = 'Emitida em contingência offline';
    let cStat = null;
    let accessKey = built.accessKey;

    if (tipoEmissao === '1') {
      const sefazResp = await sefazClient.autorizar(finalXml, {
        uf: empresa.uf,
        ambiente: empresa.ambiente,
        modelo: mod,
        pfxPath: certPath,
        password: senha
      });

      if (sefazResp.status === 'ERRO_COMUNICACAO' && canAutoContingency) {
        // Fallback automático para contingência offline (NFC-e)
        tipoEmissao = '9';
        dhContingencia = new Date();
        justificativa = `Falha de comunicacao SEFAZ: ${sefazResp.motivo}`.slice(0, 255);

        const contBuilt = buildDocumentXml({
          empresa,
          modelo: mod,
          serie,
          numero,
          payload,
          taxes,
          tipoEmissao: '9',
          dhContingencia,
          justificativa
        });
        accessKey = contBuilt.accessKey;
        const contSigned = xmlSigner.sign(contBuilt.xmlContent, certPath, senha, 'infNFe');
        const cscTokenPlain = decrypt(empresa.cscTokenEnc);
        finalXml = attachNfceQrCode(contSigned, { empresa, accessKey, cscTokenPlain }).xmlWithSupl;
        status = 'CONTINGENCIA';
        motivo = justificativa;
      } else {
        status = sefazResp.status;
        protocolo = sefazResp.protocolo || null;
        motivo = sefazResp.motivo || null;
        cStat = sefazResp.cStat || null;
        if (status === 'AUTORIZADO' && sefazResp.protNFeXml) {
          finalXml = buildNfeProcXml(finalXml, sefazResp.protNFeXml);
        }
      }
    }

    const xmlPath = saveXmlToDisk(empresa.cnpj, mod, accessKey, finalXml);
    const docData = {
      empresaId: empresa.id,
      sistemaOrigem,
      idempotencyKey,
      modelo: mod,
      serie,
      numero,
      chaveAcesso: accessKey,
      ambiente: empresa.ambiente,
      tipoEmissao,
      status,
      protocolo,
      motivo,
      cStat,
      valorTotal: taxes.totals.vNF,
      xmlPath,
      xmlConteudo: finalXml,
      payloadOriginal: payload,
      dhContingencia,
      justificativa
    };

    const documento = existing
      ? await prisma.documentoFiscal.update({
          where: { id: existing.id },
          data: {
            ...docData,
            tentativas: { increment: 1 }
          }
        })
      : await prisma.documentoFiscal.create({ data: docData });

    return { idempotent: false, documento };
  }

  async retentarContingencia(chaveOuId) {
    const doc = await prisma.documentoFiscal.findFirst({
      where: { OR: [{ id: chaveOuId }, { chaveAcesso: chaveOuId }] },
      include: { empresa: true }
    });
    if (!doc) throw new Error('Documento não encontrado.');
    if (doc.status !== 'CONTINGENCIA') {
      throw new Error(`Documento não está em contingência (status atual: ${doc.status}).`);
    }

    const { senha, certPath } = this.validateCert(doc.empresa);
    const sefazResp = await sefazClient.autorizar(doc.xmlConteudo, {
      uf: doc.empresa.uf,
      ambiente: doc.empresa.ambiente,
      modelo: doc.modelo,
      pfxPath: certPath,
      password: senha
    });

    const newStatus = sefazResp.status === 'ERRO_COMUNICACAO' ? 'CONTINGENCIA' : sefazResp.status;
    let xmlConteudoAtualizado = doc.xmlConteudo;
    let xmlPathAtualizado = doc.xmlPath;
    if (newStatus === 'AUTORIZADO' && sefazResp.protNFeXml) {
      xmlConteudoAtualizado = buildNfeProcXml(doc.xmlConteudo, sefazResp.protNFeXml);
      xmlPathAtualizado = saveXmlToDisk(doc.empresa.cnpj, doc.modelo, doc.chaveAcesso, xmlConteudoAtualizado);
    }

    const updated = await prisma.documentoFiscal.update({
      where: { id: doc.id },
      data: {
        status: newStatus,
        protocolo: sefazResp.protocolo || doc.protocolo,
        motivo: sefazResp.motivo,
        cStat: sefazResp.cStat,
        xmlConteudo: xmlConteudoAtualizado,
        xmlPath: xmlPathAtualizado,
        tentativas: { increment: 1 }
      }
    });

    if (newStatus !== 'CONTINGENCIA') {
      await notifyWebhook(doc.empresa, updated);
    }

    return updated;
  }

  async enviarEvento({ chaveOuId, tipoEvento, justificativa, correcao }) {
    const doc = await prisma.documentoFiscal.findFirst({
      where: { OR: [{ id: chaveOuId }, { chaveAcesso: chaveOuId }] },
      include: { empresa: true, eventos: true }
    });
    if (!doc) throw new Error('Documento não encontrado.');
    if (doc.status !== 'AUTORIZADO') {
      throw new Error(`Evento só permitido para documentos AUTORIZADOS (status atual: ${doc.status}).`);
    }

    const { senha, certPath } = this.validateCert(doc.empresa);
    const sequencia = doc.eventos.filter((e) => e.tipo === tipoEvento).length + 1;

    const { xml } = buildEventXml({
      empresa: doc.empresa,
      chaveAcesso: doc.chaveAcesso,
      tipoEvento,
      sequencia,
      protocolo: doc.protocolo || '',
      justificativa,
      correcao
    });

    const signed = xmlSigner.sign(xml, certPath, senha, 'infEvento');
    const resp = await sefazClient.enviarEvento(signed, {
      uf: doc.empresa.uf,
      ambiente: doc.empresa.ambiente,
      modelo: doc.modelo,
      pfxPath: certPath,
      password: senha
    });

    const evento = await prisma.eventoFiscal.create({
      data: {
        documentoId: doc.id,
        tipo: tipoEvento,
        sequencia,
        protocolo: resp.protocolo || null,
        cStat: resp.cStat,
        motivo: resp.motivo,
        justificativa: justificativa || correcao || null,
        xmlConteudo: signed
      }
    });

    if (tipoEvento === 'CANCELAMENTO' && resp.status === 'AUTORIZADO') {
      await prisma.documentoFiscal.update({
        where: { id: doc.id },
        data: { status: 'CANCELADO', motivo: resp.motivo }
      });
    }

    return { respostaSefaz: resp, evento };
  }

  async inutilizarNumeracao({ empresaRef, modelo, serie = 1, numeroInicial, numeroFinal, justificativa }) {
    const empresa = await this.resolveEmpresa(empresaRef);
    const { senha, certPath } = this.validateCert(empresa);
    const { xml } = buildInutilizacaoXml({
      empresa,
      modelo,
      serie,
      numeroInicial,
      numeroFinal,
      justificativa
    });
    const signed = xmlSigner.sign(xml, certPath, senha, 'infInut');
    return sefazClient.inutilizar(signed, {
      uf: empresa.uf,
      ambiente: empresa.ambiente,
      modelo,
      pfxPath: certPath,
      password: senha
    });
  }
}

export default new DocumentService();
