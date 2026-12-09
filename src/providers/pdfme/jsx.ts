import { describeTemplate, templateCatalogMetadata, type TemplateMetadataRegistry } from "../../lib/template-catalog.js";
export type { TemplateMetadata, TemplateMetadataRegistry, DocumentTemplateDescriptor } from "../../lib/template-catalog.js";
import { writeFile } from "node:fs/promises";
import type { GenerateProps } from "@pdfme/common" with { "resolution-mode": "import" };
import type { RenderResult } from "@pdfme/jsx" with { "resolution-mode": "import" };
import type { PdfmeRenderContext } from "./index.js";

export type PdfmeJsonValue =
  | null
  | boolean
  | number
  | string
  | PdfmeJsonValue[]
  | { [key: string]: PdfmeJsonValue };
export type PdfmeJsonData = { [key: string]: PdfmeJsonValue };
/** Trusted application code, registered on the server, returning native renderToTemplate output. */
export type PdfmeJsxTemplate = (
  data: PdfmeJsonData,
) => RenderResult | Promise<RenderResult>;
export interface PdfmeJsxProviderOptions {
  templateMetadata?: TemplateMetadataRegistry;
  id?: string;
  templates: Readonly<
    Record<string, Readonly<Record<string, PdfmeJsxTemplate>>>
  >;
  plugins?: GenerateProps["plugins"];
  options?: GenerateProps["options"];
  maxInputBytes?: number;
  maxOutputBytes?: number;
}

const identifier = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,199}$/;
function record(value: unknown): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype ||
      Object.getPrototypeOf(value) === null)
  );
}

/** Validate and detach JSON without calling getters, toJSON, or accepting sparse arrays. */
function snapshot(input: unknown, byteLimit: number): PdfmeJsonValue {
  let nodes = 0;
  let bytes = 0;
  function consume(fragment: string) {
    bytes += Buffer.byteLength(fragment, "utf8");
    if (bytes > byteLimit) throw new Error("Template input exceeds byte limit");
  }
  function consumeString(value: string) {
    if (Buffer.byteLength(value, "utf8") > byteLimit)
      throw new Error("Template input exceeds byte limit");
    consume(JSON.stringify(value));
  }
  const ancestors = new Set<object>();
  function copy(value: unknown, depth: number): PdfmeJsonValue {
    if (++nodes > 10_000 || depth > 32)
      throw new Error("Template JSON exceeds depth or node limit");
    if (value === null || typeof value === "boolean") {
      consume(JSON.stringify(value));
      return value;
    }
    if (typeof value === "string") {
      consumeString(value);
      return value;
    }
    if (typeof value === "number" && Number.isFinite(value)) {
      consume(JSON.stringify(value));
      return value;
    }
    if (!Array.isArray(value) && !record(value))
      throw new Error("Template data must be JSON");
    if (ancestors.has(value))
      throw new Error("Template data must be acyclic JSON");
    ancestors.add(value);
    try {
      if (Reflect.ownKeys(value).some((key) => typeof key !== "string"))
        throw new Error("Template data must have string keys");
      if (Array.isArray(value)) {
        if (
          value.length > 10_000 ||
          Object.keys(value).length !== value.length ||
          Object.getOwnPropertyNames(value).length !== value.length + 1
        )
          throw new Error("Template arrays must be dense JSON");
        consume("[]");
        return Array.from({ length: value.length }, (_, index) => {
          if (index > 0) consume(",");
          const descriptor = Object.getOwnPropertyDescriptor(
            value,
            String(index),
          );
          if (!descriptor || !("value" in descriptor))
            throw new Error(
              "Template data must contain JSON values, not accessors",
            );
          return copy(descriptor.value, depth + 1);
        });
      }
      const keys = Object.getOwnPropertyNames(value);
      if (keys.length > 10_000)
        throw new Error("Template JSON exceeds node limit");
      consume("{}");
      const entries = keys.map((key, index) => {
        if (index > 0) consume(",");
        consumeString(key);
        consume(":");
        const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
        if (!descriptor.enumerable || !("value" in descriptor))
          throw new Error(
            "Template data must contain JSON values, not accessors",
          );
        return [key, copy(descriptor.value, depth + 1)] as const;
      });
      return Object.fromEntries(entries);
    } finally {
      ancestors.delete(value);
    }
  }
  return copy(input, 0);
}

/** Beta: pdfme's own JSX runtime, with no React compatibility or code accepted in job input. */
export function createPdfmeJsxProvider(configuration: PdfmeJsxProviderOptions) {
  const id = configuration.id ?? "pdfme-jsx";
  if (!identifier.test(id)) throw new Error("Invalid provider id");
  const limit = configuration.maxInputBytes ?? 64 * 1024;
  const outputLimit = configuration.maxOutputBytes ?? 32 * 1024 * 1024;
  if (![limit, outputLimit].every((n) => Number.isSafeInteger(n) && n > 0))
    throw new Error("Invalid provider byte limit");
  const templates = new Map<string, Map<string, PdfmeJsxTemplate>>();
  for (const [ref, versions] of Object.entries(configuration.templates)) {
    if (!identifier.test(ref) || !record(versions))
      throw new Error("Invalid template reference or revision registry");
    const revisions = new Map<string, PdfmeJsxTemplate>();
    for (const [version, callback] of Object.entries(versions)) {
      if (!identifier.test(version) || typeof callback !== "function")
        throw new Error("Invalid template revision or callback");
      revisions.set(version, callback as PdfmeJsxTemplate);
    }
    templates.set(ref, revisions);
  }
  const plugins = configuration.plugins
    ? { ...configuration.plugins }
    : undefined;
  const generatorOptions = configuration.options
    ? structuredClone(configuration.options)
    : undefined;
  function resolve(input: Record<string, unknown>) {
    const detached = snapshot(input, limit);
    if (
      !record(detached) ||
      Object.keys(detached).some(
        (key) => !["templateRef", "templateVersion", "data"].includes(key),
      )
    ) {
      throw new Error(
        "Only templateRef, templateVersion and data are accepted",
      );
    }
    const { templateRef, templateVersion, data } = detached;
    const callback =
      typeof templateRef === "string" && typeof templateVersion === "string"
        ? templates.get(templateRef)?.get(templateVersion)
        : undefined;
    if (!callback) throw new Error("Unknown registered template revision");
    if (!record(data)) throw new Error("Template data must be a JSON object");
    return { callback, data: data as PdfmeJsonData };
  }
  const metadata = templateCatalogMetadata(configuration.templateMetadata);
  const catalogEntries = () => [...templates].flatMap(([ref, versions]) => [...versions.keys()].map(version => ({ ref, version })));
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
    templating: {
      engine: "pdfme",
      format: "pdfme-jsx",
      documentation: "https://pdfme.com/docs/jsx",
    },
    validate(input: Record<string, unknown>) {
      resolve(input);
    },
    async generate(
      context: PdfmeRenderContext,
    ): Promise<{ path: string; mime_type: string }> {
      context.signal.throwIfAborted();
      const { callback, data } = resolve(context.input);
      await context.reportProgress({
        completed: 0,
        total: 1,
        phase: "rendering",
      });
      context.signal.throwIfAborted();
      const result = await callback(data);
      context.signal.throwIfAborted();
      // A detached result also protects a shared template object returned by trusted callbacks.
      const { template, inputs } = structuredClone(result);
      context.signal.throwIfAborted();
      const { generate } = await import("@pdfme/generator");
      context.signal.throwIfAborted();
      const pdf = await generate({
        template,
        inputs,
        plugins,
        options: generatorOptions,
      });
      context.signal.throwIfAborted();
      if (pdf.byteLength > outputLimit)
        throw new Error("Rendered PDF exceeds byte limit");
      await context.reportProgress({
        completed: 1,
        total: 1,
        phase: "rendered",
      });
      context.signal.throwIfAborted();
      await writeFile(context.outputPath, pdf, {
        flag: "wx",
        signal: context.signal,
        mode: 0o600,
      });
      context.signal.throwIfAborted();
      return { path: context.outputPath, mime_type: "application/pdf" };
    },
  };
}
