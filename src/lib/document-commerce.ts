import { MedusaError } from "@medusajs/framework/utils";
import { raw } from "@medusajs/framework/mikro-orm/core";
import type { MedusaContainer } from "@medusajs/framework/types";

export type DocumentCommerceSegment = "personal" | "company";
export type ScopedDocument = { id: string; owner_scope?: string };
/** Classification only. Existing merchant/owner authorization is always separate. */
export interface DocumentCommerceAccess {
  jobFilter(segment: DocumentCommerceSegment): Record<string, unknown> | Promise<Record<string, unknown>>;
  assertJobScope(input: { job: ScopedDocument; segment: DocumentCommerceSegment }): void | Promise<void>;
}
function integration(scope: MedusaContainer): DocumentCommerceAccess | undefined {
  if (!scope.hasRegistration?.("documentCommerceAccess")) return;
  const adapter = scope.resolve<DocumentCommerceAccess>("documentCommerceAccess");
  if (!adapter || typeof adapter.jobFilter !== "function" || typeof adapter.assertJobScope !== "function")
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, "Invalid document commerce adapter");
  return adapter;
}
export async function documentCommerceFilter(scope: MedusaContainer, segment: DocumentCommerceSegment) {
  const adapter = integration(scope);
  if (adapter) {
    const filter = await adapter.jobFilter(segment);
    if (!filter || typeof filter !== "object" || Array.isArray(filter) || !Object.keys(filter).length)
      throw new MedusaError(MedusaError.Types.NOT_ALLOWED, "Document commerce adapter requires a storage predicate");
    return filter;
  }
  // Reserved server namespaces are never accepted from generic HTTP creation.
  // Order-owned legacy rows require durable host attribution and fail closed here.
  const predicate = raw(alias => segment === "company"
    ? `(${alias}.owner_scope like 'company:%' or ${alias}.owner_scope like 'demo:company:%')`
    : `(${alias}.owner_scope not like 'company:%' and ${alias}.owner_scope not like 'demo:company:%' and ${alias}.owner_scope not like 'demo:order:%')`);
  return { [predicate.toString()]: [] };
}
export async function assertDocumentCommerce(scope: MedusaContainer, job: ScopedDocument, segment: DocumentCommerceSegment) {
  const adapter = integration(scope);
  if (adapter) { await adapter.assertJobScope({ job, segment }); return; }
  const owner = job.owner_scope;
  const company = typeof owner === "string" && (owner.startsWith("company:") || owner.startsWith("demo:company:"));
  if (!owner || owner.startsWith("demo:order:") || company !== (segment === "company"))
    throw new MedusaError(MedusaError.Types.NOT_FOUND, "Document not found");
}
export function rejectDocumentScopeOverride(request: { query?: unknown; body?: unknown }) {
  for (const value of [request.query, request.body])
    if (value && typeof value === "object" && ["segment", "context", "commerce_scope", "commerceScope", "company_id"].some(key => Object.hasOwn(value, key)))
      throw new MedusaError(MedusaError.Types.INVALID_DATA, "Document commerce scope is assigned by the route");
}
