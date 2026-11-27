import fs from 'fs';
import path from 'path';
import axios from 'axios';
import forge from 'node-forge';

const BASE_URL = process.env.API_URL || 'http://localhost:3333';
const API_KEY = process.env.MASTER_API_KEY || 'troque-esta-chave-mestra-em-producao';
const CNPJ = '12345678000195';

const api = axios.create({
  baseURL: BASE_URL,
  headers: {
    'X-API-Key': API_KEY,
    'X-Sistema-Origem': 'teste-e2e'
  },
  validateStatus: () => true
});

function createSelfSignedPfx(outPath, password) {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date();
  cert.validity.notAfter = new Date();
  cert.validity.notAfter.setFullYear(cert.validity.notBefore.getFullYear() + 1);

  const attrs = [{ name: 'commonName', value: 'EMPRESA TESTE API_NFE' }];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.sign(keys.privateKey, forge.md.sha256.create());

  const p12Asn1 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], password, { algorithm: '3des' });
  const p12Der = forge.asn1.toDer(p12Asn1).getBytes();
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, Buffer.from(p12Der, 'binary'));
}

async function run() {
  console.log('1. Testando /health...');
  const health = await api.get('/health');
  console.log('   Status:', health.status, health.data);
  if (health.status !== 200) throw new Error('API não está saudável');

  console.log('2. Cadastrando empresa de teste...');
  const emp = await api.post('/v1/empresas', {
    cnpj: CNPJ,
    razaoSocial: 'EMPRESA TESTE API NFE LTDA',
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
    cscId: '1',
    cscToken: 'SEFAZ-CSC-TESTE',
    autoContingency: true
  });
  console.log('   Empresa:', emp.status, emp.data.cnpj);
  if (emp.status !== 200) throw new Error(`Erro ao cadastrar empresa: ${JSON.stringify(emp.data)}`);

  console.log('3. Gerando e enviando certificado A1 de teste...');
  const pfxPath = path.resolve(process.cwd(), 'certs', 'teste_e2e.pfx');
  createSelfSignedPfx(pfxPath, '123456');

  const form = new FormData();
  const fileBlob = new Blob([fs.readFileSync(pfxPath)], { type: 'application/x-pkcs12' });
  form.append('certificado', fileBlob, 'teste_e2e.pfx');
  form.append('senha', '123456');

  const certUpload = await fetch(`${BASE_URL}/v1/empresas/${CNPJ}/certificado`, {
    method: 'POST',
    headers: { 'X-API-Key': API_KEY },
    body: form
  });
  const certJson = await certUpload.json();
  console.log('   Certificado:', certUpload.status, certJson.certificado?.titular || certJson);
  if (!certUpload.ok) throw new Error('Falha no upload do certificado');

  console.log('4. Testando emissão NFC-e (65) com contingência automática e idempotência...');
  const idemKey = `e2e-nfce-${Date.now()}`;
  const nfcePayload = {
    empresaCnpj: CNPJ,
    idempotencyKey: idemKey,
    itens: [
      { codigo: '1', descricao: 'Cafe Expresso', quantidade: 2, precoUnitario: 8.5, ncm: '09012100', cfop: '5102', csosn: '102' }
    ],
    pagamentos: [{ tipo: '17', valor: 17.0 }]
  };

  const emit1 = await api.post('/v1/nfce/emitir', nfcePayload);
  console.log('   Emissão 1:', emit1.status, emit1.data.documento?.status, emit1.data.documento?.chaveAcesso);
  if (emit1.status !== 201) throw new Error(`Falha na emissão NFC-e: ${JSON.stringify(emit1.data)}`);

  const emit2 = await api.post('/v1/nfce/emitir', nfcePayload);
  console.log('   Emissão 2 (idempotência):', emit2.status, 'idempotent=', emit2.data.idempotent);
  if (!emit2.data.idempotent) throw new Error('Idempotência falhou!');

  const chave = emit1.data.documento.chaveAcesso;

  console.log('5. Baixando XML e DANFE PDF da NFC-e...');
  const xmlRes = await api.get(`/v1/documentos/${chave}/xml`);
  console.log('   XML status:', xmlRes.status, 'tamanho:', String(xmlRes.data).length, 'bytes');
  if (xmlRes.status !== 200) throw new Error('Falha ao baixar XML');

  const pdfRes = await api.get(`/v1/documentos/${chave}/pdf`, { responseType: 'arraybuffer' });
  console.log('   PDF status:', pdfRes.status, 'tamanho:', pdfRes.data.byteLength, 'bytes');
  if (pdfRes.status !== 200 || pdfRes.data.byteLength < 1000) throw new Error('Falha ao gerar DANFE PDF');

  console.log('\n✅ Teste ponta a ponta concluído com sucesso!');
}

run().catch((err) => {
  console.error('❌ Erro no teste E2E:', err.message);
  process.exit(1);
});
