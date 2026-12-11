import test from 'node:test';
import assert from 'node:assert/strict';
import { encrypt, decrypt } from '../src/lib/crypto.js';
import { calculateDocumentTaxes } from '../src/services/TaxCalculator.js';
import {
  generateAccessKey,
  buildDocumentXml,
  buildNfeProcXml,
  extractQrCodeUrl,
  buildEventXml,
  buildInutilizacaoXml
} from '../src/services/XmlBuilder.js';
import { parseAuthorizationResponse } from '../src/services/SefazClient.js';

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
