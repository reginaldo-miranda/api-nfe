import prisma from '../lib/prisma.js';
import documentService from './DocumentService.js';

let timer = null;
let running = false;

export function startContingencyWorker() {
  const intervalMs = Number(process.env.CONTINGENCY_WORKER_INTERVAL_MS || 60000);
  if (!intervalMs || intervalMs <= 0) {
    console.log('[ContingencyWorker] Desativado (CONTINGENCY_WORKER_INTERVAL_MS=0)');
    return;
  }

  console.log(`[ContingencyWorker] Iniciado (intervalo: ${intervalMs}ms)`);
  timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const pendentes = await prisma.documentoFiscal.findMany({
        where: { status: 'CONTINGENCIA', tentativas: { lt: 20 } },
        take: 10,
        orderBy: { createdAt: 'asc' }
      });

      for (const doc of pendentes) {
        try {
          await documentService.retentarContingencia(doc.id);
        } catch (err) {
          console.warn(`[ContingencyWorker] Erro ao retentar ${doc.chaveAcesso}: ${err.message}`);
        }
      }
    } catch (err) {
      console.error('[ContingencyWorker] Erro no ciclo:', err.message);
    } finally {
      running = false;
    }
  }, intervalMs);
}

export function stopContingencyWorker() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
