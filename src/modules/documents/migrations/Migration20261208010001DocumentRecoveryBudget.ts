import { Migration } from "@medusajs/framework/mikro-orm/migrations";
export class Migration20261208010001DocumentRecoveryBudget extends Migration {
  async up(): Promise<void> {
    this.addSql('alter table "manta_document_job" add column if not exists "recovery_count" integer not null default 0;');
  }
  async down(): Promise<void> {
    /* Preserve retry history and recovery budgets on rollback. */
  }
}
