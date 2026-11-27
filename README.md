# api_nfe

Microsserviço fiscal independente (Node.js + Express + Prisma + PostgreSQL + Docker) para emissão de **NFC-e (modelo 65)** e **NF-e (modelo 55)** multi-empresa, projetado para atender múltiplos sistemas (`appBarCashFb`, `ERP`, `erp-pet`, `contabil`).

## Recursos principais

- **Multi-empresa:** cadastro de CNPJs, Certificado A1 (`.pfx` com senha criptografada em AES-256-GCM) e CSC.
- **Numeração transacional:** controle centralizado de série e próximo número por `(empresa, modelo, serie)`.
- **Idempotência:** campo obrigatório `idempotencyKey` em toda emissão para evitar notas duplicadas em caso de timeout.
- **Contingência automática configurável:** flag `autoContingency` por empresa (liga/desliga via `PATCH /v1/empresas/:cnpj/config`), com worker automático para retentativa e webhook opcional.
- **NFC-e (65) e NF-e (55):** cálculo flexível de impostos (ICMS/CSOSN, PIS/COFINS, IPI e IBS/CBS NT 2025.002), assinatura XMLDSig, QR Code v2, DANFE PDF (80mm e A4), Cancelamento, Carta de Correção (CC-e) e Inutilização.

## Subindo com Docker

```bash
cp .env.example .env
docker compose up -d --build
```

A API estará disponível em `http://localhost:3333` (`GET /health`).

## Endpoints principais (`/v1`)

Todas as rotas `/v1/*` exigem o header `X-API-Key: <MASTER_API_KEY ou chave do cliente>`.

- `POST /v1/empresas` — Cadastra/atualiza empresa
- `PATCH /v1/empresas/:idOrCnpj/config` — Liga/desliga `autoContingency`, altera `ambiente` (`homologacao` | `producao`) ou `webhookUrl`
- `PUT /v1/empresas/:idOrCnpj/sequencia` — Ajusta `ultimoNumero` inicial (útil na migração de sistemas)
- `POST /v1/empresas/:idOrCnpj/certificado` — Upload `multipart/form-data` (`certificado` + `senha`)
- `POST /v1/nfce/emitir` — Emite NFC-e (65)
- `POST /v1/nfe/emitir` — Emite NF-e (55)
- `GET /v1/documentos/:chaveOuId` — Consulta status e metadados
- `GET /v1/documentos/:chaveOuId/xml` — Download do XML
- `GET /v1/documentos/:chaveOuId/pdf` — Download do DANFE PDF (80mm ou A4)
- `POST /v1/documentos/:chaveOuId/cancelar` — Cancela documento autorizado
- `POST /v1/documentos/:chaveOuId/cce` — Carta de Correção (NF-e 55)
- `POST /v1/documentos/:chaveOuId/retentar` — Retenta envio de contingência
- `POST /v1/inutilizar` — Inutiliza faixa de numeração
