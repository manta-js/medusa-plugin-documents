import assert from "node:assert/strict";
import { test } from "node:test";
import { PassThrough } from "node:stream";
import nativeExcelJS from "../src/providers/excel/workbook.js";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { ModuleKind, transpileModule } from "typescript";
import { createXlsxProvider } from "../src/providers/async-xlsx/index.js";
import type { DocumentGenerationContext } from "../src/lib/job-types.js";

test("public ExcelJS entry provides native workbook construction and enums", async () => {
  const workbook = new nativeExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Products");
  sheet.addRow(["SKU", "Quantity"]);
  sheet.addRow(["ITEM-1", 7]);
  assert.equal(sheet.getCell("B2").type, nativeExcelJS.ValueType.Number);
  const loaded = new nativeExcelJS.Workbook();
  await loaded.xlsx.load(await workbook.xlsx.writeBuffer());
  assert.equal(loaded.getWorksheet("Products")?.getCell("B2").value, 7);
});

test("public ExcelJS entry supports native streaming template output", async () => {
  const stream = new PassThrough();
  const chunks: Buffer[] = [];
  stream.on("data", (chunk: Buffer) => chunks.push(chunk));
  const options: Partial<nativeExcelJS.stream.xlsx.WorkbookWriterOptions> = { stream, useStyles: true };
  const workbook = new nativeExcelJS.stream.xlsx.WorkbookWriter(options);
  const sheet = workbook.addWorksheet("Products");
  sheet.addRow(["SKU", "Quantity"]).commit();
  sheet.addRow(["ITEM-1", 7]).commit();
  sheet.commit();
  await workbook.commit();
  const loaded = new nativeExcelJS.Workbook();
  const bytes = Buffer.concat(chunks);
  await loaded.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  assert.equal(loaded.getWorksheet("Products")?.getCell("A2").value, "ITEM-1");
  assert.equal(loaded.getWorksheet("Products")?.getCell("B2").value, 7);
});

for (const mode of ["document", "streaming"] as const) {
  test(`compiled public workbook entry renders in the isolated ${mode} child`, async () => {
    const directory = await mkdtemp(join(tmpdir(), "documents-workbook-entry-"));
    try {
      // Children deliberately have no TS loader: exercise the emitted CommonJS entry.
      const source = await readFile(require.resolve("../src/providers/excel/workbook.js"), "utf8");
      const { outputText } = transpileModule(source, { compilerOptions: { module: ModuleKind.CommonJS, esModuleInterop: true } });
      const workbookModulePath = join(directory, "workbook.js");
      await writeFile(workbookModulePath, outputText);
      await mkdir(join(directory, "node_modules"));
      await symlink(dirname(require.resolve("exceljs/package.json")), join(directory, "node_modules/exceljs"), "dir");
      const provider = createXlsxProvider({
        mode, workbookModulePath,
        source: async () => ({ columns: ["SKU", "Quantity"], rows: [{ values: ["ITEM-1", 7] }] }),
      });
      const context: DocumentGenerationContext = {
        input: {}, format: "xlsx", outputPath: join(directory, "output.xlsx"), workspacePath: directory,
        signal: new AbortController().signal, container: {} as never, job_id: "fixture", attempt_id: "1",
        checkpoint: null, reportProgress: async () => {}, saveCheckpoint: async () => {},
      };
      await provider.generate(context);
      const workbook = new nativeExcelJS.Workbook();
      await workbook.xlsx.readFile(context.outputPath);
      assert.equal(workbook.worksheets[0].getCell("A2").value, "ITEM-1");
      assert.equal(workbook.worksheets[0].getCell("B2").value, 7);
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
}
