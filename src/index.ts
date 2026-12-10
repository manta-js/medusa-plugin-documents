export * from "./lib/job-types";
export * from "./lib/job-schema";
export * from "./lib/job-registry";
export * from "./async";
export * from "./lib/types";
export * from "./lib/schema";
export * from "./lib/generate";
export { DOCUMENTS_MODULE } from "./modules/documents";

export type { DocumentTemplateDescriptor, TemplateMetadata, TemplateMetadataRegistry } from "./lib/template-catalog";

export { defineDocumentTags } from "./lib/document-tags";
export type { DocumentTagDefinition, DocumentTagId } from "./lib/document-tags";

export { defineDocumentTemplate, documentJobRequest } from "./lib/document-template";
export type { DocumentTemplateDeclaration, DefinedDocumentTemplate, TemplateDocumentJobRequest, TemplateDocumentJobOptions, BuiltinDocumentEngine } from "./lib/document-template";

export type { DocumentsListWidgetData } from "./admin-injection-zones";

export { documentRequester } from "./lib/document-requester";
export type { DocumentsModuleOptions } from "./modules/documents/service";
