# Contributing

Thanks for contributing to LifeSync.

## Scope

We accept contributions for:

- New or improved modules.
- UI/UX improvements.
- Core reliability and sync behavior.
- Tests and documentation.

The project keeps a curated architecture, so larger changes may require design review before merge.

## Development Setup

1. Install dependencies:
   - Node.js 20+
   - npm 10+
   - Go 1.24+
2. Install project packages:
   - `npm ci`
3. Run locally:
   - Desktop: `npm run dev:desktop`
   - Web: `npm run dev:web`
   - Core: `npm run dev:core`

## Before Opening a PR

Run:

- `npm run lint`
- `npm run test`
- `npm run build:web`
- `cd core && go test ./...`

If your change touches desktop packaging, also run:

- `npm run build:electron`

## Pull Request Guidelines

- Keep PRs focused and small.
- Describe the user problem and the chosen solution.
- Include screenshots/logs for UI or behavior changes.
- Update docs when behavior or architecture changes.
- Do not commit secrets, local data, or build artifacts.

## Module Development Rules

The app uses a central registry at `src/modules/registry.ts`.

Each module must provide:

- `manifest.ts`
- `index.tsx`

Reference contracts:

- `src/module-sdk/manifest.ts`
- `src/module-sdk/registry.ts`

Community module starter:

- `src/modules/community/template/manifest.ts`
- `src/modules/community/template/index.tsx`

To create a new community module:

1. Copy `src/modules/community/template/` to `src/modules/community/<module-id>/`.
2. Update `manifest.ts` fields:
   - `id`
   - `displayName`
   - `description`
   - `route`
   - `capabilities`
   - `dataKinds`
   - `owner: "community"`
3. Implement `index.tsx`.
4. Register the module in `src/modules/registry.ts`.
5. Add tests for non-trivial logic.

Module design constraints:

- Manifest files define metadata only.
- Keep module data namespaced.
- Do not import private internals from other modules.
- Keep capabilities minimal and explicit.
- Prefer core-mediated access for sensitive operations.

## What Is Not Accepted (Current Phase)

- Runtime-downloaded arbitrary plugins.
- Arbitrary code execution in the renderer.
- Modules without manifest or registry entry.
- Changes that tightly couple shell internals to one feature.

## Community Standards

By participating, you agree to follow [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
