import { MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import type { JsonSchema, JsonValue } from "./types";
const identifier = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[a-zA-Z0-9_.:/-]+$/);
export const generateInputSchema = z
  .object({
    owner_scope: identifier,
    source_ref: identifier,
    source_revision: identifier,
    template_handle: identifier,
    template_version: z.number().int().positive(),
    format: z
      .string()
      .min(1)
      .max(20)
      .regex(/^[a-z][a-z0-9]*$/),
    data: z.record(z.string(), z.unknown()),
    idempotency_key: identifier,
    filename: z
      .string()
      .min(1)
      .max(180)
      .regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/),
    access: z.enum(["public", "private"]).default("private"),
  })
  .strict();
export function validateData(
  schema: JsonSchema,
  value: unknown,
  path = "data",
  depth = 0,
): asserts value is JsonValue {
  if (depth > 15 || !schema || typeof schema !== "object")
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Invalid document schema",
    );
  if (schema.type === "object") {
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        `${path} must be an object`,
      );
    const object = value as Record<string, unknown>;
    const properties = schema.properties ?? {};
    for (const name of schema.required ?? [])
      if (!Object.prototype.hasOwnProperty.call(object, name))
        throw new MedusaError(
          MedusaError.Types.INVALID_DATA,
          `${path}.${name} is required`,
        );
    for (const [name, item] of Object.entries(object)) {
      if (["__proto__", "constructor", "prototype"].includes(name))
        throw new MedusaError(
          MedusaError.Types.INVALID_DATA,
          "Unsafe document key",
        );
      const field = properties[name];
      if (!field) {
        if (schema.additionalProperties !== true)
          throw new MedusaError(
            MedusaError.Types.INVALID_DATA,
            `${path}.${name} is not allowed`,
          );
        assertJson(item, depth + 1);
      } else validateData(field, item, `${path}.${name}`, depth + 1);
    }
  } else if (schema.type === "array") {
    if (
      !Array.isArray(value) ||
      value.length > Math.min(schema.maxItems ?? 1000, 10000) ||
      !schema.items
    )
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        `${path} is an invalid array`,
      );
    value.forEach((item, index) =>
      validateData(schema.items!, item, `${path}[${index}]`, depth + 1),
    );
  } else if (schema.type === "string") {
    if (
      typeof value !== "string" ||
      value.length > Math.min(schema.maxLength ?? 10000, 1000000)
    )
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        `${path} is an invalid string`,
      );
  } else if (schema.type === "number" || schema.type === "integer") {
    if (
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      (schema.type === "integer" && !Number.isInteger(value))
    )
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        `${path} is an invalid number`,
      );
  } else if (schema.type === "boolean") {
    if (typeof value !== "boolean")
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        `${path} is an invalid boolean`,
      );
  } else
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Unsupported document schema type",
    );
}
function assertJson(value: unknown, depth: number): void {
  if (depth > 15)
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Document nesting limit exceeded",
    );
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  )
    return;
  if (Array.isArray(value)) {
    if (value.length > 10000)
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Document array limit exceeded",
      );
    value.forEach((v) => assertJson(v, depth + 1));
    return;
  }
  if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      if (["__proto__", "constructor", "prototype"].includes(k))
        throw new MedusaError(
          MedusaError.Types.INVALID_DATA,
          "Unsafe document key",
        );
      assertJson(v, depth + 1);
    }
    return;
  }
  throw new MedusaError(
    MedusaError.Types.INVALID_DATA,
    "Document values must be JSON",
  );
}
export function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  return `{${Object.entries(value)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
    .join(",")}}`;
}
