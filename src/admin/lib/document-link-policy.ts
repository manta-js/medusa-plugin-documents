import type { DocumentRecord } from "./document-record";
/** UI policy entry point. The current behavior is retained for the RED baseline. */
export function canCopyDocumentLink(document: Pick<DocumentRecord, "status" | "access">, _privateLinksEnabled: unknown): boolean {
  return document.status === "ready";
}
