import { createWriteStream } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { AsyncDocumentProvider } from "../../lib/job-types";
import { checkCancelled, type OpenDataSource } from "./source";
export type { DataSource, DataRow, OpenDataSource, Cell } from "./source";
export function createCsvProvider(options: {
  id?: string;
  source: OpenDataSource;
}): AsyncDocumentProvider {
  const mime_type = "text/csv";
  return {
    id: options.id ?? "csv",
    formats: ["csv"],
    mimeTypes: { csv: mime_type },
    async generate(context) {
      checkCancelled(context);
      const source = await options.source(context);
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
            await context.reportProgress({ completed, phase: "rendering" });
        }
        await context.reportProgress({ completed, phase: "rendering" });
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
