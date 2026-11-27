import axios from 'axios';
import prisma from '../lib/prisma.js';

function mapBrasilApiToEmpresa(data, cnpj) {
  let crt = '3';
  if (data.opcao_pelo_mei) crt = '4';
  else if (data.opcao_pelo_simples) crt = '1';

  const logradouro = [data.descricao_tipo_de_logradouro, data.logradouro]
    .filter(Boolean)
    .join(' ')
    .trim();

  return {
    cnpj,
    razaoSocial: data.razao_social || '',
    nomeFantasia: data.nome_fantasia || '',
    crt,
    uf: String(data.uf || '').toUpperCase().slice(0, 2),
    ibge: String(data.codigo_municipio_ibge || '').replace(/\D/g, ''),
    logradouro,
    numero: data.numero || 'SN',
    complemento: data.complemento || '',
    bairro: data.bairro || '',
    cidade: data.municipio || '',
    cep: String(data.cep || '').replace(/\D/g, ''),
    telefone: data.ddd_telefone_1 || ''
  };
}

function mapReceitaWsToEmpresa(data, cnpj) {
  let crt = '3';
  if (data.simei?.optante) crt = '4';
  else if (data.simples?.optante) crt = '1';

  return {
    cnpj,
    razaoSocial: data.nome || '',
    nomeFantasia: data.fantasia || '',
    crt,
    uf: String(data.uf || '').toUpperCase().slice(0, 2),
    ibge: '',
    logradouro: data.logradouro || '',
    numero: data.numero || 'SN',
    complemento: data.complemento || '',
    bairro: data.bairro || '',
    cidade: data.municipio || '',
    cep: String(data.cep || '').replace(/\D/g, ''),
    telefone: data.telefone || ''
  };
}

export async function lookupCnpj(rawCnpj) {
  const cnpj = String(rawCnpj || '').replace(/\D/g, '');
  if (cnpj.length !== 14) {
    throw new Error('CNPJ inválido (informe 14 dígitos).');
  }

  const local = await prisma.empresa.findUnique({ where: { cnpj } });
  if (local) {
    const { certificadoSenhaEnc, cscTokenEnc, ...safe } = local;
    return {
      source: 'local',
      empresa: {
        ...safe,
        temCertificado: Boolean(local.certificadoPath),
        temCsc: Boolean(cscTokenEnc)
      }
    };
  }

  try {
    const res = await axios.get(`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`, { timeout: 8000 });
    return { source: 'brasilapi', empresa: mapBrasilApiToEmpresa(res.data, cnpj) };
  } catch (errBrasil) {
    try {
      const resWs = await axios.get(`https://receitaws.com.br/v1/cnpj/${cnpj}`, { timeout: 8000 });
      if (resWs.data?.status === 'ERROR') {
        throw new Error(resWs.data.message || 'CNPJ não encontrado na ReceitaWS');
      }
      return { source: 'receitaws', empresa: mapReceitaWsToEmpresa(resWs.data, cnpj) };
    } catch (errWs) {
      const status = errBrasil.response?.status;
      if (status === 404) {
        throw new Error('CNPJ não encontrado na base pública.');
      }
      throw new Error(`Falha ao consultar CNPJ (${errWs.message || errBrasil.message}).`);
    }
  }
}
