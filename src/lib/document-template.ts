import { validateDocumentJobRequest, validateJobJson } from "./job-schema";
import { createHash } from "node:crypto";
import type { AsyncDocumentProvider, DocumentJobInput, DocumentJobRequest } from "./job-types";
import type { DocumentTagDefinition } from "./document-tags";
import { defineDocumentTags, normalizeDocumentTags } from "./document-tags";
import type { TemplateMetadata } from "./template-catalog";
import type { PdfmakeTemplate, PdfmakeProviderOptions } from "../providers/pdfmake";
import type { ExcelTemplate, ExcelProviderOptions } from "../providers/excel";
import type { PdfmeProviderOptions } from "../providers/pdfme";
import type { ReactPdfProviderOptions } from "../providers/react-pdf";
import type { ReactElement } from "react";

export const TEMPLATE_PROVIDER_ID = "documents-templates";
const marker = "manta-document-template-v1";
export type BuiltinDocumentEngine = "pdfmake" | "react-pdf" | "pdfme" | "excel";
type NativeOptions<T> = Omit<T, "id" | "templates" | "templateMetadata">;
type Engines = {
  pdfmake: { layout: PdfmakeTemplate; engine_options?: NativeOptions<PdfmakeProviderOptions> };
  "react-pdf": { layout: (data: DocumentJobInput, context?: { reportProgress(progress: { completed: number; total?: number; phase?: string }): Promise<void> }) => ReactElement | Promise<ReactElement>; engine_options?: NativeOptions<ReactPdfProviderOptions> };
  pdfme: { layout: PdfmeProviderOptions["templates"][string][string]; engine_options?: NativeOptions<PdfmeProviderOptions> };
  excel: { layout: ExcelTemplate; engine_options?: NativeOptions<ExcelProviderOptions> };
};
type CommonTemplate = {
  id: string;
  version?: string;
  format: string;
  tags?: readonly DocumentTagDefinition[];
  metadata?: TemplateMetadata;
};
export type DocumentTemplateDeclaration = CommonTemplate & ({ [E in BuiltinDocumentEngine]: { engine: E } & Engines[E] }[BuiltinDocumentEngine] | { engine: AsyncDocumentProvider; layout?: unknown });
export type DefinedDocumentTemplate = DocumentTemplateDeclaration & { readonly version: string; readonly __document_template: typeof marker };
export type TemplateDocumentJobRequest = Omit<DocumentJobRequest, "provider_id" | "format" | "input" | "filename"> & {
  template: DefinedDocumentTemplate;
  data: DocumentJobInput;
  filename?: string;
};
export type TemplateDocumentJobOptions = Omit<TemplateDocumentJobRequest, "template">;
const identifier = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,199}$/;
/** Trusted application code. Export declarations from src/documents for independent workers. */
export function defineDocumentTemplate<const T extends DocumentTemplateDeclaration>(declaration: T): T & DefinedDocumentTemplate {
  const version = declaration.version ?? "1";
  if (!identifier.test(declaration.id) || !identifier.test(version)) throw new Error("Invalid document template id or version");
  const engine = declaration.engine;
  const formats = typeof engine === "string" ? ({ pdfmake: ["pdf"], "react-pdf": ["pdf"], pdfme: ["pdf"], excel: ["xlsx", "csv"] } as Record<string, string[]>)[engine] : engine?.formats;
  if (!formats || (typeof engine !== "string" && (typeof engine.generate !== "function" || !identifier.test(engine.id)))) throw new Error("Unknown document template engine");
  if (!formats.includes(declaration.format)) throw new Error("Document template engine does not support format");
  if ((engine === "pdfmake" || engine === "react-pdf") && typeof declaration.layout !== "function") throw new Error("Document template layout must be a function");
  defineDocumentTags(declaration.tags ?? []);
  return Object.freeze({ ...declaration, version, __document_template: marker }) as T & DefinedDocumentTemplate;
}
export function isDocumentTemplate(value: unknown): value is DefinedDocumentTemplate {
  return !!value && typeof value === "object" && Object.getOwnPropertyDescriptor(value, "__document_template")?.value === marker;
}
/** Detect incompatible API/worker declarations without persisting executable values. Versions remain immutable application releases. */
export function documentTemplateFingerprint(template: DefinedDocumentTemplate): string {
  const seen = new Set<object>();
  function stable(value: unknown): unknown {
    if (typeof value === "function") return { callback: Function.prototype.toString.call(value) };
    if (!value || typeof value !== "object") return value;
    if (seen.has(value)) throw new Error("Cyclic document template declaration");
    seen.add(value);
    const result = Array.isArray(value) ? value.map(stable) : Object.fromEntries(Object.keys(value).sort().map(key => [key, stable((value as Record<string, unknown>)[key])]));
    seen.delete(value);
    return result;
  }
  return createHash("sha256").update(JSON.stringify(stable({ id: template.id, version: template.version, engine: template.engine, format: template.format, layout: template.layout, engine_options: "engine_options" in template ? template.engine_options : undefined }))).digest("hex");
}
/** Call in trusted server code before entering a persisted workflow. Only the returned JSON enters workflow storage. */
export function documentJobRequest(template: DefinedDocumentTemplate, options: TemplateDocumentJobOptions): DocumentJobRequest {
  if (!isDocumentTemplate(template)) throw new Error("Expected a defined document template");
  const { data, filename, tags, ...controls } = options;
  // Apply the strict JSON property checks before a persisted workflow can serialize input.
  validateJobJson(data, 0, "metadata");
  const request = validateDocumentJobRequest({
    ...controls,
    provider_id: TEMPLATE_PROVIDER_ID,
    format: template.format,
    filename: filename ?? `${template.id}.${template.format}`,
    tags: normalizeDocumentTags(tags ?? template.tags?.map(tag => tag.id)),
    input: { templateRef: template.id, templateVersion: template.version, templateFingerprint: documentTemplateFingerprint(template), data },
  });
  return JSON.parse(JSON.stringify(request)) as DocumentJobRequest;
}
