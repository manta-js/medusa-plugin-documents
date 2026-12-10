import { createWriteStream } from "node:fs";
import type { Writable } from "node:stream";
import { finished } from "node:stream/promises";
import type { AsyncDocumentProvider, DocumentGenerationContext } from "../../lib/job-types";
import { generateIsolatedXlsx, validateIsolatedXlsxOptions, type IsolatedXlsxOptions } from "./isolated";
export type { IsolatedXlsxOptions } from "./isolated";
import { abortableSource, openBoundedSource, sourceLimits, type DataSourceLimits, type OpenDataSource } from "../async-csv/source";
export type { DataSourceLimits, DataSource, DataRow, OpenDataSource, Cell } from "../async-csv/source";

// Structural interface: existing applications may provide their own workbook.
export interface ImageWorkbook {
  addWorksheet(name: string): {
    addRow(values: unknown[]): { height?: number };
    addImage(id: number, range: unknown): void;
  };
  addImage(image: { filename: string; extension: "png" | "jpeg" | "gif" }): number;
  xlsx: { write(stream: Writable): Promise<void> };
}
export type XlsxProviderOptions = { id?: string; source: OpenDataSource; limits?: DataSourceLimits } & (
  | { createWorkbook: () => ImageWorkbook; workbookModulePath?: never; mode?: "document" }
  | (IsolatedXlsxOptions & { createWorkbook?: never })
);
function renderingMode(options: { mode?: string; workbookModulePath?: string }): "document" | "streaming" {
  const mode = options.mode ?? "document";
  if (mode !== "document" && mode !== "streaming") throw new Error("Invalid XLSX rendering mode");
  if (mode === "streaming" && options.workbookModulePath === undefined) throw new Error("Streaming XLSX requires an isolated workbook module");
  return mode;
}
export function createXlsxProvider(options: XlsxProviderOptions): AsyncDocumentProvider {
  options = Object.freeze({ ...options });
  const limits = sourceLimits(options.limits);
  const mode = renderingMode(options);
  if (options.workbookModulePath !== undefined) validateIsolatedXlsxOptions(options);
  return {
    id: options.id ?? "xlsx",
    formats: ["xlsx"],
    mimeTypes: { xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
    async generate(context) {
      context.signal.throwIfAborted();
      if (context.format !== "xlsx") throw new Error("Unsupported XLSX document format");
      const controller = new AbortController();
      const abort = () => controller.abort(context.signal.reason);
      context.signal.addEventListener("abort", abort, { once: true });
      if (context.signal.aborted) abort();
      const owned: DocumentGenerationContext = { ...context, signal: controller.signal };
      try {
        const source = await openBoundedSource(options.source, owned, limits, mode === "streaming" ? "reject" : "allow");
        if (options.workbookModulePath !== undefined) return await generateIsolatedXlsx(options, owned, source, error => controller.abort(error));
        const workbook = options.createWorkbook!();
        const sheet = workbook.addWorksheet("Data"); sheet.addRow(source.columns);
        let completed = 0;
        for await (const row of source.rows) {
          owned.signal.throwIfAborted();
          const added = sheet.addRow(row.values);
          for (const image of row.images ?? []) {
            const id = workbook.addImage({ filename: image.path, extension: image.extension });
            const height = image.height ?? 48;
            added.height = Math.max(added.height ?? 15, height * 0.75);
            sheet.addImage(id, { tl: { col: image.column, row: completed + 1 }, ext: { width: image.width ?? 48, height }, editAs: "oneCell" });
          }
          if (++completed % 100 === 0) {
            await abortableSource(owned.reportProgress({ completed, ...(source.total !== undefined ? { total: source.total } : {}), phase: "rendering" }), owned.signal);
            await new Promise<void>(resolve => setImmediate(resolve));
          }
        }
        owned.signal.throwIfAborted();
        const stream = createWriteStream(owned.outputPath, { flags: "wx" });
        const stop = () => stream.destroy(new Error("Document generation cancelled"));
        owned.signal.addEventListener("abort", stop, { once: true });
        // Document-mode ExcelJS retains the workbook; source paging is not a
        // constant-memory guarantee. Use the isolated mode for heavy work.
        let streamError: Error | undefined;
        stream.on("error", error => { streamError = error; });
        try {
          const flushed = finished(stream); void flushed.catch(() => {});
          await Promise.all([workbook.xlsx.write(stream), flushed]);
          if (streamError) throw streamError;
          owned.signal.throwIfAborted();
        } finally { owned.signal.removeEventListener("abort", stop); stream.destroy(); }
        await abortableSource(owned.reportProgress({ completed, ...(source.total !== undefined ? { total: source.total } : {}), phase: "rendering" }), owned.signal);
        return { path: owned.outputPath, mime_type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
      } finally {
        context.signal.removeEventListener("abort", abort);
        controller.abort(new Error("XLSX source attempt finished"));
      }
    },
  };
}
