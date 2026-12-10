import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261210010000DocumentReadyEvents extends Migration {
  async up(): Promise<void> {
    // Existing Ready documents remain false: historical completions are not replayed.
    this.addSql(`alter table "manta_document_job" add column if not exists "ready_event_pending" boolean not null default false;`);
  }
  async down(): Promise<void> {
    /* Preserve pending event delivery and document history on rollback. */
  }
}
