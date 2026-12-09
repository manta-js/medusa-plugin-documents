import { Migration } from "@medusajs/framework/mikro-orm/migrations";
export class Migration20261125010001JobWorkspaces extends Migration {
  async up(): Promise<void> {
    this.addSql(
      'alter table "manta_document_job" add column if not exists "workspace_path" text null;',
    );
  }
  async down(): Promise<void> {
    /* Preserve durable cleanup references. */
  }
}
