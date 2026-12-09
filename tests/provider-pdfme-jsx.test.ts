import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import { text } from "@pdfme/schemas";
import { Document, Page, Text, renderToTemplate } from "@pdfme/jsx";
import { createPdfmeJsxProvider, type PdfmeJsonData } from "../src/providers/pdfme/jsx.js";
const callback = (data: PdfmeJsonData) =>
  renderToTemplate(
    Document({
      children: Page({
        children: Text({ height: 12, children: String(data.title) }),
      }),
    }),
  );
const options = () => ({
  templates: { proof: { "1": callback, "2": callback } },
  plugins: { text },
});
async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "manta-pdfme-jsx-"));
  const controller = new AbortController();
  return {
    dir,
    controller,
    context: {
      input: {
        templateRef: "proof",
        templateVersion: "1",
        data: {
          title: "JSX native proof",
          products: [{ sku: "SKU-1", price: 42 }],
          approved: true,
          note: null,
        },
      },
      outputPath: join(dir, "proof.pdf"),
      signal: controller.signal,
      reportProgress: async (_progress: {
        completed: number;
        total?: number;
        phase?: string;
      }) => {},
    },
  };
}
test("async native JSX callback renders real PDF and receives nested JSON", async () => {
  const s = await setup();
  let received: PdfmeJsonData | undefined;
  const provider = createPdfmeJsxProvider({
    ...options(),
    templates: {
      proof: {
        "1": async (data) => {
          received = data;
          return callback(data);
        },
      },
    },
  });
  try {
    const result = await provider.generate(s.context);
    assert.equal(provider.id, "pdfme-jsx");
    assert.equal(provider.templating.format, "pdfme-jsx");
    assert.equal(result.mime_type, "application/pdf");
    assert.deepEqual(received, s.context.input.data);
    assert.notEqual(received, s.context.input.data);
    const pdf = await PDFDocument.load(await readFile(result.path));
    assert.equal(pdf.getPageCount(), 1);
    assert.equal(Math.round(pdf.getPage(0).getWidth()), 595);
  } finally {
    await rm(s.dir, { recursive: true, force: true });
  }
});
test("only registered refs and revisions select trusted callbacks", () => {
  const provider = createPdfmeJsxProvider(options());
  const valid = { templateRef: "proof", templateVersion: "1", data: {} };
  for (const patch of [
    { templateRef: "unknown" },
    { templateVersion: "999" },
    { templateRef: "__proto__" },
    { templateVersion: "toString" },
    { template: {} },
    { modulePath: "/tmp/code.js" },
    { jsx: "<Text/>" },
    { plugins: {} },
    { templateRef: "" },
  ])
    assert.throws(() => provider.validate({ ...valid, ...patch }));
});
test("validation accepts bounded JSON only and never executes template code", () => {
  let calls = 0;
  const provider = createPdfmeJsxProvider({
    ...options(),
    maxInputBytes: 512,
    templates: {
      proof: {
        "1": (data) => {
          calls++;
          return callback(data);
        },
      },
    },
  });
  provider.validate({
    templateRef: "proof",
    templateVersion: "1",
    data: { products: [{ sku: "A", price: 10 }], note: null },
  });
  const cycle: Record<string, unknown> = {};
  cycle.self = cycle;
  let deep: unknown = {};
  for (let n = 0; n < 34; n++) deep = { deep };
  let getterCalls = 0;
  const getter = Object.defineProperty({}, "danger", {
    enumerable: true,
    get() {
      getterCalls++;
      return "not JSON";
    },
  });
  for (const data of [
    null,
    [],
    { huge: "x".repeat(1024) },
    { date: new Date() },
    { n: NaN },
    { n: Infinity },
    { n: 1n },
    { fn: () => {} },
    { missing: undefined },
    { cycle },
    { deep },
    getter,
    { items: new Array(2) },
    { items: Array(10001).fill(0) },
    { [Symbol("x")]: "x" },
  ])
    assert.throws(() =>
      provider.validate({ templateRef: "proof", templateVersion: "1", data }),
    );
  assert.equal(calls, 0);
  assert.equal(getterCalls, 0);
});
test("registration and nested request data are snapshotted before awaiting callbacks", async () => {
  const s = await setup();
  let seen: PdfmeJsonData | undefined;
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  const configuration = {
    ...options(),
    templates: {
      proof: {
        "1": async (data: PdfmeJsonData) => {
          seen = data;
          await wait;
          return callback(data);
        },
      },
    },
  };
  const provider = createPdfmeJsxProvider(configuration);
  configuration.templates.proof["1"] = async () => {
    throw new Error("registry mutated");
  };
  s.context.reportProgress = async (progress) => {
    if (progress.phase === "rendering")
      s.context.input.data.products[0].sku = "MUTATED";
  };
  try {
    const pending = provider.generate(s.context);
    s.context.input.data.title = "MUTATED TITLE";
    release();
    await pending;
    assert.equal(seen?.title, "JSX native proof");
    assert.deepEqual(seen?.products, [{ sku: "SKU-1", price: 42 }]);
  } finally {
    await rm(s.dir, { recursive: true, force: true });
  }
});
test("cancellation, template failure, output cap and exclusive writing protect artifacts", async () => {
  const s = await setup();
  try {
    const provider = createPdfmeJsxProvider(options());
    s.controller.abort(new Error("cancelled"));
    await assert.rejects(provider.generate(s.context), /cancelled/);
    const signal = new AbortController().signal;
    await assert.rejects(
      createPdfmeJsxProvider({
        ...options(),
        templates: {
          proof: {
            "1": () => {
              throw new Error("template failed");
            },
          },
        },
      }).generate({ ...s.context, signal }),
      /template failed/,
    );
    await assert.rejects(
      createPdfmeJsxProvider({ ...options(), maxOutputBytes: 1 }).generate({
        ...s.context,
        signal,
      }),
      /byte limit/,
    );
    await assert.rejects(readFile(s.context.outputPath), { code: "ENOENT" });
    await writeFile(s.context.outputPath, "existing");
    await assert.rejects(provider.generate({ ...s.context, signal }), {
      code: "EEXIST",
    });
    assert.equal(await readFile(s.context.outputPath, "utf8"), "existing");
  } finally {
    await rm(s.dir, { recursive: true, force: true });
  }
});
test("cancellation while awaiting a template cannot write a late artifact", async () => {
  const s = await setup();
  const provider = createPdfmeJsxProvider({
    ...options(),
    templates: {
      proof: {
        "1": async (data) => {
          const rendered = await callback(data);
          s.controller.abort(new Error("late cancellation"));
          return rendered;
        },
      },
    },
  });
  try {
    await assert.rejects(provider.generate(s.context), /late cancellation/);
    await assert.rejects(readFile(s.context.outputPath), { code: "ENOENT" });
  } finally {
    await rm(s.dir, { recursive: true, force: true });
  }
});
test("invalid provider limits and callback registries fail during registration", () => {
  for (const patch of [
    { id: "bad id" },
    { maxInputBytes: 0 },
    { maxOutputBytes: Infinity },
    { maxInputBytes: 1.5 },
  ])
    assert.throws(() => createPdfmeJsxProvider({ ...options(), ...patch }));
  assert.throws(() =>
    createPdfmeJsxProvider({
      templates: { proof: { "1": "not code" as never } },
    }),
  );
});

test("byte limits include UTF-8, escaped text, keys and envelope punctuation", () => {
  const input = {
    templateRef: "proof",
    templateVersion: "1",
    data: { title: 'é"\n', items: [null, true, 12.5] },
  };
  const length = Buffer.byteLength(JSON.stringify(input), "utf8");
  createPdfmeJsxProvider({ ...options(), maxInputBytes: length }).validate(
    input,
  );
  assert.throws(
    () =>
      createPdfmeJsxProvider({
        ...options(),
        maxInputBytes: length - 1,
      }).validate(input),
    /byte limit/,
  );
});

test("a callback cannot access later changes to configuration plugin registration", async () => {
  const s = await setup();
  const configuration = options();
  const provider = createPdfmeJsxProvider(configuration);
  configuration.plugins.text = {
    ...text,
    pdf: async () => {
      throw new Error("mutated plugin registration");
    },
  };
  try {
    await provider.generate(s.context);
  } finally {
    await rm(s.dir, { recursive: true, force: true });
  }
});

test("each registered version selects its own server callback", async () => {
  const s = await setup();
  const selected: string[] = [];
  const provider = createPdfmeJsxProvider({
    ...options(),
    templates: {
      proof: {
        "1": (data) => {
          selected.push("1");
          return callback(data);
        },
        "2": (data) => {
          selected.push("2");
          return callback(data);
        },
      },
    },
  });
  try {
    await provider.generate(s.context);
    await provider.generate({
      ...s.context,
      input: { ...s.context.input, templateVersion: "2" },
      outputPath: join(s.dir, "revision-2.pdf"),
    });
    assert.deepEqual(selected, ["1", "2"]);
  } finally {
    await rm(s.dir, { recursive: true, force: true });
  }
});
