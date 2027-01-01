# Sentinel

AI Agent Governance & Observability Platform.

The gateway authenticates agents by API key and forwards their chat requests to OpenAI. The web application and the worker have no product features yet.

## Structure

```text
sentinel/
├── apps/
│   ├── web/        Next.js frontend (App Router)
│   ├── gateway/    Fastify API gateway
│   └── worker/     Background worker process
├── packages/
│   ├── config/     Shared TypeScript and ESLint configuration
│   ├── database/   Prisma schema, migrations and the shared database client
│   └── shared/     Code used by several apps, currently the Redis client
├── docker-compose.yml   PostgreSQL and Redis for local development
├── package.json         Root scripts
└── pnpm-workspace.yaml  Workspace list and shared dependency versions
```

The three applications are separate processes. Each one can be started, built and deployed without the others. Code moves into `packages/` only when more than one application needs it.

## Requirements

- Node.js 24 LTS is recommended (`.nvmrc`). The minimum is 22.13.
- pnpm. The exact version is pinned by `packageManager` in `package.json`. To install it, run `npm install --global pnpm@12.30.1`, then `hash -r` so that the terminal finds the new version.
- Docker with Compose, for example Docker Desktop. It runs PostgreSQL and Redis, so neither has to be installed. Ports 5432 and 6379 must be free.

## Setup

```sh
pnpm install
cp .env.example .env
```

Replace every `change-me` in `.env`. For `CREDENTIAL_ENCRYPTION_KEYS`, use the output of `openssl rand -base64 32`. Then start PostgreSQL and Redis, create the tables and run the applications:

```sh
pnpm infra:up
pnpm db:deploy
pnpm dev
```

## Environment variables

Git ignores `.env` files. Never put a real secret in a `.env.example` file.

| File                           | Variables                                                                    | Read by                      |
| ------------------------------ | ---------------------------------------------------------------------------- | ---------------------------- |
| `.env`                         | `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `REDIS_PASSWORD`        | Docker Compose               |
| `.env`                         | `DATABASE_URL`                                                               | Database package, Prisma CLI |
| `.env`                         | `REDIS_URL`                                                                  | Redis client                 |
| `.env`                         | `CREDENTIAL_ENCRYPTION_KEYS`                                                 | Gateway                      |
| `apps/gateway/.env` (optional) | `HOST`, `PORT`, `LOG_LEVEL`, `PROVIDER_TIMEOUT_MS`, `STREAM_IDLE_TIMEOUT_MS` | Gateway                      |
| `apps/worker/.env` (optional)  | `HOST`, `PORT`                                                               | Worker                       |

The web application does not load the root `.env`. Next.js sends any variable that starts with `NEXT_PUBLIC_` to the browser, so never give a credential that prefix.

The gateway and the worker stop at startup if `DATABASE_URL` or `REDIS_URL` is missing. The gateway also stops if `CREDENTIAL_ENCRYPTION_KEYS` is missing or invalid. They start even when the databases themselves are down, because nothing connects until the first use.

Two optional settings can go in `.env`:

- `DATABASE_POOL_MAX` is the most PostgreSQL connections that one process opens. The default is 10.
- `DATABASE_STATEMENT_TIMEOUT_MS` is the longest that one query may run. The default is 30000.

PostgreSQL uses the `POSTGRES_*` values only when its volume is first created. Changing them later does not change an existing database.

## Infrastructure

| Command                           | Purpose                                                     |
| --------------------------------- | ----------------------------------------------------------- |
| `pnpm infra:up`                   | Start PostgreSQL and Redis, and wait until both are healthy |
| `pnpm infra:up redis`             | Start one service (`postgres` or `redis`)                   |
| `docker compose stop redis`       | Stop one service                                            |
| `pnpm infra:down`                 | Stop and remove the containers. The data stays.             |
| `pnpm infra:logs`                 | Follow the logs                                             |
| `pnpm db:generate`                | Generate Prisma Client                                      |
| `pnpm db:migrate --name <change>` | After a schema change, create a migration and apply it      |
| `pnpm db:deploy`                  | Apply existing migrations without creating new ones         |
| `pnpm db:check`                   | Check the PostgreSQL connection                             |
| `pnpm redis:check`                | Check the Redis connection                                  |
| `pnpm api-key create`             | Create an API key for a workspace                           |
| `pnpm api-key revoke`             | Revoke an API key                                           |
| `pnpm provider set`               | Save the OpenAI API key of a workspace, encrypted           |
| `pnpm provider remove`            | Remove it                                                   |

`docker compose down --volumes` also deletes all local data.

[packages/database/README.md](packages/database/README.md) describes the tables, workspace isolation and what happens when something is deleted.

[apps/gateway/README.md](apps/gateway/README.md) describes API keys, chat completions, provider credentials and their encryption.

## Shutdown and timeouts

On `SIGTERM` or `SIGINT`, the gateway and the worker stop accepting requests, finish the current ones, and then close Redis and PostgreSQL. After 8 seconds the process exits anyway, with exit code 1.

After a database restart both clients reconnect by themselves. Queries and commands that run during the outage fail and are not repeated.

| Limit                                                | Value | What happens                                        |
| ---------------------------------------------------- | ----- | --------------------------------------------------- |
| Finish HTTP requests and streams during shutdown     | 5 s   | Open client connections are cut off                 |
| Open a PostgreSQL connection, or wait for a free one | 5 s   | The query fails                                     |
| Run a PostgreSQL query                               | 30 s  | PostgreSQL cancels it                               |
| Wait for PostgreSQL to answer                        | 35 s  | The query fails and its connection is dropped       |
| Connect to Redis                                     | 10 s  | `connectRedis()` fails, and the client keeps trying |
| Run a Redis command, including time in the queue     | 5 s   | The command fails                                   |
| Close Redis                                          | 2 s   | The connection is dropped                           |

A Redis command that times out may still have run, for example an `INCR`. Repeat one only if running it twice is safe.

`pnpm test` checks this behaviour. It needs PostgreSQL and Redis running (`pnpm infra:up`).

## Production

This setup is for local development. In production, use separate credentials from a secret manager, encrypted connections (TLS), private networking, backups, and a database user with limited rights instead of the superuser that this image creates.

## Local URLs

| Application | URL                            | Expected response                     |
| ----------- | ------------------------------ | ------------------------------------- |
| Web         | <http://localhost:3000>        | The Sentinel home page                |
| Gateway     | <http://localhost:4000/health> | `{"status":"ok","service":"gateway"}` |
| Worker      | <http://localhost:4001/health> | `{"status":"ok","service":"worker"}`  |

The health checks report only that the process is running. They do not check PostgreSQL or Redis.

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
| `pnpm test`                                           | Run the tests (run `pnpm infra:up` first)           |
| `pnpm lint`                                           | Run ESLint                                          |
| `pnpm format`                                         | Format all files with Prettier                      |
| `pnpm check`                                          | Run the format check, lint, type-check and build    |

To add a dependency to one application, name its workspace:

```sh
pnpm --filter @sentinel/gateway add <package>
```
