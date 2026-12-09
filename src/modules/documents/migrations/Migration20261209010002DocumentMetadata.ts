import { Migration } from "@medusajs/framework/mikro-orm/migrations";
export class Migration20261209010002DocumentMetadata extends Migration {
  async up(): Promise<void> {
    this.addSql(`alter table "manta_document_job" add column if not exists "metadata" jsonb not null default '{}';`);
  }
  async down(): Promise<void> {
    /* Preserve generic application metadata and document history on rollback. */
  }
}
