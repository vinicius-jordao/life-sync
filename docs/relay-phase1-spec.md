# Relay Fase 1 - Especificacao Tecnica (API + Contratos + Feature Flags)

## 1. Objetivo da fase
Entregar migracao segura para AWS sem quebrar clientes atuais:
- manter os endpoints atuais (`/relay/sync/push`, `/pull`, `/ack`);
- manter payloads atuais;
- adicionar backend de fila com rollout por feature flag;
- habilitar caminho de migracao `local -> dual-write -> sqs-primary`.

Esta fase nao muda criptografia E2E do cliente.

## 2. Escopo

### Inclui
- Contrato HTTP do relay formalizado.
- Compatibilidade retroativa dos payloads.
- Flags para controlar backend e politicas.
- Plano de rollout e rollback sem downtime.

### Nao inclui
- Sync de blobs de files em S3 (fica para fase seguinte).
- Mudanca do formato de envelope criptografado.
- Rekey/rotacao de chaves E2E.

## 3. API publica (manter compatibilidade)

Header de canal:
- `X-LifeSync-Token`: quando vazio, hoje cai no canal `_default`.

### 3.1 `POST /relay/sync/push`
Request:
```json
{
  "fromDeviceId": "device-a",
  "messageId": "optional-client-idempotency-id",
  "encryptedSnapshot": {
    "version": 1,
    "nonce": "base64",
    "ciphertext": "base64"
  }
}
```

Observacoes:
- `encryptedSnapshot` e o caminho recomendado;
- `snapshot` plain continua aceito por compatibilidade.

Success `200`:
```json
{
  "ok": true,
  "message": {
    "id": "relaymsg_x",
    "fromDeviceId": "device-a",
    "clientMessageId": "optional-client-idempotency-id",
    "createdAt": "2026-03-05T00:00:00Z",
    "encryptedSnapshot": {
      "version": 1,
      "nonce": "base64",
      "ciphertext": "base64"
    }
  }
}
```

Erros esperados:
- `400 invalid-json-body`
- `400 relay-device-id-required`
- `400 relay-snapshot-required`
- `500 relay-push-failed`

### 3.2 `GET /relay/sync/pull?deviceId=...&limit=...`
Success `200`:
```json
{
  "messages": [
    {
      "id": "relaymsg_x",
      "fromDeviceId": "device-b",
      "clientMessageId": "optional",
      "createdAt": "2026-03-05T00:00:00Z",
      "encryptedSnapshot": {
        "version": 1,
        "nonce": "base64",
        "ciphertext": "base64"
      }
    }
  ],
  "count": 1
}
```

Erros esperados:
- `400 relay-device-id-required`
- `400 invalid-limit`
- `500 relay-pull-failed`

### 3.3 `POST /relay/sync/ack`
Request:
```json
{
  "deviceId": "device-a",
  "messageIds": ["relaymsg_x", "relaymsg_y"]
}
```

Success `200`:
```json
{
  "ok": true,
  "acked": 2
}
```

Erros esperados:
- `400 invalid-json-body`
- `400 relay-device-id-required`
- `500 relay-ack-failed`

## 4. Regras de compatibilidade
- Nenhum endpoint muda assinatura na fase 1.
- `snapshot` plain permanece valido.
- `messageId` do cliente permanece opcional.
- `X-LifeSync-Token` vazio continua funcional por compatibilidade (com flag para endurecer em producao).

## 5. Feature flags propostas

### Flags de backend
- `LIFEHUB_RELAY_BACKEND=local|dual-write|sqs-primary`
  - `local` (default): comportamento atual em arquivo local.
  - `dual-write`: push grava no backend local e envia copia para SQS (shadow).
  - `sqs-primary`: push/pull/ack passam a usar SQS como caminho principal.

### Flags de seguranca
- `LIFEHUB_RELAY_REQUIRE_TOKEN=true|false` (default `false`)
  - se `true`, bloqueia canal `_default` e exige `X-LifeSync-Token`.
- `LIFEHUB_RELAY_ALLOW_PLAINTEXT=true|false` (default `true` na fase 1)
  - se `false`, rejeita `snapshot` plain e exige `encryptedSnapshot`.

### Flags operacionais (quando SQS ativo)
- `LIFEHUB_RELAY_PULL_WAIT_SEC` (default `10`)
- `LIFEHUB_RELAY_VISIBILITY_TIMEOUT_SEC` (default `60`)
- `LIFEHUB_RELAY_MAX_INFLIGHT_ACK_HANDLES` (default `10000`)

### Config AWS
- `AWS_REGION`
- `LIFEHUB_RELAY_SQS_QUEUE_URL`
- `LIFEHUB_RELAY_SQS_DLQ_URL` (opcional, recomendado)

## 6. Modelo de implementacao (fase 1)

### Interface interna
Criar uma interface unica de backend para desacoplar handler HTTP:
```go
type RelayBackend interface {
  Push(channelKey string, fromDeviceID string, clientMessageID string, snapshot syncSnapshot, encrypted *relayEncryptedSnapshot) (relaySyncMessage, error)
  Pull(channelKey string, deviceID string, limit int) ([]relaySyncMessage, error)
  Ack(channelKey string, deviceID string, messageIDs []string) (int, error)
}
```

### Backends
- `localRelayBackend`: adaptacao do `relayHub` atual.
- `sqsRelayBackend`:
  - `Push`: `SendMessage` com envelope no body.
  - `Pull`: `ReceiveMessage` com long poll e controle de visibilidade.
  - `Ack`: `DeleteMessageBatch` com handles capturados no `Pull`.

Observacao:
- no `sqs-primary`, ACK depende de map `messageId -> receiptHandle` em memoria.
- se o relay reiniciar antes do ACK, a mensagem reaparece apos visibility timeout.
- isso e aceitavel na fase 1 porque o cliente ja faz deduplicacao por `messageId`.

## 7. Sequencia de rollout
1. `local` em producao (baseline).
2. `dual-write` em canario.
3. validar metricas e integridade.
4. habilitar `sqs-primary` para workspace piloto.
5. rollback imediato possivel voltando para `local`.

## 8. Mudancas pontuais de codigo (planejado)
- `core/relay.go`: separar handlers HTTP da implementacao concreta.
- `core/relay_local.go` (novo): mover logica atual local/state file.
- `core/relay_sqs.go` (novo): backend SQS.
- `core/main.go`: resolver backend por env e injetar no handler.
- `core/main.go`: atualizar CORS para aceitar `X-LifeSync-Token` em `Access-Control-Allow-Headers`.

## 9. Criterios de aceite da fase 1
- Endpoints atuais continuam compativeis com cliente atual.
- `dual-write` nao altera resultado funcional do sync.
- Em `sqs-primary`, push/pull/ack funcionam com perda zero observavel em teste de 2 devices.
- Reinicio do relay nao gera perda permanente (no maximo reentrega, nunca perda silenciosa).
- Logs trazem `channelKey`, `messageId`, latencia por endpoint e contadores de ack.

## 10. Testes minimos
- Unitarios:
  - idempotencia em `push` com `messageId` repetido;
  - `pull` nao devolve mensagem para o proprio emissor;
  - `ack` com IDs duplicados nao duplica contagem.
- Integracao:
  - 2 devices, 1 canal, 1000 mensagens, com restart do relay no meio.
  - comparacao `local` vs `sqs-primary` com mesmos dados.
- Contrato HTTP:
  - snapshots encrypted e plain (quando permitido).
  - erros de validacao e limites de `limit`/`messageIds`.

## 11. Riscos conhecidos
- `sqs-primary` sem store duravel de receipt handle pode aumentar redelivery apos restart.
- Token vazio (`_default`) e funcional por compatibilidade, mas inseguro em producao.
- Sem DynamoDB nesta fase, estado operacional fica mais simples porem menos observavel.

## 12. Proxima fase (Fase 2)
- Introduzir DynamoDB para:
  - idempotencia duravel global;
  - estado de ack/cursor persistente;
  - trilha operacional melhor para debug e auditoria.
