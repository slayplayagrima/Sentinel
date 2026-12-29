# Sentinel

AI Agent Governance & Observability Platform.

The repository currently contains the project structure and development tooling only. There is no authentication, database, queue or product feature yet.

## Structure

```text
sentinel/
├── apps/
│   ├── web/        Next.js frontend (App Router)
│   ├── gateway/    Fastify API gateway
│   └── worker/     Background worker process
├── packages/
│   ├── config/     Shared TypeScript and ESLint configuration
│   ├── database/   Reserved for the Prisma schema and client
│   └── shared/     Reserved for types and contracts used by several apps
├── package.json         Root scripts
└── pnpm-workspace.yaml  Workspace list and shared dependency versions
```

The three applications are separate processes. Each one can be started, built and deployed without the others. Code moves into `packages/` only when more than one application needs it.

## Requirements

- Node.js 24 LTS is recommended (`.nvmrc`). The minimum is 22.13.
- pnpm. The exact version is pinned by `packageManager` in `package.json`. To install it, run `npm install --global pnpm@12.30.1`.

PostgreSQL and Redis are not needed yet.

## Setup

```sh
pnpm install
pnpm dev
```

The applications start without `.env` files because every setting has a default. To change a setting, copy the example and edit the copy:

```sh
cp apps/gateway/.env.example apps/gateway/.env
cp apps/worker/.env.example apps/worker/.env
```

Git ignores `.env` files. Never put a real secret in a `.env.example` file.

## Local URLs

| Application | URL                            | Expected response                     |
| ----------- | ------------------------------ | ------------------------------------- |
| Web         | <http://localhost:3000>        | The Sentinel home page                |
| Gateway     | <http://localhost:4000/health> | `{"status":"ok","service":"gateway"}` |
| Worker      | <http://localhost:4001/health> | `{"status":"ok","service":"worker"}`  |

The health checks report only that the process is running. They do not check a database or Redis.

## Commands

Run these from the repository root.

| Command                                               | Purpose                                             |
| ----------------------------------------------------- | --------------------------------------------------- |
| `pnpm dev`                                            | Start all three applications and reload on changes  |
| `pnpm dev:web`, `pnpm dev:gateway`, `pnpm dev:worker` | Start one application                               |
| `pnpm build`                                          | Build all applications                              |
| `pnpm start`                                          | Run all built applications (run `pnpm build` first) |
| `pnpm start:web`, `start:gateway`, `start:worker`     | Run one built application                           |
| `pnpm typecheck`                                      | Check types                                         |
| `pnpm lint`                                           | Run ESLint                                          |
| `pnpm format`                                         | Format all files with Prettier                      |
| `pnpm check`                                          | Run the format check, lint, type-check and build    |

To add a dependency to one application, name its workspace:

```sh
pnpm --filter @sentinel/gateway add <package>
```
