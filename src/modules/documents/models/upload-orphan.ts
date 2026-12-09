import { model } from "@medusajs/framework/utils";
export const DocumentUploadOrphan = model
  .define("manta_document_upload_orphan", {
    id: model.id({ prefix: "duorphan" }).primaryKey(),
    job_id: model.text(),
    attempt_id: model.text(),
    file_id: model.text(),
  })
  .indexes([
    {
      name: "IDX_document_upload_orphan_attempt",
      on: ["job_id", "attempt_id", "file_id"],
      unique: true,
      where: "deleted_at IS NULL",
    },
  ]);
