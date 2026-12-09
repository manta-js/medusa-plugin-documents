import { Migration } from "@medusajs/framework/mikro-orm/migrations";
export class Migration20261209010000DocumentPublicUrls extends Migration {
  async up(): Promise<void> {
    this.addSql('alter table "manta_document_job" add column if not exists "public_url" text null;');
  }
  async down(): Promise<void> {
    /* Preserve native public file links on rollback. */
  }
}
