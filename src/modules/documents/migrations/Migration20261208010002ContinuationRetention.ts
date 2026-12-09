import { Migration } from "@medusajs/framework/mikro-orm/migrations";
export class Migration20261208010002ContinuationRetention extends Migration {
  async up(): Promise<void> {
    this.addSql('alter table "manta_document_continuation" drop constraint if exists "manta_document_continuation_status_check";');
    this.addSql('alter table "manta_document_continuation" add constraint "manta_document_continuation_status_check" check ("status" in (\'pending\', \'acknowledged\', \'expired\'));');
    this.addSql('create index if not exists "IDX_document_continuation_retention" on "manta_document_continuation" ("status", "created_at") where deleted_at is null;');
  }
  async down(): Promise<void> {
    /* Preserve expired subscriptions and their protected native identities. */
  }
}
