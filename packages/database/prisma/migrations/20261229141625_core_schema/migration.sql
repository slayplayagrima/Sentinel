-- CreateEnum
CREATE TYPE "membership_role" AS ENUM ('OWNER', 'ADMIN', 'MEMBER');

-- CreateEnum
CREATE TYPE "execution_status" AS ENUM ('RUNNING', 'SUCCEEDED', 'FAILED');

-- CreateEnum
CREATE TYPE "budget_period" AS ENUM ('DAILY', 'WEEKLY', 'MONTHLY');

-- CreateEnum
CREATE TYPE "approval_status" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "display_name" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "memberships" (
    "workspace_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" "membership_role" NOT NULL DEFAULT 'MEMBER',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "memberships_pkey" PRIMARY KEY ("workspace_id","user_id")
);

-- CreateTable
CREATE TABLE "api_keys" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "key_prefix" TEXT NOT NULL,
    "key_hash" BYTEA NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_used_at" TIMESTAMPTZ(3),
    "expires_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),

    CONSTRAINT "api_keys_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "provider_configs" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "encrypted_credential" BYTEA NOT NULL,
    "credential_nonce" BYTEA NOT NULL,
    "credential_auth_tag" BYTEA NOT NULL,
    "encryption_key_version" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "provider_configs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "policies" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "type" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "config" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "traces" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "api_key_id" UUID,
    "request_id" TEXT NOT NULL,
    "provider" TEXT,
    "model" TEXT,
    "status" "execution_status" NOT NULL DEFAULT 'RUNNING',
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMPTZ(3),
    "latency_ms" INTEGER,
    "input_tokens" INTEGER,
    "output_tokens" INTEGER,
    "error_code" TEXT,
    "error_message" TEXT,
    "metadata" JSONB,

    CONSTRAINT "traces_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "spans" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "trace_id" UUID NOT NULL,
    "parent_span_id" UUID,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "status" "execution_status" NOT NULL DEFAULT 'RUNNING',
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMPTZ(3),
    "duration_ms" INTEGER,
    "error_message" TEXT,
    "metadata" JSONB,

    CONSTRAINT "spans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "budgets" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "period" "budget_period" NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "budgets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "usage_records" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "trace_id" UUID,
    "idempotency_key" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "input_tokens" INTEGER NOT NULL,
    "output_tokens" INTEGER NOT NULL,
    "cost" DECIMAL(20,10) NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "usage_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_requests" (
    "id" UUID NOT NULL,
    "workspace_id" UUID NOT NULL,
    "trace_id" UUID,
    "action" TEXT NOT NULL,
    "tool_name" TEXT,
    "payload" JSONB NOT NULL,
    "status" "approval_status" NOT NULL DEFAULT 'PENDING',
    "decided_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_at" TIMESTAMPTZ(3),
    "expires_at" TIMESTAMPTZ(3),

    CONSTRAINT "approval_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "memberships_user_id_idx" ON "memberships"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "api_keys_key_hash_key" ON "api_keys"("key_hash");

-- CreateIndex
CREATE UNIQUE INDEX "api_keys_workspace_id_id_key" ON "api_keys"("workspace_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "provider_configs_workspace_id_provider_name_key" ON "provider_configs"("workspace_id", "provider", "name");

-- CreateIndex
CREATE INDEX "policies_workspace_id_enabled_priority_idx" ON "policies"("workspace_id", "enabled", "priority");

-- CreateIndex
CREATE UNIQUE INDEX "policies_workspace_id_name_key" ON "policies"("workspace_id", "name");

-- CreateIndex
CREATE INDEX "traces_workspace_id_started_at_idx" ON "traces"("workspace_id", "started_at");

-- CreateIndex
CREATE INDEX "traces_workspace_id_status_started_at_idx" ON "traces"("workspace_id", "status", "started_at");

-- CreateIndex
CREATE INDEX "traces_workspace_id_api_key_id_started_at_idx" ON "traces"("workspace_id", "api_key_id", "started_at");

-- CreateIndex
CREATE UNIQUE INDEX "traces_workspace_id_id_key" ON "traces"("workspace_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "traces_workspace_id_request_id_key" ON "traces"("workspace_id", "request_id");

-- CreateIndex
CREATE INDEX "spans_trace_id_started_at_idx" ON "spans"("trace_id", "started_at");

-- CreateIndex
CREATE UNIQUE INDEX "spans_trace_id_id_key" ON "spans"("trace_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "budgets_workspace_id_currency_period_key" ON "budgets"("workspace_id", "currency", "period");

-- CreateIndex
CREATE INDEX "usage_records_workspace_id_occurred_at_idx" ON "usage_records"("workspace_id", "occurred_at");

-- CreateIndex
CREATE INDEX "usage_records_workspace_id_trace_id_idx" ON "usage_records"("workspace_id", "trace_id");

-- CreateIndex
CREATE UNIQUE INDEX "usage_records_workspace_id_idempotency_key_key" ON "usage_records"("workspace_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "approval_requests_workspace_id_status_created_at_idx" ON "approval_requests"("workspace_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "approval_requests_workspace_id_trace_id_idx" ON "approval_requests"("workspace_id", "trace_id");

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "provider_configs" ADD CONSTRAINT "provider_configs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "policies" ADD CONSTRAINT "policies_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "traces" ADD CONSTRAINT "traces_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "traces" ADD CONSTRAINT "traces_workspace_id_api_key_id_fkey" FOREIGN KEY ("workspace_id", "api_key_id") REFERENCES "api_keys"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "spans" ADD CONSTRAINT "spans_workspace_id_trace_id_fkey" FOREIGN KEY ("workspace_id", "trace_id") REFERENCES "traces"("workspace_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "spans" ADD CONSTRAINT "spans_trace_id_parent_span_id_fkey" FOREIGN KEY ("trace_id", "parent_span_id") REFERENCES "spans"("trace_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "budgets" ADD CONSTRAINT "budgets_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "usage_records" ADD CONSTRAINT "usage_records_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "usage_records" ADD CONSTRAINT "usage_records_workspace_id_trace_id_fkey" FOREIGN KEY ("workspace_id", "trace_id") REFERENCES "traces"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_workspace_id_trace_id_fkey" FOREIGN KEY ("workspace_id", "trace_id") REFERENCES "traces"("workspace_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Written by hand from here on, because schema.prisma cannot express CHECK constraints.

-- "Ana@Example.com" and "ana@example.com" are the same person, so only one form is allowed.
ALTER TABLE "users"
  ADD CONSTRAINT "users_email_check" CHECK ("email" <> '' AND "email" = lower(btrim("email")));

-- The length limits make it hard to store a complete key by mistake.
ALTER TABLE "api_keys"
  ADD CONSTRAINT "api_keys_key_prefix_check" CHECK (char_length("key_prefix") BETWEEN 1 AND 16),
  ADD CONSTRAINT "api_keys_key_hash_check" CHECK (octet_length("key_hash") = 32),
  ADD CONSTRAINT "api_keys_expires_at_check" CHECK ("expires_at" > "created_at");

-- 12 to 24 bytes and 16 bytes fit AES-256-GCM and XChaCha20-Poly1305.
ALTER TABLE "provider_configs"
  ADD CONSTRAINT "provider_configs_provider_check" CHECK ("provider" ~ '^[a-z0-9][a-z0-9_-]*$'),
  ADD CONSTRAINT "provider_configs_encrypted_credential_check" CHECK (octet_length("encrypted_credential") > 0),
  ADD CONSTRAINT "provider_configs_credential_nonce_check" CHECK (octet_length("credential_nonce") BETWEEN 12 AND 24),
  ADD CONSTRAINT "provider_configs_credential_auth_tag_check" CHECK (octet_length("credential_auth_tag") = 16),
  ADD CONSTRAINT "provider_configs_encryption_key_version_check" CHECK ("encryption_key_version" > 0);

ALTER TABLE "policies"
  ADD CONSTRAINT "policies_type_check" CHECK ("type" ~ '^[a-z][a-z0-9_]*$'),
  ADD CONSTRAINT "policies_config_check" CHECK (jsonb_typeof("config") = 'object');

-- Only a running trace or span has no end.
ALTER TABLE "traces"
  ADD CONSTRAINT "traces_status_check" CHECK (("status" = 'RUNNING') = ("ended_at" IS NULL)),
  ADD CONSTRAINT "traces_ended_at_check" CHECK ("ended_at" >= "started_at"),
  ADD CONSTRAINT "traces_latency_ms_check" CHECK ("latency_ms" >= 0),
  ADD CONSTRAINT "traces_tokens_check" CHECK ("input_tokens" >= 0 AND "output_tokens" >= 0);

ALTER TABLE "spans"
  ADD CONSTRAINT "spans_parent_span_id_check" CHECK ("parent_span_id" <> "id"),
  ADD CONSTRAINT "spans_type_check" CHECK ("type" ~ '^[a-z][a-z0-9_]*$'),
  ADD CONSTRAINT "spans_status_check" CHECK (("status" = 'RUNNING') = ("ended_at" IS NULL)),
  ADD CONSTRAINT "spans_ended_at_check" CHECK ("ended_at" >= "started_at"),
  ADD CONSTRAINT "spans_duration_ms_check" CHECK ("duration_ms" >= 0);

ALTER TABLE "budgets"
  ADD CONSTRAINT "budgets_amount_check" CHECK ("amount" > 0),
  ADD CONSTRAINT "budgets_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$');

ALTER TABLE "usage_records"
  ADD CONSTRAINT "usage_records_idempotency_key_check" CHECK ("idempotency_key" <> ''),
  ADD CONSTRAINT "usage_records_tokens_check" CHECK ("input_tokens" >= 0 AND "output_tokens" >= 0),
  ADD CONSTRAINT "usage_records_cost_check" CHECK ("cost" >= 0),
  ADD CONSTRAINT "usage_records_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$');

-- Approved and rejected requests have a decision time. Open and expired ones do not.
-- Which status may follow which is left to the application.
ALTER TABLE "approval_requests"
  ADD CONSTRAINT "approval_requests_payload_check" CHECK (jsonb_typeof("payload") = 'object'),
  ADD CONSTRAINT "approval_requests_decided_at_check" CHECK (("status" IN ('APPROVED', 'REJECTED')) = ("decided_at" IS NOT NULL)),
  ADD CONSTRAINT "approval_requests_decided_by_id_check" CHECK ("decided_by_id" IS NULL OR "decided_at" IS NOT NULL),
  ADD CONSTRAINT "approval_requests_expires_at_check" CHECK ("expires_at" > "created_at");
