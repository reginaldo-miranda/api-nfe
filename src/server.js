import 'dotenv/config';
import app from './app.js';
import prisma from './lib/prisma.js';
import { startContingencyWorker, stopContingencyWorker } from './services/ContingencyWorker.js';

const PORT = Number(process.env.PORT || 3333);

const server = app.listen(PORT, () => {
  console.log(`[api_nfe] Servidor fiscal rodando na porta ${PORT}`);
  startContingencyWorker();
});

async function shutdown() {
  console.log('[api_nfe] Encerrando servidor...');
  stopContingencyWorker();
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
