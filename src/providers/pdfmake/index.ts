import { describeTemplate, templateCatalogMetadata, type TemplateMetadataRegistry } from "../../lib/template-catalog.js";
export type { TemplateMetadata, TemplateMetadataRegistry, DocumentTemplateDescriptor } from "../../lib/template-catalog.js";
import { open, unlink } from "node:fs/promises";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import PdfPrinter from "pdfmake";
import type { TDocumentDefinitions, TFontDictionary } from "pdfmake/interfaces.js";

export type { TDocumentDefinitions, TFontDictionary } from "pdfmake/interfaces.js";
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export type PdfmakeTemplate = (data: Record<string, JsonValue>) => TDocumentDefinitions | Promise<TDocumentDefinitions>;
/** Structural Documents port: no Medusa or Documents dependency. */
export interface PdfmakeRenderContext {
  input: Record<string, unknown>;
  format: string;
  outputPath: string;
  signal: AbortSignal;
  reportProgress(progress: { completed: number; total?: number; phase?: string }): Promise<void>;
}
export interface PdfmakeProviderOptions {
  templateMetadata?: TemplateMetadataRegistry;
  id?: string;
  /** Trusted server callbacks, indexed by application reference and immutable revision. */
  templates: Readonly<Record<string, Readonly<Record<string, PdfmakeTemplate>>>>;
  /** Trusted local fonts; omitted configuration uses PDFKit's built-in Helvetica. */
  fonts?: TFontDictionary;
  maxInputBytes?: number;
  maxOutputBytes?: number;
}
const identifier = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,199}$/;
const helvetica: TFontDictionary = { Helvetica: { normal: "Helvetica", bold: "Helvetica-Bold", italics: "Helvetica-Oblique", bolditalics: "Helvetica-BoldOblique" } };
function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}
function keys(value: object): string[] {
  const names = Object.keys(value);
  if (Reflect.ownKeys(value).length !== names.length || names.some(key => !("value" in Object.getOwnPropertyDescriptor(value, key)!))) {
    throw new Error("Expected plain JSON data properties");
  }
  return names;
}
/** Copy without invoking getters/toJSON; bound depth, node count and encoded bytes while copying. */
function snapshot(value: unknown, limit: number): Record<string, unknown> {
  let bytes = 0;
  let nodes = 0;
  const active = new Set<object>();
  const account = (count: number) => { bytes += count; if (bytes > limit) throw new Error("Template input exceeds byte limit"); };
  const string = (text: string) => {
    if (text.length > limit) throw new Error("Template input exceeds byte limit");
    account(Buffer.byteLength(JSON.stringify(text), "utf8"));
  };
  function copy(item: unknown, depth: number): JsonValue {
    if (++nodes > 100_000 || depth > 32) throw new Error("Template JSON exceeds depth or node limit");
    if (item === null || typeof item === "boolean") { account(item === null ? 4 : item ? 4 : 5); return item; }
    if (typeof item === "string") { string(item); return item; }
    if (typeof item === "number" && Number.isFinite(item)) { account(String(item).length); return item; }
    if (typeof item !== "object" || item === null || active.has(item)) throw new Error("Expected finite, acyclic plain JSON data");
    active.add(item);
    let result: JsonValue;
    if (Array.isArray(item)) {
      if (Object.getPrototypeOf(item) !== Array.prototype || item.length > limit || Object.keys(item).length !== item.length
          || Reflect.ownKeys(item).length !== item.length + 1
          || Object.keys(item).some((key, index) => key !== String(index) || !("value" in Object.getOwnPropertyDescriptor(item, key)!))) throw new Error("Expected dense JSON arrays");
      account(2 + Math.max(0, item.length - 1));
      result = item.map(child => copy(child, depth + 1));
    } else {
      if (!record(item)) throw new Error("Expected plain JSON objects");
      const names = keys(item);
      account(2 + Math.max(0, names.length - 1));
      const object: Record<string, JsonValue> = Object.create(null);
      for (const name of names) { string(name); account(1); object[name] = copy(item[name], depth + 1); }
      result = object;
    }
    active.delete(item);
    return result;
  }
  if (!record(value)) throw new Error("Expected a plain JSON request");
  return copy(value, 0) as Record<string, unknown>;
}
function registry(source: PdfmakeProviderOptions["templates"]) {
  if (!record(source) || !keys(source).length || keys(source).length > 128) throw new Error("Register 1–128 template references");
  const templates: Record<string, Record<string, PdfmakeTemplate>> = Object.create(null);
  for (const ref of keys(source)) {
    const revisions = source[ref];
    if (!identifier.test(ref) || !record(revisions) || !keys(revisions).length || keys(revisions).length > 128) throw new Error("Invalid template references or revisions");
    templates[ref] = Object.create(null);
    for (const version of keys(revisions)) {
      if (!identifier.test(version) || typeof revisions[version] !== "function") throw new Error("Register native pdfmake template callbacks");
      templates[ref][version] = revisions[version];
    }
  }
  return templates;
}
/** Static embedded-image check; trusted dynamic callbacks and SVG remain the application's responsibility. */
function checkImages(definition: TDocumentDefinitions) {
  const embedded = (value: unknown) => typeof value === "string" && /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
  const images = definition.images ?? {};
  for (const value of Object.values(images)) if (!embedded(value)) throw new Error("Use embedded PNG/JPEG images in native templates");
  const seen = new Set<object>();
  function walk(value: unknown): void {
    if (!value || typeof value !== "object" || seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) { value.forEach(walk); return; }
    for (const [key, child] of Object.entries(value)) {
      if (key === "image" && !(embedded(child) || (typeof child === "string" && Object.hasOwn(images, child)))) throw new Error("Use embedded PNG/JPEG images in native templates");
      if (key !== "images") walk(child);
    }
  }
  walk(definition);
}

/** Native pdfmake definitions belong to trusted server code; request input only selects a revision and supplies JSON. */
export function createPdfmakeProvider(configuration: PdfmakeProviderOptions) {
  const id = configuration.id ?? "pdfmake";
  if (!identifier.test(id)) throw new Error("Invalid provider id");
  const inputLimit = configuration.maxInputBytes ?? 1024 * 1024;
  const outputLimit = configuration.maxOutputBytes ?? 32 * 1024 * 1024;
  if (![inputLimit, outputLimit].every(n => Number.isSafeInteger(n) && n > 0)) throw new Error("Invalid provider byte limit");
  const templates = registry(configuration.templates);
  const fonts = Object.fromEntries(Object.entries(configuration.fonts ?? helvetica).map(([name, family]) => [
    name, Object.fromEntries(Object.entries(family).map(([variant, source]) => [
      variant, Buffer.isBuffer(source) ? Buffer.from(source) : typeof source === "string" || source === undefined ? source : structuredClone(source),
    ])),
  ])) as TFontDictionary;
  function resolve(input: Record<string, unknown>) {
    const request = snapshot(input, inputLimit);
    if (Object.keys(request).some(key => !["templateRef", "templateVersion", "data"].includes(key))) throw new Error("Only templateRef, templateVersion and data are accepted");
    const { templateRef, templateVersion, data } = request;
    if (typeof templateRef !== "string" || typeof templateVersion !== "string"
        || !Object.hasOwn(templates, templateRef) || !Object.hasOwn(templates[templateRef], templateVersion)) throw new Error("Unknown registered template revision");
    if (!record(data)) throw new Error("Template data must be a plain JSON object");
    return { template: templates[templateRef][templateVersion], data: data as Record<string, JsonValue> };
  }
  const metadata = templateCatalogMetadata(configuration.templateMetadata);
  const catalogEntries = () => Object.entries(templates).flatMap(([ref, versions]) => Object.entries(versions).map(([version, template]) => ({ ref, version, template })));
  return {
    id,
    formats: ["pdf"] as const,

    listTemplates() { return catalogEntries().map(({ ref, version }) => describeTemplate(ref, version, metadata(ref, version))); },
    getTemplatePreviewInput(ref: string, version?: string, mode: "example" | "structure" = "example") {
      if (!catalogEntries().some(entry => entry.ref === ref && entry.version === version)) return undefined;
      const data = metadata(ref, version)[mode === "structure" ? "structureData" : "exampleData"];
      return data === undefined ? undefined : { templateRef: ref, ...(version === undefined ? {} : { templateVersion: version }), data };
    },
    mimeTypes: { pdf: "application/pdf" },
    templating: { engine: "pdfmake", format: "pdfmake-document-definition" } as const,
    validate(input: Record<string, unknown>) { resolve(input); },
    async generate(context: PdfmakeRenderContext): Promise<{ path: string; mime_type: string }> {
      context.signal.throwIfAborted();
      if (context.format !== "pdf") throw new Error("Unsupported pdfmake document format");
      const { template, data } = resolve(context.input);
      await context.reportProgress({ completed: 0, total: 1, phase: "rendering" });
      context.signal.throwIfAborted();
      const definition = await template(data);
      context.signal.throwIfAborted();
      checkImages(definition);
      // PDFKit layout is synchronous CPU work. Cancellation is cooperative around it and during output streaming.
      const document = new PdfPrinter(fonts).createPdfKitDocument({ ...definition, defaultStyle: { font: "Helvetica", ...definition.defaultStyle } });
      let handle: Awaited<ReturnType<typeof open>> | undefined;
      try {
        context.signal.throwIfAborted();
        handle = await open(context.outputPath, "wx", 0o600);
        context.signal.throwIfAborted();
        let bytes = 0;
        const bound = new Transform({ transform(chunk: Buffer, _encoding, callback) {
          bytes += chunk.length;
          callback(bytes > outputLimit ? new Error("Rendered PDF exceeds byte limit") : null, chunk);
        } });
        const output = handle.createWriteStream({ autoClose: true });
        const completion = pipeline(document, bound, output, { signal: context.signal });
        document.end();
        await completion;
        context.signal.throwIfAborted();
        await handle.close();
        await context.reportProgress({ completed: 1, total: 1, phase: "rendered" });
        context.signal.throwIfAborted();
      } catch (error) {
        document.destroy();
        if (handle) { await handle.close().catch(() => {}); await unlink(context.outputPath).catch(() => {}); }
        throw error;
      }
      return { path: context.outputPath, mime_type: "application/pdf" };
    },
  };
}

// Compatibility for callers of the original low-level buffer renderer.
export { PdfmakeDocumentProvider } from "./legacy";
export { default } from "./legacy";
