import assert from "node:assert/strict";
import test from "node:test";
import { createPdfmakeProvider } from "../src/providers/pdfmake/index.js";
test("pdfmake catalog enumerates callbacks without executing or serializing their source", () => {
  const provider = createPdfmakeProvider({ templates: { report: { "1": () => { throw new Error("must not run"); } } }, templateMetadata: { report: { "1": { source: { language: "js", code: "Explicit safe application source" }, variables: [{ name: "title" }], exampleData: { title: "Example" }, structureData: { layoutPreview: true } } } } });
  const catalog = provider.listTemplates();
  assert.equal(catalog.length, 1);
  assert.equal(catalog[0].source?.code, "Explicit safe application source");
  assert.equal(catalog[0].definition, undefined);
  assert.doesNotMatch(JSON.stringify(catalog), /must not run|Example/);
  provider.validate(provider.getTemplatePreviewInput("report", "1")!);
  assert.equal(catalog[0].structure_preview_available, true);
  const structure = provider.getTemplatePreviewInput("report", "1", "structure")!;
  assert.deepEqual({ ...structure.data as object }, { layoutPreview: true });
  provider.validate(structure);
  assert.doesNotMatch(JSON.stringify(catalog), /exampleData|structureData|layoutPreview/);
  assert.equal(provider.getTemplatePreviewInput("report", "missing"), undefined);
});
