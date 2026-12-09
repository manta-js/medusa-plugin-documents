/// <reference path="../admin/lib/preview-assets.d.ts" />
/** Generic Admin building blocks. Import this entry only from client-side Admin code. */
export { DocumentReviewDrawer } from "../admin/components/document-review-drawer";
export { DocumentTags } from "../admin/components/document-tags";
export { documentRequest, documentDownload } from "../admin/lib/client";
export { statusPresentation, isDocumentActive } from "../admin/lib/document-display";
export type { DocumentRecord, DocumentLink, DocumentTagDefinition } from "../admin/lib/document-record";
