import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, writeFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ExcelJS from "exceljs";
import { createExcelProvider, type ExcelTemplate, type ExcelRenderContext } from "../src/providers/excel/index.js";

const template = (): ExcelTemplate => ({ sheets: [
  { name: "Products", source: "products", columns: [
    { key: "sku", header: "SKU", width: 20 },
    { key: "name", header: "Product", width: 30 },
    { key: "price", header: "Price", numFmt: "0.00" },
  ] },
  { name: "Summary", source: "summary", columns: [
    { key: "label", header: "Metric" }, { key: "value", header: "Value" },
  ] },
] });
const options = () => ({ templates: { catalog: { "1": template(), "2": template() } } });
const request = () => ({ templateRef: "catalog", templateVersion: "1", data: {
  products: [{ sku: "SKU-1", name: "=literal text", price: 12.5 }, { sku: "SKU-2", name: "Mug", price: 0 }],
  summary: [{ label: "Products", value: 2 }],
} });
async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "manta-excel-"));
  const controller = new AbortController();
  const context: ExcelRenderContext = {
    input: request(), format: "xlsx", outputPath: join(dir, "catalog.xlsx"), signal: controller.signal,
    reportProgress: async () => {},
  };
  return { dir, controller, context };
}
async function using(fn: (s: Awaited<ReturnType<typeof setup>>) => Promise<void>) {
  const s = await setup();
  try { await fn(s); } finally { await rm(s.dir, { recursive: true, force: true }); }
}
async function load(path: string) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(path);
  return workbook;
}

test("real XLSX has two named sheets, headers, typed prices and literal text", () => using(async ({ context }) => {
  const provider = createExcelProvider(options());
  assert.equal(provider.id, "excel");
  assert.deepEqual(provider.formats, ["xlsx", "csv"]);
  assert.deepEqual(provider.templating, { engine: "exceljs", format: "workbook-schema" });
  const result = await provider.generate(context);
  assert.equal(result.path, context.outputPath);
  assert.equal(result.mime_type, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  assert.equal((await readFile(result.path)).subarray(0, 2).toString(), "PK");
  const workbook = await load(result.path);
  assert.deepEqual(workbook.worksheets.map(s => s.name), ["Products", "Summary"]);
  const products = workbook.getWorksheet("Products")!;
  assert.equal(products.rowCount, 3);
  assert.deepEqual(Array.from(products.getRow(1).values as unknown[]).slice(1), ["SKU", "Product", "Price"]);
  assert.equal(products.getCell("B2").value, "=literal text");
  assert.equal(products.getCell("C2").value, 12.5);
  assert.equal(products.getCell("C3").value, 0);
  assert.equal(products.getCell("C2").numFmt, "0.00");
  assert.equal(products.getColumn(1).width, 20);
  assert.equal(workbook.getWorksheet("Summary")!.getCell("B2").value, 2);
  assert.equal((await stat(result.path)).mode & 0o777, 0o600);
}));

test("empty arrays produce header-only worksheets; missing cells stay blank", () => using(async ({ context }) => {
  context.input = { templateRef: "catalog", templateVersion: "1", data: { products: [{}], summary: [] } };
  const result = await createExcelProvider(options()).generate(context);
  const workbook = await load(result.path);
  assert.equal(workbook.getWorksheet("Summary")!.rowCount, 1);
  assert.equal(workbook.getWorksheet("Products")!.getCell("C2").value, null);
}));

test("template and request snapshots survive caller mutation during progress", () => using(async ({ context }) => {
  const configuration = options();
  const provider = createExcelProvider(configuration);
  configuration.templates.catalog["1"].sheets[0].name = "Mutated";
  context.reportProgress = async () => {
    (context.input.data as ReturnType<typeof request>["data"]).products[0].price = 999;
  };
  const workbook = await load((await provider.generate(context)).path);
  assert.equal(workbook.getWorksheet("Products")!.getCell("C2").value, 12.5);
}));

test("request rejects unknown revisions, fields, sources and non-scalar JSON", () => {
  const provider = createExcelProvider(options());
  for (const patch of [
    { templateRef: "missing" }, { templateRef: "__proto__" }, { templateVersion: "99" },
    { template: template() }, { modulePath: "/tmp/module.js" },
    { data: { products: [], summary: [], other: [] } }, { data: { products: [] } },
    { data: { products: [{ price: NaN }], summary: [] } },
    { data: { products: [{ price: Infinity }], summary: [] } },
    { data: { products: [{ price: { formula: "1+1" } }], summary: [] } },
    { data: { products: [{ price: [1] }], summary: [] } },
    { data: { products: [{ price: undefined }], summary: [] } },
    { data: { products: [{ other: "unknown column" }], summary: [] } },
    { data: { products: [{ name: "\u0000" }], summary: [] } },
    { data: { products: [new Date()], summary: [] } },
  ]) assert.throws(() => provider.validate({ ...request(), ...patch }));
  const cyclic: Record<string, unknown> = {}; cyclic.self = cyclic;
  assert.throws(() => provider.validate({ ...request(), data: cyclic }));
  assert.throws(() => createExcelProvider({ ...options(), maxInputBytes: 32 }).validate(request()), /byte limit/);
});

test("configuration rejects invalid sheet/column schemas and byte limits", () => {
  const invalid = [
    { sheets: [] }, { sheets: [{ name: "Bad/Name", source: "products", columns: [{ key: "id", header: "ID" }] }] },
    { sheets: [{ name: "A", source: "products", columns: [] }] },
    { sheets: [{ name: "A", source: "products", columns: [{ key: "id", header: "ID", width: -1 }] }] },
    { sheets: [{ name: "A", source: "products", columns: [{ key: "id", header: "ID", extra: "x" }] }] },
    { sheets: [...template().sheets, { ...template().sheets[0], name: "products" }] },
  ];
  for (const schema of invalid) assert.throws(() => createExcelProvider({ templates: { catalog: { "1": schema as ExcelTemplate } } }));
  assert.throws(() => createExcelProvider({ ...options(), maxOutputBytes: 0 }));
});

test("unsupported format and pre-cancelled jobs write no file", () => using(async ({ context, controller }) => {
  const provider = createExcelProvider(options());
  await assert.rejects(provider.generate({ ...context, format: "pdf" }), /format/);
  controller.abort(new Error("cancelled before start"));
  await assert.rejects(provider.generate(context), /cancelled before start/);
  await assert.rejects(readFile(context.outputPath), { code: "ENOENT" });
}));

test("cancellation between rows or after rendering cannot accept an artifact", async () => {
  for (const phase of ["rendering", "rendered"]) await using(async ({ context, controller }) => {
    context.input = { ...request(), data: { products: Array.from({ length: 200 }, () => ({ sku: "cancel" })), summary: [] } };
    context.reportProgress = async p => {
      if (p.phase === phase && p.completed > 0) controller.abort(new Error(`cancelled ${phase}`));
    };
    await assert.rejects(createExcelProvider(options()).generate(context), new RegExp(`cancelled ${phase}`));
    await assert.rejects(readFile(context.outputPath), { code: "ENOENT" });
  });
});

test("existing files are preserved and output byte limits write no file", () => using(async ({ context }) => {
  await assert.rejects(createExcelProvider({ ...options(), maxOutputBytes: 1 }).generate(context), /byte limit/);
  await assert.rejects(readFile(context.outputPath), { code: "ENOENT" });
  await writeFile(context.outputPath, "existing");
  await assert.rejects(createExcelProvider(options()).generate(context), { code: "EEXIST" });
  assert.equal(await readFile(context.outputPath, "utf8"), "existing");
}));

test("arrays with hidden properties or accessors are not JSON requests", () => {
  const provider = createExcelProvider(options());
  const hidden = Object.defineProperty([], "hidden", { value: "extra" });
  const getter = Object.defineProperty([{}], "0", { get() { return {}; }, enumerable: true });
  const symbols = Object.assign([], { [Symbol("hidden")]: true });
  for (const products of [hidden, getter, symbols]) {
    assert.throws(() => provider.validate({ ...request(), data: { products, summary: [] } }));
  }
});

test("revision selection, booleans and null cells have workbook semantics", () => using(async ({ context }) => {
  const configuration = options();
  configuration.templates.catalog["2"].sheets[0].columns[0].header = "Reference v2";
  context.input = { templateRef: "catalog", templateVersion: "2", data: {
    products: [{ sku: "v2", name: null, price: false }], summary: [],
  } };
  const workbook = await load((await createExcelProvider(configuration).generate(context)).path);
  assert.equal(workbook.getWorksheet("Products")!.getCell("A1").value, "Reference v2");
  assert.equal(workbook.getWorksheet("Products")!.getCell("B2").value, null);
  assert.equal(workbook.getWorksheet("Products")!.getCell("C2").value, false);
}));

test("row, cell and exact encoded-input boundaries are enforced", () => {
  const input = request();
  const bytes = Buffer.byteLength(JSON.stringify(input), "utf8");
  createExcelProvider({ ...options(), maxInputBytes: bytes }).validate(input);
  assert.throws(() => createExcelProvider({ ...options(), maxInputBytes: bytes - 1 }).validate(input), /byte limit/);
  const provider = createExcelProvider(options());
  assert.throws(() => provider.validate({ ...input, data: { products: Array.from({ length: 10_001 }, () => ({})), summary: [] } }), /10000 rows/);
  assert.throws(() => provider.validate({ ...input, data: { products: [{ name: "x".repeat(32_768) }], summary: [] } }));
  assert.throws(() => provider.validate({ ...input, data: { products: [{ name: "\ud800" }], summary: [] } }));
});

test("inline workbook schemas require explicit server opt-in", () => {
  const input = { template: template(), data: request().data };
  assert.throws(() => createExcelProvider(options()).validate(input));
  assert.throws(() => createExcelProvider({ templates: {} }));
  createExcelProvider({ templates: {}, allowInlineTemplate: true }).validate(input);
});

test("inline template and rows are snapshotted before progress and render two sheets", () => using(async ({ context }) => {
  const input = { template: template(), data: request().data };
  context.input = input;
  context.reportProgress = async () => {
    input.template.sheets[0].name = "Mutated";
    input.template.sheets[0].columns[0].header = "Mutated";
    input.data.products[0].price = 999;
    input.data.summary.length = 0;
  };
  const workbook = await load((await createExcelProvider({ templates: {}, allowInlineTemplate: true }).generate(context)).path);
  assert.deepEqual(workbook.worksheets.map(s => s.name), ["Products", "Summary"]);
  assert.equal(workbook.getWorksheet("Products")!.getCell("A1").value, "SKU");
  assert.equal(workbook.getWorksheet("Products")!.getCell("C2").value, 12.5);
  assert.equal(workbook.getWorksheet("Summary")!.getCell("B2").value, 2);
}));

test("inline requests reject mixed selectors, malformed schemas and unsupported data", () => {
  const provider = createExcelProvider({ ...options(), allowInlineTemplate: true });
  const input = () => ({ template: template(), data: request().data });
  for (const patch of [
    { templateRef: "catalog" }, { templateVersion: "1" }, { templateRef: undefined },
    { ...request() }, { modulePath: "/tmp/code.js" },
    { template: { sheets: [], extra: true } },
    { template: { sheets: [{ ...template().sheets[0], columns: [] }] } },
    { template: { sheets: [{ ...template().sheets[0], source: "bad source" }] } },
    { template: { sheets: [{ ...template().sheets[0], columns: [{ key: "sku", header: "SKU", formula: "1+1" }] }] } },
    { template: { sheets: [{ ...template().sheets[0], columns: [{ key: "sku", header: () => "SKU" }] }] } },
    { data: { products: [], summary: [], extra: [] } },
    { data: { products: [{ sku: { hyperlink: "https://example.com" } }], summary: [] } },
    { data: { products: [{ sku: { formula: "1+1" } }], summary: [] } },
    { data: { products: [{ sku: () => "x" }], summary: [] } },
  ]) assert.throws(() => provider.validate({ ...input(), ...patch }));
  provider.validate(request());
});

test("inline byte limit includes the schema and all rows at the exact boundary", () => {
  const input = { template: template(), data: request().data };
  input.template.sheets[0].columns[0].header = "Référence €";
  const bytes = Buffer.byteLength(JSON.stringify(input), "utf8");
  createExcelProvider({ templates: {}, allowInlineTemplate: true, maxInputBytes: bytes }).validate(input);
  assert.throws(() => createExcelProvider({ templates: {}, allowInlineTemplate: true, maxInputBytes: bytes - 1 }).validate(input), /byte limit/);
  assert.throws(() => createExcelProvider({ templates: {}, allowInlineTemplate: true, maxInputBytes: 32 }).validate(input), /byte limit/);
});


const csvTemplate = (): ExcelTemplate => ({ sheets: [template().sheets[0]] });
const csvOptions = () => ({ templates: { prices: { "1": csvTemplate() } } });
function csvInput(products: Record<string, unknown>[]) {
  return { templateRef: "prices", templateVersion: "1", data: { products } };
}

test("CSV preserves UTF8, headers, numbers and escaped commas, quotes and newlines", () => using(async ({ context }) => {
  context.format = "csv";
  context.input = csvInput([
    { sku: "SKU-1", name: 'Café, "large"\nblue', price: 12.5 },
    { sku: "SKU-2", name: null, price: -2 },
  ]);
  const result = await createExcelProvider(csvOptions()).generate(context);
  assert.equal(result.mime_type, "text/csv");
  assert.equal(await readFile(result.path, "utf8"), '\ufeffSKU,Product,Price\r\nSKU-1,"Café, ""large""\nblue",12.5\r\nSKU-2,,-2\r\n');
  assert.equal((await stat(result.path)).mode & 0o777, 0o600);
}));

test("CSV shields spreadsheet formula prefixes in strings and headers without changing numeric values", () => using(async ({ context }) => {
  context.format = "csv";
  const t = csvTemplate();
  t.sheets[0].columns[0].header = "=SKU";
  const provider = createExcelProvider({ templates: { prices: { "1": t } } });
  context.input = csvInput([
    { sku: "=1+1", name: " +SUM(A1)", price: -2 },
    { sku: "@SUM(A1)", name: "-2", price: 3 },
    { sku: "\t=1+1", name: "normal", price: 0 },
  ]);
  await provider.generate(context);
  const output = await readFile(context.outputPath, "utf8");
  assert.equal(output, "\ufeff'=SKU,Product,Price\r\n'=1+1,' +SUM(A1),-2\r\n'@SUM(A1),'-2,3\r\n'\t=1+1,normal,0\r\n");
}));

test("CSV rejects multiple sheets instead of silently dropping worksheets", () => using(async ({ context }) => {
  context.format = "csv";
  await assert.rejects(createExcelProvider(options()).generate(context), /exactly one sheet/);
  await assert.rejects(readFile(context.outputPath), { code: "ENOENT" });
}));

test("CSV supports inline schemas, progress, empty rows and cancellation", () => using(async ({ context, controller }) => {
  const provider = createExcelProvider({ templates: {}, allowInlineTemplate: true });
  context.format = "csv";
  context.input = { template: csvTemplate(), data: { products: [] } };
  await provider.generate(context);
  assert.equal(await readFile(context.outputPath, "utf8"), "\ufeffSKU,Product,Price\r\n");
  await rm(context.outputPath);
  context.input = { template: csvTemplate(), data: { products: [{ sku: "cancel" }] } };
  context.reportProgress = async p => { if (p.completed === 1) controller.abort(new Error("cancelled CSV")); };
  await assert.rejects(provider.generate(context), /cancelled CSV/);
  await assert.rejects(readFile(context.outputPath), { code: "ENOENT" });
}));

test("CSV output limits and exclusive creation preserve the output boundary", () => using(async ({ context }) => {
  context.format = "csv";
  context.input = csvInput([{ sku: "SKU-1", name: "Mug", price: 1 }]);
  await assert.rejects(createExcelProvider({ ...csvOptions(), maxOutputBytes: 1 }).generate(context), /byte limit/);
  await assert.rejects(readFile(context.outputPath), { code: "ENOENT" });
  await writeFile(context.outputPath, "existing");
  await assert.rejects(createExcelProvider(csvOptions()).generate(context), { code: "EEXIST" });
  assert.equal(await readFile(context.outputPath, "utf8"), "existing");
}));


for (const format of ["csv", "xlsx"]) test(`${format} batches progress for 1000 rows and preserves every result`, () => using(async ({ context }) => {
  context.format = format;
  context.input = csvInput(Array.from({ length: 1000 }, (_, i) => ({ sku: `SKU-${i}`, price: i })));
  const progress: { completed: number; total?: number; phase?: string }[] = [];
  context.reportProgress = async p => { progress.push(p); };
  await createExcelProvider(csvOptions()).generate(context);
  assert.deepEqual(progress[0], { completed: 0, total: 1000, phase: "rendering" });
  assert.deepEqual(progress.at(-1), { completed: 1000, total: 1000, phase: "rendered" });
  assert.ok(progress.length <= 12, `received ${progress.length} progress callbacks`);
  if (format === "csv") {
    const lines = (await readFile(context.outputPath, "utf8")).trimEnd().split("\r\n");
    assert.equal(lines.length, 1001);
    assert.equal(lines.at(-1), "SKU-999,,999");
  } else {
    const sheet = (await load(context.outputPath)).getWorksheet("Products")!;
    assert.equal(sheet.rowCount, 1001);
    assert.equal(sheet.getCell("C1001").value, 999);
  }
}));

const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0uUAAAAASUVORK5CYII=';
function illustratedTemplate(): ExcelTemplate { return { sheets: ['Spring', 'Summer'].map(name => ({ name, source: name.toLowerCase(), columns: [{ key: 'photo', header: 'Photo', image: { width: 96, height: 80 } }, { key: 'price', header: 'Price', numFmt: '0.00' }] })) }; }
test('illustrated XLSX round-trips six embedded images in two worksheets', () => using(async ({ context }) => {
  const schema = illustratedTemplate();
  const provider = createExcelProvider({ templates: { illustrated: { '1': schema } } });
  context.input = { templateRef: 'illustrated', templateVersion: '1', data: Object.fromEntries(['spring','summer'].map(source => [source, Array.from({length:3}, () => ({ photo: pixel, price: 12.5 }))])) };
  assert.deepEqual(provider.listTemplates()[0].formats, ['xlsx']);
  const workbook = await load((await provider.generate(context)).path);
  for (const sheet of workbook.worksheets) {
    assert.equal(sheet.getImages().length, 3);
    assert.equal(sheet.getCell('A2').value, null);
    assert.equal(sheet.getCell('B2').numFmt, '0.00');
    assert.ok(sheet.getRow(2).height! >= 60);
    for (const image of sheet.getImages()) {
      assert.equal(workbook.getImage(Number(image.imageId)).extension, 'png');
      assert.ok(workbook.getImage(Number(image.imageId)).buffer);
    }
  }
  await assert.rejects(provider.generate({ ...context, format: 'csv' }), { code: 'CSV_IMAGE_COLUMNS_UNSUPPORTED' });
}));
test('image columns reject remote resources, spoofed signatures, dimensions and excessive bytes', () => {
  const provider = createExcelProvider({ templates: { illustrated: { '1': illustratedTemplate() } } });
  for (const photo of ['https://example.com/a.png', '/tmp/a.png', 'data:image/svg+xml;base64,PHN2Zy8+', 'data:image/jpeg;base64,' + pixel.split(',')[1], 'data:image/png;base64,AAAA', 'data:image/png;base64,' + 'A'.repeat(800000), 12, { buffer: 'x' }]) {
    assert.throws(() => provider.validate({ templateRef:'illustrated', templateVersion:'1', data:{spring:[{photo}],summer:[]} }));
  }
  const schema = illustratedTemplate(); schema.sheets[0].columns[0].image!.width = 321;
  assert.throws(() => createExcelProvider({templates:{a:{'1':schema}}}));
});
test('image workbook limit counts repeated sources in every worksheet', () => {
  const schema = illustratedTemplate(); schema.sheets[1].source = 'spring';
  const provider = createExcelProvider({ templates:{illustrated:{'1':schema}} });
  assert.throws(() => provider.validate({templateRef:'illustrated',templateVersion:'1',data:{spring:Array.from({length:51}, () => ({photo:pixel}))}}), /image count/);
});
