import assert from "node:assert/strict";
import { test } from "node:test";
import { createAsyncProviderRegistry } from "../src/lib/job-registry";
import { createExcelProvider } from "../providers/excel/src/index";

test("the actual spreadsheet provider registers both XLSX and CSV in Documents", () => {
  const provider = createExcelProvider({ templates: {}, allowInlineTemplate: true });
  const registry = createAsyncProviderRegistry([provider]);
  assert.deepEqual(registry.get("excel")?.formats, ["xlsx", "csv"]);
  assert.equal(registry.get("excel")?.mimeTypes.csv, "text/csv");
});
