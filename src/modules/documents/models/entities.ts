import { model } from "@medusajs/framework/utils";
export const DocumentTemplate = model
  .define("manta_document_template", {
    id: model.id({ prefix: "dtpl" }).primaryKey(),
    handle: model.text(),
    version: model.number(),
    provider_id: model.text(),
    format: model.text(),
    definition: model.json(),
    data_schema: model.json(),
    published: model.boolean().default(false),
  })
  .indexes([
    {
      name: "IDX_manta_document_template_version",
      on: ["handle", "version"],
      unique: true,
      where: "deleted_at IS NULL",
    },
  ]);
export const GeneratedDocument = model
  .define("manta_generated_document", {
    id: model.id({ prefix: "doc" }).primaryKey(),
    owner_scope: model.text(),
    source_ref: model.text(),
    source_revision: model.text(),
    template_handle: model.text(),
    template_version: model.number(),
    template_snapshot: model.json(),
    format: model.text(),
    idempotency_key: model.text(),
    fingerprint: model.text(),
    attempt_id: model.text(),
    access: model.enum(["public", "private"]).default("private"),
    status: model.enum(["generating", "ready", "failed"]).default("generating"),
    file_id: model.text().nullable(),
    filename: model.text(),
    mime_type: model.text(),
    byte_size: model.number().nullable(),
    checksum: model.text().nullable(),
    error_code: model.text().nullable(),
  })
  .indexes([
    {
      name: "IDX_manta_generated_document_request",
      on: ["owner_scope", "idempotency_key"],
      unique: true,
      where: "deleted_at IS NULL",
    },
  ]);
