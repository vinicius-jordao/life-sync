# Modulos Comunitarios - Playbook de Arquitetura e Implementacao

## Objetivo

Permitir que a comunidade participe da criacao de modulos do LifeSync sem transformar o app em um sistema de plugins arbitrarios e inseguros.

Direcao recomendada:
- manter os modulos dentro do app por enquanto;
- abrir uma fronteira de modulo clara;
- publicar um SDK minimo e exemplos;
- aceitar contribuicoes por PR;
- manter curadoria do shell, do core e da release oficial;
- adiar marketplace/plugins externos ate a plataforma ficar madura.

Este documento descreve o passo a passo para chegar nisso.

## Resumo executivo

O LifeSync ja tem sinais de modularidade, mas ainda esta acoplado em alguns pontos:
- catalogo estatico em `src/lib/addons.ts`;
- roteamento manual por `if` em `src/pages/AddonPage/index.tsx`;
- estado de addons centralizado em `src/hooks/use-addons.tsx`;
- lista de addons tambem mantida no core em `core/main.go`.

Isso funciona no estagio atual, mas dificulta crescimento de dezenas de modulos e participacao externa. O primeiro objetivo nao e abrir o repositorio inteiro. O primeiro objetivo e fazer com que um modulo tenha:
- contrato;
- manifesto;
- entrypoint;
- permissao explicita;
- namespace de dados;
- ciclo de vida previsivel;
- template de contribuicao.

## Principios de produto e plataforma

Antes de implementar qualquer fluxo comunitario, manter estas regras:

1. O core nao conhece telas especificas.
2. O shell conhece contratos, nao conhece a implementacao interna de cada modulo.
3. Cada modulo possui namespace proprio de dados e migracoes.
4. Modulo desativado nao inicializa watchers, sync extra ou telas pesadas.
5. Nenhum modulo comunitario entra na release oficial sem revisao.
6. Capabilities devem ser explicitas e auditaveis.
7. O fluxo inicial da comunidade e via PR, nao via instalacao arbitraria.

## Modelo recomendado

### Fase inicial

Modelo:
- repositorio principal continua sendo a fonte da release oficial;
- modulos comunitarios entram no mesmo repo via PR;
- o app compila os modulos aprovados junto com a release;
- o shell carrega modulos por registro e lazy loading;
- o core continua com APIs genericas e algumas APIs especializadas quando necessario.

### Fase futura

Quando a arquitetura estiver madura:
- SDK publico;
- templates publicos;
- examples publicos;
- repositorio aberto ou parcialmente aberto;
- eventualmente uma biblioteca curada de modulos externos assinados.

Nao comecar por aqui.

## Passo 1 - Transformar "addon" em contrato de modulo

Hoje o app trata boa parte dos modulos como itens de catalogo. O proximo passo e formalizar um contrato unico para qualquer modulo.

### O que um modulo precisa declarar

Cada modulo deve declarar:
- `id`
- `version`
- `displayName`
- `description`
- `owner`
- `status`
- `route`
- `icon`
- `capabilities`
- `dataKinds`
- `defaultEnabled`
- `minAppVersion`
- `dependsOn`
- `entrypoint`

### Exemplo de interface TypeScript

```ts
export type ModuleCapability =
  | "core.records.read"
  | "core.records.write"
  | "core.files.read"
  | "core.files.write"
  | "sync.participate"
  | "desktop.macos"
  | "desktop.aws";

export type LifeSyncModuleManifest = {
  id: string;
  version: string;
  displayName: string;
  description: string;
  owner: "core" | "community";
  status: "experimental" | "beta" | "stable" | "internal";
  route: string;
  icon: string;
  capabilities: ModuleCapability[];
  dataKinds: string[];
  defaultEnabled: boolean;
  minAppVersion: string;
  dependsOn: string[];
};
```

### Regra importante

O manifesto descreve o modulo. O manifesto nao contem logica de UI nem chamadas de infra.

## Passo 2 - Criar um registro unico de modulos

Hoje existem listas paralelas de addons. O objetivo e centralizar a descoberta em um unico registro.

### Estado desejado

Um registro central lista todos os modulos aprovados:
- modulos core;
- modulos community;
- metadados necessarios para exibicao;
- funcao de carregamento lazy.

### Exemplo de contrato de registro

```ts
export type LifeSyncModuleDefinition = {
  manifest: LifeSyncModuleManifest;
  load: () => Promise<{ default: React.ComponentType }>;
};
```

### Exemplo de registro

```ts
export const moduleRegistry: LifeSyncModuleDefinition[] = [
  {
    manifest: financesManifest,
    load: () => import("@/modules/finances"),
  },
  {
    manifest: awsManifest,
    load: () => import("@/modules/aws"),
  },
];
```

### Impacto direto no repo atual

Refatoracoes recomendadas:
- substituir `src/lib/addons.ts` por `src/modules/registry.ts`;
- remover o `if` em `src/pages/AddonPage/index.tsx`;
- fazer o `AddonPage` resolver o modulo pelo `registry`;
- manter `src/hooks/use-addons.tsx` focado apenas em instalacao/habilitacao, nao em catalogo.

## Passo 3 - Separar shell, contrato e implementacao

O shell nao deve importar o codigo de todos os modulos diretamente.

Separacao recomendada:
- `module manifest`: metadados;
- `module entry`: componente raiz do modulo;
- `module services`: adaptadores e chamadas ao core;
- `module storage`: tipos e chaves locais;
- `module migrations`: evolucao de schema do modulo.

### Estrutura sugerida

```text
src/
  modules/
    registry.ts
    core/
      finances/
        manifest.ts
        index.tsx
        routes.tsx
        services.ts
        schema.ts
        migrations.ts
      aws/
        manifest.ts
        index.tsx
        routes.tsx
    community/
      habit-tracker/
        manifest.ts
        index.tsx
        routes.tsx
        services.ts
        schema.ts
```

### Regra de fronteira

Modulo nao pode importar arquivos privados de outro modulo. Comunicacao entre modulos deve acontecer por:
- `dataKinds` compartilhados e documentados;
- APIs do core;
- contratos expostos pelo SDK.

## Passo 4 - Adotar lazy loading para todos os modulos

Este passo vem antes de comunidade porque reduz o custo de build e boot do app.

### Objetivo

Evitar que a tela inicial carregue codigo de todos os modulos.

### Implementacao recomendada

- usar `React.lazy` ou `import()` por modulo;
- manter fallback de loading por rota;
- carregar apenas manifestos no bootstrap;
- carregar a implementacao do modulo somente quando o usuario entra na rota.

### Resultado esperado

- bundle inicial menor;
- rebuild menos doloroso;
- adicao de novos modulos sem inflar o startup imediatamente;
- base pronta para dezenas de modulos sem shell monolitico.

## Passo 5 - Criar namespaces de dados por modulo

Se a comunidade for participar, o app precisa de padrao de armazenamento por modulo.

### Regra

Todo modulo declara os `dataKinds` que possui. Exemplos:
- `finances.transaction.v1`
- `files.folder.v1`
- `aws.account.v1`
- `community.habit-tracker.habit.v1`

### Convencao recomendada

```text
<dominio>.<entidade>.v<versao>
```

Exemplos:
- `finances.transaction.v1`
- `macos.content-rule.v1`
- `community.bookshelf.book.v1`

### Beneficios

- migracoes mais simples;
- sync previsivel;
- ownership claro;
- revisao tecnica mais facil.

### Regras adicionais

- cada `kind` precisa ter schema documentado;
- cada modulo precisa manter backward compatibility ou migracao;
- modulo comunitario nao cria `kind` sem prefixo claro;
- `community.` pode ser usado no inicio para identificar modulos externos ao time principal.

## Passo 6 - Criar um SDK minimo para autores de modulos

Sem SDK, cada contribuicao vai reinventar padrao.

### O SDK precisa resolver

- tipos base de manifesto;
- helper para registro de modulo;
- wrappers de acesso ao core;
- helpers de permissao/capabilities;
- helpers de migracao;
- utilitarios de teste;
- template de tela e layout base.

### Estrutura sugerida

```text
src/module-sdk/
  manifest.ts
  registry.ts
  capabilities.ts
  core-client.ts
  migrations.ts
  testing.ts
  ui.tsx
```

### Exemplo de API

```ts
export function defineModule(definition: LifeSyncModuleDefinition) {
  return definition;
}
```

### O que nao colocar no SDK no inicio

- sistema complexo de plugins dinamicos;
- networking arbitrario;
- execucao de codigo remoto;
- APIs nao versionadas.

## Passo 7 - Criar um template oficial de modulo

Se a meta e comunidade, o template oficial e obrigatorio.

### O template deve incluir

- manifesto;
- componente raiz;
- rota;
- schema de dados;
- fixture de teste;
- README do modulo;
- checklist de PR.

### Estrutura do template

```text
templates/module-template/
  manifest.ts
  index.tsx
  routes.tsx
  schema.ts
  migrations.ts
  README.md
  __tests__/
    smoke.test.tsx
```

### Exemplo de README do modulo

O README do template deve responder:
- o que o modulo faz;
- quais dados cria;
- quais capabilities usa;
- quais dependencias possui;
- como testar;
- riscos conhecidos.

## Passo 8 - Criar um modulo exemplo completo

Nao basta template vazio. E preciso um exemplo de verdade.

### Melhor tipo de exemplo

Escolher um modulo pequeno e autocontido. Exemplo:
- `habit-tracker`
- `bookmarks`
- `meal-planner-lite`

Evitar como primeiro exemplo:
- AWS
- Files
- macOS integrations
- qualquer modulo que exija bridge nativa ou superficie de seguranca maior

### O exemplo deve mostrar

- manifesto completo;
- rota carregada via `registry`;
- uso de `core records`;
- persistencia de `kind` versionado;
- um teste simples;
- um mini fluxo de migracao.

## Passo 9 - Definir regras de capabilities e permissoes

Se a comunidade vai contribuir, a release precisa deixar claro o que cada modulo pode fazer.

### Capabilities iniciais sugeridas

- `core.records.read`
- `core.records.write`
- `core.files.read`
- `core.files.write`
- `sync.participate`
- `desktop.macos`
- `desktop.aws`
- `ui.settings.entry`

### Regras

- modulo so declara capabilities que realmente usa;
- capabilities sensiveis exigem revisao mais rigorosa;
- modulo comunitario nao recebe acesso nativo por default;
- qualquer bridge Electron ou macOS deve ser isolada e revisada pelo mantenedor.

### UI futura desejada

No medio prazo, o app pode mostrar:
- quais capacidades um modulo usa;
- quais `dataKinds` ele cria;
- se e `core` ou `community`;
- status `experimental`, `beta` ou `stable`.

## Passo 10 - Definir governanca de contribuicoes

Aqui esta a parte importante para comunidade sem caos.

### Modelo recomendado no inicio

Contribuicao via pull request no repositorio oficial.

### Fluxo do autor

1. Autor abre uma issue de proposta de modulo.
2. A proposta descreve objetivo, dados, capabilities e UX.
3. O maintainer aprova ou pede ajuste de escopo.
4. Autor cria o modulo usando o template oficial.
5. Autor adiciona testes minimos e README do modulo.
6. Autor abre PR.
7. O time revisa arquitetura, UX, seguranca e manutencao.
8. Se aprovado, o modulo entra no app oficial.

### Itens obrigatorios no PR

- manifesto valido;
- capabilities justificadas;
- `dataKinds` documentados;
- testes minimos;
- changelog do modulo;
- screenshot ou video curto da UX;
- README do modulo;
- nenhuma dependencia desnecessaria.

### Criterios de rejeicao

- modulo generico demais sem recorte claro;
- acesso nativo sem necessidade;
- estado global acoplado ao shell;
- schema sem versionamento;
- UX inconsistente com o app;
- dependencia pesada sem justificativa;
- falta de testes.

## Passo 11 - Definir ownership e manutencao

Modulo comunitario sem dono vira passivo rapidamente.

### Regras recomendadas

- todo modulo tem pelo menos um maintainer;
- manifesto guarda `owner` ou `maintainers`;
- modulo sem manutencao pode ser marcado como `deprecated`;
- modulo quebrado pode ser removido de release futura;
- mudancas de contrato do shell exigem plano de compatibilidade.

### Exemplo de campos extras no manifesto

```ts
type LifeSyncModuleManifest = {
  id: string;
  version: string;
  displayName: string;
  owner: "core" | "community";
  maintainers: string[];
  status: "experimental" | "beta" | "stable" | "deprecated";
  // ...
};
```

## Passo 12 - Versionar a API entre shell e modulo

Se o contrato nao for versionado, cada refactor do app pode quebrar modulos.

### Recomendacao

Criar uma versao de plataforma para modulos.

Exemplo:

```ts
export const MODULE_API_VERSION = "1";
```

Cada modulo declara compatibilidade:

```ts
type LifeSyncModuleManifest = {
  apiVersion: "1";
  minAppVersion: string;
  // ...
};
```

### Regra

Mudou contrato do SDK ou do shell:
- ou mantem compatibilidade;
- ou sobe `apiVersion`;
- ou fornece adaptador temporario.

## Passo 13 - Organizar o repositorio para contribuicao

Uma estrutura sugerida para o momento em que a comunidade entrar:

```text
docs/
  community-modules-playbook.md
  module-author-guide.md
src/
  module-sdk/
  modules/
    core/
    community/
templates/
  module-template/
examples/
  habit-tracker/
```

Arquivos extras recomendados:
- `CONTRIBUTING.md`
- `CODE_OF_CONDUCT.md`
- `SECURITY.md`
- `docs/module-review-checklist.md`

## Passo 14 - Decidir o nivel de open source

Abrir o codigo ajuda, mas nao e obrigatorio para comecar.

### Opcao A - Repo fechado + contribuicoes so do time

Nao resolve comunidade. So manter se ainda estiver muito cedo.

### Opcao B - Repo aberto, release oficial curada

Melhor opcao inicial para comunidade.

Modelo:
- core e shell publicos;
- PRs aceitos com curadoria;
- release oficial continua montada por voce;
- modulos entram no app apenas apos revisao.

### Opcao C - SDK publico, shell principal sob controle

Tambem e valida se voce quiser abrir menos superficie no inicio.

Modelo:
- SDK, templates e exemplos ficam publicos;
- repositorio principal pode continuar fechado ou semiaberto;
- comunidade consegue preparar modulos, mas a entrada na release ainda depende de voce.

### Recomendacao pratica

Se o objetivo for participacao real:
- abrir pelo menos o shell, o SDK e os exemplos faz mais sentido;
- manter a distribuicao e a curadoria da release sob seu controle.

Nao copiar o modelo WordPress. O alvo aqui e mais proximo de:
- plataforma curada;
- fronteira de extensao;
- codigo aberto com governanca;
- release oficial confiavel.

## Passo 15 - Definir licenca e politica de contribuicao

Sem isso, contribuicao externa fica juridicamente e operacionalmente confusa.

### Pontos a definir

- licenca do repositorio;
- se aceita CLA ou DCO;
- politica de copyright;
- politica de seguranca para disclosure;
- politica para remocao de modulo inativo.

### Direcao simples

No inicio:
- uma licenca permissiva ou copyleft, conforme sua estrategia;
- DCO ou CLA leve;
- `SECURITY.md` claro;
- `CONTRIBUTING.md` com o fluxo de proposta e PR.

## Passo 16 - Criar um checklist de review de modulo

Review de modulo precisa ser sistematico.

### Checklist tecnico

- manifesto valido;
- rota nao conflita com outra;
- codigo usa apenas APIs publicas do SDK;
- `dataKinds` versionados;
- migracao definida quando necessario;
- lazy loading funcional;
- testes minimos passando;
- sem side effects no import do modulo.

### Checklist de produto

- problema do usuario e claro;
- modulo tem recorte definido;
- UX cabe no app;
- textos e estados vazios estao bons;
- nao duplica modulo ja existente.

### Checklist de seguranca

- capabilities coerentes;
- sem acesso nativo desnecessario;
- sem execucao remota;
- sem armazenamento inseguro de segredo;
- sem quebra de isolamento entre modulos.

## Passo 17 - Definir a esteira de release para modulos comunitarios

Mesmo modulos internos precisam de algum controle de release.

### Modelo inicial

Todos os modulos aprovados entram na release oficial.

Estados sugeridos:
- `experimental`
- `beta`
- `stable`
- `deprecated`

### Regras de release

- modulo novo entra como `experimental`;
- precisa de tempo de uso real antes de virar `beta`;
- so vira `stable` quando o contrato e a UX estiverem maduros;
- modulo quebrado ou sem maintainer pode voltar para `experimental` ou `deprecated`.

## Passo 18 - Roadmap recomendado

### Fase 1 - Base arquitetural

Objetivo:
- remover acoplamento atual do shell.

Entregas:
- `registry` unico;
- lazy loading de modulos;
- manifesto tipado;
- remocao de `if` manual por modulo em `AddonPage`.

### Fase 2 - SDK interno

Objetivo:
- padronizar como um modulo nasce.

Entregas:
- `src/module-sdk/`;
- helper `defineModule`;
- capabilities base;
- template de modulo;
- exemplo funcional pequeno.

### Fase 3 - Fluxo de contribuicao

Objetivo:
- permitir PRs de modulos com baixo atrito.

Entregas:
- `CONTRIBUTING.md`;
- `module-author-guide.md`;
- checklist de review;
- pasta `src/modules/community/`.

### Fase 4 - Abertura controlada

Objetivo:
- abrir o projeto sem perder qualidade.

Entregas:
- repositorio publico ou parcialmente publico;
- licenca definida;
- governance minima;
- backlog de modulos candidatos.

### Fase 5 - Biblioteca curada

Objetivo:
- separar melhor modulos oficiais e comunitarios.

Entregas:
- catalogo interno com status por modulo;
- ownership visivel;
- compatibilidade mais formal entre app e modulos.

## Decisoes que voce pode tomar agora

Se quiser seguir a direcao deste documento, estas sao as decisoes mais importantes para tomar agora:

1. Continuar sem plugins externos e sem codigo remoto.
2. Refatorar o app para `registry + lazy loading`.
3. Criar manifesto tipado de modulo.
4. Criar um SDK minimo interno.
5. Preparar um template e um exemplo real.
6. Aceitar comunidade primeiro por PR, nao por instalacao externa.
7. Abrir o codigo quando a fronteira de modulo estiver pronta, nao antes.

## Sugestao de implementacao neste repo

Sequencia pragmatica para este projeto:

1. Criar `src/modules/registry.ts`.
2. Migrar o conteudo de `src/lib/addons.ts` para manifestos por modulo.
3. Refatorar `src/pages/AddonPage/index.tsx` para resolver modulo pelo registro.
4. Aplicar lazy loading em todos os modulos.
5. Criar `src/module-sdk/` com contratos minimos.
6. Criar `templates/module-template/`.
7. Criar `examples/habit-tracker/` ou modulo equivalente pequeno.
8. Adicionar `docs/module-author-guide.md`.
9. Adicionar `CONTRIBUTING.md` com fluxo de proposta de modulo.
10. So depois discutir abertura maior do repositorio.

## Recomendacao final

O melhor caminho para o LifeSync nao e virar um sistema aberto de plugins agora. O melhor caminho e virar uma plataforma curada de modulos.

Traduzindo para a pratica:
- arquitetura de modulo primeiro;
- SDK e template depois;
- contribuicao por PR em seguida;
- abertura do codigo no timing certo;
- plugins externos apenas se um dia a plataforma provar que consegue sustentar compatibilidade, seguranca e governanca.

Se essa direcao for seguida, voce ganha participacao da comunidade sem herdar o caos operacional de um ecossistema de plugins cedo demais.
