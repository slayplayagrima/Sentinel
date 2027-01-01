# Database

The Prisma schema, its migrations and the shared database client.

```mermaid
erDiagram
  User ||--o{ Membership : has
  Workspace ||--o{ Membership : has
  Workspace ||--o{ ApiKey : owns
  Workspace ||--o{ ProviderConfig : owns
  Workspace ||--o{ Policy : owns
  Workspace ||--o{ Budget : owns
  Workspace ||--o{ Trace : owns
  Workspace ||--o{ UsageRecord : owns
  Workspace ||--o{ ApprovalRequest : owns
  ApiKey |o--o{ Trace : "used by"
  Trace ||--o{ Span : contains
  Span |o--o{ Span : "parent of"
  Trace |o--o{ UsageRecord : "billed as"
  Trace |o--o{ ApprovalRequest : "asked for"
  User |o--o{ ApprovalRequest : decides
```

## Workspace isolation

Every table with customer data has a required `workspace_id`. References between these tables include it, for example `(workspace_id, trace_id)`, so PostgreSQL rejects a reference to a row of another workspace.

This does not protect reads. Every query must still filter by `workspaceId`.

Two rules are left to the application: the person who decides an approval request must be a member of its workspace, and every workspace should keep at least one owner.

## Deletion

| Delete          | Result                                                                                                                                                                     |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workspace       | Memberships, API keys, provider configs, policies and budgets go with it. Refused if it has traces, usage records or approval requests.                                    |
| User            | Memberships go with it. Refused if the user decided an approval request.                                                                                                   |
| API key         | Refused if it has traces. Set `revokedAt` instead.                                                                                                                         |
| Provider config | Always possible, so that a credential can really be removed.                                                                                                               |
| Trace           | Its spans go with it. Refused if a usage record or approval request points to it. To clean up old traces, first set `traceId` to `null` in those rows, in one transaction. |

## Sensitive data

- `ApiKey` holds only a prefix and a 32-byte hash. `ProviderConfig` holds only an encrypted credential. The gateway creates both (see [its README](../../apps/gateway/README.md)) and uses only the provider config with the name `default`.
- Do not put prompts, responses or credentials in `metadata`, `payload` or error messages. The database cannot check this.

## Changing the schema

1. Edit `prisma/schema.prisma`.
2. Run `pnpm db:migrate --name <change>`. Add `--create-only` to edit the SQL before it is applied.
3. Read the SQL. Look for `DROP` and for changes to existing columns.

Never edit a migration that has been applied. CHECK constraints are written by hand in the migrations, because Prisma cannot express them, so Prisma does not list them in the schema.

The tests create their own databases (`sentinel_test_…`) on the server in `DATABASE_URL` and delete them afterwards. The database user needs permission to create databases, which the user from `docker-compose.yml` has.
