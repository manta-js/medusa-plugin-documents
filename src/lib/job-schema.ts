import { MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { normalizeDocumentTags } from "./document-tags";
import type { DocumentJobInput, DocumentJobRequest, DocumentMetadata } from "./job-types";

const identifier = z
  .string()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/)
  .max(200);
export const documentRequesterSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("user"), id: identifier, name: z.string().trim().min(1).max(500).nullable() }).strict(),
  z.object({ type: z.literal("workflow"), name: z.string().trim().min(1).max(500) }).strict(),
  z.object({ type: z.literal("system"), name: z.string().trim().min(1).max(500).optional() }).strict(),
]);
const requestSchema = z
  .object({
    requested_by: documentRequesterSchema.optional(),
    tags: z.unknown().optional(),
    metadata: z.unknown().optional(),
    provider_id: identifier,
    format: z
      .string()
      .regex(/^[a-z0-9][a-z0-9_-]*$/)
      .max(32),
    filename: z
      .string()
      .min(1)
      .max(240)
      .refine(
        (v) => !/[\\/\x00-\x1f]/.test(v) && !v.startsWith("."),
        "Unsafe filename",
      ),
    input: z.record(z.string(), z.unknown()),
    owner_scope: identifier,
    idempotency_key: identifier,
    source_ref: z.string().max(500).optional(),
    source_revision: z.string().max(200).optional(),
    access: z.enum(["public", "private"]).default("private"),
  })
  .strict();

export function validateJobJson(
  value: unknown,
  depth = 0,
  kind: "input" | "metadata" = "input",
): asserts value is DocumentJobInput {
  if (depth > 24)
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      `Document ${kind} nesting too deep`,
    );
  if (value === null || typeof value === "boolean") return;
  if (typeof value === "string") {
    if (value.length > 1_000_000)
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        `Document ${kind} string too large`,
      );
    return;
  }
  if (typeof value === "number" && Number.isFinite(value)) return;
  if (typeof value !== "object" || value === undefined)
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      `Document ${kind} must be serializable JSON`,
    );
  if (
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) !== Object.prototype &&
    Object.getPrototypeOf(value) !== null
  )
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      `Document ${kind} must be plain JSON`,
    );
  if (kind === "metadata") {
    // These JavaScript-only members would disappear or execute during JSON serialization.
    const descriptors = Object.getOwnPropertyDescriptors(value);
    if (Object.getOwnPropertySymbols(value).length || Object.entries(descriptors).some(([key, descriptor]) =>
      !(Array.isArray(value) && key === "length") && (!descriptor.enumerable || !("value" in descriptor))))
      throw new MedusaError(MedusaError.Types.INVALID_DATA, "Document metadata must contain plain JSON properties");
    if (Array.isArray(value)) {
      const keys = Object.keys(value);
      if (keys.length !== value.length || keys.some((key, index) => key !== String(index)))
        throw new MedusaError(MedusaError.Types.INVALID_DATA, "Document metadata arrays must contain only defined JSON elements");
    }
  }
  const entries = Object.entries(value);
  if (entries.length > 10_000)
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      `Document ${kind} collection too large`,
    );
  for (const [key, item] of entries) {
    if (["__proto__", "constructor", "prototype"].includes(key))
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        `Unsafe document ${kind} key`,
      );
    validateJobJson(item, depth + 1, kind);
  }
}

/** Null and omitted metadata mean an empty object, without interpreting application-specific keys. */
export function normalizeDocumentMetadata(value: unknown): DocumentMetadata {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value))
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "Document metadata must be a JSON object");
  validateJobJson(value, 0, "metadata");
  const serialized = JSON.stringify(value);
  if (Buffer.byteLength(serialized, "utf8") > 64 * 1024)
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "Document metadata exceeds 64 KiB");
  return JSON.parse(serialized) as DocumentMetadata;
}

export function validateDocumentJobRequest(raw: unknown): DocumentJobRequest {
  const parsed = requestSchema.safeParse(raw);
  if (!parsed.success)
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      parsed.error.issues.map((issue) => issue.message).join("; "),
    );
  const request = parsed.data;
  if (request.tags !== undefined) request.tags = normalizeDocumentTags(request.tags);
  if (request.metadata !== undefined) request.metadata = normalizeDocumentMetadata(request.metadata);
  validateJobJson(request.input);
  if (Buffer.byteLength(JSON.stringify(request.input)) > 1024 * 1024)
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Document input exceeds 1 MiB; use a registered data source or manifest reference",
    );
  if (!request.filename.toLowerCase().endsWith(`.${request.format}`))
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Document filename does not match format",
    );
  return request as DocumentJobRequest;
}
