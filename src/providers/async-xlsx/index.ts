import { createWriteStream } from "node:fs";
import type { Writable } from "node:stream";
import { finished } from "node:stream/promises";
import type { AsyncDocumentProvider } from "../../lib/job-types";
import { generateIsolatedXlsx, type IsolatedXlsxOptions } from "./isolated";
export type { IsolatedXlsxOptions } from "./isolated";
import type { OpenDataSource } from "../async-csv/source";
// Structural interface: the consuming application supplies its optional ExcelJS installation.
export interface ImageWorkbook {
  addWorksheet(name: string): {
    addRow(values: unknown[]): { height?: number };
    addImage(id: number, range: unknown): void;
  };
  addImage(image: {
    filename: string;
    extension: "png" | "jpeg" | "gif";
  }): number;
  xlsx: { write(stream: Writable): Promise<void> };
}
export function createXlsxProvider(
  options: { id?: string; source: OpenDataSource } & (
    | { createWorkbook: () => ImageWorkbook; workbookModulePath?: never }
    | (IsolatedXlsxOptions & { createWorkbook?: never })
  ),
): AsyncDocumentProvider {
  return {
    id: options.id ?? "xlsx",
    formats: ["xlsx"],
    mimeTypes: {
      xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    },
    async generate(context) {
      context.signal.throwIfAborted();
      const source = await options.source(context);
      if (options.workbookModulePath)
        return generateIsolatedXlsx(
          options as IsolatedXlsxOptions,
          context,
          source,
        );
      const workbook = options.createWorkbook!();
      const sheet = workbook.addWorksheet("Data");
      sheet.addRow(source.columns);
      let completed = 0;
      for await (const row of source.rows) {
        context.signal.throwIfAborted();
        const added = sheet.addRow(row.values);
        for (const image of row.images ?? []) {
          const id = workbook.addImage({
            filename: image.path,
            extension: image.extension,
          });
          const height = image.height ?? 48;
          added.height = Math.max(added.height ?? 15, height * 0.75);
          sheet.addImage(id, {
            tl: { col: image.column, row: completed + 1 },
            ext: { width: image.width ?? 48, height },
            editAs: "oneCell",
          });
        }
        if (++completed % 100 === 0) {
          await context.reportProgress({ completed, phase: "rendering" });
          await new Promise<void>((resolve) => setImmediate(resolve));
        }
      }
      context.signal.throwIfAborted();
      const stream = createWriteStream(context.outputPath, { flags: "wx" });
      const abort = () =>
        stream.destroy(new Error("Document generation cancelled"));
      context.signal.addEventListener("abort", abort, { once: true });
      // ExcelJS retains worksheet metadata: file-backed images avoid retaining their bytes, not all workbook RAM.
      let streamError: Error | undefined;
      stream.on("error", (error) => {
        streamError = error;
      });
      try {
        const flushed = finished(stream);
        void flushed.catch(() => {});
        await Promise.all([workbook.xlsx.write(stream), flushed]);
        if (streamError) throw streamError;
        context.signal.throwIfAborted();
      } finally {
        context.signal.removeEventListener("abort", abort);
        stream.destroy();
      }
      await context.reportProgress({ completed, phase: "rendering" });
      return {
        path: context.outputPath,
        mime_type:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      };
    },
  };
}
