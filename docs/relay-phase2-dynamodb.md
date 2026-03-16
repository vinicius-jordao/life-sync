# Relay Fase 2 - DynamoDB (idempotencia + inflight ACK)

## 1. O que esta fase adiciona
- idempotencia persistente de `push` no backend SQS;
- registro persistente de devices por canal;
- persistencia de `receiptHandle` para ACK (reduz reentrega apos restart do relay).

## 2. Variaveis de ambiente
- `LIFEHUB_RELAY_BACKEND=sqs-primary` (ou `dual-write`)
- `AWS_REGION=us-east-1` (ou sua regiao)
- `LIFEHUB_RELAY_SQS_QUEUE_URL=https://sqs....`
- `LIFEHUB_RELAY_DDB_TABLE=lifehub-relay-state`
- `LIFEHUB_RELAY_DDB_PK_ATTR=pk` (opcional, default `pk`)
- `LIFEHUB_RELAY_DDB_SK_ATTR=sk` (opcional, default `sk`)
- `LIFEHUB_RELAY_IDEMPOTENCY_TTL_SEC=172800` (opcional)
- `LIFEHUB_RELAY_INFLIGHT_TTL_SEC=600` (opcional)

## 3. Modelo de tabela DynamoDB
Tabela unica com chave composta:
- Partition key (String): `pk`
- Sort key (String): `sk`
- TTL attribute: `expiresAt` (Number)

Tipos de item gravados:
- Devices por canal:
  - `pk = CHANNEL#<channelKey>`
  - `sk = DEVICE#<deviceId>`
- Idempotencia:
  - `pk = IDEMP#<channelKey>|<fromDeviceId>|<clientMessageId>`
  - `sk = STATE`
  - `message = <relaySyncMessage json>`
  - `expiresAt = <unix epoch>`
- Inflight ACK:
  - `pk = INFLIGHT#<channelKey>|<deviceId>|<messageId>`
  - `sk = STATE`
  - `receiptHandle = <sqs receipt handle>`
  - `expiresAt = <unix epoch>`

## 4. Permissoes IAM minimas do relay
- SQS:
  - `sqs:SendMessage`
  - `sqs:ReceiveMessage`
  - `sqs:DeleteMessage`
  - `sqs:DeleteMessageBatch`
  - `sqs:ChangeMessageVisibility`
- DynamoDB:
  - `dynamodb:PutItem`
  - `dynamodb:GetItem`
  - `dynamodb:DeleteItem`
  - `dynamodb:Query`

## 5. Validacao rapida
1. Subir relay com variaveis acima.
2. Ver log: `relay sqs dynamodb state enabled table=...`.
3. Sincronizar entre 2 devices.
4. Reiniciar relay durante fila pendente.
5. Confirmar que ACK continua funcionando (sem perda, no maximo reentrega).

## 6. Terraform pronto no repositorio
Pacote criado em:
- `infra/terraform/relay`

Uso:
```bash
cd infra/terraform/relay
cp terraform.tfvars.example terraform.tfvars
terraform init
terraform plan
terraform apply
```
