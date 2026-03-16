# P2P + Relay (EC2) - Checklist de Planejamento

Guia de deploy: `docs/relay-ec2-deploy.md`
Guia de arquitetura AWS: `docs/relay-aws-architecture.md`
Spec da fase 1: `docs/relay-phase1-spec.md`
Guia da fase 2 (DynamoDB): `docs/relay-phase2-dynamodb.md`
Terraform (SQS + DynamoDB + IAM): `infra/terraform/relay`

## 1. Escopo e regras
- [ ] Definir escopo inicial: `dados de app` + `files` (metadado e conteúdo separado).
- [ ] Confirmar regra: relay nao e dono do dado (apenas encaminha/retem envelopes).
- [ ] Definir politicas de conflito para dados (idempotencia e merge deterministico).
- [ ] Definir SLO de sync (ex.: propagacao < 10s online).

## 2. Infra da EC2 (relay)
- [ ] Provisionar instancia EC2 dedicada ao relay.
- [ ] Configurar dominio e TLS (Nginx/Caddy + certificado).
- [ ] Configurar firewall/security groups (somente portas necessarias).
- [ ] Subir processo com `systemd` e restart automatico.
- [ ] Adicionar endpoint de health e readiness.
- [ ] Configurar logs estruturados e rotacao.

## 3. Protocolo de relay
- [x] Definir identificacao de dispositivo (`deviceId`) e autenticacao.
- [x] Implementar canal de envio de envelopes (`push`).
- [x] Implementar fila por dispositivo para recebimento (`pull/stream`).
- [x] Implementar ACK de entrega e retry com backoff.
- [x] Garantir idempotencia por `messageId`.
- [x] Definir TTL de mensagens no relay.

## 4. Criptografia ponta a ponta (E2E)
- [x] Definir formato de envelope criptografado (header + ciphertext + metadata minima).
- [ ] Gerar e armazenar chave de workspace localmente em cada device.
- [ ] Implementar troca/pareamento seguro de chave entre devices.
- [ ] Implementar rotacao de chave e rekey.
- [x] Garantir que relay nunca consiga descriptografar payloads.

## 5. Integracao no Core
- [x] Adicionar novo modo de sync: `relay`.
- [x] Incluir configuracao de relay em `sync config` (url, token/chave, deviceId).
- [x] Exportar mudancas como operacoes/envelopes (nao snapshot completo por padrao).
- [x] Importar envelopes com deduplicacao e ordenacao deterministica.
- [x] Atualizar status de sync (ultimo envio, ultimo recebimento, erros).

## 6. Files (nao replicar tudo)
- [ ] Sincronizar globalmente apenas metadados de arquivo/pasta.
- [ ] Definir chunking de arquivos (tamanho fixo + hash por chunk).
- [ ] Upload/download sob demanda de chunks.
- [ ] Implementar pin de arquivos para offline.
- [ ] Implementar limite de cache local e limpeza LRU.
- [ ] Deduplicar chunks por hash.

## 7. Seguranca e recuperacao
- [ ] Rate limit e protecao basica contra abuso no relay.
- [ ] Mecanismo de revoke de dispositivo.
- [ ] Backup de metadados do relay (nao dos dados descriptografados).
- [ ] Plano de recovery para perda de device/chave.

## 8. Testes e rollout
- [ ] Teste local com 2+ devices (desktop + web).
- [ ] Teste em redes diferentes (NAT/firewall).
- [ ] Teste de offline prolongado + reconexao.
- [ ] Teste de arquivos grandes e sincronizacao seletiva.
- [ ] Habilitar feature flag para rollout gradual.

## 9. Definition of Done (MVP)
- [ ] Dois dispositivos sincronizam dados de app via relay com E2E.
- [ ] `Files` sincronizam metadados e baixam conteudo sob demanda.
- [ ] Conflitos comuns resolvidos sem perda de dados.
- [ ] Logs e metricas suficientes para diagnostico.
