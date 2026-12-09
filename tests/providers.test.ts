import assert from "node:assert/strict";
import test from "node:test";
import ExcelJS from "exceljs";
import { PdfmakeDocumentProvider } from "../src/providers/pdfmake";
import { ExceljsDocumentProvider } from "../src/providers/exceljs";
import { CsvDocumentProvider } from "../src/providers/csv";
import { createProviderRegistry } from "../src/lib/registry";
import type { DocumentTemplate } from "../src/lib/types";
const template: DocumentTemplate = {
  handle: "line-sheet",
  version: 1,
  provider_id: "pdfmake",
  format: "pdf",
  definition: {
    title: "Sélection été",
    rows: "items",
    columns: [
      { key: "name", label: "Produit" },
      { key: "price", label: "Prix EUR" },
    ],
    footer: "Confidentiel",
  },
  data_schema: { type: "object" },
};
const data = {
  items: Array.from({ length: 100 }, (_, index) => ({
    name: `Pièce été ${index}`,
    price: 12.5,
  })),
};
test("PDF provider renders a nonempty multipage document from the common template", async () => {
  const output = await new PdfmakeDocumentProvider().generate(template, data);
  assert.equal(output.subarray(0, 5).toString(), "%PDF-");
  assert.ok(output.length > 3000);
  assert.match(output.toString("latin1"), /\/Count [2-9]/);
});
test("XLSX provider creates a readable workbook with numeric prices and 100 rows", async () => {
  const output = await new ExceljsDocumentProvider().generate(
    { ...template, provider_id: "exceljs", format: "xlsx" },
    data,
  );
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(output as never);
  const sheet = book.getWorksheet(1)!;
  assert.equal(sheet.rowCount, 101);
  assert.equal(sheet.getCell("B2").value, 12.5);
  assert.equal(sheet.getCell("A2").value, "Pièce été 0");
});
test("CSV provider quotes commas/newlines and neutralizes spreadsheet formulas", async () => {
  const output = await new CsvDocumentProvider().generate(
    { ...template, provider_id: "csv", format: "csv" },
    {
      items: [
        { name: '=HYPERLINK("evil")', price: 3 },
        { name: "a,b\nc", price: 4 },
      ],
    },
  );
  assert.match(output.toString(), /"'=HYPERLINK/);
  assert.match(output.toString(), /"a,b\nc"/);
});
test("providers reject network-capable template properties", async () => {
  await assert.rejects(
    new PdfmakeDocumentProvider().generate(
      {
        ...template,
        definition: {
          ...template.definition,
          images: { remote: "http://localhost/private" },
        },
      },
      data,
    ),
  );
});
test("provider registration rejects duplicate identifiers", () => {
  assert.throws(
    () =>
      createProviderRegistry([
        new CsvDocumentProvider(),
        new CsvDocumentProvider(),
      ]),
    /duplicate/,
  );
});

test("XLSX cells beginning with formula markers stay strings", async () => {
  const output = await new ExceljsDocumentProvider().generate(
    { ...template, provider_id: "exceljs", format: "xlsx" },
    { items: [{ name: '=HYPERLINK("evil")', price: -3 }] },
  );
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(output as never);
  assert.equal(
    workbook.getWorksheet(1)!.getCell("A2").value,
    '=HYPERLINK("evil")',
  );
  assert.equal(workbook.getWorksheet(1)!.getCell("B2").value, -3);
});
test("image cells accept embedded data and reject URLs and local paths", async () => {
  const withImages = {
    ...template,
    definition: {
      ...template.definition,
      columns: [{ key: "picture", label: "Photo", kind: "image" }],
    },
  };
  for (const picture of ["http://localhost/secrets", "/etc/passwd"]) {
    await assert.rejects(
      new PdfmakeDocumentProvider().generate(withImages, {
        items: [{ picture }],
      }),
      /embedded/,
    );
    await assert.rejects(
      new ExceljsDocumentProvider().generate(
        { ...withImages, provider_id: "exceljs", format: "xlsx" },
        { items: [{ picture }] },
      ),
      /embedded/,
    );
  }
  const picture =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAMklEQVR4nA3HMQEAMAgDQZQgJyIQwRwlmV8EAtvbrnrQsEOGaiOzJv4JChuSn0PHHjkeRboYEST8L6cAAAAASUVORK5CYII=";
  const pdf = await new PdfmakeDocumentProvider().generate(withImages, {
    items: [{ picture }],
  });
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  const output = await new ExceljsDocumentProvider().generate(
    { ...withImages, provider_id: "exceljs", format: "xlsx" },
    { items: [{ picture }] },
  );
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(output as never);
  assert.equal(workbook.getWorksheet(1)!.getImages().length, 1);
});

test("both renderers reject cumulative decoded image budgets before rendering", async () => {
  const templateWithImages = {
    ...template,
    definition: {
      ...template.definition,
      columns: [{ key: "picture", label: "Photo", kind: "image" }],
    },
  };
  const base = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAMklEQVR4nA3HMQEAMAgDQZQgJyIQwRwlmV8EAtvbrnrQsEOGaiOzJv4JChuSn0PHHjkeRboYEST8L6cAAAAASUVORK5CYII=",
    "base64",
  );
  const images = [3998, 3999, 4000].map((width) => {
    const bytes = Buffer.from(base);
    bytes.writeUInt32BE(width, 16);
    bytes.writeUInt32BE(3000, 20);
    return { picture: `data:image/png;base64,${bytes.toString("base64")}` };
  });
  await assert.rejects(
    new PdfmakeDocumentProvider().generate(templateWithImages, {
      items: images,
    }),
    /image budget exceeded/,
  );
  await assert.rejects(
    new ExceljsDocumentProvider().generate(
      { ...templateWithImages, format: "xlsx", provider_id: "exceljs" },
      { items: images },
    ),
    /image budget exceeded/,
  );
});
