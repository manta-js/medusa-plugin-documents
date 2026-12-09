import { Migration } from "@medusajs/framework/mikro-orm/migrations";
/** Persist only the trusted initiating identity; never a browser-provided Company scope. */
export class Migration20261203000100DocumentRequester extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `alter table manta_document_job add column if not exists requested_by jsonb null;`,
    );
  }
  override async down(): Promise<void> {
    this.addSql(
      `do $$ begin if exists(select 1 from manta_document_job where requested_by is not null) then raise exception 'Cannot remove document requester authorization history. Explicitly archive affected jobs before rollback.'; end if; end $$;`,
    );
    this.addSql(
      `alter table manta_document_job drop column if exists requested_by;`,
    );
  }
}
