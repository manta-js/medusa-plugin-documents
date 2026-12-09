import { model } from "@medusajs/framework/utils";
/** One durable native parent step subscription; a job can serve many parents. */
export const DocumentContinuation = model
  .define("manta_document_continuation", {
    id: model.id({ prefix: "dcont" }).primaryKey(),
    job_id: model.text(),
    continuation_key: model.text(),
    workflow_id: model.text(),
    transaction_id: model.text(),
    step_id: model.text(),
    status: model.enum(["pending", "acknowledged", "expired"]).default("pending"),
    last_error: model.text().nullable(),
    acknowledged_at: model.dateTime().nullable(),
  })
  .indexes([
    {
      name: "IDX_document_continuation_key",
      on: ["continuation_key"],
      unique: true,
      where: "deleted_at IS NULL",
    },
    {
      name: "IDX_document_continuation_retention",
      on: ["status", "created_at"],
      where: "deleted_at IS NULL",
    },
    {
      name: "IDX_document_continuation_pending",
      on: ["status", "job_id"],
      where: "deleted_at IS NULL",
    },
  ]);
