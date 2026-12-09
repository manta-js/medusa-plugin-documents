import assert from "node:assert/strict";
import { test } from "node:test";
import { createAsyncProviderRegistry } from "../src/lib/job-registry";
import type { AsyncDocumentProvider } from "../src/lib/job-types";
import { createReactPdfProvider } from "../src/providers/react-pdf";
import { createExcelProvider } from "../src/providers/excel";
import { createPdfmeProvider } from "../src/providers/pdfme";
import { createPdfmeJsxProvider } from "../src/providers/pdfme/jsx";
import { createPdfmakeProvider, PdfmakeDocumentProvider } from "../src/providers/pdfmake";

test("four built-in engines coexist and route by provider ID, including native pdfme JSX", () => {
  const providers: AsyncDocumentProvider[] = [
    createReactPdfProvider({ templates: {} }),
    createPdfmeProvider({ templates: {} }),
    createPdfmakeProvider({ templates: { sample: { "1": () => ({ content: "Application template" }) } } }),
    createExcelProvider({ templates: {}, allowInlineTemplate: true }),
    createPdfmeJsxProvider({ templates: {} }),
  ];
  const registry = createAsyncProviderRegistry(providers);
  assert.deepEqual([...registry.keys()], ["react-pdf", "pdfme", "pdfmake", "excel", "pdfme-jsx"]);
  for (const id of ["react-pdf", "pdfme", "pdfmake", "pdfme-jsx"])
    assert.deepEqual(registry.get(id)?.formats, ["pdf"]);
  assert.deepEqual(registry.get("excel")?.formats, ["xlsx", "csv"]);
  assert.equal(typeof PdfmakeDocumentProvider, "function", "legacy buffer renderer remains available");
});
