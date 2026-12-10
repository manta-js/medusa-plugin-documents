import assert from "node:assert/strict";
import { test } from "node:test";
import { PassThrough } from "node:stream";
import ExcelJS, { nativeExcelJS } from "../src/providers/excel/workbook.js";

test("public ExcelJS entry provides native workbook construction and enums", async () => {
  assert.equal(ExcelJS, nativeExcelJS);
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
  await loaded.xlsx.load(Buffer.concat(chunks));
  assert.equal(loaded.getWorksheet("Products")?.getCell("A2").value, "ITEM-1");
  assert.equal(loaded.getWorksheet("Products")?.getCell("B2").value, 7);
});
