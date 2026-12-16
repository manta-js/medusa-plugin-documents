import { documentCommerceFilter, assertDocumentCommerce, rejectDocumentScopeOverride, type DocumentCommerceSegment } from "./document-commerce";
import { documentRequester } from "./document-requester";
import { randomUUID } from "node:crypto";
import { catalogJson, describeTemplate } from "./template-catalog";
import type { AsyncDocumentProvider } from "./job-types";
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
import { nativeFileUrl, nativeFileUrlExpiry } from "./file-url";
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
      tag: z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/).max(64).optional(),
      q: z.string().trim().max(200).optional(),
      order: z.enum(["created_at", "-created_at", "filename", "-filename", "status", "-status"]).default("-created_at"),
      status: z
        .enum(["queued", "running", "uploading", "ready", "failed", "cancelled"])
        .optional(),
      access: z.enum(["public", "private"]).optional(),
      format: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/).max(32).optional(),
    })
    .safeParse(req.query);
  if (!parsed.success)
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Invalid document pagination or filters",
    );
  return parsed.data;
}
const publicErrors: Readonly<Record<string, string>> = {
  CSV_IMAGE_COLUMNS_UNSUPPORTED: "Image columns require an XLSX workbook. Choose XLSX or a text-only CSV template, then submit a new document.",
  CSV_REQUIRES_SINGLE_SHEET: "CSV accepts exactly one worksheet. Select a single-sheet template or generate an XLSX workbook, then submit a new document.",
  WORKER_LOST: "The worker was interrupted repeatedly. Ask an administrator to correct the worker or resource issue, then retry with the same saved input.",
  GENERATION_FAILED: "Document generation failed. Review the provider configuration and input, then retry. Retrying uses the same saved input.",
  GENERATION_TIMEOUT: "Document generation exceeded its time limit. Reduce the workload or increase the configured time limit, then retry.",
  CANCELLED: "Document generation was cancelled. Retry to generate it again with the same saved input.",
  STORAGE_CLEANUP_REQUIRED: "Generation failed and a stored file needs cleanup. Ask an administrator to inspect the worker logs before retrying.",
};

/** Public metadata deliberately excludes provider input, checkpoint, attempt IDs and storage implementation paths. */
export function documentMetadata(job: Partial<DocumentJob>) {
  const {
    id,
    status,
    provider_id,
    access,
    format,
    filename,
    source_ref,
    source_revision,
    tags,
    metadata,
    progress,
    error_code,
    attempt_count,
    cancel_requested,
    byte_size,
    checksum,
    created_at,
    updated_at,
  } = job;
  const knownError = error_code && Object.hasOwn(publicErrors, error_code);
  return {
    id,
    status,
    provider_id,
    access,
    format,
    filename,
    source_ref,
    source_revision,
    tags: tags ?? [],
    metadata: metadata ?? {},
    requested_by: job.requested_by ?? null,
    requested_at: job.requested_at ?? null,
    progress,
    error_code: error_code ? (knownError ? error_code : "UNKNOWN_ERROR") : null,
    error_message: error_code
      ? knownError
        ? publicErrors[error_code]
        : "Document generation failed. Ask an administrator to inspect the worker logs."
      : null,
    attempt_count,
    cancel_requested,
    byte_size,
    checksum,
    created_at,
    updated_at,
    ...(status === "ready"
      ? { file_id: job.file_id, mime_type: job.mime_type }
      : {}),
  };
}
// Keep storage projection explicit: provider input/checkpoint can be large and private.
const commonMetadataFields = [
  "id", "status", "format", "filename", "source_ref", "source_revision",
  "error_code", "byte_size", "checksum", "created_at", "updated_at", "file_id", "mime_type",
] as const;
const jobMetadataFields = [...commonMetadataFields, "access", "provider_id", "progress", "attempt_count", "cancel_requested", "tags", "metadata", "requested_by", "requested_at"];
async function retrieve(req: AuthenticatedMedusaRequest, segment: DocumentCommerceSegment) {
  rejectDocumentScopeOverride(req);
  const job = await service(req).retrieveDocumentJob(req.params.id, { select: [...jobMetadataFields, "owner_scope"] });
  await assertDocumentCommerce(req.scope, job, segment);
  return job;
}
const catalogIdentifier = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/).max(200);
const templateQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(25),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
  q: z.string().trim().max(200).optional(),
  provider_id: catalogIdentifier.optional(),
  format: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/).max(32).optional(),
});
async function providerTemplates(provider: AsyncDocumentProvider) {
  const entries = await provider.listTemplates?.() ?? [];
  if (!Array.isArray(entries) || entries.length > 20000)
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "Provider template catalog exceeds 20000 registrations");
  const seen = new Set<string>();
  return entries.map(entry => {
    // Explicit projection prevents registration paths and example inputs becoming HTTP metadata.
    if (!catalogIdentifier.safeParse(entry.template_ref).success || (entry.template_version !== undefined && !catalogIdentifier.safeParse(entry.template_version).success))
      throw new MedusaError(MedusaError.Types.INVALID_DATA, "Invalid provider template reference or version");
    const key = JSON.stringify([entry.template_ref, entry.template_version]);
    if (seen.has(key)) throw new MedusaError(MedusaError.Types.INVALID_DATA, "Duplicate provider template revision");
    seen.add(key);
    const safe = describeTemplate(entry.template_ref, entry.template_version, entry);
    safe.preview_available = entry.preview_available === true && typeof provider.getTemplatePreviewInput === "function";
    safe.structure_preview_available = entry.structure_preview_available === true && typeof provider.getTemplatePreviewInput === "function";
    const formats = entry.formats ?? provider.formats;
    if (!Array.isArray(formats) || !formats.length || formats.some(format => !provider.formats.includes(format)) || new Set(formats).size !== formats.length)
      throw new MedusaError(MedusaError.Types.INVALID_DATA, "Invalid registered template output formats");
    if (entry.engine !== undefined && (typeof entry.engine !== "string" || !entry.engine.trim() || entry.engine.length > 200))
      throw new MedusaError(MedusaError.Types.INVALID_DATA, "Invalid template engine metadata");
    return { ...safe, provider_id: provider.id, formats: [...formats], engine: entry.engine ?? provider.templating?.engine ?? null };
  });
}
export async function templates(req: AuthenticatedMedusaRequest, res: MedusaResponse): Promise<void> {
  actor(req);
  if (req.method !== "GET") {
    res.status(410).json({ message: "Templates are registered by the consuming application with its document provider. Use application templates with submitDocumentJob." });
    return;
  }
  const parsed = templateQuery.safeParse(req.query);
  if (!parsed.success) throw new MedusaError(MedusaError.Types.INVALID_DATA, "Invalid template pagination or filters");
  const { limit, offset, q, provider_id, format } = parsed.data;
  await service(req).ensureDocumentTemplates?.();
  const providers = [...service(req).jobProviders.values()].filter(provider => (!provider_id || provider.id === provider_id) && (!format || provider.formats.includes(format)));
  const matches = [];
  for (const provider of providers) {
    const entries = await providerTemplates(provider);
    for (const entry of entries) {
      if (format && !entry.formats.includes(format)) continue;
      if (!q || [entry.template_ref, entry.template_version, entry.name, entry.description, entry.provider_id, entry.engine].some(value => value?.toLowerCase().includes(q.toLowerCase()))) matches.push(entry);
    }
  }
  matches.sort((a, b) => a.provider_id.localeCompare(b.provider_id) || a.template_ref.localeCompare(b.template_ref) || (a.template_version ?? "").localeCompare(b.template_version ?? ""));
  const result = { templates: matches.slice(offset, offset + limit), count: matches.length, limit, offset };
  if (Buffer.byteLength(JSON.stringify(result)) > 2 * 1024 * 1024)
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "Template catalog page exceeds 2 MiB. Request a smaller limit.");
  res.setHeader("Cache-Control", "private, no-store");
  res.json(result);
}
export async function templatePreview(req: AuthenticatedMedusaRequest, res: MedusaResponse): Promise<void> {
  const id = actor(req);
  const parsed = z.object({ provider_id: catalogIdentifier, template_ref: catalogIdentifier, template_version: catalogIdentifier.optional(), format: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/).max(32), mode: z.enum(["example", "structure"]).default("example"), idempotency_key: catalogIdentifier.optional() }).strict().safeParse(req.body);
  if (!parsed.success) throw new MedusaError(MedusaError.Types.INVALID_DATA, "Invalid template preview request: only provider, template reference/version, format, preview mode and idempotency key are accepted");
  const { provider_id, template_ref, template_version, format, mode, idempotency_key } = parsed.data;
  await service(req).ensureDocumentTemplates?.();
  const provider = service(req).jobProviders.get(provider_id);
  if (!provider || !provider.formats.includes(format)) throw new MedusaError(MedusaError.Types.INVALID_DATA, "Unknown provider or unsupported preview format");
  const entries = await providerTemplates(provider);
  const selected = entries.find(entry => entry.template_ref === template_ref && entry.template_version === template_version);
  if (!selected) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Unknown registered template revision");
  if (!selected.formats.includes(format)) throw new MedusaError(MedusaError.Types.INVALID_DATA, "This template does not support the requested output format");
  const available = mode === "structure" ? selected.structure_preview_available : selected.preview_available;
  const input = available ? await provider.getTemplatePreviewInput?.(template_ref, template_version, mode) : undefined;
  if (input === undefined) throw new MedusaError(MedusaError.Types.CONFLICT, mode === "structure" ? "No structure preview is configured for this template revision. Configure server-owned structure data and an application layout mode." : "No example is configured for this template revision. Configure server-owned example data in the provider to generate a preview.");
  const basename = (selected.name || template_ref).normalize("NFKD").replace(/\p{Diacritic}/gu, "").replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, 100) || "document-template";
  const request = validateDocumentJobRequest({ provider_id, format, filename: `${basename}-${mode}.${format}`, source_ref: `template:${provider_id}:${template_ref}`.slice(0, 200), ...(template_version ? { source_revision: template_version } : {}), input: catalogJson(input), owner_scope: `merchant:${id}`, access: "private", idempotency_key: idempotency_key ?? randomUUID() });
  const job = await submitDocumentJob(req.scope, { ...request, requested_by: await documentRequester(req) });
  await assertDocumentCommerce(req.scope, job, "personal");
  res.status(202).json({ document: documentMetadata(job) });
}
async function documentsScoped(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
  segment: DocumentCommerceSegment,
): Promise<void> {
  const id = actor(req);
  rejectDocumentScopeOverride(req);
  if (req.method === "GET") {
    const { limit, offset, q, status, format, access, tag, order } = pagination(req);
    // Native listAndCount applies these filters in storage before pagination and count.
    // Escape LIKE wildcards so searches treat filenames and source IDs literally.
    const pattern = q ? `%${q.replace(/[\\%_]/g, "\\$&")}%` : undefined;
    const filter = {
      ...(tag ? { tags: { $contains: [tag] } } : {}),
      ...(status ? { status } : {}),
      ...(format ? { format } : {}),
      ...(access ? { access } : {}),
      ...(pattern
        ? {
            $or: ["filename", "source_ref", "id", "provider_id"].map((field) => ({ [field]: { $ilike: pattern } })),
          }
        : {}),
    };
    const [rows, count] = await service(req).listAndCountDocumentJobs(
      { ...filter, ...await documentCommerceFilter(req.scope, segment) } as never,
      { select: jobMetadataFields, take: limit, skip: offset, order: { [order.replace(/^-/, "")]: order.startsWith("-") ? "DESC" : "ASC", id: order.startsWith("-") ? "DESC" : "ASC" } },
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
  if (segment === "company")
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, "Use a source-specific server action to create a Company document");
  if (
    !req.body ||
    typeof req.body !== "object" ||
    Array.isArray(req.body) ||
    ["owner_scope", "requested_by", "requested_at"].some(field => Object.hasOwn(req.body as object, field))
  )
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Document owner scope is assigned by the server",
    );
  const request = validateDocumentJobRequest({
    ...req.body,
    owner_scope: `merchant:${id}`,
  });
  const job = await submitDocumentJob(req.scope, { ...request, requested_by: await documentRequester(req) });
  await assertDocumentCommerce(req.scope, job, "personal");
  res.status(202).json({ document: documentMetadata(job) });
}
async function documentScoped(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
  segment: DocumentCommerceSegment,
): Promise<void> {
  actor(req);
  res.json({
    document: documentMetadata((await retrieve(req, segment)) as unknown as DocumentJob),
  });
}
async function cancelScoped(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
  segment: DocumentCommerceSegment,
): Promise<void> {
  actor(req);
  await retrieve(req, segment);
  res.status(202).json({
    document: documentMetadata(
      (await cancelDocumentJob(
        req.scope,
        req.params.id,
      )) as unknown as DocumentJob,
    ),
  });
}
async function retryScoped(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
  segment: DocumentCommerceSegment,
): Promise<void> {
  actor(req);
  await retrieve(req, segment);
  if (req.body && (typeof req.body !== "object" || Array.isArray(req.body) || Object.keys(req.body).length))
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "Retry accepts no client-controlled fields");
  res.status(202).json({
    document: documentMetadata(
      await retryDocumentJob(req.scope, req.params.id, await documentRequester(req)),
    ),
  });
}
async function downloadScoped(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
  segment: DocumentCommerceSegment,
): Promise<void> {
  actor(req);
  const item = await retrieve(req, segment);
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

/** Links are minted only on an explicit authorized request; signed URLs are never persisted. */
async function documentUrlScoped(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
  segment: DocumentCommerceSegment,
): Promise<void> {
  actor(req);
  res.setHeader("Cache-Control", "private, no-store");
  // Legacy files have no recorded visibility. Their existing download route remains available.
  rejectDocumentScopeOverride(req);
  const job = await service(req).retrieveDocumentJob(req.params.id, {
    select: ["id", "owner_scope", "status", "file_id", "access", "public_url"],
  });
  await assertDocumentCommerce(req.scope, job, segment);
  if (job.status !== "ready" || !job.file_id)
    throw new MedusaError(MedusaError.Types.CONFLICT, "Document is not ready");
  if (job.access === "public") {
    const url = nativeFileUrl(job.public_url, true);
    if (!url)
      throw new MedusaError(
        MedusaError.Types.CONFLICT,
        "A permanent public URL is unavailable. Check the File provider public URL configuration and regenerate the document; authorized Download remains available.",
      );
    res.json({ url, access: "public", expires_at: null });
    return;
  }
  if (service(req).privateDownloadLinksEnabled === false)
    throw new MedusaError(
      MedusaError.Types.CONFLICT,
      "Private download links are disabled for this installation. Use authenticated Download instead.",
    );
  const files = req.scope.resolve<IFileModuleService>(Modules.FILE);
  const file = await files.retrieveFile(job.file_id);
  const url = nativeFileUrl(file.url);
  if (!url)
    throw new MedusaError(MedusaError.Types.CONFLICT, "The File provider did not return a valid HTTP(S) URL. Use authorized Download or correct the File provider configuration.");
  res.json({ url, access: "private", expires_at: nativeFileUrlExpiry(url) });
}

/** Safe project-owned tag definitions; covered by the generic document-read middleware. */
export async function documentTags(req: AuthenticatedMedusaRequest, res: MedusaResponse): Promise<void> {
  actor(req);
  await service(req).ensureDocumentTemplates?.();
  res.json({ tags: service(req).tagDefinitions ?? [] });
}

/** Safe Admin preferences, guarded by the same document read policy. */
export async function documentSettings(req: AuthenticatedMedusaRequest, res: MedusaResponse): Promise<void> {
  actor(req);
  res.setHeader("Cache-Control", "private, no-store");
  res.json({
    admin: { completion_toasts: service(req).adminCompletionToasts ?? true },
    capabilities: { private_download_links: service(req).privateDownloadLinksEnabled ?? true },
  });
}

export const documents = (req: AuthenticatedMedusaRequest, res: MedusaResponse) => documentsScoped(req, res, "personal");
export const companyDocuments = (req: AuthenticatedMedusaRequest, res: MedusaResponse) => documentsScoped(req, res, "company");

export const document = (req: AuthenticatedMedusaRequest, res: MedusaResponse) => documentScoped(req, res, "personal");
export const companyDocument = (req: AuthenticatedMedusaRequest, res: MedusaResponse) => documentScoped(req, res, "company");

export const cancel = (req: AuthenticatedMedusaRequest, res: MedusaResponse) => cancelScoped(req, res, "personal");
export const companyCancel = (req: AuthenticatedMedusaRequest, res: MedusaResponse) => cancelScoped(req, res, "company");

export const retry = (req: AuthenticatedMedusaRequest, res: MedusaResponse) => retryScoped(req, res, "personal");
export const companyRetry = (req: AuthenticatedMedusaRequest, res: MedusaResponse) => retryScoped(req, res, "company");

export const download = (req: AuthenticatedMedusaRequest, res: MedusaResponse) => downloadScoped(req, res, "personal");
export const companyDownload = (req: AuthenticatedMedusaRequest, res: MedusaResponse) => downloadScoped(req, res, "company");

export const documentUrl = (req: AuthenticatedMedusaRequest, res: MedusaResponse) => documentUrlScoped(req, res, "personal");
export const companyDocumentUrl = (req: AuthenticatedMedusaRequest, res: MedusaResponse) => documentUrlScoped(req, res, "company");

export async function companyTemplatePreview(req: AuthenticatedMedusaRequest, _res: MedusaResponse): Promise<void> {
  actor(req);
  rejectDocumentScopeOverride(req);
  throw new MedusaError(MedusaError.Types.NOT_ALLOWED, "Use a source-specific server action to preview a Company document");
}
