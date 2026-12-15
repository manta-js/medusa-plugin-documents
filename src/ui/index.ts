/** Generic Admin building blocks. Import this entry only from client-side Admin code. */
export { DocumentReviewDrawer } from "../admin/components/document-review-drawer";
export { DocumentTags } from "../admin/components/document-tags";
export { watchDocument } from "../admin/lib/watch-document";
export type { DocumentRequestOptions } from "../admin/lib/client";
export { documentRequest, documentDownload } from "../admin/lib/client";
export { statusPresentation, isDocumentActive } from "../admin/lib/document-display";
export type { DocumentRecord, DocumentLink, DocumentTagDefinition, DocumentRequester } from "../admin/lib/document-record";

export type { DocumentsBasePath, DocumentsApiBase } from "../admin/lib/admin-route";
