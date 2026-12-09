import { Migration } from "@medusajs/framework/mikro-orm/migrations";
export class Migration20261125010003UploadOrphans extends Migration {
  async up(): Promise<void> {
    this.addSql(`create table if not exists "manta_document_upload_orphan" (
      "id" text primary key, "job_id" text not null, "attempt_id" text not null, "file_id" text not null,
      "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null
    );`);
    this.addSql(
      'CREATE INDEX IF NOT EXISTS "IDX_manta_document_upload_orphan_deleted_at" ON "manta_document_upload_orphan" ("deleted_at") WHERE deleted_at IS NULL;',
    );
    this.addSql(
      'CREATE UNIQUE INDEX IF NOT EXISTS "IDX_document_upload_orphan_attempt" ON "manta_document_upload_orphan" ("job_id", "attempt_id", "file_id") WHERE deleted_at IS NULL;',
    );
  }
  async down(): Promise<void> {
    /* Preserve recovery records for external uploads. */
  }
}
