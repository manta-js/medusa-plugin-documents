import { MedusaError } from "@medusajs/framework/utils";
/** Application-owned stable IDs. Labels may change without rewriting saved document tags. */
export interface DocumentTagDefinition<Id extends string = string> {
  readonly id: Id;
  readonly label: string;
}
export type DocumentTagId<T extends readonly DocumentTagDefinition[]> = T[number]["id"];
export const DOCUMENT_TAG_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
function invalid(message: string): never {
  throw new MedusaError(MedusaError.Types.INVALID_DATA, message);
}
/** Retain literal IDs for application request types, and validate configuration at startup. */
export function defineDocumentTags<const T extends readonly DocumentTagDefinition[]>(tags: T): T {
  if (!Array.isArray(tags) || tags.length > 100) invalid("Document tag registry must contain at most 100 definitions");
  const ids = new Set<string>();
  for (const tag of tags) {
    if (!tag || typeof tag !== "object" || Object.keys(tag).some(key => key !== "id" && key !== "label") || typeof tag.id !== "string" || tag.id.length > 64 || !DOCUMENT_TAG_ID.test(tag.id) || ids.has(tag.id))
      invalid("Invalid or duplicate document tag ID");
    if (typeof tag.label !== "string" || !tag.label.trim() || tag.label.length > 100 || /[\x00-\x1f\x7f]/.test(tag.label))
      invalid("Invalid document tag label");
    ids.add(tag.id);
  }
  return tags;
}
/** Bound the caller's raw list before deduplication; canonical membership determines idempotency. */
export function normalizeDocumentTags(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 20) invalid("Document tags must be an array of at most 20 IDs");
  const result = value.map(id => {
    if (typeof id !== "string") invalid("Invalid document tag ID");
    const normalized = id.trim();
    if (normalized.length > 64 || !DOCUMENT_TAG_ID.test(normalized)) invalid("Invalid document tag ID");
    return normalized;
  });
  return [...new Set(result)].sort();
}
export function validateRegisteredDocumentTags(value: unknown, definitions: readonly DocumentTagDefinition[] = []): string[] {
  const tags = normalizeDocumentTags(value);
  const allowed = new Set(definitions.map(tag => tag.id));
  if (tags.some(id => !allowed.has(id))) invalid("Document tag is not registered by this application");
  return tags;
}
