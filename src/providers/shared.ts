import { MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import type { JsonValue } from "../lib/types";
export const tableDefinitionSchema = z
  .object({
    title: z.string().max(300),
    subtitle: z.string().max(1000).optional(),
    rows: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]*$/),
    columns: z
      .array(
        z
          .object({
            key: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]*$/),
            label: z.string().max(100),
            width: z.number().min(5).max(100).optional(),
            pdf_width: z.number().min(20).max(450).optional(),
            kind: z.enum(["text", "image"]).default("text"),
          })
          .strict(),
      )
      .min(1)
      .max(30),
    footer: z.string().max(1000).optional(),
    notes: z.string().max(10000).optional(),
    summary: z
      .array(
        z
          .object({
            label: z.string().max(200),
            field: z
              .string()
              .regex(/^[a-zA-Z][a-zA-Z0-9_]*$/)
              .optional(),
            value: z.string().max(2000).optional(),
          })
          .strict()
          .refine(
            (item) => (item.field !== undefined) !== (item.value !== undefined),
            "Summary requires exactly one field or value",
          ),
      )
      .max(30)
      .optional(),
    brand: z
      .object({
        name: z.string().max(200).optional(),
        color: z
          .string()
          .regex(/^#[0-9a-fA-F]{6}$/)
          .optional(),
        logo: z.string().max(700000).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
export function rowsFor(
  data: Record<string, JsonValue>,
  key: string,
): Record<string, JsonValue>[] {
  const rows = data[key];
  if (
    !Array.isArray(rows) ||
    rows.length > 10000 ||
    rows.some((r) => !r || typeof r !== "object" || Array.isArray(r))
  )
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Invalid document rows",
    );
  return rows as Record<string, JsonValue>[];
}
export function cell(value: JsonValue | undefined): string | number | boolean {
  if (value === undefined || value === null) return "";
  if (typeof value === "object")
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Table cells must be scalar values",
    );
  return value;
}

export function imageData(value: JsonValue | undefined): {
  uri: string;
  width: number;
  height: number;
  base64: string;
  extension: "png" | "jpeg";
} {
  if (typeof value !== "string" || value.length > 700000)
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Invalid document image",
    );
  const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(
    value,
  );
  if (!match)
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Images must be embedded PNG/JPEG data URIs",
    );
  const bytes = Buffer.from(match[2], "base64");
  let width = 0;
  let height = 0;
  if (match[1] === "png") {
    if (
      bytes.length < 24 ||
      bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a" ||
      bytes.subarray(12, 16).toString() !== "IHDR"
    )
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Invalid PNG image",
      );
    width = bytes.readUInt32BE(16);
    height = bytes.readUInt32BE(20);
  } else {
    if (bytes.length < 4 || bytes[0] !== 255 || bytes[1] !== 216)
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Invalid JPEG image",
      );
    let cursor = 2;
    while (cursor + 4 <= bytes.length) {
      if (bytes[cursor++] !== 255) break;
      while (cursor < bytes.length && bytes[cursor] === 255) cursor++;
      const marker = bytes[cursor++];
      if (marker === 217 || marker === 218) break;
      if (cursor + 2 > bytes.length) break;
      const length = bytes.readUInt16BE(cursor);
      if (length < 2 || cursor + length > bytes.length) break;
      if (
        [
          192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207,
        ].includes(marker) &&
        length >= 7
      ) {
        height = bytes.readUInt16BE(cursor + 3);
        width = bytes.readUInt16BE(cursor + 5);
        break;
      }
      cursor += length;
    }
  }
  if (
    !width ||
    !height ||
    width > 4096 ||
    height > 4096 ||
    width * height > 16000000
  )
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Image dimensions exceed supported limits",
    );
  return {
    uri: value,
    width,
    height,
    base64: match[2],
    extension: match[1] as "png" | "jpeg",
  };
}

/** Enforce the shared decoded-image budget before either renderer allocates documents. */
export function assertImageBudget(
  definition: {
    brand?: { logo?: string };
    columns: { key: string; kind: string }[];
  },
  rows: Record<string, JsonValue>[],
): void {
  const images = new Set<string>();
  let pixels = 0;
  const account = (value: JsonValue | undefined) => {
    const image = imageData(value);
    if (images.has(image.uri)) return;
    images.add(image.uri);
    pixels += image.width * image.height;
    if (images.size > 100 || pixels > 32000000)
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Document image budget exceeded (100 distinct images / 32 million decoded pixels)",
      );
  };
  if (definition.brand?.logo) account(definition.brand.logo);
  for (const row of rows)
    for (const column of definition.columns)
      if (column.kind === "image") account(row[column.key]);
}

function scalarField(data: Record<string, JsonValue>, key: string): string {
  if (!Object.prototype.hasOwnProperty.call(data, key))
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      `Missing document text variable ${key}`,
    );
  const value = data[key];
  if (
    value === undefined ||
    value === null ||
    typeof value === "object" ||
    (typeof value === "number" && !Number.isFinite(value))
  )
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      `Document text variable ${key} must be a scalar`,
    );
  const text = String(value);
  if (text.length > 10000)
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Document text value exceeds limit",
    );
  return text;
}
/** Single-pass plain text interpolation. No evaluation, HTML, nested property access or recursive substitution. */
export function interpolatePlainText(
  text: string,
  data: Record<string, JsonValue>,
): string {
  const pattern = /\{\{([a-zA-Z][a-zA-Z0-9_]*)\}\}/g;
  if (/\{\{|\}\}/.test(text.replace(pattern, "")))
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Invalid document text placeholder",
    );
  const result = text.replace(pattern, (_match, key: string) =>
    scalarField(data, key),
  );
  if (result.length > 10000)
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Expanded document text exceeds limit",
    );
  return result;
}
export function resolveTableText(
  definition: z.infer<typeof tableDefinitionSchema>,
  data: Record<string, JsonValue>,
) {
  return {
    title: interpolatePlainText(definition.title, data),
    subtitle: definition.subtitle
      ? interpolatePlainText(definition.subtitle, data)
      : undefined,
    footer: definition.footer
      ? interpolatePlainText(definition.footer, data)
      : undefined,
    brandName: definition.brand?.name
      ? interpolatePlainText(definition.brand.name, data)
      : undefined,
    notes: definition.notes
      ? interpolatePlainText(definition.notes, data)
      : undefined,
    summary: (definition.summary ?? []).map((item) => ({
      label: interpolatePlainText(item.label, data),
      value:
        item.field !== undefined
          ? scalarField(data, item.field)
          : interpolatePlainText(item.value!, data),
    })),
  };
}
