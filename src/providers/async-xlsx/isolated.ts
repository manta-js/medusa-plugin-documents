import { MedusaError } from "@medusajs/framework/utils";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { DocumentArtifact, DocumentGenerationContext } from "../../lib/job-types";
import { abortableSource, type DataSource } from "../async-csv/source";
export interface IsolatedXlsxOptions {
  workbookModulePath: string;
  maxOldSpaceSizeMb?: number;
  /** Streaming commits rows and does not support embedded images. */
  mode?: "document" | "streaming";
  /** Linux /proc sampled guard for this child, not an absolute OS limit. */
  maxRssMb?: number;
  rssPollIntervalMs?: number;
}
export function validateIsolatedXlsxOptions(options: IsolatedXlsxOptions): void {
  if (!isAbsolute(options.workbookModulePath)) throw new MedusaError(MedusaError.Types.INVALID_DATA, "XLSX workbook module registration requires an absolute path");
  const limit = options.maxOldSpaceSizeMb ?? 512;
  if (!Number.isSafeInteger(limit) || limit < 32) throw new MedusaError(MedusaError.Types.INVALID_DATA, "Invalid renderer heap limit");
  if (options.mode !== undefined && options.mode !== "document" && options.mode !== "streaming") throw new Error("Invalid XLSX rendering mode");
  if (options.maxRssMb !== undefined) {
    if (!Number.isSafeInteger(options.maxRssMb) || options.maxRssMb < 16) throw new Error("Invalid XLSX renderer RSS budget");
    if (process.platform !== "linux") throw new Error("XLSX renderer RSS monitoring requires Linux");
  }
  if (options.rssPollIntervalMs !== undefined && (options.maxRssMb === undefined || !Number.isSafeInteger(options.rssPollIntervalMs) || options.rssPollIntervalMs < 10 || options.rssPollIntervalMs > 5000)) throw new Error("Invalid XLSX renderer RSS sampling interval");
}
const renderer = `
import {pathToFileURL} from 'node:url';
import {createInterface} from 'node:readline';
import {createWriteStream} from 'node:fs';
import {finished} from 'node:stream/promises';
const libraryModule=await import(pathToFileURL(process.argv[1]).href);
const library=libraryModule.default??libraryModule;
const streaming=process.argv[3]==='streaming';
const stream=createWriteStream(process.argv[2],{flags:'wx'});const flushed=finished(stream);void flushed.catch(()=>{});
const workbook=streaming?new library.stream.xlsx.WorkbookWriter({stream,useSharedStrings:false,useStyles:true}):new library.Workbook();
const sheet=workbook.addWorksheet('Data');let rowIndex=0;
for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
 const row=JSON.parse(line);
 if(row.columns){const header=sheet.addRow(row.columns);if(streaming)header.commit();continue;}
 if(streaming&&row.images?.length)throw new Error('XLSX images are not supported in streaming mode');
 for(const [index,value] of row.dateCells??[])row.values[index]=new Date(value);
 const added=sheet.addRow(row.values);
 for(const image of row.images??[]){const id=workbook.addImage({filename:image.path,extension:image.extension});const height=image.height??48;added.height=Math.max(added.height??15,height*.75);sheet.addImage(id,{tl:{col:image.column,row:rowIndex+1},ext:{width:image.width??48,height},editAs:'oneCell'});}
 if(streaming)added.commit();rowIndex++;
}
if(streaming){sheet.commit();await Promise.all([workbook.commit(),flushed]);}
else await Promise.all([workbook.xlsx.write(stream),flushed]);
`;
export async function generateIsolatedXlsx(
  options: IsolatedXlsxOptions,
  context: DocumentGenerationContext,
  source: DataSource,
  onFailure: (error: Error) => void = () => {},
): Promise<DocumentArtifact> {
  validateIsolatedXlsxOptions(options);
  context.signal.throwIfAborted();
  const child = spawn(process.execPath, [`--max-old-space-size=${options.maxOldSpaceSizeMb ?? 512}`, "--input-type=module", "--eval", renderer, options.workbookModulePath, context.outputPath, options.mode ?? "document"], { stdio: ["pipe", "ignore", "pipe"], env: { ...process.env, NODE_OPTIONS: "" } });
  let diagnostic = "", failure: Error | undefined, ended = false;
  const fail = (error: Error) => {
    failure ??= error;
    onFailure(failure);
    child.kill("SIGKILL");
  };
  child.stderr!.on("data", chunk => { diagnostic = (diagnostic + String(chunk)).slice(-4096); });
  const closed = new Promise<void>((resolve, reject) => {
    child.once("error", error => { fail(error); reject(error); });
    child.once("close", (code, signal) => {
      ended = true;
      if (context.signal.aborted) reject(context.signal.reason ?? new Error("Document generation cancelled"));
      else if (failure) reject(failure);
      else if (code !== 0) {
        const error = new Error(`XLSX renderer failed (${code ?? signal}): ${diagnostic}`);
        fail(error); reject(error);
      } else resolve();
    });
  });
  void closed.catch(() => {});
  const abort = () => child.kill("SIGKILL");
  context.signal.addEventListener("abort", abort, { once: true });
  let sampling = false;
  const monitor = options.maxRssMb === undefined ? undefined : setInterval(() => {
    if (sampling || ended || child.pid === undefined) return;
    sampling = true;
    void readFile(`/proc/${child.pid}/status`, "utf8").then(async status => {
      if (ended) return;
      const rss = /^VmRSS:\s+(\d+)\s+kB$/m.exec(status);
      // Linux can release the address space before marking the task a zombie,
      // while Node has not received close yet. Confirm zero memory in statm;
      // do not mistake that normal exit window for a failed measurement.
      if (!rss && /^State:\s+[ZX]/m.test(status)) return;
      if (!rss) {
        const memory = (await readFile(`/proc/${child.pid}/statm`, "utf8")).trim().split(/\s+/);
        if (memory[0] === "0" && memory[1] === "0") return;
        throw new Error("XLSX renderer RSS measurement unavailable");
      }
      if (Number(rss[1]) * 1024 > options.maxRssMb! * 1024 * 1024) fail(Object.assign(new Error("XLSX renderer exceeded RSS budget"), { code: "DOCUMENT_RENDERER_RSS_LIMIT" }));
    }).catch(error => {
      if (ended || child.exitCode !== null || child.signalCode !== null) return;
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        // /proc can disappear before Node observes exit. Only ESRCH confirms
        // that race; an unavailable sample for a live PID must fail closed.
        try { process.kill(child.pid!, 0); }
        catch (livenessError) {
          if ((livenessError as NodeJS.ErrnoException).code === "ESRCH") return;
        }
        fail(new Error("XLSX renderer RSS measurement unavailable", { cause: error }));
        return;
      }
      fail(error instanceof Error ? error : new Error(String(error)));
    }).finally(() => { sampling = false; });
  }, options.rssPollIntervalMs ?? 100);
  monitor?.unref();
  let completed = 0;
  async function* lines() {
    yield JSON.stringify({ columns: source.columns }) + "\n";
    for await (const row of source.rows) {
      context.signal.throwIfAborted();
      const dateCells = row.values.flatMap((value, index) => value instanceof Date ? [[index, value.toISOString()]] : []);
      yield JSON.stringify({ ...row, dateCells }) + "\n";
      if (++completed % 100 === 0) await abortableSource(context.reportProgress({ completed, ...(source.total !== undefined ? { total: source.total } : {}), phase: "rendering" }), context.signal);
    }
  }
  try {
    if (context.signal.aborted) abort();
    await pipeline(Readable.from(lines()), child.stdin!, { signal: context.signal });
    await abortableSource(context.reportProgress({ completed, ...(source.total !== undefined ? { total: source.total } : {}), phase: "writing" }), context.signal);
    await closed;
    context.signal.throwIfAborted();
    return { path: context.outputPath, mime_type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
  } catch (error) {
    fail(error instanceof Error ? error : new Error(String(error)));
    await closed.catch(() => {});
    throw failure ?? (context.signal.aborted ? context.signal.reason : error);
  } finally {
    clearInterval(monitor);
    context.signal.removeEventListener("abort", abort);
  }
}
