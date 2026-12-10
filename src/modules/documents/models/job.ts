import { model } from "@medusajs/framework/utils";
export const DocumentJob = model
  .define("manta_document_job", {
    id: model.id({ prefix: "djob" }).primaryKey(),
    provider_id: model.text(),
    execution_version: model.number().default(1),
    format: model.text(),
    filename: model.text(),
    input: model.json(),
    metadata: model.json().default({}),
    tags: model.array().default([]),
    owner_scope: model.text(),
    idempotency_key: model.text(),
    fingerprint: model.text(),
    source_ref: model.text().nullable(),
    source_revision: model.text().nullable(),
    access: model.enum(["public", "private"]).default("private"),
    status: model
      .enum(["queued", "running", "uploading", "ready", "failed", "cancelled"])
      .default("queued"),
    attempt_id: model.text().nullable(),
    attempt_count: model.number().default(0),
    recovery_count: model.number().default(0),
    progress: model.json().nullable(),
    checkpoint: model.json().nullable(),
    workspace_path: model.text().nullable(),
    upload_file_id: model.text().nullable(),
    file_id: model.text().nullable(),
    ready_event_pending: model.boolean().default(false),
    public_url: model.text().nullable(),
    mime_type: model.text().nullable(),
    byte_size: model.number().nullable(),
    checksum: model.text().nullable(),
    error_code: model.text().nullable(),
    cancel_requested: model.boolean().default(false),
    workflow_transaction_id: model.text().nullable(),
    workflow_step_id: model.text().nullable(),
    lease_expires_at: model.dateTime().nullable(),
    heartbeat_at: model.dateTime().nullable(),
  })
  .indexes([
    { name: "IDX_document_job_tags", on: ["tags"], type: "gin", where: "deleted_at IS NULL" },
    {
      name: "IDX_document_job_request",
      on: ["owner_scope", "idempotency_key"],
      unique: true,
      where: "deleted_at IS NULL",
    },
    {
      name: "IDX_document_job_reconcile",
      on: ["status", "lease_expires_at"],
      where: "deleted_at IS NULL",
    },
  ]);
