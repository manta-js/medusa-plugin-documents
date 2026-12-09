import { describeTemplate, templateCatalogMetadata, type TemplateMetadataRegistry } from "../../lib/template-catalog.js";
export type { TemplateMetadata, TemplateMetadataRegistry, DocumentTemplateDescriptor } from "../../lib/template-catalog.js";
import { open, unlink } from "node:fs/promises";
import ExcelJS from "exceljs";

/** Render context accepted by the built-in Excel provider. */
export interface ExcelRenderContext {
  input: Record<string, unknown>;
  format: string;
  outputPath: string;
  signal: AbortSignal;
  reportProgress(progress: { completed: number; total?: number; phase?: string }): Promise<void>;
}
export interface ExcelColumn {
  key: string;
  header: string;
  width?: number;
  numFmt?: string;
  /** Embedded PNG/JPEG data URI column. XLSX only. Dimensions in pixels, 16..320. */
  image?: { width?: number; height?: number };
}
export interface ExcelSheet {
  name: string;
  /** Key of a row array in request.data. */
  source: string;
  columns: ExcelColumn[];
}
export interface ExcelTemplate { sheets: ExcelSheet[] }
export interface ExcelProviderOptions {
  templateMetadata?: TemplateMetadataRegistry;
  id?: string;
  templates: Readonly<Record<string, Readonly<Record<string, ExcelTemplate>>>>;
  /** Permit declarative JSON workbook schemas in job input. Defaults to false. */
  allowInlineTemplate?: boolean;
  maxInputBytes?: number;
  maxOutputBytes?: number;
}

type Cell = string | number | boolean | null;
const MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const CSV_MIME = "text/csv";

function csvCell(value: Cell): string {
  let content = value === null ? "" : String(value);
  // CSV has no cell types: shield text formulas, while genuine numbers stay numeric.
  if (typeof value === "string" && /^[\s]*[=+@-]/u.test(content)) content = "'" + content;
  return /[",\r\n]/.test(content) ? `"${content.replace(/"/g, '""')}"` : content;
}
const MAX_ROWS = 10_000;
const MAX_SHEETS = 16;
const MAX_COLUMNS = 256;
const identifier = /^[a-zA-Z0-9_][a-zA-Z0-9_.:-]{0,127}$/;
const invalidXml = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/u;

const MAX_IMAGE_BYTES = 512 * 1024;
/** Validate both the declared MIME and binary header without resolving any resource. */
function imageData(value: unknown): { buffer: Buffer; extension: "png" | "jpeg" } {
  if (typeof value !== "string" || value.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 30) throw new Error("Invalid image data URI or image byte limit");
  const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match || match[2].length % 4) throw new Error("Image columns require PNG/JPEG base64 data URIs");
  const buffer = Buffer.from(match[2], "base64");
  if (buffer.length > MAX_IMAGE_BYTES || buffer.toString("base64") !== match[2]) throw new Error("Invalid image base64 or image byte limit");
  let width = 0, height = 0;
  if (match[1] === "png") {
    if (buffer.length < 33 || buffer.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a" || buffer.readUInt32BE(8) !== 13 || buffer.toString("ascii", 12, 16) !== "IHDR" || buffer.subarray(-8, -4).toString("ascii") !== "IEND") throw new Error("Invalid PNG signature");
    width = buffer.readUInt32BE(16); height = buffer.readUInt32BE(20);
  } else {
    if (buffer.length < 4 || buffer[0] !== 255 || buffer[1] !== 216 || buffer.at(-2) !== 255 || buffer.at(-1) !== 217) throw new Error("Invalid JPEG signature");
    for (let offset = 2; offset + 4 <= buffer.length;) {
      if (buffer[offset++] !== 255) break;
      while (buffer[offset] === 255) offset++;
      const marker = buffer[offset++];
      if (marker === 0xda || marker === 0xd9) break;
      const length = buffer.readUInt16BE(offset);
      if (length < 2 || offset + length > buffer.length) break;
      if ([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker) && length >= 8) { height = buffer.readUInt16BE(offset + 3); width = buffer.readUInt16BE(offset + 5); break; }
      offset += length;
    }
  }
  if (!width || !height || width > 4096 || height > 4096 || width * height > 16_000_000) throw new Error("Image dimensions exceed 4096 pixels per edge or 16 million pixels");
  return { buffer, extension: match[1] as "png" | "jpeg" };
}
function hasImages(template: ExcelTemplate) { return template.sheets.some(sheet => sheet.columns.some(column => column.image)); }

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}
function keys(value: Record<string, unknown>): string[] {
  const names = Object.keys(value);
  // JSON objects have enumerable string data properties, never getters or symbols.
  if (Reflect.ownKeys(value).length !== names.length || names.some(key => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
    return !("value" in descriptor);
  })) throw new Error("Expected plain JSON data properties");
  return names;
}
function array(value: unknown): value is unknown[] {
  return Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype
    && Reflect.ownKeys(value).length === value.length + 1
    && Object.keys(value).length === value.length
    && Object.keys(value).every(key => /^(0|[1-9][0-9]*)$/.test(key)
      && Number(key) < value.length && "value" in Object.getOwnPropertyDescriptor(value, key)!);
}
function fields(value: unknown, allowed: readonly string[]): asserts value is Record<string, unknown> {
  if (!record(value) || keys(value).some(key => !allowed.includes(key))) throw new Error("Invalid workbook schema or request fields");
}
function text(value: unknown, max = 32767): value is string {
  return typeof value === "string" && value.length <= max && !invalidXml.test(value) && value.isWellFormed();
}
function name(value: unknown): value is string {
  return typeof value === "string" && identifier.test(value);
}
function snapshotTemplates(value: unknown, allowEmpty = false): Record<string, Record<string, ExcelTemplate>> {
  if (!record(value) || (!allowEmpty && keys(value).length === 0) || keys(value).length > 128) throw new Error("Register 1–128 template references");
  const result: Record<string, Record<string, ExcelTemplate>> = Object.create(null);
  for (const ref of keys(value)) {
    const versions = value[ref];
    if (!name(ref) || !record(versions) || keys(versions).length === 0 || keys(versions).length > 128) throw new Error("Invalid template revisions");
    result[ref] = Object.create(null);
    for (const version of keys(versions)) {
      if (!name(version)) throw new Error("Invalid template revision");
      const template = versions[version];
      fields(template, ["sheets"]);
      if (!array(template.sheets) || !template.sheets.length || template.sheets.length > MAX_SHEETS) throw new Error("Register 1–16 workbook sheets");
      const sheetNames = new Set<string>();
      const sheets = template.sheets.map((sheet: unknown): ExcelSheet => {
        fields(sheet, ["name", "source", "columns"]);
        if (!text(sheet.name, 31) || !sheet.name.trim() || /[\[\]*?:/\\]/.test(sheet.name)
            || sheet.name.startsWith("'") || sheet.name.endsWith("'") || sheet.name.toLowerCase() === "history"
            || sheetNames.has(sheet.name.toLowerCase()) || !name(sheet.source)) throw new Error("Invalid or duplicate worksheet name/source");
        sheetNames.add(sheet.name.toLowerCase());
        if (!array(sheet.columns) || !sheet.columns.length || sheet.columns.length > MAX_COLUMNS) throw new Error("Register 1–256 sheet columns");
        const columnKeys = new Set<string>();
        const columns = sheet.columns.map((column: unknown): ExcelColumn => {
          fields(column, ["key", "header", "width", "numFmt", "image"]);
          if (!name(column.key) || columnKeys.has(column.key) || !text(column.header)
              || (Object.hasOwn(column, "width") && (typeof column.width !== "number" || !Number.isFinite(column.width) || column.width <= 0 || column.width > 255))
              || (Object.hasOwn(column, "numFmt") && (!text(column.numFmt, 255) || !column.numFmt.length))) throw new Error("Invalid or duplicate workbook column");
          if (Object.hasOwn(column, "image")) {
            fields(column.image, ["width", "height"]);
            for (const dimension of Object.values(column.image)) if (!Number.isInteger(dimension) || (dimension as number) < 16 || (dimension as number) > 320) throw new Error("Image dimensions must be integers from 16 to 320 pixels");
          }
          columnKeys.add(column.key);
          return { key: column.key, header: column.header,
            ...(Object.hasOwn(column, "width") ? { width: column.width as number } : {}),
            ...(Object.hasOwn(column, "numFmt") ? { numFmt: column.numFmt as string } : {}),
            ...(Object.hasOwn(column, "image") ? { image: { ...column.image as {width?: number; height?: number} } } : {}),
          };
        });
        return { name: sheet.name, source: sheet.source, columns };
      });
      result[ref][version] = { sheets };
    }
  }
  return result;
}

async function writeArtifact(context: ExcelRenderContext, bytes: Buffer, mime: string) {
  context.signal.throwIfAborted();
  const handle = await open(context.outputPath, "wx", 0o600);
  try {
    context.signal.throwIfAborted();
    await handle.writeFile(bytes, { signal: context.signal });
    context.signal.throwIfAborted();
    await handle.close();
    context.signal.throwIfAborted();
  } catch (error) {
    await handle.close().catch(() => {});
    await unlink(context.outputPath).catch(() => {});
    throw error;
  }
  return { path: context.outputPath, mime_type: mime };
}

/** Register workbook schemas and optionally accept declarative JSON schemas in job input. */
export function createExcelProvider(configuration: ExcelProviderOptions) {
  const id = configuration.id ?? "excel";
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,199}$/.test(id)) throw new Error("Invalid provider id");
  const inputLimit = configuration.maxInputBytes ?? 1024 * 1024;
  const outputLimit = configuration.maxOutputBytes ?? 32 * 1024 * 1024;
  if (![inputLimit, outputLimit].every(n => Number.isSafeInteger(n) && n > 0)) throw new Error("Invalid provider byte limit");
  // Validate and copy only supported properties; later application mutations cannot change a revision.
  if (configuration.allowInlineTemplate !== undefined && typeof configuration.allowInlineTemplate !== "boolean") throw new Error("Invalid inline template option");
  const allowInlineTemplate = configuration.allowInlineTemplate === true;
  const templates = snapshotTemplates(configuration.templates, allowInlineTemplate);

  function resolve(input: Record<string, unknown>) {
    fields(input, ["template", "templateRef", "templateVersion", "data"]);
    const { templateRef, templateVersion, data } = input;
    let template: ExcelTemplate;
    let selectors: Record<string, unknown>;
    if (Object.hasOwn(input, "template")) {
      if (!allowInlineTemplate) throw new Error("Inline workbook templates are disabled");
      fields(input, ["template", "data"]);
      // Share the registration validator and copy every supported schema property.
      template = snapshotTemplates({ inline: { "1": input.template } }).inline["1"];
      selectors = { template };
    } else {
      if (typeof templateRef !== "string" || typeof templateVersion !== "string"
          || !Object.hasOwn(templates, templateRef) || !Object.hasOwn(templates[templateRef], templateVersion)) throw new Error("Unknown registered template revision");
      template = templates[templateRef][templateVersion];
      selectors = { templateRef, templateVersion };
    }
    const sourceKeys = new Map<string, Set<string>>();
    for (const sheet of template.sheets) {
      const columns = sourceKeys.get(sheet.source) ?? new Set<string>();
      sheet.columns.forEach(column => columns.add(column.key));
      sourceKeys.set(sheet.source, columns);
    }
    if (!record(data) || keys(data).length !== sourceKeys.size || keys(data).some(key => !sourceKeys.has(key))) throw new Error("Template data must contain exactly the registered row sources");
    const rows: Record<string, Record<string, Cell>[]> = Object.create(null);
    let totalRows = 0, imageCount = 0, imageBytes = 0;
    const imageKeys = new Map<string, Set<string>>();
    const imageUses = new Map<string, number>();
    for (const sheet of template.sheets) for (const column of sheet.columns) if (column.image) {
      imageUses.set(`${sheet.source}/${column.key}`, (imageUses.get(`${sheet.source}/${column.key}`) ?? 0) + 1);
      const set = imageKeys.get(sheet.source) ?? new Set<string>(); set.add(column.key); imageKeys.set(sheet.source, set);
    }
    // Account while copying, so a request over the limit cannot first allocate a second large payload.
    let encodedBytes = Buffer.byteLength(JSON.stringify({ ...selectors, data: {} }), "utf8");
    const account = (value: string) => {
      encodedBytes += Buffer.byteLength(value, "utf8");
      if (encodedBytes > inputLimit) throw new Error("Template input exceeds byte limit");
    };
    let sourceIndex = 0;
    for (const [source, allowed] of sourceKeys) {
      const values = data[source];
      if (!Array.isArray(values) || values.length > MAX_ROWS || !array(values))
        throw new Error("Template sources must be JSON row arrays with at most 10000 rows total");
      totalRows += values.length;
      if (totalRows > MAX_ROWS) throw new Error("Template sources must be JSON row arrays with at most 10000 rows total");
      account(`${sourceIndex++ ? "," : ""}${JSON.stringify(source)}:[]`);
      rows[source] = values.map((value, rowIndex) => {
        if (!record(value) || keys(value).length > allowed.size) throw new Error("Template rows must be plain JSON objects");
        const row: Record<string, Cell> = Object.create(null);
        for (const key of keys(value)) {
          const cell = value[key];
          if (imageKeys.get(source)?.has(key) && cell !== null) {
            const image = imageData(cell);
            const uses = imageUses.get(`${source}/${key}`) ?? 1;
            imageCount += uses;
            imageBytes += image.buffer.length * uses;
            if (imageCount > 100 || imageBytes > 8 * 1024 * 1024) throw new Error("Workbook image count or total byte limit exceeded");
          }
          if (!allowed.has(key) || !(cell === null || typeof cell === "boolean" || (typeof cell === "number" && Number.isFinite(cell)) || (imageKeys.get(source)?.has(key) ? typeof cell === "string" : text(cell)))) throw new Error("Unsupported workbook cell or column: use finite numbers, booleans, null or XML-safe strings");
          row[key] = cell as Cell;
        }
        account(`${rowIndex ? "," : ""}${JSON.stringify(row)}`);
        return row;
      });
    }
    if (encodedBytes > inputLimit) throw new Error("Template input exceeds byte limit");
    return { template, rows };
  }

  const metadata = templateCatalogMetadata(configuration.templateMetadata);
  const catalogEntries = () => Object.entries(templates).flatMap(([ref, versions]) => Object.entries(versions).map(([version, template]) => ({ ref, version, template })));
  return {
    id,
    formats: ["xlsx", "csv"] as const,

    listTemplates() { return catalogEntries().map(({ ref, version, template }) => ({ ...describeTemplate(ref, version, metadata(ref, version), { definition: template, variables: [...new Set(template.sheets.map(sheet => sheet.source))].map(name => ({ name, type: "array", required: true })), sections: template.sheets.map(sheet => ({ name: sheet.name })) }), structure_preview_available: true, formats: template.sheets.length === 1 && !hasImages(template) ? ["xlsx", "csv"] : ["xlsx"] })); },
    getTemplatePreviewInput(ref: string, version?: string, mode: "example" | "structure" = "example") {
      const entry = catalogEntries().find(entry => entry.ref === ref && entry.version === version);
      if (!entry) return undefined;
      const data = mode === "structure" ? Object.fromEntries(entry.template.sheets.map(sheet => [sheet.source, []])) : metadata(ref, version).exampleData;
      return data === undefined ? undefined : { templateRef: ref, ...(version === undefined ? {} : { templateVersion: version }), data };
    },
    mimeTypes: { xlsx: MIME, csv: CSV_MIME },
    templating: { engine: "exceljs", format: "workbook-schema" } as const,
    validate(input: Record<string, unknown>) { resolve(input); },
    async generate(context: ExcelRenderContext): Promise<{ path: string; mime_type: string }> {
      context.signal.throwIfAborted();
      if (context.format !== "xlsx" && context.format !== "csv") throw new Error("Unsupported Excel document format");
      const { template, rows } = resolve(context.input);
      if (context.format === "csv" && hasImages(template)) throw Object.assign(new Error("Embedded image columns require XLSX output"), { code: "CSV_IMAGE_COLUMNS_UNSUPPORTED" });
      if (context.format === "csv" && template.sheets.length !== 1) throw Object.assign(new Error("CSV output requires exactly one sheet"), { code: "CSV_REQUIRES_SINGLE_SHEET" });
      const total = template.sheets.reduce((count, sheet) => count + rows[sheet.source].length, 0);
      await context.reportProgress({ completed: 0, total, phase: "rendering" });
      context.signal.throwIfAborted();
      let lastProgressAt = performance.now();
      const reportRow = async (completed: number) => {
        if (completed % 100 === 0 || performance.now() - lastProgressAt >= 500) {
          await context.reportProgress({ completed, total, phase: "rendering" });
          context.signal.throwIfAborted();
          lastProgressAt = performance.now();
        }
        if (completed % 100 === 0) await new Promise<void>(resolve => setImmediate(resolve));
      };
      if (context.format === "csv") {
        const schema = template.sheets[0];
        const parts = ["\ufeff" + schema.columns.map(column => csvCell(column.header)).join(",") + "\r\n"];
        let outputBytes = Buffer.byteLength(parts[0], "utf8");
        if (outputBytes > outputLimit) throw new Error("Rendered CSV exceeds byte limit");
        let completed = 0;
        for (const row of rows[schema.source]) {
          context.signal.throwIfAborted();
          const line = schema.columns.map(column => csvCell(row[column.key] ?? null)).join(",") + "\r\n";
          outputBytes += Buffer.byteLength(line, "utf8");
          if (outputBytes > outputLimit) throw new Error("Rendered CSV exceeds byte limit");
          parts.push(line);
          await reportRow(++completed);
        }
        context.signal.throwIfAborted();
        await context.reportProgress({ completed, total, phase: "rendered" });
        return writeArtifact(context, Buffer.from(parts.join(""), "utf8"), CSV_MIME);
      }
      const workbook = new ExcelJS.Workbook();
      let completed = 0;
      for (const schema of template.sheets) {
        context.signal.throwIfAborted();
        const sheet = workbook.addWorksheet(schema.name);
        sheet.columns = schema.columns.map(({ image, ...column }) => ({ ...column, width: Math.max(column.width ?? 16, image ? ((image.width ?? 96) + 16) / 7 : 0), ...(column.numFmt ? { style: { numFmt: column.numFmt } } : {}) }));
        sheet.getRow(1).font = { bold: true };
        sheet.getRow(1).height = 24;
        sheet.views = [{ state: "frozen", ySplit: 1 }];
        for (const row of rows[schema.source]) {
          context.signal.throwIfAborted();
          // Arrays avoid ExcelJS object-key semantics; strings beginning '=' remain literal cells.
          const added = sheet.addRow(schema.columns.map(column => column.image ? null : row[column.key] ?? null));
          schema.columns.forEach((column, col) => {
            if (!column.image || row[column.key] == null) return;
            const { buffer, extension } = imageData(row[column.key]);
            const width = column.image.width ?? 96, height = column.image.height ?? 96;
            const imageId = workbook.addImage({ buffer: buffer as never, extension });
            added.height = Math.max(added.height ?? 15, (height + 16) * 0.75);
            sheet.addImage(imageId, { tl: { col: col + 0.05, row: added.number - 1 + 0.05 }, ext: { width, height }, editAs: "oneCell" });
          });
          await reportRow(++completed);
        }
      }
      context.signal.throwIfAborted();
      // ExcelJS retains the workbook and ZIP buffer in memory; these limits are not streaming guarantees.
      const bytes = await workbook.xlsx.writeBuffer();
      context.signal.throwIfAborted();
      if (bytes.byteLength > outputLimit) throw new Error("Rendered workbook exceeds byte limit");
      await context.reportProgress({ completed, total, phase: "rendered" });
      context.signal.throwIfAborted();
      return writeArtifact(context, Buffer.from(bytes), MIME);
    },
  };
}
