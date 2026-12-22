import test from 'node:test';
import assert from 'node:assert/strict';
import { encrypt, decrypt } from '../src/lib/crypto.js';
import { calculateDocumentTaxes, isReforma2027Active } from '../src/services/TaxCalculator.js';
import {
  generateAccessKey,
  buildDocumentXml,
  buildNfeProcXml,
  extractQrCodeUrl,
  buildEventXml,
  buildInutilizacaoXml
} from '../src/services/XmlBuilder.js';
import { parseAuthorizationResponse } from '../src/services/SefazClient.js';
import { buildNfceHtml, buildNfeA4Html } from '../src/services/DanfeService.js';

const empresaSimples = {
  id: 'emp-1',
  cnpj: '12345678000195',
  razaoSocial: 'Empresa Teste LTDA',
  inscricaoEstadual: '123456789',
  crt: '1',
  uf: 'RS',
  ibge: '4314902',
  logradouro: 'Av Borges de Medeiros',
  numero: '100',
  bairro: 'Centro',
  cidade: 'Porto Alegre',
  cep: '90020020',
  ambiente: 'homologacao',
  reformaAtiva: true,
  defaultIbsCst: '410',
  defaultIbsClassTrib: '410031'
};

test('encrypt e decrypt preservam o texto original', () => {
  const secret = 'minha-senha-pfx-@123';
  const cipher = encrypt(secret);
  assert.notEqual(cipher, secret);
  assert.equal(decrypt(cipher), secret);
});

test('generateAccessKey gera chave de 44 dígitos válida', () => {
  const key = generateAccessKey({
    empresa: empresaSimples,
    modelo: '65',
    serie: 1,
    numero: 42,
    tipoEmissao: '1'
  });
  assert.equal(key.length, 44);
  assert.match(key, /^[0-9A-Z]{43}[0-9]$/);
  assert.equal(key.slice(20, 22), '65');
});

test('calculateDocumentTaxes calcula totais e rateio de entrega corretamente', () => {
  const result = calculateDocumentTaxes({
    deliveryFee: 10,
    itens: [
      { codigo: '1', descricao: 'Racao 10kg', quantidade: 2, precoUnitario: 50, ncm: '23091000', cfop: '5102', csosn: '102' },
      { codigo: '2', descricao: 'Coleira', quantidade: 1, precoUnitario: 100, ncm: '42010090', cfop: '5102', csosn: '102' }
    ]
  }, empresaSimples);

  assert.equal(result.items.length, 2);
  assert.equal(result.totals.vProd, 200);
  assert.equal(result.totals.vOutro, 10);
  assert.equal(result.totals.vNF, 210);
  assert.equal(result.items[0].vOutro + result.items[1].vOutro, 10);
});

test('buildDocumentXml gera NFC-e (65) em contingência com dhCont e xJust', () => {
  const payload = {
    itens: [{ codigo: '10', descricao: 'Produto Teste', quantidade: 1, precoUnitario: 25 }]
  };
  const taxes = calculateDocumentTaxes(payload, empresaSimples);
  const { xmlContent, accessKey } = buildDocumentXml({
    empresa: empresaSimples,
    modelo: '65',
    serie: 1,
    numero: 10,
    payload,
    taxes,
    tipoEmissao: '9',
    dhContingencia: new Date('2026-11-27T10:00:00-03:00'),
    justificativa: 'Sem conexao com a internet'
  });

  assert.equal(accessKey.charAt(34), '9');
  assert.match(xmlContent, /<mod>65<\/mod>/);
  assert.match(xmlContent, /<tpEmis>9<\/tpEmis>/);
  assert.match(xmlContent, /<dhCont>.*<\/dhCont>/);
  assert.match(xmlContent, /<xJust>Sem conexao com a internet<\/xJust>/);
});

test('buildDocumentXml gera NF-e (55) com destinatário obrigatório', () => {
  const payload = {
    destinatario: {
      cnpj: '98765432000188',
      nome: 'Cliente PJ LTDA',
      inscricaoEstadual: '987654321',
      endereco: {
        logradouro: 'Rua das Flores',
        numero: '200',
        bairro: 'Centro',
        ibge: '4314902',
        cidade: 'Porto Alegre',
        uf: 'RS',
        cep: '90010000'
      }
    },
    itens: [{ codigo: '1', descricao: 'Servico/Produto', quantidade: 1, precoUnitario: 150, ncm: '84713012', cfop: '5102' }]
  };
  const taxes = calculateDocumentTaxes(payload, empresaSimples);
  const { xmlContent } = buildDocumentXml({
    empresa: empresaSimples,
    modelo: '55',
    serie: 1,
    numero: 5,
    payload,
    taxes
  });

  assert.match(xmlContent, /<mod>55<\/mod>/);
  assert.match(xmlContent, /<tpImp>1<\/tpImp>/);
  assert.match(xmlContent, /<dest><CNPJ>98765432000188<\/CNPJ>/);
});

test('buildEventXml e buildInutilizacaoXml geram IDs válidos', () => {
  const chave = '43261112345678000195650010000000101123456789';
  const evt = buildEventXml({
    empresa: empresaSimples,
    chaveAcesso: chave,
    tipoEvento: 'CANCELAMENTO',
    sequencia: 1,
    protocolo: '143260000000001',
    justificativa: 'Cancelamento por erro de digitacao'
  });
  assert.equal(evt.idEvt, `ID110111${chave}01`);
  assert.match(evt.xml, /<tpEvento>110111<\/tpEvento>/);

  const inut = buildInutilizacaoXml({
    empresa: empresaSimples,
    modelo: '65',
    serie: 1,
    numeroInicial: 11,
    numeroFinal: 12,
    justificativa: 'Quebra de sequencia em contingencia'
  });
  assert.match(inut.xml, /<xServ>INUTILIZAR<\/xServ>/);
  assert.match(inut.xml, /<nNFIni>000000011<\/nNFIni>/);
});

test('buildNfeProcXml, extractQrCodeUrl e parseAuthorizationResponse funcionam juntos', () => {
  const sefazXml = `
    <retEnviNFe versao="4.00">
      <cStat>104</cStat>
      <protNFe versao="4.00">
        <infProt>
          <cStat>100</cStat>
          <xMotivo>Autorizado o uso da NF-e</xMotivo>
          <nProt>143260000012345</nProt>
        </infProt>
      </protNFe>
    </retEnviNFe>
  `;
  const parsed = parseAuthorizationResponse(sefazXml);
  assert.equal(parsed.status, 'AUTORIZADO');
  assert.equal(parsed.protocolo, '143260000012345');
  assert.ok(parsed.protNFeXml && parsed.protNFeXml.includes('<protNFe'));

  const signedXml = '<NFe><infNFe></infNFe><infNFeSupl><qrCode>https://nfce.svrs.rs.gov.br/qrcode?p=123</qrCode></infNFeSupl></NFe>';
  const proc = buildNfeProcXml(signedXml, parsed.protNFeXml);
  assert.match(proc, /<nfeProc[^>]*>/);
  assert.match(proc, /<protNFe[^>]*>/);
  assert.equal(extractQrCodeUrl(proc), 'https://nfce.svrs.rs.gov.br/qrcode?p=123');
});

test('vigência 2026 vs 2027: preserva 2026 em produção e vira automaticamente em 01/01/2027', () => {
  const empProd = { ...empresaSimples, ambiente: 'producao', crt: '1' };
  assert.equal(isReforma2027Active(empProd, { simular2027: true }, new Date('2026-12-31T23:59:59-03:00')), false);
  assert.equal(isReforma2027Active(empProd, {}, new Date('2027-01-01T00:00:00-03:00')), true);
  assert.equal(isReforma2027Active(empresaSimples, { simular2027: true }, new Date('2026-12-18T10:00:00-03:00')), true);
});

test('2027: Simples Nacional (CRT 1) padrão sem alíquota mantém emissão sem IBSCBS', () => {
  const payload = {
    itens: [{ codigo: '1', descricao: 'Cafe', quantidade: 1, precoUnitario: 10 }]
  };
  const emp2027 = { ...empresaSimples, reformaAtiva: false };
  const taxes = calculateDocumentTaxes(payload, emp2027, { is2027: true });
  assert.equal(taxes.totals.hasIbsCbs, false);
  assert.equal(taxes.totals.hasIs, false);

  const { xmlContent } = buildDocumentXml({
    empresa: emp2027,
    modelo: '65',
    serie: 1,
    numero: 1,
    payload,
    taxes
  });
  assert.doesNotMatch(xmlContent, /<IBSCBS>/);
  assert.doesNotMatch(xmlContent, /<vItem>/);
});

test('2027 (ou simular2027 em homologação): gera IS, ISTot, IBSCBS com baseItem+vIS, gRed/gDif, vItem e vNFTot', () => {
  const payload = {
    simular2027: true,
    deliveryFee: 10,
    itens: [
      {
        codigo: '1',
        descricao: 'Bebida Tributada IS',
        quantidade: 2,
        precoUnitario: 50,
        isAliquota: 10,
        ibsAliquota: 1,
        ibsUfRedAliquota: 50,
        cbsAliquota: 8.8,
        cbsDifAliquota: 10
      }
    ]
  };
  const taxes = calculateDocumentTaxes(payload, empresaSimples, { is2027: true });
  assert.equal(taxes.totals.hasIs, true);
  assert.equal(taxes.totals.hasIbsCbs, true);
  assert.equal(taxes.totals.vIS, 11);
  assert.equal(taxes.totals.vBCIBSCBS, 121);
  assert.equal(taxes.items[0].vItem, 121);
  assert.equal(taxes.totals.vNFTot, 121);

  const { xmlContent } = buildDocumentXml({
    empresa: empresaSimples,
    modelo: '55',
    serie: 1,
    numero: 2,
    payload: {
      ...payload,
      destinatario: { cpf: '12345678901', nome: 'Consumidor Teste' }
    },
    taxes
  });
  assert.match(xmlContent, /<IS><CSTIS>000<\/CSTIS>/);
  assert.match(xmlContent, /<gRed><pRedAliq>50\.0000<\/pRedAliq><pAliqEfet>0\.5000<\/pAliqEfet><\/gRed>/);
  assert.match(xmlContent, /<gDif><pDif>10\.0000<\/pDif>/);
  assert.match(xmlContent, /<vItem>121\.00<\/vItem>/);
  assert.match(xmlContent, /<ISTot><vIS>11\.00<\/vIS><\/ISTot><IBSCBSTot>/);
  assert.match(xmlContent, /<vNFTot>121\.00<\/vNFTot>/);
});

test('DanfeService gera HTML NF-e A4 e NFC-e com IBS/CBS 2027, pagamentos e troco', () => {
  const payload = {
    simular2027: true,
    destinatario: {
      cpf: '12345678901',
      nome: 'Consumidor Teste',
      endereco: { logradouro: 'Rua A', numero: '10', bairro: 'Centro', cidade: 'Limeira', uf: 'SP', cep: '13480000' }
    },
    pagamentos: [
      { tipo: '03', valor: 60 },
      { tipo: '01', valor: 50 }
    ],
    troco: 10,
    informacoesAdicionais: 'Pedido balcao 123',
    itens: [
      {
        codigo: '1',
        descricao: 'Produto Teste 2027',
        quantidade: 2,
        precoUnitario: 50,
        ibsAliquota: 1,
        cbsAliquota: 8.8
      }
    ]
  };
  const taxes = calculateDocumentTaxes(payload, empresaSimples, { is2027: true });

  const { xmlContent: xmlNfe, accessKey: keyNfe } = buildDocumentXml({
    empresa: empresaSimples,
    modelo: '55',
    serie: 1,
    numero: 50,
    payload,
    taxes
  });
  const htmlNfe = buildNfeA4Html({ numero: 50, serie: 1, chaveAcesso: keyNfe, protocolo: '143260000000001', empresa: empresaSimples }, xmlNfe);
  assert.match(htmlNfe, /DANFE/);
  assert.match(htmlNfe, /<svg[^>]*viewBox=/);
  assert.match(htmlNfe, /SEM VALOR FISCAL/);
  assert.match(htmlNfe, /TRANSPORTADOR \/ VOLUMES TRANSPORTADOS/);
  assert.match(htmlNfe, /CÁLCULO DO ISSQN/);
  assert.match(htmlNfe, /OPTANTE PELO SIMPLES NACIONAL/);
  assert.match(htmlNfe, /Base CBS: R\$ 100,00 Valor: 8,80/);
  assert.match(htmlNfe, /Base IBS: R\$ 100,00 Valor: 1,00/);
  assert.match(htmlNfe, /Pedido balcao 123/);

  // Garante que em 2026 (sem IBSCBS no XML) gera o DANFE 2026 limpo sem exibir IBS/CBS
  const taxes2026 = calculateDocumentTaxes({
    itens: [{ codigo: '1', descricao: 'Produto 2026', quantidade: 2, precoUnitario: 50 }]
  }, empresaSimples, { is2027: false });
  const { xmlContent: xmlNfe2026, accessKey: keyNfe2026 } = buildDocumentXml({
    empresa: empresaSimples,
    modelo: '55',
    serie: 1,
    numero: 52,
    payload,
    taxes: taxes2026
  });
  const htmlNfe2026 = buildNfeA4Html({ numero: 52, serie: 1, chaveAcesso: keyNfe2026, protocolo: '143260000000003', empresa: empresaSimples }, xmlNfe2026);
  assert.match(htmlNfe2026, /TRANSPORTADOR \/ VOLUMES TRANSPORTADOS/);
  assert.doesNotMatch(htmlNfe2026, /Base CBS:/);
  assert.doesNotMatch(htmlNfe2026, /Base IBS:/);

  const { xmlContent: xmlNfce, accessKey: keyNfce } = buildDocumentXml({
    empresa: empresaSimples,
    modelo: '65',
    serie: 1,
    numero: 51,
    payload,
    taxes
  });
  const { html: htmlNfce } = buildNfceHtml({ numero: 51, serie: 1, chaveAcesso: keyNfce, protocolo: '143260000000002', empresa: empresaSimples }, xmlNfce);
  assert.match(htmlNfce, /EMITIDA EM AMBIENTE DE HOMOLOGAÇÃO/);
  assert.match(htmlNfce, /Qtde\. Total de Itens/);
  assert.match(htmlNfce, /Valor a Pagar R\$/);
  assert.match(htmlNfce, /Cartão de Crédito/);
  assert.match(htmlNfce, /Dinheiro/);
  assert.match(htmlNfce, /Troco/);
  assert.match(htmlNfce, /Tributos 2027 \(IBS\/CBS\)/);
  assert.match(htmlNfce, /Valor CBS: R\$ 8,80/);
  assert.match(htmlNfce, /Valor IBS: R\$ 1,00/);
});
