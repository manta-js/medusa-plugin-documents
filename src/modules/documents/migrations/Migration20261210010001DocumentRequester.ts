import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261210010001DocumentRequester extends Migration {
  async up(): Promise<void> {
    // Historical rows remain unknown; keep existing Ready jobs and File references intact.
    this.addSql(`alter table "manta_document_job" add column if not exists "requested_by" jsonb null, add column if not exists "requested_at" timestamptz null;`);
  }
  async down(): Promise<void> {
    // Preserve recorded provenance and document history on rollback.
  }
}
