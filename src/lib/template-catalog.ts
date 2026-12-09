/** Explicit safe application metadata. Never expose module paths or stringify callbacks. */
export interface TemplateMetadata {
  name?: string;
  description?: string;
  variables?: { name: string; type?: string; required?: boolean; description?: string }[];
  sections?: { name: string; description?: string }[];
  layout?: unknown;
  definition?: unknown;
  source?: { language: string; code: string };
  /** Server-only example data, never included in the catalog. */
  exampleData?: Record<string, unknown>;
  /** Server-only input for the application template layout mode. */
  structureData?: Record<string, unknown>;
}
export interface DocumentTemplateDescriptor extends Omit<TemplateMetadata, "exampleData" | "structureData"> {
  template_ref: string;
  /** Rendering technology declared by this template, when supplied. */
  engine?: string;
  formats?: string[];
  template_version?: string;
  preview_available: boolean;
  structure_preview_available?: boolean;
}
export type TemplateMetadataRegistry = Readonly<Record<string, Readonly<Record<string, TemplateMetadata>>>>;

/** A bounded JSON clone, without invoking accessors, toJSON, or accepting prototype keys. */
export function catalogJson(value: unknown): any {
  let nodes = 0;
  let bytes = 0;
  const active = new Set<object>();
  function copy(item: unknown, depth: number): any {
    if (++nodes > 10000 || depth > 24) throw new Error("Template catalog JSON exceeds structural limits");
    if (item === null || typeof item === "boolean" || typeof item === "string" || (typeof item === "number" && Number.isFinite(item))) {
      if (typeof item === "string" && item.length > 200000) throw new Error("Template catalog text exceeds limit");
      bytes += Buffer.byteLength(JSON.stringify(item));
      if (bytes > 512 * 1024) throw new Error("Template catalog JSON exceeds byte limit");
      return item;
    }
    if (!item || typeof item !== "object" || active.has(item)) throw new Error("Template catalog requires acyclic plain JSON");
    const array = Array.isArray(item);
    if (Object.getPrototypeOf(item) !== (array ? Array.prototype : Object.prototype) && Object.getPrototypeOf(item) !== null) throw new Error("Template catalog requires plain JSON");
    active.add(item);
    const output: any = array ? [] : Object.create(null);
    const names = Reflect.ownKeys(item);
    if (names.length > 10001) throw new Error("Template catalog collection exceeds limit");
    let index = 0;
    for (const key of names) {
      if (array && key === "length") continue;
      const descriptor = Object.getOwnPropertyDescriptor(item, key)!;
      if (typeof key !== "string" || !descriptor.enumerable || !("value" in descriptor) || ["__proto__", "constructor", "prototype"].includes(key)
          || (array && key !== String(index++))) throw new Error("Template catalog requires JSON data properties");
      bytes += Buffer.byteLength(key) + 4;
      output[key] = copy(descriptor.value, depth + 1);
    }
    if (array && index !== (item as unknown[]).length) throw new Error("Template catalog requires dense arrays");
    active.delete(item);
    return output;
  }
  return copy(value, 0);
}

export function templateCatalogMetadata(metadata: TemplateMetadataRegistry | undefined) {
  const saved = catalogJson(metadata ?? {});
  return (ref: string, version?: string): TemplateMetadata =>
    catalogJson(Object.hasOwn(saved, ref) && Object.hasOwn(saved[ref], version ?? "default") ? saved[ref][version ?? "default"] : {});
}
export function describeTemplate(ref: string, version: string | undefined, metadata: TemplateMetadata, native: Partial<TemplateMetadata> = {}): DocumentTemplateDescriptor {
  const result: DocumentTemplateDescriptor = { template_ref: ref, ...(version === undefined ? {} : { template_version: version }), preview_available: metadata.exampleData !== undefined, structure_preview_available: metadata.structureData !== undefined };
  const selected = { ...native, ...metadata };
  for (const key of ["name", "description"] as const) {
    if (selected[key] !== undefined) {
      if (typeof selected[key] !== "string" || selected[key]!.length > 4000) throw new Error("Invalid template catalog text");
      result[key] = selected[key];
    }
  }
  if (selected.variables !== undefined) {
    if (!Array.isArray(selected.variables) || selected.variables.length > 1000) throw new Error("Invalid template variables");
    result.variables = selected.variables.map(variable => {
      if (!variable || typeof variable.name !== "string" || variable.name.length > 200) throw new Error("Invalid template variable name");
      const output: NonNullable<TemplateMetadata["variables"]>[number] = { name: variable.name };
      for (const key of ["type", "description"] as const) if (variable[key] !== undefined) {
        if (typeof variable[key] !== "string" || variable[key]!.length > 4000) throw new Error("Invalid template variable text");
        output[key] = variable[key];
      }
      if (variable.required !== undefined) {
        if (typeof variable.required !== "boolean") throw new Error("Invalid template variable requirement");
        output.required = variable.required;
      }
      return output;
    });
  }
  if (selected.sections !== undefined) {
    if (!Array.isArray(selected.sections) || selected.sections.length > 1000) throw new Error("Invalid template sections");
    result.sections = selected.sections.map(section => {
      if (!section || typeof section.name !== "string" || section.name.length > 4000 || (section.description !== undefined && (typeof section.description !== "string" || section.description.length > 4000))) throw new Error("Invalid template section");
      return { name: section.name, ...(section.description === undefined ? {} : { description: section.description }) };
    });
  }
  for (const key of ["layout", "definition"] as const) if (selected[key] !== undefined) result[key] = catalogJson(selected[key]);
  if (selected.source !== undefined) {
    if (!selected.source || typeof selected.source.language !== "string" || selected.source.language.length > 100 || typeof selected.source.code !== "string" || selected.source.code.length > 200000) throw new Error("Invalid template source descriptor");
    result.source = { language: selected.source.language, code: selected.source.code };
  }
  catalogJson(result);
  return result;
}
