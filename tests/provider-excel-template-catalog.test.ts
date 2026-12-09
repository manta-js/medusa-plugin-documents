import assert from "node:assert/strict";
import test from "node:test";
import { createExcelProvider } from "../src/providers/excel/index.js";
test("Excel catalog exposes the actual registered schema and explicit example only", () => {
  const schema = { sheets: [{ name: "Products", source: "products", columns: [{ key: "title", header: "Title" }] }] };
  const provider = createExcelProvider({ templates: { products: { "1": schema } }, templateMetadata: { products: { "1": { exampleData: { products: [{ title: "Sample" }] } } }, ghost: { "1": { name: "Ghost" } } } });
  const catalog = provider.listTemplates();
  assert.equal(catalog.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(catalog[0].definition)), schema);
  assert.equal(catalog[0].variables?.[0].name, "products");
  assert.equal(catalog[0].sections?.[0].name, "Products");
  assert.doesNotMatch(JSON.stringify(catalog), /Sample|Ghost/);
  assert.equal(provider.getTemplatePreviewInput("ghost", "1"), undefined);
  const input = provider.getTemplatePreviewInput("products", "1")!;
  provider.validate(input);
  schema.sheets[0].name = "Mutated";
  assert.equal(provider.listTemplates()[0].sections?.[0].name, "Products");
});

test("registered Excel structure has real sheets and headers with no data rows", async () => {
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { default: ExcelJS } = await import("exceljs");
  const provider = createExcelProvider({ templates: { report: { "1": { sheets: [
    { name: "Products", source: "products", columns: [{ key: "title", header: "Title" }] },
    { name: "Summary", source: "summary", columns: [{ key: "metric", header: "Metric" }] },
  ] } } }, templateMetadata: { report: { "1": { exampleData: { products: [{ title: "Secret example" }], summary: [] }, structureData: { products: [{ title: "Must never appear" }] } } } } });
  assert.equal(provider.listTemplates()[0].structure_preview_available, true);
  const input = provider.getTemplatePreviewInput("report", "1", "structure")!;
  assert.deepEqual(JSON.parse(JSON.stringify(input.data)), { products: [], summary: [] });
  provider.validate(input);
  const directory = await mkdtemp(join(tmpdir(), "excel-structure-"));
  try {
    const result = await provider.generate({ input, format: "xlsx", outputPath: join(directory, "structure.xlsx"), signal: new AbortController().signal, reportProgress: async () => {} });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(result.path);
    assert.deepEqual(workbook.worksheets.map(sheet => [sheet.name, sheet.rowCount, sheet.getCell("A1").value]), [["Products", 1, "Title"], ["Summary", 1, "Metric"]]);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
