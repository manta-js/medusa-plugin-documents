import { MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import type { DocumentJobInput, DocumentJobRequest } from "./job-types";

const identifier = z
  .string()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/)
  .max(200);
const requestSchema = z
  .object({
    requested_by: z
      .object({
        actor_type: z.enum(["user", "customer", "api-key", "system"]),
        actor_id: identifier,
      })
      .strict()
      .nullable()
      .optional(),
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
): asserts value is DocumentJobInput {
  if (depth > 24)
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Document input nesting too deep",
    );
  if (value === null || typeof value === "boolean") return;
  if (typeof value === "string") {
    if (value.length > 1_000_000)
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Document input string too large",
      );
    return;
  }
  if (typeof value === "number" && Number.isFinite(value)) return;
  if (typeof value !== "object" || value === undefined)
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Document input must be serializable JSON",
    );
  if (
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) !== Object.prototype &&
    Object.getPrototypeOf(value) !== null
  )
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Document input must be plain JSON",
    );
  const entries = Object.entries(value);
  if (entries.length > 10_000)
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Document input collection too large",
    );
  for (const [key, item] of entries) {
    if (["__proto__", "constructor", "prototype"].includes(key))
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Unsafe document input key",
      );
    validateJobJson(item, depth + 1);
  }
}

export function validateDocumentJobRequest(raw: unknown): DocumentJobRequest {
  const parsed = requestSchema.safeParse(raw);
  if (!parsed.success)
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      parsed.error.issues.map((issue) => issue.message).join("; "),
    );
  const request = parsed.data;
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
