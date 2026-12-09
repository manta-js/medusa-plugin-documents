import assert from "node:assert/strict";
import test from "node:test";
import { createPdfmeProvider } from "../src/providers/pdfme/index.js";
import { createPdfmeJsxProvider } from "../src/providers/pdfme/jsx.js";
test("native pdfme catalog exposes actual schema names, pages and immutable definition", () => {
  const schema = { basePdf: { width: 210, height: 297, padding: [0, 0, 0, 0] as [number, number, number, number] }, schemas: [[{ name: "title", type: "text", position: { x: 10, y: 10 }, width: 100, height: 10 }]] };
  const provider = createPdfmeProvider({ templates: { report: { "1": schema } } });
  const catalog = provider.listTemplates();
  assert.equal(catalog[0].variables?.[0].name, "title");
  assert.equal(catalog[0].sections?.[0].name, "Page 1");
  assert.deepEqual(JSON.parse(JSON.stringify(catalog[0].definition)), schema);
  assert.equal(catalog[0].preview_available, false);
  assert.equal(provider.getTemplatePreviewInput("report", "1"), undefined);
});
test("pdfme JSX catalog never runs callbacks or guesses their variables or source", () => {
  const provider = createPdfmeJsxProvider({ templates: { report: { "1": () => { throw new Error("must not run"); } } }, templateMetadata: { report: { "1": { exampleData: { title: "Example" }, structureData: { layoutPreview: true } } } } });
  const catalog = provider.listTemplates();
  assert.equal(catalog.length, 1);
  assert.equal(catalog[0].variables, undefined);
  assert.equal(catalog[0].source, undefined);
  assert.equal(catalog[0].preview_available, true);
  provider.validate(provider.getTemplatePreviewInput("report", "1")!);
  assert.equal(catalog[0].structure_preview_available, true);
  const structure = provider.getTemplatePreviewInput("report", "1", "structure")!;
  assert.deepEqual({ ...structure.data as object }, { layoutPreview: true });
  provider.validate(structure);
  assert.doesNotMatch(JSON.stringify(catalog), /exampleData|structureData|layoutPreview/);
});

test("native pdfme JSON structure accepts explicit string input without guessing field types", () => {
  const schema = { basePdf: { width: 210, height: 297, padding: [0, 0, 0, 0] as [number, number, number, number] }, schemas: [[{ name: "title", type: "text", position: { x: 10, y: 10 }, width: 100, height: 10 }]] };
  const provider = createPdfmeProvider({ templates: { report: { "1": schema } }, templateMetadata: { report: { "1": { structureData: { title: "{title}" } } } } });
  assert.equal(provider.listTemplates()[0].structure_preview_available, true);
  assert.equal(provider.listTemplates()[0].preview_available, false);
  const input = provider.getTemplatePreviewInput("report", "1", "structure")!;
  assert.deepEqual({ ...input.data as object }, { title: "{title}" });
  provider.validate(input);
  assert.equal(provider.getTemplatePreviewInput("report", "1"), undefined);
});
