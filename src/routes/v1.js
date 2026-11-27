import express from 'express';
import multer from 'multer';
import os from 'os';
import { requireApiKey } from '../lib/authMiddleware.js';
import {
  listarEmpresas,
  criarOuAtualizarEmpresa,
  atualizarConfigEmpresa,
  configurarSequencia,
  uploadCertificado,
  statusCertificado,
  consultarCnpj
} from '../controllers/EmpresaController.js';
import {
  emitirNfce,
  emitirNfe,
  listarDocumentos,
  buscarDocumento,
  baixarXml,
  baixarPdf,
  cancelarDocumento,
  cartaCorrecao,
  inutilizarNumeracao,
  retentarContingencia
} from '../controllers/DocumentoController.js';

const router = express.Router();
const upload = multer({ dest: os.tmpdir() });

router.use(requireApiKey);

// Empresas (Multi-tenant)
router.get('/consulta-cnpj/:cnpj', consultarCnpj);
router.get('/empresas', listarEmpresas);
router.post('/empresas', criarOuAtualizarEmpresa);
router.patch('/empresas/:idOrCnpj/config', atualizarConfigEmpresa);
router.put('/empresas/:idOrCnpj/sequencia', configurarSequencia);
router.post('/empresas/:idOrCnpj/certificado', upload.single('certificado'), uploadCertificado);
router.get('/empresas/:idOrCnpj/certificado', statusCertificado);

// Emissão NFC-e (65) e NF-e (55)
router.post('/nfce/emitir', emitirNfce);
router.post('/nfe/emitir', emitirNfe);

// Documentos, XML, PDF e Eventos
router.get('/documentos', listarDocumentos);
router.get('/documentos/:chaveOuId', buscarDocumento);
router.get('/documentos/:chaveOuId/xml', baixarXml);
router.get('/documentos/:chaveOuId/pdf', baixarPdf);
router.post('/documentos/:chaveOuId/cancelar', cancelarDocumento);
router.post('/documentos/:chaveOuId/cce', cartaCorrecao);
router.post('/documentos/:chaveOuId/retentar', retentarContingencia);
router.post('/inutilizar', inutilizarNumeracao);

export default router;
