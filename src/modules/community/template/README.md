# Community Module Template

Arquivos minimos:
- `manifest.ts`: identidade, rota, capacidades e `dataKinds`
- `index.tsx`: entrypoint do modulo

Checklist rapido:
- troque `community-template` por um id estavel;
- ajuste `route` para combinar com o id;
- declare apenas as capacidades que o modulo realmente precisa;
- declare `dataKinds` com namespace proprio;
- mantenha `owner: "community"`;
- registre o modulo em `src/modules/registry.ts` quando o PR estiver pronto para review.
