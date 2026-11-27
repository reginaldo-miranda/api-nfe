import prisma from './prisma.js';

/**
 * Autentica requisições via header `X-API-Key` ou `Authorization: Bearer <key>`.
 * Aceita MASTER_API_KEY ou uma chave cadastrada na tabela ApiClient.
 */
export async function requireApiKey(req, res, next) {
  const headerKey = req.headers['x-api-key'];
  const authHeader = req.headers.authorization;
  const bearerKey = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  const apiKey = headerKey || bearerKey;

  if (!apiKey) {
    return res.status(401).json({ error: 'API Key não informada (use X-API-Key ou Authorization: Bearer)' });
  }

  const masterKey = process.env.MASTER_API_KEY;
  if (masterKey && apiKey === masterKey) {
    req.apiClient = { nome: req.headers['x-sistema-origem'] || 'master', isMaster: true };
    return next();
  }

  try {
    const client = await prisma.apiClient.findUnique({ where: { apiKey } });
    if (!client || !client.ativo) {
      return res.status(403).json({ error: 'API Key inválida ou inativa' });
    }
    req.apiClient = { id: client.id, nome: client.nome, isMaster: false };
    return next();
  } catch (err) {
    return res.status(500).json({ error: 'Erro ao validar API Key', details: err.message });
  }
}
