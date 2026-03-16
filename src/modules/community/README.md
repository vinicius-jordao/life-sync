# Community Modules

Esta pasta existe para modulos mantidos pela comunidade que entram no app oficial via PR.

Regras praticas:
- cada modulo comunitario deve ter `manifest.ts` e `index.tsx`;
- o manifesto deve usar `owner: "community"`;
- o modulo nao entra automaticamente no app: ele precisa ser registrado em `src/modules/registry.ts`;
- o shell principal continua sob curadoria do repositorio oficial;
- se o modulo for apenas um rascunho inicial, copie `template/` e adapte.

Fluxo recomendado:
1. copiar `src/modules/community/template/`;
2. renomear a pasta para o id do modulo;
3. ajustar `manifest.ts`;
4. implementar `index.tsx`;
5. registrar o modulo em `src/modules/registry.ts`;
6. abrir PR seguindo `CONTRIBUTING.md`.
