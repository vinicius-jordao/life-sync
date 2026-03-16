# LifeSync

LifeSync is an offline-first personal data hub with a local Go core, Electron desktop shell, and React/TypeScript UI.

Status: experimental, but open for community contributions.

## Principles

- Local-first architecture.
- Privacy by default.
- Modular features through addons.
- Optional sync between devices.

## Tech Stack

- Core: Go
- UI: React + TypeScript
- Desktop: Electron
- Mobile: planned (Swift and Kotlin)

## Architecture

- `core/` runs locally (no central server required).
- `electron/` manages desktop runtime and secure bridge to the core.
- `src/` contains modular addon surfaces and app shell.
- Sync can run locally, peer-to-peer, or through relay setups.

## Encrypted Local Storage

- Local SQLite DB: `~/.lifehub-core/lifehub.db` (default path).
- Local key: `~/.lifehub-core/master.key` (32 bytes, mode `0600`).
- At-rest encryption: AES-256-GCM per record.

Core environment variables:

- `LIFEHUB_CORE_DATA_DIR`
- `LIFEHUB_CORE_DB_PATH`
- `LIFEHUB_CORE_KEY_PATH`
- `LIFEHUB_CORE_PORT`
- `LIFEHUB_CORE_HOST`

## Core API (local)

- `GET /health`
- `GET /addons`
- `GET /records?kind=<type>&limit=<n>`
- `POST /records`
- `GET /records/{id}`
- `GET /sync/config`
- `PUT /sync/config`
- `GET /sync/status`
- `POST /sync/run`

## Requirements

- Node.js 20+
- npm 10+
- Go 1.24+

## Quick Start

Install dependencies:

```bash
npm ci
```

Run full desktop app:

```bash
npm run dev:desktop
```

Run web only:

```bash
npm run dev:web
```

Run core only:

```bash
npm run dev:core
```

## Quality Commands

- `npm run lint`
- `npm run test`
- `npm run build:web`
- `cd core && go test ./...`

## Repository Layout

- `core/`: local API, storage, sync and relay logic.
- `electron/`: desktop process and preload bridge.
- `src/`: React UI and addon surfaces.
- `docs/`: architecture and rollout guides.
- `infra/terraform/relay/`: relay infrastructure IaC.

## Documentation

- [Community modules playbook](docs/community-modules-playbook.md)
- [Relay architecture](docs/relay-aws-architecture.md)
- [Relay EC2 deploy](docs/relay-ec2-deploy.md)
- [Desktop update strategy](docs/desktop-update-strategy.md)

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening PRs.

## Security

Read [SECURITY.md](SECURITY.md) for vulnerability reporting.

## Support

Read [SUPPORT.md](SUPPORT.md) for support channels.

## Code of Conduct

Read [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## License

This project is licensed under the MIT License. See [LICENSE](LICENSE).
