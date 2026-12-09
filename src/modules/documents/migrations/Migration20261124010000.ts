import { Migration } from "@medusajs/framework/mikro-orm/migrations";
export class Migration20261124010000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `create table if not exists "manta_document_template" ("id" text not null, "handle" text not null, "version" integer not null, "provider_id" text not null, "format" text not null, "definition" jsonb not null, "data_schema" jsonb not null, "published" boolean not null default false, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "manta_document_template_pkey" primary key ("id"));`,
    );
    this.addSql(
      `create unique index if not exists "IDX_manta_document_template_version" on "manta_document_template" ("handle", "version") where deleted_at is null;`,
    );
    this.addSql(
      `create table if not exists "manta_generated_document" ("id" text not null, "owner_scope" text not null, "source_ref" text not null, "source_revision" text not null, "template_handle" text not null, "template_version" integer not null, "template_snapshot" jsonb not null, "format" text not null, "idempotency_key" text not null, "fingerprint" text not null, "attempt_id" text not null, "access" text check ("access" in ('public','private')) not null default 'private', "status" text check ("status" in ('generating','ready','failed')) not null default 'generating', "file_id" text null, "filename" text not null, "mime_type" text not null, "byte_size" integer null, "checksum" text null, "error_code" text null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "manta_generated_document_pkey" primary key ("id"));`,
    );
    this.addSql(
      `create unique index if not exists "IDX_manta_generated_document_request" on "manta_generated_document" ("owner_scope", "idempotency_key") where deleted_at is null;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_manta_document_template_deleted_at" ON "manta_document_template" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
    this.addSql(
      `CREATE INDEX IF NOT EXISTS "IDX_manta_generated_document_deleted_at" ON "manta_generated_document" ("deleted_at") WHERE deleted_at IS NULL;`,
    );
  }
  override async down(): Promise<void> {
    this.addSql(
      `do $$ begin if exists (select 1 from manta_generated_document) or exists (select 1 from manta_document_template) then raise exception 'Document history must be archived before rollback'; end if; end $$;`,
    );
    this.addSql('drop table if exists "manta_generated_document" cascade;');
    this.addSql('drop table if exists "manta_document_template" cascade;');
  }
}
