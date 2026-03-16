# Estrategia de Atualizacoes do App Desktop

## Estado atual do repositorio

- O app desktop usa `electron-builder` e hoje gera somente `dmg` no macOS.
- O script atual de release usa `--publish never`.
- Nao ha integracao de auto-update no `electron/main.ts`.
- O binario Go do core vai junto no bundle como `extraResources`, entao a atualizacao do app atualiza a UI Electron e o core local no mesmo pacote.

Referencias no repo:
- `package.json`
- `electron/main.ts`

## Objetivo

Permitir que usuarios do app desktop:
- descubram que existe uma nova versao;
- baixem a nova versao com baixo atrito;
- instalem a atualizacao sem reinstalacao manual completa;
- recebam canais separados de `stable` e `beta`.

## Decisao recomendada

Usar `electron-builder` + `electron-updater` com publicacao em `S3` na AWS, opcionalmente atras de `CloudFront`.

Motivos:
- o projeto ja esta usando AWS para o relay;
- `electron-builder` suporta `S3` como provider de publish/updates;
- evita depender de repositorio publico no GitHub;
- funciona bem para app fechado;
- deixa o caminho aberto para canais `stable` e `beta`.

## Fases

## Fase 1: aviso de nova versao + download manual

Objetivo:
- entregar valor rapido sem depender de auto-install no primeiro momento.

Como funciona:
- o app consulta um manifesto simples hospedado em `S3`;
- se houver versao maior que a atual, mostra banner/modal com changelog e botao de download;
- o usuario baixa o instalador mais novo.

Vantagens:
- pouca superficie de risco;
- simplifica os primeiros releases;
- ja resolve distribuicao controlada.

Desvantagens:
- nao instala sozinho;
- experiencia inferior ao auto-update completo.

## Fase 2: auto-update completo

Objetivo:
- baixar a atualizacao em background e instalar no restart.

Como funciona:
- `electron-updater` verifica atualizacoes no startup e periodicamente;
- quando encontra nova versao, baixa o pacote;
- o app avisa o usuario que a atualizacao esta pronta;
- a instalacao acontece no restart ou via `quitAndInstall`.

## Canais de release

- `latest`: usuarios normais.
- `beta`: usuarios internos/testadores.

Convencao de versao:
- `1.2.3` => `latest`
- `1.2.4-beta.1` => `beta`

Regra de rollout:
- tudo entra em `beta` primeiro;
- depois de validado, sobe para `latest`;
- hotfix sempre gera nova versao, nunca reaproveita a mesma tag/artefato.

## Infra de distribuicao

### Bucket S3

Criar um bucket dedicado, por exemplo:
- `lifesync-desktop-updates`

Estrutura sugerida:
- `stable/mac/arm64/...`
- `stable/mac/universal/...`
- `beta/mac/arm64/...`
- `beta/mac/universal/...`

Se Windows entrar depois:
- `stable/win/x64/...`
- `beta/win/x64/...`

### CloudFront

Opcional, mas recomendado:
- reduz latencia;
- permite URL estavel, por exemplo `https://downloads.lifesync.app`;
- facilita troca futura de storage sem mudar o cliente.

## Formato do manifesto da Fase 1

O check de atualizacao manual espera um JSON simples, por exemplo:

```json
{
  "version": "0.1.1",
  "downloadUrl": "https://downloads.lifesync.app/stable/mac/arm64/LifeSync-0.1.1-arm64.dmg",
  "notes": "Correcoes no sync e melhorias de estabilidade.",
  "publishedAt": "2026-03-10T12:00:00Z"
}
```

Configuracao local do app:
- `package.json > lifesync.updates.manifestUrl`
- opcionalmente `LIFESYNC_UPDATE_MANIFEST_URL` para override por ambiente

## Pre-requisitos obrigatorios

### macOS

Para auto-update funcionar no macOS:
- a aplicacao precisa ser code signed;
- o fluxo realista de distribuicao tambem pede notarization.

Sem isso:
- o instalador e o update tendem a falhar ou gerar atrito serio no Gatekeeper.

### Formato de build

No macOS, o repo hoje esta configurado somente com `dmg`.

Para auto-update com `electron-builder`, tambem precisamos gerar `zip`, porque o metadata de update do macOS depende disso. Hoje isso ainda nao esta configurado.

## Mudancas necessarias no repositorio

1. Adicionar `electron-updater` como dependencia de app.
2. Criar um modulo de update no processo principal do Electron.
3. Expor estado basico do updater para a UI:
   - checking
   - available
   - downloading
   - downloaded
   - error
4. Adicionar uma area de Settings ou banner para:
   - versao atual
   - verificar atualizacoes
   - baixar agora
   - reiniciar para instalar
5. Mudar o `package.json` para gerar `dmg` + `zip` no macOS.
6. Adicionar `publish` config do `electron-builder` apontando para `S3`.
7. Trocar os scripts de release para publicar artefatos e metadata.
8. Adicionar pipeline CI para build, assinatura, notarization e publish.

## Pipeline de release recomendado

1. Incrementar `version` no `package.json`.
2. Gerar changelog da release.
3. Buildar frontend Electron.
4. Buildar o core Go para a arquitetura alvo.
5. Assinar e notarizar build macOS.
6. Gerar artefatos de release e metadata de update.
7. Publicar no bucket S3 do canal correto.
8. Validar em maquina limpa antes de anunciar.

## Estrategia por etapa

### Agora

Implementar Fase 1:
- aviso de nova versao;
- download manual;
- bucket S3 de downloads;
- pipeline minima de release.

### Em seguida

Implementar Fase 2:
- `electron-updater`;
- download em background;
- prompt de restart.

### Depois

Expandir para:
- canal `beta`;
- staged rollout;
- Windows com `NSIS`;
- Linux com politica propria por pacote.

## Riscos atuais a considerar

- O repo ainda nao tem pipeline de release automatizada.
- O build atual do macOS esta focado em `dmg`, nao em auto-update.
- Nao ha testes especificos para fluxo de update.
- Como o app embute o core local, cada release precisa validar tambem migracoes e compatibilidade do core.

## Recomendacao final

Melhor estrategia para este projeto hoje:

1. Comecar com `S3 + CloudFront`.
2. Entregar primeiro notificacao de nova versao e download manual.
3. Em seguida subir para `electron-updater`.
4. Antes do auto-update, corrigir build do mac para `dmg + zip`, assinatura e notarization.

## Referencias oficiais

- Electron Builder auto update: https://www.electron.build/auto-update.html
- Electron Builder publish providers: https://www.electron.build/publish.html
- Electron Builder channels: https://www.electron.build/tutorials/release-using-channels.html
- Electron autoUpdater: https://www.electronjs.org/docs/latest/api/auto-updater
- Electron code signing: https://www.electronjs.org/docs/latest/tutorial/code-signing
