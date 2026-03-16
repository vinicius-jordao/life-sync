# Arquitetura AWS para Sync P2P (EC2 + SQS FIFO + DynamoDB + S3)

## 1. Resposta direta: "S3 para relay faz sentido?"
Sozinho, nao.

S3 e excelente para armazenar blobs (chunks de arquivos, backup, anexos), mas nao e bom como fila de relay de baixa latencia:
- nao tem semantica nativa de ACK/retry por dispositivo;
- polling em bucket vira custo/complexidade desnecessaria;
- ordenacao por device e controle de entrega ficam no app.

Combinado com `SQS FIFO + DynamoDB`, faz total sentido.

## 2. Arquitetura proposta

### Componentes
- `EC2 (relay API)`: autenticacao de device, validacao de envelope, roteamento.
- `SQS FIFO`: fila duravel de envelopes por `workspaceId/deviceId` com ordenacao.
- `DynamoDB`: estado de idempotencia, cursor/ACK, metadados de mensagens, controle de reentrega.
- `S3`: blobs/chunks de arquivos, backups do relay, snapshots opcionais.

### Fluxo de envelopes (dados do app)
1. Device A envia envelope E2E criptografado para Relay API.
2. Relay grava idempotencia/metadata no DynamoDB.
3. Relay publica envelope no SQS FIFO (group por device destino).
4. Device B faz pull (long poll), recebe envelope e aplica localmente.
5. Device B envia ACK; relay atualiza estado no DynamoDB e remove da fila.

### Fluxo de arquivos (files)
1. Metadado do arquivo sincroniza via envelope (nome, hash, tamanho, chunks).
2. Conteudo vai para S3 em chunks via URL pre-assinada.
3. Outros devices baixam on-demand apenas os chunks necessarios.
4. Cache local com limite (LRU) para nao replicar tudo em todos os devices.

## 3. Diagrama
```mermaid
flowchart LR
  A["Device A"] -->|"push envelope E2E"| R["Relay API (EC2)"]
  R --> D["DynamoDB (idempotencia/ack/state)"]
  R --> Q["SQS FIFO (fila por device)"]
  Q -->|"pull/long poll"| B["Device B"]
  B -->|"ACK"| R
  A -->|"upload chunks"| S["S3 (blobs)"]
  B -->|"download on-demand"| S
```

## 4. Tabelas DynamoDB (sugestao)
- `relay_messages`
  - `pk`: `workspaceId#targetDeviceId`
  - `sk`: `availableAt#messageId`
  - campos: `status`, `attemptCount`, `ttlEpoch`, `cipherMetaHash`
- `relay_idempotency`
  - `pk`: `workspaceId#messageId`
  - campos: `createdAt`, `ttlEpoch`
- `relay_devices`
  - `pk`: `workspaceId#deviceId`
  - campos: `lastSeenAt`, `lastAckCursor`, `relayTokenVersion`

## 5. Seguranca
- E2E no cliente: relay nunca descriptografa payload.
- Auth por token de dispositivo + rotacao.
- IAM minimo:
  - Relay API: `sqs:SendMessage`, `sqs:ReceiveMessage`, `sqs:DeleteMessage`;
  - Relay API: `dynamodb:PutItem`, `UpdateItem`, `GetItem`, `Query`;
  - Relay API: `s3:PutObject`, `GetObject` apenas em prefixo do workspace.
- At-rest encryption:
  - DynamoDB/KMS;
  - SQS/KMS;
  - S3 SSE-KMS.
- TLS obrigatorio na borda (Nginx + certbot ou ALB + ACM).

## 6. Custo estimado (us-east-1)
Referencia de preco extraida do AWS Price List API publico em 2026-03-05.

### Precos unitarios usados
- EC2 `t4g.small` Linux on-demand: `US$ 0.0168/h`.
- EBS `gp3`: `US$ 0.08 por GB-mes`.
- SQS FIFO requests (Tier1): `US$ 0.50 por 1M requests`.
- DynamoDB on-demand write: `US$ 0.625 por 1M WRU`.
- DynamoDB on-demand read: `US$ 0.125 por 1M RRU`.
- S3 Standard storage: `US$ 0.023 por GB-mes` (primeiros 50 TB).
- S3 PUT/COPY/POST/LIST: `US$ 0.005 por 1.000 requests`.
- S3 GET/other: `US$ 0.004 por 10.000 requests`.

### Cenario de exemplo (MVP)
Premissas:
- 3.000.000 envelopes/mes (100k/dia).
- Cada envelope gera 3 requests SQS (send + receive + delete).
- DynamoDB: 1 write + 2 reads por envelope.
- S3: 50 GB armazenados, 200k PUTs/mes, 2M GETs/mes.
- EC2 ligada 24/7 (730h), EBS gp3 20 GB.

Estimativa:
- EC2: `730 * 0.0168 = US$ 12.26`
- EBS: `20 * 0.08 = US$ 1.60`
- SQS FIFO: `9M * 0.50/1M = US$ 4.50`
- DynamoDB writes: `3M * 0.625/1M = US$ 1.88`
- DynamoDB reads: `6M * 0.125/1M = US$ 0.75`
- S3 storage: `50 * 0.023 = US$ 1.15`
- S3 PUT: `200k/1000 * 0.005 = US$ 1.00`
- S3 GET: `2M/10000 * 0.004 = US$ 0.80`

Total aproximado: `US$ 23.94 / mes` (sem incluir data transfer-out para internet).

Observacao importante:
- `Data transfer-out` pode virar parcela relevante dependendo de volume de download de arquivos.

## 7. Plano de migracao (sem big bang)
1. `Fase 1`: manter relay atual na EC2 e adicionar SQS FIFO para fila (dual write + feature flag).
2. `Fase 2`: mover estado de ACK/idempotencia para DynamoDB.
3. `Fase 3`: mover blobs/chunks de files para S3 com upload/download on-demand.
4. `Fase 4`: ativar no opcional sempre ligado para melhorar disponibilidade P2P.
5. `Fase 5`: remover estado local legado do relay apos janela de estabilidade.

## 8. Quando usar S3 somente
Use S3 sozinho apenas para:
- backup/restaure;
- snapshot/export;
- armazenamento de arquivos frios.

Nao usar S3 sozinho para fila ativa de sync transacional entre devices.

## 9. Referencias oficiais
- AWS Price List API: `https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/index.json`
- AWS SQS pricing: `https://aws.amazon.com/sqs/pricing/`
- AWS DynamoDB pricing: `https://aws.amazon.com/dynamodb/pricing/`
- AWS S3 pricing: `https://aws.amazon.com/s3/pricing/`
- AWS EC2 on-demand pricing: `https://aws.amazon.com/ec2/pricing/on-demand/`
