import { Migration } from "@medusajs/framework/mikro-orm/migrations";
export class Migration20261208010000DocumentContinuations extends Migration {
  async up(): Promise<void> {
    this.addSql(`create table if not exists "manta_document_continuation" (
      "id" text primary key, "job_id" text not null, "continuation_key" text not null,
      "workflow_id" text not null, "transaction_id" text not null, "step_id" text not null,
      "status" text not null default 'pending' check ("status" in ('pending', 'acknowledged')),
      "acknowledged_at" timestamptz null, "last_error" text null,
      "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null
    );`);
    this.addSql(
      'CREATE INDEX IF NOT EXISTS "IDX_manta_document_continuation_deleted_at" ON "manta_document_continuation" ("deleted_at") WHERE deleted_at IS NULL;',
    );
    this.addSql(
      'CREATE UNIQUE INDEX IF NOT EXISTS "IDX_document_continuation_key" ON "manta_document_continuation" ("continuation_key") WHERE deleted_at IS NULL;',
    );
    this.addSql(
      'CREATE INDEX IF NOT EXISTS "IDX_document_continuation_pending" ON "manta_document_continuation" ("status", "job_id") WHERE deleted_at IS NULL;',
    );
  }
  async down(): Promise<void> {
    /* Preserve durable parent continuation recovery records. */
  }
}
