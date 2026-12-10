import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import fsPromises from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import ExcelJS from "exceljs";
import { createCsvProvider } from "../src/providers/async-csv";
import { createXlsxProvider } from "../src/providers/async-xlsx";
import type { XlsxProviderOptions } from "../src/providers/async-xlsx";
import type { DocumentGenerationContext } from "../src/lib/job-types";

function context(directory: string, signal = new AbortController().signal): DocumentGenerationContext {
  return { input: { snapshot_ref: "fixture-v1" }, format: "xlsx", outputPath: join(directory, "out"), workspacePath: directory, signal, container: {} as never, job_id: "fixture", attempt_id: "1", checkpoint: null, reportProgress: async () => {}, saveCheckpoint: async () => {} };
}
async function fixture(run: (directory: string) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), "documents-source-"));
  try { await run(directory); } finally { await rm(directory, { recursive: true, force: true }); }
}
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==", "base64");

test("isolated streaming XLSX preserves all 10000 products from a paginated source", { timeout: 15000 }, () => fixture(async directory => {
  let fetched = 0;
  const provider = createXlsxProvider({ mode: "streaming", workbookModulePath: require.resolve("exceljs"), limits: { maxRows: 10000 }, source: async () => ({ columns: ["SKU", "Title"], rows: (async function* () {
    for (let cursor = 0; cursor < 10000; cursor += 100) {
      fetched++;
      const page = Array.from({ length: 100 }, (_, i) => ({ values: [`SKU-${cursor + i}`, `Product ${cursor + i}`] }));
      yield* page;
    }
  })() }) });
  await provider.generate(context(directory));
  const workbook = new ExcelJS.Workbook(); await workbook.xlsx.readFile(join(directory, "out"));
  const sheet = workbook.worksheets[0]; assert.equal(sheet.rowCount, 10001); assert.equal(fetched, 100);
  for (let index = 0; index < 10000; index++) {
    assert.equal(sheet.getCell(index + 2, 1).value, `SKU-${index}`);
    assert.equal(sheet.getCell(index + 2, 2).value, `Product ${index}`);
  }
}));

test("streaming XLSX refuses images instead of silently omitting them", () => fixture(async directory => {
  const image = join(directory, "image.png"); await writeFile(image, png);
  const provider = createXlsxProvider({ mode: "streaming", workbookModulePath: require.resolve("exceljs"), source: async () => ({ columns: ["SKU"], rows: [{ values: ["sku"], images: [{ path: image, extension: "png", column: 0 }] }] }) });
  await assert.rejects(provider.generate(context(directory)), /images.*stream|stream.*images/i);
}));

test("streaming XLSX retains typed dates and literal formula-looking strings", () => fixture(async directory => {
  const provider = createXlsxProvider({ mode: "streaming", workbookModulePath: require.resolve("exceljs"), source: async () => ({ columns: ["Date", "Text", "Price"], rows: [{ values: [new Date("2026-01-01T00:00:00Z"), "=1+1", 12.5] }] }) });
  await provider.generate(context(directory));
  const workbook = new ExcelJS.Workbook(); await workbook.xlsx.readFile(join(directory, "out"));
  assert.equal((workbook.worksheets[0].getCell("A2").value as Date).toISOString(), "2026-01-01T00:00:00.000Z");
  assert.equal(workbook.worksheets[0].getCell("B2").value, "=1+1");
  assert.equal(workbook.worksheets[0].getCell("C2").value, 12.5);
}));

test("CSV source quotas reject excess rows and oversized cells", () => fixture(async directory => {
  const rows = createCsvProvider({ limits: { maxRows: 1 }, source: async () => ({ columns: ["SKU"], rows: [{ values: ["a"] }, { values: ["b"] }] }) });
  await assert.rejects(rows.generate({ ...context(directory), format: "csv" }), /row limit/i);
  const cells = createCsvProvider({ limits: { maxCellBytes: 3 }, source: async () => ({ columns: ["SKU"], rows: [{ values: ["four"] }] }) });
  await assert.rejects(cells.generate({ ...context(directory), outputPath: join(directory, "second"), format: "csv" }), /cell.*byte limit/i);
}));

test("row and cumulative source byte budgets are independent", () => fixture(async directory => {
  const row = createCsvProvider({ limits: { maxRowBytes: 10 }, source: async () => ({ columns: ["X"], rows: [{ values: ["aaaa", "bbbb"] }] }) });
  await assert.rejects(row.generate({ ...context(directory), format: "csv" }), /row byte limit/);
  const source = createCsvProvider({ limits: { maxSourceBytes: 12 }, source: async () => ({ columns: ["X"], rows: [{ values: ["aaaa"] }] }) });
  await assert.rejects(source.generate({ ...context(directory), outputPath: join(directory, "second"), format: "csv" }), /total byte limit/);
}));

test("XLSX source quotas bound image count and total file bytes", () => fixture(async directory => {
  const image = join(directory, "image.png"); await writeFile(image, png);
  const source = async () => ({ columns: ["SKU"], rows: [{ values: ["a"], images: [{ path: image, extension: "png" as const, column: 0 }] }, { values: ["b"], images: [{ path: image, extension: "png" as const, column: 0 }] }] });
  const count = createXlsxProvider({ workbookModulePath: require.resolve("exceljs"), limits: { maxImages: 1 }, source });
  await assert.rejects(count.generate(context(directory)), /image count limit/i);
  const bytes = createXlsxProvider({ workbookModulePath: require.resolve("exceljs"), limits: { maxImageBytesTotal: png.length - 1 }, source });
  await assert.rejects(bytes.generate({ ...context(directory), outputPath: join(directory, "second") }), /image.*byte limit/i);
}));

test("document mode preserves image display sizes larger than 4096", () => fixture(async directory => {
  const image = join(directory, "image.png"); await writeFile(image, png);
  const provider = createXlsxProvider({ createWorkbook: () => new ExcelJS.Workbook(), source: async () => ({ columns: ["Photo"], rows: [{ values: ["a"], images: [{ path: image, extension: "png", column: 0, width: 5000, height: 5001 }] }] }) });
  await provider.generate(context(directory));
  const workbook = new ExcelJS.Workbook(); await workbook.xlsx.readFile(join(directory, "out"));
  const placed = workbook.worksheets[0].getImages()[0] as unknown as { range: { ext: { width: number; height: number } } };
  assert.equal(placed.range.ext.width, 5000); assert.equal(placed.range.ext.height, 5001);
}));

test("source waiting for the next row is interruptible and closes its iterator", { timeout: 3000 }, () => fixture(async directory => {
  const controller = new AbortController(); let requested!: () => void, returned = false;
  const entered = new Promise<void>(resolve => { requested = resolve; });
  const provider = createCsvProvider({ source: async () => ({ columns: ["SKU"], rows: { [Symbol.asyncIterator]() { return { next: () => { requested(); return new Promise<IteratorResult<{ values: string[] }>>(() => {}); }, return: async () => { returned = true; return { done: true, value: undefined }; } }; } } }) });
  const generating = provider.generate({ ...context(directory, controller.signal), format: "csv" });
  await entered; controller.abort(new Error("cancel pending source"));
  await assert.rejects(generating, /cancel|abort/i); assert.equal(returned, true);
}));

test("a source that never finishes opening is interruptible", { timeout: 3000 }, () => fixture(async directory => {
  const controller = new AbortController();
  const provider = createCsvProvider({ source: () => new Promise(() => {}) });
  const generating = provider.generate({ ...context(directory, controller.signal), format: "csv" });
  controller.abort(new Error("cancel source open"));
  await assert.rejects(generating, /cancel source open/);
}));

test("a source rejection arriving with cancellation is still observed", () => fixture(async directory => {
  const controller = new AbortController();
  const provider = createCsvProvider({ source: async () => { controller.abort(new Error("cancel source open")); throw new Error("late source failure"); } });
  await assert.rejects(provider.generate({ ...context(directory, controller.signal), format: "csv" }), /cancel source open/);
  await new Promise<void>(resolve => setImmediate(resolve));
}));

test("a dead renderer interrupts a pending source and closes it", { timeout: 3000 }, () => fixture(async directory => {
  const modulePath = join(directory, "dead.mjs");
  await writeFile(modulePath, "export class Workbook{constructor(){throw new Error('fixture renderer died')}}");
  let returned = false;
  const provider = createXlsxProvider({
    workbookModulePath: modulePath,
    source: async () => ({
      columns: ["SKU"],
      rows: {
        [Symbol.asyncIterator]() {
          return {
            next: () => new Promise<IteratorResult<{ values: string[] }>>(() => {}),
            return: async () => { returned = true; return { done: true, value: undefined }; },
          };
        },
      },
    }),
  });
  await assert.rejects(provider.generate(context(directory)), /renderer.*failed|EPIPE/i); assert.equal(returned, true);
}));

test("invalid source and RSS budgets are refused before opening the source", () => {
  const source = async () => { throw new Error("must not open"); };
  assert.throws(() => createCsvProvider({ source, limits: { maxRows: -1 } }), /source.*limit/i);
  assert.throws(() => createXlsxProvider({ source, workbookModulePath: require.resolve("exceljs"), maxRssMb: 0 }), /RSS/i);
  const javascriptOptions = { source, mode: "streaming", createWorkbook: () => new ExcelJS.Workbook() } as unknown as XlsxProviderOptions;
  assert.throws(() => createXlsxProvider(javascriptOptions), /requires an isolated workbook module/);
});

test("RSS budget stops and reaps a child retaining external buffers", { timeout: 5000, skip: process.platform !== "linux" }, () => fixture(async directory => {
  const modulePath = join(directory, "memory.mjs"), pidPath = join(directory, "child.pid");
  await writeFile(modulePath, `import {writeFileSync} from 'node:fs';export class Workbook{constructor(){writeFileSync(${JSON.stringify(pidPath)},String(process.pid));this.bytes=Buffer.alloc(128*1024*1024,1);while(true){}}}`);
  const provider = createXlsxProvider({ workbookModulePath: modulePath, maxOldSpaceSizeMb: 32, maxRssMb: 64, rssPollIntervalMs: 10, source: async () => ({ columns: ["SKU"], rows: [] }) });
  const controller = new AbortController();
  const emergency = setTimeout(() => controller.abort(new Error("test emergency cancellation")), 2000);
  try {
    await assert.rejects(provider.generate(context(directory, controller.signal)), /RSS|resident memory/);
    const pid = Number(await readFile(pidPath, "utf8")); assert.ok(pid > 0);
    assert.throws(() => process.kill(pid, 0), (error: NodeJS.ErrnoException) => error.code === "ESRCH");
  } finally { clearTimeout(emergency); controller.abort(); }
}));

for (const state of ["released", "live", "zombie"]) test(state === "released" ? "RSS monitoring accepts a released address space before the child close event" : state === "zombie" ? "RSS monitoring accepts a zombie before the child close event" : "RSS monitoring refuses unavailable measurements for a live address space", { skip: process.platform !== "linux" }, async t => fixture(async directory => {
  let samples = 0;
  const actualRead = fsPromises.readFile;
  t.mock.method(fsPromises, "readFile", async (...args: Parameters<typeof actualRead>) => {
    const path = String(args[0]);
    if (/^\/proc\/\d+\/status$/.test(path)) { samples++; return state === "zombie" ? "State:\tZ (zombie)\n" : "State:\tR (running)\n"; }
    if (/^\/proc\/\d+\/statm$/.test(path)) return state === "released" ? "0 0 0 0 0 0 0\n" : "1000 500 0 0 0 0 0\n";
    return actualRead(...args);
  });
  const modulePath = join(directory, "closing.mjs");
  await writeFile(modulePath, "export class Workbook{constructor(){this.xlsx={write:async stream=>{stream.end('complete');await new Promise(r=>setTimeout(r,150));}}}addWorksheet(){return {addRow(){return {}}}}}");
  const provider = createXlsxProvider({ workbookModulePath: modulePath, maxRssMb: 128, rssPollIntervalMs: 10, source: async () => ({ columns: ["SKU"], rows: [] }) });
  if (state === "live") {
    await assert.rejects(provider.generate(context(directory)), /RSS measurement unavailable/);
    assert.ok(samples > 0);
    return;
  }
  await provider.generate(context(directory));
  assert.ok(samples > 0);
  assert.equal(await readFile(join(directory, "out"), "utf8"), "complete");
}));

for (const missing of ["status", "statm"]) test(`RSS monitoring stops and reaps a live child when ${missing} disappears`, { timeout: 5000, skip: process.platform !== "linux" }, async t => fixture(async directory => {
  let samples = 0, sampledPid = 0;
  const actualRead = fsPromises.readFile;
  t.mock.method(fsPromises, "readFile", async (...args: Parameters<typeof actualRead>) => {
    const match = /^\/proc\/(\d+)\/(status|statm)$/.exec(String(args[0]));
    if (match && match[2] === missing) {
      sampledPid = Number(match[1]);
      process.kill(sampledPid, 0);
      samples++;
      throw Object.assign(new Error("fixture proc file missing"), { code: "ENOENT" });
    }
    if (match && missing === "statm") return "State:\tR (running)\n";
    return actualRead(...args);
  });
  const modulePath = join(directory, "missing-proc.mjs");
  await writeFile(modulePath, "export class Workbook{constructor(){this.xlsx={write:async stream=>{await new Promise(r=>setTimeout(r,200));stream.end('complete');}}}addWorksheet(){return {addRow(){return {}}}}}");
  const provider = createXlsxProvider({ workbookModulePath: modulePath, maxRssMb: 128, rssPollIntervalMs: 10, source: async () => ({ columns: ["SKU"], rows: [] }) });
  await assert.rejects(provider.generate(context(directory)), /RSS measurement unavailable/);
  assert.ok(samples > 0);
  assert.throws(() => process.kill(sampledPid, 0), (error: NodeJS.ErrnoException) => error.code === "ESRCH");
}));

test("RSS monitoring accepts a missing proc file after OS exit before Node close", { skip: process.platform !== "linux" }, async t => fixture(async directory => {
  let samples = 0, livenessChecks = 0;
  const actualRead = fsPromises.readFile, actualKill = process.kill;
  const exitedPids = new Set<number>();
  t.mock.method(fsPromises, "readFile", async (...args: Parameters<typeof actualRead>) => {
    const match = /^\/proc\/(\d+)\/status$/.exec(String(args[0]));
    if (match) {
      exitedPids.add(Number(match[1])); samples++;
      throw Object.assign(new Error("fixture proc removed at exit"), { code: "ENOENT" });
    }
    return actualRead(...args);
  });
  t.mock.method(process, "kill", (pid: number, signal?: NodeJS.Signals | number) => {
    if (signal === 0 && exitedPids.has(pid)) {
      livenessChecks++;
      throw Object.assign(new Error("fixture OS has reaped child"), { code: "ESRCH" });
    }
    return actualKill(pid, signal);
  });
  const modulePath = join(directory, "exiting.mjs");
  await writeFile(modulePath, "export class Workbook{constructor(){this.xlsx={write:async stream=>{stream.end('complete');await new Promise(r=>setTimeout(r,100));}}}addWorksheet(){return {addRow(){return {}}}}}");
  const provider = createXlsxProvider({ workbookModulePath: modulePath, maxRssMb: 128, rssPollIntervalMs: 10, source: async () => ({ columns: ["SKU"], rows: [] }) });
  await provider.generate(context(directory));
  assert.ok(samples > 0);
  assert.ok(livenessChecks > 0);
  assert.equal(await readFile(join(directory, "out"), "utf8"), "complete");
}));
