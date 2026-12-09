import { MedusaError } from "@medusajs/framework/utils";
import { createHash, randomUUID } from "node:crypto";
import { generateInputSchema, validateData, canonical } from "./schema";
import type {
  DocumentFileService,
  DocumentGenerationProvider,
  DocumentRepository,
  DocumentTemplate,
  GeneratedDocument,
  GenerateDocumentInput,
} from "./types";
const mime: Record<string, string> = {
  pdf: "application/pdf",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv",
};
export interface GenerationPorts {
  store: DocumentRepository;
  files: DocumentFileService;
  renderer: DocumentGenerationProvider;
  template: DocumentTemplate;
  maxBytes?: number;
  signal?: AbortSignal;
}
/** Privileged server-side primitive. Call within the workflow's distributed lock and authorize the source beforehand. */
export async function generateDocument(
  ports: GenerationPorts,
  raw: GenerateDocumentInput,
): Promise<GeneratedDocument> {
  const input = generateInputSchema.parse(raw);
  const checkLease = () => {
    if (ports.signal?.aborted)
      throw new MedusaError(
        MedusaError.Types.CONFLICT,
        "Document generation lease lost",
      );
  };
  checkLease();
  if (Buffer.byteLength(JSON.stringify(input.data)) > 8 * 1024 * 1024)
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Document input exceeds 8 MiB",
    );
  validateData(ports.template.data_schema, input.data);
  if (
    ports.template.handle !== input.template_handle ||
    ports.template.version !== input.template_version ||
    ports.template.format !== input.format ||
    ports.template.provider_id !== ports.renderer.id ||
    !ports.renderer.formats.includes(input.format)
  )
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Document template/provider mismatch",
    );
  if (!input.filename.endsWith(`.${input.format}`))
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Filename extension does not match format",
    );
  const mimeType =
    ports.renderer.mimeTypes?.[input.format] ?? mime[input.format];
  if (!mimeType || !/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(mimeType))
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Provider must declare a valid MIME type",
    );
  const fingerprint = createHash("sha256")
    .update(canonical({ ...input, template: ports.template }))
    .digest("hex");
  const existing = await ports.store.find(
    input.owner_scope,
    input.idempotency_key,
  );
  if (existing && existing.fingerprint !== fingerprint)
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Idempotency key already used with different document input",
    );
  if (existing?.status === "ready") return existing;
  if (existing?.file_id)
    throw new MedusaError(
      MedusaError.Types.CONFLICT,
      "Document requires storage recovery before retry",
    );
  const { data: _data, ...metadata } = input;
  const attemptId = randomUUID();
  const update = (values: Record<string, unknown>) =>
    ports.store.update(values, attemptId);
  let document =
    existing ??
    (await ports.store.create({
      ...metadata,
      attempt_id: attemptId,
      template_snapshot: ports.template,
      fingerprint,
      status: "generating",
      mime_type: mimeType,
    }));
  if (existing)
    document = await ports.store.update(
      {
        id: document.id,
        attempt_id: attemptId,
        status: "generating",
        error_code: null,
      },
      existing.attempt_id,
    );
  let fileId: string | undefined;
  try {
    checkLease();
    const content = await ports.renderer.generate(ports.template, input.data);
    checkLease();
    if (
      !content.length ||
      content.length > (ports.maxBytes ?? 32 * 1024 * 1024)
    )
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Generated document exceeds size limit",
      );
    const file = await ports.files.createFiles({
      filename: `${document.id}_${attemptId}.${input.format}`,
      mimeType,
      content: content.toString("base64"),
      access: input.access,
    });
    fileId = file.id;
    checkLease();
    // Persist the file reference first: a subsequent failure can be repaired without blindly uploading again.
    await update({ id: document.id, file_id: file.id });
    checkLease();
    return await update({
      id: document.id,
      file_id: file.id,
      status: "ready",
      byte_size: content.length,
      checksum: createHash("sha256").update(content).digest("hex"),
      error_code: null,
    });
  } catch (error) {
    let cleanupFailed = false;
    if (fileId) {
      try {
        await ports.files.deleteFiles(fileId);
      } catch {
        cleanupFailed = true;
      }
    }
    try {
      await update({
        id: document.id,
        status: "failed",
        file_id: cleanupFailed ? fileId : null,
        error_code: cleanupFailed
          ? "STORAGE_CLEANUP_REQUIRED"
          : "GENERATION_FAILED",
      });
    } catch {
      /* Original error is authoritative; reconciler must inspect upload failures. */
    }
    throw error;
  }
}
