import { Migration } from "@medusajs/framework/mikro-orm/migrations";
export class Migration20261209010001DocumentTags extends Migration {
  async up(): Promise<void> {
    this.addSql(`alter table "manta_document_job" add column if not exists "tags" text[] not null default '{}';`);
    this.addSql(`create index if not exists "IDX_document_job_tags" on "manta_document_job" using gin ("tags") where deleted_at is null;`);
  }
  async down(): Promise<void> {
    /* Preserve classification and document history on rollback. */
  }
}
