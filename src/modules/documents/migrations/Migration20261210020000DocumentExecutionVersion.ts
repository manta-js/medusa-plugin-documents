import { Migration } from "@medusajs/framework/mikro-orm/migrations";
export class Migration20261210020000DocumentExecutionVersion extends Migration {
  async up(): Promise<void> {
    // Historical jobs retain their v1 workflow. New admission opts into v2.
    this.addSql(`alter table "manta_document_job" add column if not exists "execution_version" integer not null default 1;`);
  }
  async down(): Promise<void> {
    // Execution ownership and document history must survive a rollback.
  }
}
