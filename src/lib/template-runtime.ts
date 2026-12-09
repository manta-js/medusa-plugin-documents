import { readdir, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import type { AsyncDocumentProvider, DocumentJobInput } from "./job-types";
import { defineDocumentTemplate, documentTemplateFingerprint, isDocumentTemplate, TEMPLATE_PROVIDER_ID, type DefinedDocumentTemplate } from "./document-template";
import { describeTemplate } from "./template-catalog";
import { createAsyncProviderRegistry } from "./job-registry";
import { defineDocumentTags, type DocumentTagDefinition } from "./document-tags";

type Entry = { template: DefinedDocumentTemplate; modulePath: string; exportName: string; provider?: Promise<AsyncDocumentProvider> };
/** Internal trusted-code convention. Never take this directory or module paths from job/HTTP input. */
export class DocumentTemplateRuntime {
  private entries = new Map<string, Entry>();
  private loading?: Promise<void>;
  constructor(private readonly projectRoot = process.cwd(), private readonly production = process.env.NODE_ENV === "production") {
    Object.defineProperties(this.provider, {
      formats: { get: () => [...new Set(["pdf", "xlsx", "csv", ...[...this.entries.values()].flatMap(({ template }) => typeof template.engine === "string" ? [] : [...template.engine.formats])])] },
      mimeTypes: { get: () => Object.assign({ pdf: "application/pdf", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", csv: "text/csv" }, ...[...this.entries.values()].map(({ template }) => typeof template.engine === "string" ? {} : template.engine.mimeTypes)) },
    });
  }
  private key(id: string, version: string) { return JSON.stringify([id, version]); }
  async load(): Promise<void> {
    if (!this.loading) this.loading = this.discover();
    return this.loading;
  }
  private async discover() {
    // Development must not load a stale build. Production prefers the compiled release.
    const source = join(this.projectRoot, "src/documents");
    const compiledRoot = join(this.projectRoot, ".medusa/server/src/documents");
    const candidates = this.production ? [compiledRoot, source] : [source, compiledRoot];
    let directory: string | undefined;
    for (const candidate of candidates) {
      try { if ((await stat(candidate)).isDirectory()) { directory = candidate; break; } }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    }
    if (!directory) return;
    const compiled = directory.includes(`${join(".medusa", "server")}/`) || this.projectRoot.endsWith(join(".medusa", "server"));
    const visit = async (path: string): Promise<void> => {
      for (const file of (await readdir(path, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
        const modulePath = resolve(path, file.name);
        if (file.isDirectory()) { if (file.name !== "__tests__") await visit(modulePath); continue; }
        if (/\.(?:test|spec)\./.test(file.name)) continue;
        if (!file.isFile() || !/\.(?:[cm]?js|tsx?)$/.test(file.name) || /\.d\.ts$/.test(file.name) || (compiled && !/\.[cm]?js$/.test(file.name))) continue;
        // Node's native TypeScript loader does not support all Medusa syntax; development uses its registered transpiler.
        const exports = /\.[cm]?js$/.test(file.name) ? await import(pathToFileURL(modulePath).href) : createRequire(__filename)(modulePath);
        const values = [...Object.entries(exports), ...(exports.default && typeof exports.default === "object" && !isDocumentTemplate(exports.default) ? Object.entries(exports.default) : [])];
        for (const [exportName, value] of values) {
          if (!isDocumentTemplate(value)) continue;
          defineDocumentTemplate(value);
          if (typeof value.engine !== "string") {
            createAsyncProviderRegistry([value.engine]);
            for (const [format, mime] of Object.entries(value.engine.mimeTypes)) {
              const existing = this.provider.mimeTypes[format];
              if (existing && existing !== mime) throw new Error(`Conflicting document engine MIME type for ${format}`);
            }
          }
          const key = this.key(value.id, value.version);
          const previous = this.entries.get(key);
          if (previous) {
            // CommonJS interop may expose the same declaration twice from one module.
            if (previous.template === value) continue;
            throw new Error(`Duplicate document template ${value.id}@${value.version}`);
          }
          this.entries.set(key, { template: value, modulePath, exportName });
        }
      }
    };
    await visit(directory);
  }
  tags(base: readonly DocumentTagDefinition[]): readonly DocumentTagDefinition[] {
    const tags = new Map(base.map(tag => [tag.id, tag]));
    for (const { template } of this.entries.values()) for (const tag of template.tags ?? []) {
      const existing = tags.get(tag.id);
      if (existing && existing.label !== tag.label) throw new Error(`Conflicting document tag ${tag.id}`);
      tags.set(tag.id, tag);
    }
    return defineDocumentTags([...tags.values()]);
  }
  private entry(input: DocumentJobInput): Entry {
    if (typeof input.templateRef !== "string" || typeof input.templateVersion !== "string") throw new Error("Document template reference and version required");
    const entry = this.entries.get(this.key(input.templateRef, input.templateVersion));
    if (!entry) throw new Error(`Document template ${input.templateRef}@${input.templateVersion} unavailable on this server. Export the immutable revision from src/documents.`);
    if (input.templateFingerprint !== documentTemplateFingerprint(entry.template)) throw new Error("Document template revision differs between submitting API and worker");
    if (Object.keys(input).some(key => !["templateRef", "templateVersion", "templateFingerprint", "data"].includes(key))) throw new Error("Unexpected document template input fields");
    if (!input.data || typeof input.data !== "object" || Array.isArray(input.data)) throw new Error("Document template data must be an object");
    return entry;
  }
  private async native(entry: Entry): Promise<AsyncDocumentProvider> {
    if (!entry.provider) entry.provider = (async () => {
      const template = entry.template;
      if (typeof template.engine !== "string") return template.engine;
      const templates = { [template.id]: { [template.version]: template.layout } };
      switch (template.engine) {
        case "pdfmake": return (await import("../providers/pdfmake/index.js")).createPdfmakeProvider({ ...template.engine_options, templates: templates as import("../providers/pdfmake").PdfmakeProviderOptions["templates"] });
        case "pdfme": return (await import("../providers/pdfme/index.js")).createPdfmeProvider({ ...template.engine_options, templates: templates as import("../providers/pdfme").PdfmeProviderOptions["templates"] });
        case "excel": return (await import("../providers/excel/index.js")).createExcelProvider({ ...template.engine_options, templates: templates as import("../providers/excel").ExcelProviderOptions["templates"] });
        case "react-pdf": return (await import("../providers/react-pdf/index.js")).createReactPdfProvider({ ...template.engine_options, templates: { [template.id]: { [template.version]: { modulePath: entry.modulePath, exportName: entry.exportName, declarationLayout: true } } } });
        default: throw new Error("Unknown document template engine");
      }
    })();
    return entry.provider;
  }
  readonly provider: AsyncDocumentProvider = {
    id: TEMPLATE_PROVIDER_ID,
    get formats() { return ["pdf", "xlsx", "csv"]; },
    mimeTypes: { pdf: "application/pdf", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", csv: "text/csv" },
    listTemplates: async () => {
      await this.load();
      return [...this.entries.values()].map(({ template }) => ({ ...describeTemplate(template.id, template.version, template.metadata ?? {}), formats: [template.format], engine: typeof template.engine === "string" ? template.engine : template.engine.id }));
    },
    getTemplatePreviewInput: async (ref, version, mode = "example") => {
      await this.load();
      const template = this.entries.get(this.key(ref, version ?? "1"))?.template;
      const data = template?.metadata?.[mode === "structure" ? "structureData" : "exampleData"];
      return !template || data === undefined ? undefined : { templateRef: ref, templateVersion: template.version, templateFingerprint: documentTemplateFingerprint(template), data };
    },
    validate: async (input, format) => {
      await this.load();
      const entry = this.entry(input);
      if (format !== undefined && format !== entry.template.format) throw new Error("Document template format mismatch");
      const provider = await this.native(entry);
      await provider.validate?.(typeof entry.template.engine === "string" ? { templateRef: entry.template.id, templateVersion: entry.template.version, data: input.data } : input.data as DocumentJobInput, entry.template.format, typeof entry.template.engine === "string" ? undefined : entry.template.layout);
    },
    generate: async context => {
      await this.load();
      const entry = this.entry(context.input);
      if (context.format !== entry.template.format) throw new Error("Document template format mismatch");
      const provider = await this.native(entry);
      const input = typeof entry.template.engine === "string" ? { templateRef: entry.template.id, templateVersion: entry.template.version, data: context.input.data } : context.input.data as DocumentJobInput;
      return provider.generate({ ...context, input, ...(typeof entry.template.engine === "string" ? {} : { template: entry.template.layout }) });
    },
  };
}
