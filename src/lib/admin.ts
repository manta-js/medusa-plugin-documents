import { requireMerchantActor } from "./authorization";
import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { Modules, MedusaError } from "@medusajs/framework/utils";
import type { IFileModuleService } from "@medusajs/framework/types";
import { z } from "@medusajs/framework/zod";
import { DOCUMENTS_MODULE } from "../modules/documents";
import type DocumentsModuleService from "../modules/documents/service";
import {
  submitDocumentJob,
  cancelDocumentJob,
  retryDocumentJob,
} from "../async";
import type { DocumentJob } from "./job-types";
import { validateDocumentJobRequest } from "./job-schema";

function actor(req: AuthenticatedMedusaRequest) {
  return requireMerchantActor(req.auth_context);
}
function service(req: AuthenticatedMedusaRequest): DocumentsModuleService {
  return req.scope.resolve(DOCUMENTS_MODULE);
}
function pagination(req: AuthenticatedMedusaRequest) {
  const parsed = z
    .object({
      limit: z.coerce.number().int().min(1).max(100).default(25),
      offset: z.coerce.number().int().min(0).max(100000).default(0),
      legacy: z.enum(["true", "false"]).optional(),
    })
    .safeParse(req.query);
  if (!parsed.success)
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Invalid document pagination",
    );
  return parsed.data;
}
/** Public metadata deliberately excludes provider input, checkpoint, attempts and storage implementation paths. */
export function documentMetadata(job: Partial<DocumentJob>) {
  const {
    id,
    status,
    provider_id,
    format,
    filename,
    source_ref,
    source_revision,
    progress,
    error_code,
    byte_size,
    checksum,
    created_at,
    updated_at,
  } = job;
  return {
    id,
    status,
    provider_id,
    format,
    filename,
    source_ref,
    source_revision,
    progress,
    error_code,
    byte_size,
    checksum,
    created_at,
    updated_at,
    ...(status === "ready"
      ? { file_id: job.file_id, mime_type: job.mime_type }
      : {}),
  };
}
async function retrieve(req: AuthenticatedMedusaRequest) {
  try {
    return await service(req).retrieveDocumentJob(req.params.id);
  } catch (error) {
    if (
      !(error instanceof MedusaError) ||
      error.type !== MedusaError.Types.NOT_FOUND
    )
      throw error;
    return service(req).retrieveGeneratedDocument(req.params.id);
  }
}
export async function templates(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  actor(req);
  res.status(410).json({
    message:
      "Templates are registered by the consuming application with its document provider. Stored legacy templates are no longer used for generation.",
  });
}
export async function documents(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  const id = actor(req);
  if (req.method === "GET") {
    const { limit, offset, legacy } = pagination(req);
    // Separate pagination preserves historic downloads without an unbounded merge of two collections.
    const [rows, count] =
      legacy === "true"
        ? await service(req).listAndCountGeneratedDocuments(
            {},
            { take: limit, skip: offset, order: { created_at: "DESC" } },
          )
        : await service(req).listAndCountDocumentJobs(
            {},
            { take: limit, skip: offset, order: { created_at: "DESC" } },
          );
    res.json({
      documents: rows.map((row) =>
        documentMetadata(row as unknown as DocumentJob),
      ),
      count,
      limit,
      offset,
    });
    return;
  }
  if (
    !req.body ||
    typeof req.body !== "object" ||
    Array.isArray(req.body) ||
    Object.hasOwn(req.body, "owner_scope") ||
    Object.hasOwn(req.body, "requested_by")
  )
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Document owner scope is assigned by the server",
    );
  const request = validateDocumentJobRequest({
    ...req.body,
    owner_scope: `merchant:${id}`,
    requested_by: { actor_type: req.auth_context.actor_type, actor_id: id },
  });
  const job = await submitDocumentJob(req.scope, request);
  res.status(202).json({ document: documentMetadata(job) });
}
export async function document(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  actor(req);
  res.json({
    document: documentMetadata((await retrieve(req)) as unknown as DocumentJob),
  });
}
export async function cancel(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  actor(req);
  res.status(202).json({
    document: documentMetadata(
      (await cancelDocumentJob(
        req.scope,
        req.params.id,
      )) as unknown as DocumentJob,
    ),
  });
}
export async function retry(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  actor(req);
  res.status(202).json({
    document: documentMetadata(
      await retryDocumentJob(req.scope, req.params.id),
    ),
  });
}
export async function download(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  actor(req);
  const item = await retrieve(req);
  if (item.status !== "ready" || !item.file_id)
    throw new MedusaError(MedusaError.Types.CONFLICT, "Document is not ready");
  const files = req.scope.resolve<IFileModuleService>(Modules.FILE);
  const stream = await files.getDownloadStream(item.file_id);
  const filename = item.filename.replace(/[\x00-\x1f\x7f]/g, "_");
  const fallback = filename.replace(/[^a-zA-Z0-9_.-]/g, "_");
  res.setHeader("Content-Type", item.mime_type || "application/octet-stream");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(filename).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase())}`,
  );
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  const disconnect = () => stream.destroy();
  res.once("close", disconnect);
  stream.once("close", () => res.off("close", disconnect));
  stream.once("error", () => res.destroy());
  stream.pipe(res);
}
