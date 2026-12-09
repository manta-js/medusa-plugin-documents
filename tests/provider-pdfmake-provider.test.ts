import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, writeFile, rm, stat, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import { createPdfmakeProvider, type PdfmakeRenderContext, type PdfmakeTemplate } from "../src/providers/pdfmake/index.js";

const template: PdfmakeTemplate = data => ({ content: [{ text: String(data.title) }, { text: "Second page", pageBreak: "before" }] });
const options = () => ({ templates: { catalog: { "1": template } } });
const request = () => ({ templateRef: "catalog", templateVersion: "1", data: { title: "A real PDF" } });
async function using(fn: (context: PdfmakeRenderContext, controller: AbortController) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "manta-pdfmake-"));
  const controller = new AbortController();
  const context: PdfmakeRenderContext = { input: request(), format: "pdf", outputPath: join(dir, "catalog.pdf"), signal: controller.signal, reportProgress: async () => {} };
  try { await fn(context, controller); } finally { await rm(dir, { recursive: true, force: true }); }
}
test("renders a real two-page PDF with default Helvetica and private output", () => using(async context => {
  const provider = createPdfmakeProvider(options());
  assert.equal(provider.id, "pdfmake");
  assert.deepEqual(provider.formats, ["pdf"]);
  assert.deepEqual(provider.templating, { engine: "pdfmake", format: "pdfmake-document-definition" });
  const result = await provider.generate(context);
  assert.equal(result.mime_type, "application/pdf");
  assert.equal(result.path, context.outputPath);
  const bytes = await readFile(result.path);
  assert.equal(bytes.subarray(0, 5).toString(), "%PDF-");
  assert.equal((await PDFDocument.load(bytes)).getPageCount(), 2);
  assert.equal((await stat(result.path)).mode & 0o777, 0o600);
}));
test("rejects unknown revisions and arbitrary definitions/modules", () => {
  const provider = createPdfmakeProvider(options());
  for (const patch of [{ templateRef: "missing" }, { templateRef: "__proto__" }, { templateVersion: "2" }, { definition: {} }, { modulePath: "evil.js" }, { data: [] }]) {
    assert.throws(() => provider.validate({ ...request(), ...patch }));
  }
});
test("rejects non-JSON, accessors, cycles, sparse arrays, excessive depth and bytes", () => {
  const provider = createPdfmakeProvider({ ...options(), maxInputBytes: 512 });
  const cyclic: Record<string, unknown> = {}; cyclic.self = cyclic;
  let deep: unknown = {}; for (let i = 0; i < 40; i++) deep = { child: deep };
  for (const data of [{ cyclic }, { deep }, { x: Infinity }, { x: undefined }, { x: new Date() }, { x: () => 1 }, { x: new Array(2) }, { x: "x".repeat(513) }, Object.defineProperty({}, "x", { enumerable: true, get() { throw new Error("must not execute"); } })]) {
    assert.throws(() => provider.validate({ ...request(), data }));
  }
});
test("snapshots nested data and callback registry before the first await", () => using(async context => {
  let observed = "";
  const config = { templates: { catalog: { "1": (async data => { observed = String((data.nested as { title: string }).title); return { content: observed }; }) as PdfmakeTemplate } } };
  const provider = createPdfmakeProvider(config);
  config.templates.catalog["1"] = () => { throw new Error("replaced callback"); };
  const nested = { title: "original" }; context.input.data = { nested };
  context.reportProgress = async () => { nested.title = "mutated"; };
  await provider.generate(context);
  assert.equal(observed, "original");
}));
test("honors cancellation before rendering and after asynchronous callback", () => using(async (context, controller) => {
  controller.abort();
  await assert.rejects(createPdfmakeProvider(options()).generate(context), { name: "AbortError" });
  await assert.rejects(access(context.outputPath));
  const second = new AbortController(); context.signal = second.signal;
  const provider = createPdfmakeProvider({ templates: { catalog: { "1": async () => { second.abort(); return { content: "late" }; } } } });
  await assert.rejects(provider.generate(context), { name: "AbortError" });
  await assert.rejects(access(context.outputPath));
}));
test("does not overwrite existing output", () => using(async context => {
  await writeFile(context.outputPath, "existing");
  await assert.rejects(createPdfmakeProvider(options()).generate(context), { code: "EEXIST" });
  assert.equal(await readFile(context.outputPath, "utf8"), "existing");
}));
test("bounds streamed PDF output and removes incomplete artifacts", () => using(async context => {
  await assert.rejects(createPdfmakeProvider({ ...options(), maxOutputBytes: 64 }).generate(context), /byte limit/);
  await assert.rejects(access(context.outputPath));
}));
test("completion callback cancellation removes the new artifact", () => using(async (context, controller) => {
  context.reportProgress = async progress => { if (progress.completed === 1) controller.abort(); };
  await assert.rejects(createPdfmakeProvider(options()).generate(context), { name: "AbortError" });
  await assert.rejects(access(context.outputPath));
}));
test("callback failure leaves no artifact and embedded image dictionaries render", () => using(async context => {
  const failing = createPdfmakeProvider({ templates: { catalog: { "1": () => { throw new Error("bad data"); } } } });
  await assert.rejects(failing.generate(context), /bad data/);
  await assert.rejects(access(context.outputPath));
  const fixture = JSON.parse(await readFile(new URL("./fixtures/provider-pdfmake/products.json", import.meta.url), "utf8"));
  const provider = createPdfmakeProvider({ templates: { catalog: { "1": () => ({ images: { product: fixture.products[0].image }, content: [{ image: "product", width: 100 }] }) } } });
  assert.equal((await PDFDocument.load(await readFile((await provider.generate(context)).path))).getPageCount(), 1);
}));
test("rejects unsupported formats and remote image sources", () => using(async context => {
  context.format = "html";
  await assert.rejects(createPdfmakeProvider(options()).generate(context), /format/);
  context.format = "pdf";
  const provider = createPdfmakeProvider({ templates: { catalog: { "1": () => ({ content: [{ image: "https://example.com/image.png" }] }) } } });
  await assert.rejects(provider.generate(context), /embedded/);
  await assert.rejects(access(context.outputPath));
}));
test("invalid provider configuration fails immediately", () => {
  for (const patch of [{ id: "bad id" }, { maxInputBytes: 0 }, { maxOutputBytes: NaN }, { templates: {} }, { templates: { catalog: { "1": {} } } }]) {
    assert.throws(() => createPdfmakeProvider({ ...options(), ...patch } as never));
  }
});
