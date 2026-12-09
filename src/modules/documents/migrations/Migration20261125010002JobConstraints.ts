import { Migration } from "@medusajs/framework/mikro-orm/migrations";
export class Migration20261125010002JobConstraints extends Migration {
  async up(): Promise<void> {
    this.addSql(
      'CREATE INDEX IF NOT EXISTS "IDX_manta_document_job_deleted_at" ON "manta_document_job" ("deleted_at") WHERE deleted_at IS NULL;',
    );
    this.addSql(`do $$ begin
      if not exists (select 1 from pg_constraint where conname = 'manta_document_job_access_check' and conrelid = 'manta_document_job'::regclass) then
        alter table "manta_document_job" add constraint "manta_document_job_access_check" check ("access" in ('public', 'private'));
      end if;
      if not exists (select 1 from pg_constraint where conname = 'manta_document_job_status_check' and conrelid = 'manta_document_job'::regclass) then
        alter table "manta_document_job" add constraint "manta_document_job_status_check" check ("status" in ('queued', 'running', 'uploading', 'ready', 'failed', 'cancelled'));
      end if;
    end $$;`);
  }
  async down(): Promise<void> {
    /* Keep validation and indexes with retained job history. */
  }
}
