import type {} from "@medusajs/admin-shared";

/** Native Medusa widget zones exposed by the Documents Admin route. */
declare module "@medusajs/admin-shared" {
  interface InjectionZoneRegistry {
    "documents.list": true;
  }
}

/** Data passed to widgets registered in the documents.list injection zone. */
export interface DocumentsListWidgetData {
  /** Fixed commerce facade used by this page; absent on historical consumers. */
  commerceSegment?: "personal" | "company";
  apiBase?: "/admin/manta/documents" | "/admin/b2b/documents";
  /** Refresh the visible document list after an application action. */
  refreshDocuments: () => Promise<void>;
}
