import { createWriteStream } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { AsyncDocumentProvider } from "../../lib/job-types";
import { abortableSource, checkCancelled, openBoundedSource, sourceLimits, type DataSourceLimits, type OpenDataSource } from "./source";
export type { DataSource, DataRow, OpenDataSource, Cell, DataSourceLimits } from "./source";
export function createCsvProvider(options: {
  id?: string;
  source: OpenDataSource;
  limits?: DataSourceLimits;
}): AsyncDocumentProvider {
  options = Object.freeze({ ...options });
  const limits = sourceLimits(options.limits);
  const mime_type = "text/csv";
  return {
    id: options.id ?? "csv",
    formats: ["csv"],
    mimeTypes: { csv: mime_type },
    async generate(context) {
      checkCancelled(context);
      const source = await openBoundedSource(options.source, context, limits, "ignore");
      const cell = (v: unknown) => {
        let s =
          v == null ? "" : v instanceof Date ? v.toISOString() : String(v);
        if (
          typeof v === "string" &&
          (/^[\t\r]/.test(s) || /^\s*[=+@-]/.test(s))
        )
          s = "'" + s;
        return /[",\r\n]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
      };
      async function* chunks() {
        yield source.columns.map(cell).join(",") + "\r\n";
        let completed = 0;
        for await (const row of source.rows) {
          checkCancelled(context);
          yield row.values.map(cell).join(",") + "\r\n";
          if (++completed % 100 === 0)
            await abortableSource(context.reportProgress({ completed, ...(source.total !== undefined ? { total: source.total } : {}), phase: "rendering" }), context.signal);
        }
        await abortableSource(context.reportProgress({ completed, ...(source.total !== undefined ? { total: source.total } : {}), phase: "rendering" }), context.signal);
      }
      await pipeline(
        Readable.from(chunks()),
        createWriteStream(context.outputPath, { flags: "wx" }),
        { signal: context.signal },
      );
      return { path: context.outputPath, mime_type };
    },
  };
}
