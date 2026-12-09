import { MedusaError } from "@medusajs/framework/utils";
import { spawn } from "node:child_process";
import { isAbsolute } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type {
  DocumentArtifact,
  DocumentGenerationContext,
} from "../../lib/job-types";
import type { DataSource } from "../async-csv/source";
export interface IsolatedXlsxOptions {
  workbookModulePath: string;
  maxOldSpaceSizeMb?: number;
}
const renderer = `
import {pathToFileURL} from 'node:url';
import {createInterface} from 'node:readline';
import {createWriteStream} from 'node:fs';
import {finished} from 'node:stream/promises';
const libraryModule=await import(pathToFileURL(process.argv[1]).href);
const library=libraryModule.default??libraryModule;
const workbook=new library.Workbook();const sheet=workbook.addWorksheet('Data');let rowIndex=0;
for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
 const row=JSON.parse(line);
 if(row.columns){sheet.addRow(row.columns);continue;}
 for(const [index,value] of row.dateCells??[])row.values[index]=new Date(value);
 const added=sheet.addRow(row.values);
 for(const image of row.images??[]){const id=workbook.addImage({filename:image.path,extension:image.extension});const height=image.height??48;added.height=Math.max(added.height??15,height*.75);sheet.addImage(id,{tl:{col:image.column,row:rowIndex+1},ext:{width:image.width??48,height},editAs:'oneCell'});}
 rowIndex++;
}
const stream=createWriteStream(process.argv[2],{flags:'wx'});const flushed=finished(stream);void flushed.catch(()=>{});
await Promise.all([workbook.xlsx.write(stream),flushed]);
`;
export async function generateIsolatedXlsx(
  options: IsolatedXlsxOptions,
  context: DocumentGenerationContext,
  source: DataSource,
): Promise<DocumentArtifact> {
  if (!isAbsolute(options.workbookModulePath))
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "XLSX workbook module registration requires an absolute path",
    );
  const limit = options.maxOldSpaceSizeMb ?? 512;
  if (!Number.isSafeInteger(limit) || limit < 32)
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Invalid renderer heap limit",
    );
  context.signal.throwIfAborted();
  const child = spawn(
    process.execPath,
    [
      `--max-old-space-size=${limit}`,
      "--input-type=module",
      "--eval",
      renderer,
      options.workbookModulePath,
      context.outputPath,
    ],
    {
      stdio: ["pipe", "ignore", "pipe"],
      env: { ...process.env, NODE_OPTIONS: "" },
    },
  );
  let diagnostic = "";
  child.stderr!.on("data", (chunk) => {
    diagnostic = (diagnostic + String(chunk)).slice(-4096);
  });
  const closed = new Promise<void>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, signal) => {
      if (context.signal.aborted)
        reject(
          context.signal.reason ?? new Error("Document generation cancelled"),
        );
      else if (code !== 0)
        reject(
          new Error(`XLSX renderer failed (${code ?? signal}): ${diagnostic}`),
        );
      else resolve();
    });
  });
  void closed.catch(() => {});
  const abort = () => child.kill("SIGKILL");
  context.signal.addEventListener("abort", abort, { once: true });
  let completed = 0;
  async function* lines() {
    yield JSON.stringify({ columns: source.columns }) + "\n";
    for await (const row of source.rows) {
      context.signal.throwIfAborted();
      const dateCells = row.values.flatMap((value, index) =>
        value instanceof Date ? [[index, value.toISOString()]] : [],
      );
      yield JSON.stringify({ ...row, dateCells }) + "\n";
      if (++completed % 100 === 0)
        await context.reportProgress({ completed, phase: "rendering" });
    }
  }
  try {
    if (context.signal.aborted) abort();
    await pipeline(Readable.from(lines()), child.stdin!, {
      signal: context.signal,
    });
    await context.reportProgress({ completed, phase: "writing" });
    await closed;
    context.signal.throwIfAborted();
    return {
      path: context.outputPath,
      mime_type:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    };
  } catch (error) {
    child.kill("SIGKILL");
    await closed.catch(() => {});
    throw context.signal.aborted ? context.signal.reason : error;
  } finally {
    context.signal.removeEventListener("abort", abort);
  }
}
