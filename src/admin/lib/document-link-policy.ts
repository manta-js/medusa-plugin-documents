import type { DocumentRecord } from "./document-record";
/** Private actions remain hidden until the server confirms the capability. */
export function canCopyDocumentLink(document: Pick<DocumentRecord, "status" | "access">, privateLinksEnabled: unknown): boolean {
  return document.status === "ready" && (document.access === "public" || privateLinksEnabled === true);
}
