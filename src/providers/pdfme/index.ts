import { describeTemplate, templateCatalogMetadata, type TemplateMetadataRegistry } from "../../lib/template-catalog.js";
export type { TemplateMetadata, TemplateMetadataRegistry, DocumentTemplateDescriptor } from "../../lib/template-catalog.js";
import { writeFile } from "node:fs/promises";
import type { GenerateProps, Template } from "@pdfme/common" with { "resolution-mode": "import" };

/** Render context accepted by the built-in pdfme provider. */
export interface PdfmeRenderContext {
  input: Record<string, unknown>;
  outputPath: string;
  signal: AbortSignal;
  reportProgress(progress: { completed: number; total?: number; phase?: string }): Promise<void>;
}

export interface PdfmeProviderOptions {
  templateMetadata?: TemplateMetadataRegistry;
  id?: string;
  templates: Readonly<Record<string, Readonly<Record<string, Template>>>>;
  plugins?: GenerateProps["plugins"];
  options?: GenerateProps["options"];
  maxInputBytes?: number;
  maxOutputBytes?: number;
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

/** Copy descriptors before reading values; serialization must never invoke request code. */
function jsonRecord(value: unknown): Record<string, unknown> {
  if (!record(value)) throw new Error("Expected plain JSON data properties");
  const copy: Record<string, unknown> = Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
    if (typeof key !== "string" || !descriptor.enumerable || !("value" in descriptor)) {
      throw new Error("Expected plain JSON data properties");
    }
    copy[key] = descriptor.value;
  }
  return copy;
}

/** Templates and plugins are trusted application configuration, never HTTP input. */
export function createPdfmeProvider(configuration: PdfmeProviderOptions) {
  const id = configuration.id ?? "pdfme";
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,199}$/.test(id)) throw new Error("Invalid provider id");
  const limit = configuration.maxInputBytes ?? 64 * 1024;
  const outputLimit = configuration.maxOutputBytes ?? 32 * 1024 * 1024;
  if (![limit, outputLimit].every((n) => Number.isSafeInteger(n) && n > 0)) throw new Error("Invalid provider byte limit");
  // Keep the content of each revision stable even if the caller edits its object later.
  const templates = structuredClone(configuration.templates);
  const plugins = configuration.plugins ? { ...configuration.plugins } : undefined;
  const generatorOptions = configuration.options ? structuredClone(configuration.options) : undefined;

  function resolve(input: Record<string, unknown>) {
    input = jsonRecord(input);
    if (Object.keys(input).some((key) => !["templateRef", "templateVersion", "data"].includes(key))) {
      throw new Error("Only templateRef, templateVersion and data are accepted");
    }
    const { templateRef, templateVersion } = input;
    const data = jsonRecord(input.data);
    if (typeof templateRef !== "string" || typeof templateVersion !== "string"
        || !Object.hasOwn(templates, templateRef) || !Object.hasOwn(templates[templateRef], templateVersion)) {
      throw new Error("Unknown registered template revision");
    }
    if (Object.keys(data).length > 128
        || Object.values(data).some((value) => typeof value !== "string")) {
      throw new Error("Template data must contain at most 128 string fields");
    }
    if (Buffer.byteLength(JSON.stringify({ templateRef, templateVersion, data }), "utf8") > limit) throw new Error("Template input exceeds byte limit");
    // Both snapshots are detached from mutable request/application objects.
    return { template: structuredClone(templates[templateRef][templateVersion]), data: { ...data } as Record<string, string> };
  }

  const metadata = templateCatalogMetadata(configuration.templateMetadata);
  const catalogEntries = () => Object.entries(templates).flatMap(([ref, versions]) => Object.entries(versions).map(([version, template]) => ({ ref, version, template })));
  return {
    id,
    formats: ["pdf"] as const,

    listTemplates() { return catalogEntries().map(({ ref, version, template }) => describeTemplate(ref, version, metadata(ref, version), { definition: template, variables: [...new Set(template.schemas.flat().map(field => field.name))].map(name => ({ name, type: "string" })), sections: template.schemas.map((_, index) => ({ name: `Page ${index + 1}` })) })); },
    getTemplatePreviewInput(ref: string, version?: string, mode: "example" | "structure" = "example") {
      if (!catalogEntries().some(entry => entry.ref === ref && entry.version === version)) return undefined;
      const data = metadata(ref, version)[mode === "structure" ? "structureData" : "exampleData"];
      return data === undefined ? undefined : { templateRef: ref, ...(version === undefined ? {} : { templateVersion: version }), data };
    },
    mimeTypes: { pdf: "application/pdf" },
    templating: { engine: "pdfme", format: "pdfme-template-json", documentation: "https://pdfme.com/docs/getting-started" },
    validate(input: Record<string, unknown>) { resolve(input); },
    async generate(context: PdfmeRenderContext): Promise<{ path: string; mime_type: string }> {
      context.signal.throwIfAborted();
      const { template, data } = resolve(context.input);
      await context.reportProgress({ completed: 0, total: 1, phase: "rendering" });
      context.signal.throwIfAborted();
      // pdfme returns bytes in memory. Cancellation is cooperative, not CPU preemption.
      context.signal.throwIfAborted();
      const { generate } = await import("@pdfme/generator");
      context.signal.throwIfAborted();
      const pdf = await generate({ template, inputs: [data], plugins, options: generatorOptions });
      context.signal.throwIfAborted();
      if (pdf.byteLength > outputLimit) throw new Error("Rendered PDF exceeds byte limit");
      await context.reportProgress({ completed: 1, total: 1, phase: "rendered" });
      context.signal.throwIfAborted();
      await writeFile(context.outputPath, pdf, { flag: "wx", signal: context.signal, mode: 0o600 });
      context.signal.throwIfAborted();
      return { path: context.outputPath, mime_type: "application/pdf" };
    },
  };
}
