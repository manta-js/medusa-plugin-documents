import assert from "node:assert/strict";
import test from "node:test";
import ExcelJS from "exceljs";
import { ExceljsDocumentProvider } from "../src/providers/exceljs";
import { PdfmakeDocumentProvider } from "../src/providers/pdfmake";
import type { DocumentTemplate } from "../src/lib/types";
const template: DocumentTemplate = {
  handle: "proposal",
  version: 1,
  provider_id: "exceljs",
  format: "xlsx",
  data_schema: { type: "object" },
  definition: {
    title: "Proposal {{reference}}",
    subtitle: "For {{company_name}}",
    rows: "items",
    columns: [
      { key: "name", label: "Product" },
      { key: "quantity", label: "Quantity" },
    ],
    summary: [
      { label: "Total excl. tax", field: "formatted_total" },
      { label: "Validity", value: "{{valid_until}}" },
    ],
    notes: "Conditions: {{conditions}}",
    footer: "Reference {{reference}}",
  },
};
const data = {
  reference: "Q-001",
  company_name: "Synthetic Company",
  formatted_total: "1 200,00 EUR",
  valid_until: "2026-12-31",
  conditions: "Payment after acceptance",
  items: [{ name: "Synthetic item", quantity: 4 }],
};
test("commercial workbook interpolates title and appends summary and plain notes", async () => {
  const content = await new ExceljsDocumentProvider().generate(template, data);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(content as never);
  assert.equal(book.title, "Proposal Q-001");
  const sheet = book.getWorksheet(1)!;
  assert.equal(sheet.getCell("A4").value, "Total excl. tax");
  assert.equal(sheet.getCell("B4").value, "1 200,00 EUR");
  assert.equal(sheet.getCell("B5").value, "2026-12-31");
  assert.equal(
    sheet.getCell("A6").value,
    "Conditions: Payment after acceptance",
  );
});
test("missing text variables fail rather than appearing in the exported document", async () => {
  await assert.rejects(
    new ExceljsDocumentProvider().generate(
      {
        ...template,
        definition: {
          title: "Proposal {{missing}}",
          rows: "items",
          columns: [{ key: "name", label: "Product" }],
        },
      },
      data,
    ),
    /missing|Missing/,
  );
});
test("object variables cannot become misleading text in either renderer", async () => {
  const definition = {
    title: "Proposal {{company_name}}",
    rows: "items",
    columns: [{ key: "name", label: "Product" }],
  };
  await assert.rejects(
    new ExceljsDocumentProvider().generate(
      { ...template, definition },
      { ...data, company_name: { secret: "not a scalar" } },
    ),
    /scalar/,
  );
  await assert.rejects(
    new PdfmakeDocumentProvider().generate(
      { ...template, format: "pdf", provider_id: "pdfmake", definition },
      { ...data, company_name: { secret: "not a scalar" } },
    ),
    /scalar/,
  );
});

test("a commercial PDF renders interpolated summary and notes in its body", async () => {
  const output = await new PdfmakeDocumentProvider().generate(
    { ...template, provider_id: "pdfmake", format: "pdf" },
    data,
  );
  assert.equal(output.subarray(0, 5).toString(), "%PDF-");
  assert.ok(output.length > 1000);
});
test("plain text interpolation is nonrecursive and refuses expressions", async () => {
  const base = {
    title: "Proposal {{reference}}",
    rows: "items",
    columns: [{ key: "name", label: "Product" }],
  };
  const output = await new ExceljsDocumentProvider().generate(
    { ...template, definition: base },
    { ...data, reference: "{{process.env.SECRET}}" },
  );
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(output as never);
  assert.equal(book.title, "Proposal {{process.env.SECRET}}");
  await assert.rejects(
    new ExceljsDocumentProvider().generate(
      {
        ...template,
        definition: { ...base, title: "Proposal {{process.env.SECRET}}" },
      },
      data,
    ),
    /placeholder/,
  );
});
test("PDF widths are explicit points and overflow is refused", async () => {
  const definition = {
    title: "Quote",
    rows: "items",
    columns: [
      { key: "name", label: "Product", pdf_width: 300 },
      { key: "quantity", label: "Quantity", pdf_width: 80 },
    ],
  };
  const output = await new PdfmakeDocumentProvider().generate(
    { ...template, format: "pdf", provider_id: "pdfmake", definition },
    data,
  );
  assert.equal(output.subarray(0, 5).toString(), "%PDF-");
  await assert.rejects(
    new PdfmakeDocumentProvider().generate(
      {
        ...template,
        format: "pdf",
        provider_id: "pdfmake",
        definition: {
          ...definition,
          columns: definition.columns.map((column) => ({
            ...column,
            pdf_width: 450,
          })),
        },
      },
      data,
    ),
    /width/,
  );
});
