import prisma from '../lib/prisma.js';

export async function healthCheck(req, res) {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: 'ok', service: 'api_nfe', database: 'connected', timestamp: new Date().toISOString() });
  } catch (err) {
    res.status(503).json({ status: 'degraded', service: 'api_nfe', database: 'disconnected', error: err.message });
  }
}
