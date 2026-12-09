import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import { text } from "@pdfme/schemas";
import type { Template } from "@pdfme/common";
import { createPdfmeProvider } from "../src/providers/pdfme/index.js";

const template = (title: string): Template => ({
  basePdf: { width: 210, height: 297, padding: [15, 15, 15, 15] },
  schemas: [[
    { name: "title", type: "text", position: { x: 20, y: 20 }, width: 170, height: 12, fontSize: 20, readOnly: true, content: title },
    { name: "company", type: "text", position: { x: 20, y: 45 }, width: 170, height: 10, fontSize: 14 },
    { name: "reference", type: "text", position: { x: 20, y: 62 }, width: 170, height: 10, fontSize: 12 },
  ]],
});

export const proofTemplate = template("Print proof - template version 1");

const options = () => ({ templates: { proof: { "1": structuredClone(proofTemplate), "2": template("Print proof - template version 2") } }, plugins: { text } });
async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "manta-pdfme-"));
  const controller = new AbortController();
  const context = {
    input: { templateRef: "proof", templateVersion: "1", data: { company: "Atelier Example", reference: "PRINT-20261208-001" } },
    outputPath: join(dir, "proof.pdf"), signal: controller.signal,
    reportProgress: async (_progress: { completed: number; total?: number; phase?: string }) => {},
  };
  return { dir, controller, context };
}

test("real pdfme renders a parseable personalised PDF through the provider", async () => {
  const s = await setup();
  try {
    const provider = createPdfmeProvider(options());
    const result = await provider.generate(s.context);
    assert.equal(result.mime_type, "application/pdf");
    assert.equal(result.path, s.context.outputPath);
    const bytes = await readFile(result.path);
    assert.equal(bytes.subarray(0, 5).toString(), "%PDF-");
    assert.equal((await PDFDocument.load(bytes)).getPageCount(), 1);
  } finally { await rm(s.dir, { recursive: true, force: true }); }
});

test("unknown and inherited template references, versions and raw templates are refused", async () => {
  const provider = createPdfmeProvider(options());
  const s = await setup();
  try {
    for (const patch of [{ templateRef: "unknown" }, { templateRef: "__proto__" }, { templateVersion: "999" }, { template: proofTemplate }, { modulePath: "/tmp/untrusted.js" }]) {
      await assert.rejects(provider.generate({ ...s.context, input: { ...s.context.input, ...patch } }));
    }
    await assert.rejects(readFile(s.context.outputPath), { code: "ENOENT" });
  } finally { await rm(s.dir, { recursive: true, force: true }); }
});

test("invalid values and oversized data cannot become render requests", async () => {
  const provider = createPdfmeProvider({ ...options(), maxInputBytes: 512 });
  for (const data of [{ company: 42 }, { company: "x".repeat(1024) }, [], null]) {
    assert.throws(() => provider.validate({ templateRef: "proof", templateVersion: "1", data }));
  }
});

test("an already cancelled job writes no artifact", async () => {
  const s = await setup();
  s.controller.abort(new Error("cancelled"));
  try {
    await assert.rejects(createPdfmeProvider(options()).generate(s.context), /cancelled/);
    await assert.rejects(readFile(s.context.outputPath), { code: "ENOENT" });
  } finally { await rm(s.dir, { recursive: true, force: true }); }
});

test("a cancellation after rendering still cannot accept a late PDF", async () => {
  const s = await setup();
  s.context.reportProgress = async (p) => { if (p.phase === "rendered") s.controller.abort(new Error("cancelled after rendering")); };
  try {
    await assert.rejects(createPdfmeProvider(options()).generate(s.context), /cancelled after rendering/);
    await assert.rejects(readFile(s.context.outputPath), { code: "ENOENT" });
  } finally { await rm(s.dir, { recursive: true, force: true }); }
});

test("generation cannot overwrite a pre-existing artifact", async () => {
  const s = await setup();
  await writeFile(s.context.outputPath, "existing");
  try {
    await assert.rejects(createPdfmeProvider(options()).generate(s.context), { code: "EEXIST" });
    assert.equal(await readFile(s.context.outputPath, "utf8"), "existing");
  } finally { await rm(s.dir, { recursive: true, force: true }); }
});

test("registered template revisions are isolated from later application mutation", async () => {
  const configuration = options();
  const observed: string[] = [];
  configuration.plugins.text = { ...text, pdf: async (props) => {
    if (props.schema.name === "title") observed.push(String(props.schema.content));
    return text.pdf(props);
  } };
  const provider = createPdfmeProvider(configuration);
  configuration.templates.proof["1"].schemas[0][0].content = "changed after registration";
  const s = await setup();
  try {
    await provider.generate(s.context);
    assert.deepEqual(observed, ["Print proof - template version 1"]);
    assert.equal(configuration.templates.proof["2"].schemas[0][0].content, "Print proof - template version 2");
    assert.equal((await PDFDocument.load(await readFile(s.context.outputPath))).getPageCount(), 1);
  } finally { await rm(s.dir, { recursive: true, force: true }); }
});

test("renderer failures propagate and output limits prevent a file from being accepted", async () => {
  const s = await setup();
  try {
    const broken = options();
    broken.plugins.text = { ...text, pdf: async () => { throw new Error("fixture renderer failed"); } };
    await assert.rejects(createPdfmeProvider(broken).generate(s.context), /fixture renderer failed/);
    await assert.rejects(createPdfmeProvider({ ...options(), maxOutputBytes: 1 }).generate(s.context), /byte limit/);
    await assert.rejects(readFile(s.context.outputPath), { code: "ENOENT" });
  } finally { await rm(s.dir, { recursive: true, force: true }); }
});
