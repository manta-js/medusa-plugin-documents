import { Migration } from "@medusajs/framework/mikro-orm/migrations";
export class Migration20261125010000DocumentJobs extends Migration {
  async up(): Promise<void> {
    this.addSql(`create table if not exists "manta_document_job" (
      "id" text primary key, "provider_id" text not null, "format" text not null, "filename" text not null,
      "input" jsonb not null, "owner_scope" text not null, "idempotency_key" text not null, "fingerprint" text not null,
      "source_ref" text null, "source_revision" text null, "access" text not null default 'private',
      "status" text not null default 'queued', "attempt_id" text null, "attempt_count" integer not null default 0,
      "progress" jsonb null, "checkpoint" jsonb null, "upload_file_id" text null, "file_id" text null, "mime_type" text null,
      "byte_size" integer null, "checksum" text null, "error_code" text null,
      "cancel_requested" boolean not null default false, "workflow_transaction_id" text null, "workflow_step_id" text null,
      "lease_expires_at" timestamptz null, "heartbeat_at" timestamptz null,
      "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null
    );`);
    this.addSql(
      `create unique index if not exists "IDX_document_job_request" on "manta_document_job" ("owner_scope", "idempotency_key") where deleted_at is null;`,
    );
    this.addSql(
      `create index if not exists "IDX_document_job_reconcile" on "manta_document_job" ("status", "lease_expires_at") where deleted_at is null;`,
    );
  }
  async down(): Promise<void> {
    /* Job history is deliberately preserved. */
  }
}
