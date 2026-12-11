import fs from 'fs';
import path from 'path';
import prisma from '../lib/prisma.js';
import { encrypt, decrypt } from '../lib/crypto.js';
import { getCertInfo } from '../lib/certUtils.js';
import { lookupCnpj } from '../services/CnpjLookupService.js';

function sanitizeEmpresaOutput(emp) {
  const { certificadoSenhaEnc, cscTokenEnc, ...rest } = emp;
  return {
    ...rest,
    temCertificado: Boolean(emp.certificadoPath),
    temCsc: Boolean(cscTokenEnc)
  };
}

export async function listarEmpresas(req, res) {
  try {
    const empresas = await prisma.empresa.findMany({
      include: { sequencias: true },
      orderBy: { razaoSocial: 'asc' }
    });
    res.json(empresas.map(sanitizeEmpresaOutput));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function criarOuAtualizarEmpresa(req, res) {
  try {
    const body = req.body || {};
    const cnpj = String(body.cnpj || '').replace(/\D/g, '');
    if (cnpj.length !== 14) {
      return res.status(400).json({ error: 'CNPJ inválido (deve conter 14 dígitos).' });
    }

    const data = {
      cnpj,
      razaoSocial: body.razaoSocial,
      nomeFantasia: body.nomeFantasia || null,
      inscricaoEstadual: body.inscricaoEstadual || null,
      inscricaoMunicipal: body.inscricaoMunicipal || null,
      crt: String(body.crt || '1'),
      uf: String(body.uf || '').toUpperCase().slice(0, 2),
      ibge: String(body.ibge || '').replace(/\D/g, ''),
      logradouro: body.logradouro,
      numero: body.numero || 'SN',
      complemento: body.complemento || null,
      bairro: body.bairro,
      cidade: body.cidade,
      cep: String(body.cep || '').replace(/\D/g, ''),
      telefone: body.telefone || null,
      ambiente: body.ambiente === 'producao' ? 'producao' : 'homologacao',
      cscId: body.cscId ? String(body.cscId) : null,
      autoContingency: Boolean(body.autoContingency),
      reformaAtiva: Boolean(body.reformaAtiva),
      webhookUrl: body.webhookUrl || null
    };

    if (body.cscToken) {
      data.cscTokenEnc = encrypt(body.cscToken);
    }

    const updateData = { ...data };
    if (body.autoContingency === undefined) delete updateData.autoContingency;
    if (body.reformaAtiva === undefined) delete updateData.reformaAtiva;

    const empresa = await prisma.empresa.upsert({
      where: { cnpj },
      update: updateData,
      create: data,
      include: { sequencias: true }
    });

    res.json(sanitizeEmpresaOutput(empresa));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
}

export async function atualizarConfigEmpresa(req, res) {
  try {
    const { idOrCnpj } = req.params;
    const clean = String(idOrCnpj).replace(/\D/g, '');
    const empresa = await prisma.empresa.findFirst({
      where: { OR: [{ id: idOrCnpj }, { cnpj: clean }] }
    });
    if (!empresa) return res.status(404).json({ error: 'Empresa não encontrada.' });

    const allowed = {};
    if (req.body.autoContingency !== undefined) allowed.autoContingency = Boolean(req.body.autoContingency);
    if (req.body.ambiente !== undefined) allowed.ambiente = req.body.ambiente === 'producao' ? 'producao' : 'homologacao';
    if (req.body.reformaAtiva !== undefined) allowed.reformaAtiva = Boolean(req.body.reformaAtiva);
    if (req.body.webhookUrl !== undefined) allowed.webhookUrl = req.body.webhookUrl;
    if (req.body.cscId !== undefined) allowed.cscId = String(req.body.cscId);
    if (req.body.cscToken !== undefined) allowed.cscTokenEnc = encrypt(req.body.cscToken);

    const updated = await prisma.empresa.update({
      where: { id: empresa.id },
      data: allowed,
      include: { sequencias: true }
    });

    res.json(sanitizeEmpresaOutput(updated));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
}

export async function configurarSequencia(req, res) {
  try {
    const { idOrCnpj } = req.params;
    const { modelo = '65', serie = 1, ultimoNumero = 0 } = req.body;
    const clean = String(idOrCnpj).replace(/\D/g, '');
    const empresa = await prisma.empresa.findFirst({
      where: { OR: [{ id: idOrCnpj }, { cnpj: clean }] }
    });
    if (!empresa) return res.status(404).json({ error: 'Empresa não encontrada.' });

    const seq = await prisma.sequenciaFiscal.upsert({
      where: {
        empresaId_modelo_serie: {
          empresaId: empresa.id,
          modelo: String(modelo),
          serie: Number(serie)
        }
      },
      update: { ultimoNumero: Number(ultimoNumero) },
      create: {
        empresaId: empresa.id,
        modelo: String(modelo),
        serie: Number(serie),
        ultimoNumero: Number(ultimoNumero)
      }
    });

    res.json(seq);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
}

export async function uploadCertificado(req, res) {
  try {
    const { idOrCnpj } = req.params;
    const { senha } = req.body;
    if (!req.file) return res.status(400).json({ error: 'Arquivo .pfx não enviado (campo: certificado).' });

    const clean = String(idOrCnpj).replace(/\D/g, '');
    const empresa = await prisma.empresa.findFirst({
      where: { OR: [{ id: idOrCnpj }, { cnpj: clean }] }
    });
    if (!empresa) return res.status(404).json({ error: 'Empresa não encontrada.' });

    const certsDir = process.env.CERTS_DIR || path.resolve(process.cwd(), 'certs');
    fs.mkdirSync(certsDir, { recursive: true });
    const destPath = path.join(certsDir, `${empresa.cnpj}.pfx`);
    fs.copyFileSync(req.file.path, destPath);
    try { fs.unlinkSync(req.file.path); } catch {}

    const info = getCertInfo(destPath, senha || '');
    if (!info.exists || info.error) {
      fs.unlinkSync(destPath);
      return res.status(400).json({ error: info.error || 'Certificado inválido.' });
    }

    await prisma.empresa.update({
      where: { id: empresa.id },
      data: {
        certificadoPath: destPath,
        certificadoSenhaEnc: encrypt(senha || '')
      }
    });

    res.json({ success: true, certificado: info });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function statusCertificado(req, res) {
  try {
    const { idOrCnpj } = req.params;
    const clean = String(idOrCnpj).replace(/\D/g, '');
    const empresa = await prisma.empresa.findFirst({
      where: { OR: [{ id: idOrCnpj }, { cnpj: clean }] }
    });
    if (!empresa) return res.status(404).json({ error: 'Empresa não encontrada.' });

    const senha = decrypt(empresa.certificadoSenhaEnc);
    const info = getCertInfo(empresa.certificadoPath, senha);
    res.json(info);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export async function consultarCnpj(req, res) {
  try {
    const result = await lookupCnpj(req.params.cnpj);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
}
