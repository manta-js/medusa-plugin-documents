import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { PassThrough } from "node:stream";
import ExcelJS from "exceljs";
import { createPdfKitProvider } from "../src/providers/pdfkit";
import { createReactPdfProvider } from "../src/providers/react-pdf";
import { createXlsxProvider } from "../src/providers/async-xlsx";
function context(dir: string, signal = new AbortController().signal) {
  return {
    input: {},
    format: "pdf",
    outputPath: join(dir, "result"),
    workspacePath: dir,
    signal,
    container: {} as any,
    job_id: "j",
    attempt_id: "a",
    checkpoint: null,
    reportProgress: async () => {},
    saveCheckpoint: async () => {},
  };
}
test("PDF template selection only uses own registered entries", async () => {
  const provider = createPdfKitProvider({
    createDocument: () => new PassThrough(),
    templates: {},
  });
  assert.throws(
    () => provider.validate!({ templateRef: "toString" }),
    /Unknown/,
  );
  assert.throws(
    () => provider.validate!({ templateRef: "/tmp/evil.js" }),
    /Unknown/,
  );
});
test("PDF adapter writes application template stream without a global Buffer", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pdf-adapter-"));
  try {
    const provider = createPdfKitProvider({
      createDocument: () => new PassThrough(),
      templates: {
        fixture: async (doc) => {
          doc.write("%PDF-fixture");
        },
      },
    });
    await provider.generate({
      ...context(dir),
      input: { templateRef: "fixture", data: {} },
    });
    assert.equal(await readFile(join(dir, "result"), "utf8"), "%PDF-fixture");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test("XLSX native workbook preserves data and embeds file images", async () => {
  const dir = await mkdtemp(join(tmpdir(), "xlsx-adapter-"));
  try {
    const image = join(dir, "pixel.png");
    await writeFile(
      image,
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==",
        "base64",
      ),
    );
    const provider = createXlsxProvider({
      createWorkbook: () => new ExcelJS.Workbook(),
      source: async () => ({
        columns: ["Id", "Name"],
        rows: (async function* () {
          yield {
            values: [1, "app data"],
            images: [{ path: image, extension: "png" as const, column: 2 }],
          };
        })(),
      }),
    });
    await provider.generate({ ...context(dir), format: "xlsx" });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(join(dir, "result"));
    assert.equal(workbook.worksheets[0].getCell("B2").value, "app data");
    assert.equal(workbook.worksheets[0].getImages().length, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test("React renderer process cancellation remains responsive during synchronous template work", async () => {
  const dir = await mkdtemp(join(tmpdir(), "react-adapter-"));
  try {
    const modulePath = join(dir, "template.mjs"),
      rendererModulePath = join(dir, "renderer.mjs");
    await writeFile(modulePath, "export default ()=>{while(true){} }");
    await writeFile(rendererModulePath, "export const renderToStream=()=>{};");
    const provider = createReactPdfProvider({
      templates: { app: { modulePath, rendererModulePath } },
    });
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(new Error("user cancelled")),
      100,
    );
    const started = Date.now();
    await assert.rejects(
      provider.generate({
        ...context(dir, controller.signal),
        input: { templateRef: "app" },
      }),
      /user cancelled/,
    );
    clearTimeout(timer);
    assert.ok(Date.now() - started < 3000);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test("React subprocess renders a registered application module into an artifact", async () => {
  const dir = await mkdtemp(join(tmpdir(), "react-module-"));
  try {
    const modulePath = join(dir, "template.mjs"),
      rendererModulePath = join(dir, "renderer.mjs");
    await writeFile(modulePath, "export default data=>'app '+data.name;");
    await writeFile(
      rendererModulePath,
      "import {Readable} from 'node:stream';export const renderToStream=value=>Readable.from([value]);",
    );
    const provider = createReactPdfProvider({
      templates: { app: { modulePath, rendererModulePath } },
    });
    await provider.generate({
      ...context(dir),
      input: { templateRef: "app", data: { name: "document" } },
    });
    assert.equal(await readFile(join(dir, "result"), "utf8"), "app document");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test(
  "XLSX cancellation interrupts archive output",
  { timeout: 5000 },
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "xlsx-cancel-"));
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const provider = createXlsxProvider({
        createWorkbook: () => new ExcelJS.Workbook(),
        source: async () => ({
          columns: ["Id", "Data"],
          rows: (async function* () {
            for (let i = 0; i < 10000; i++)
              yield { values: [i, "text ".repeat(50)] };
            timer = setTimeout(
              () => controller.abort(new Error("cancel archive")),
              20,
            );
          })(),
        }),
      });
      await assert.rejects(
        provider.generate({
          ...context(dir, controller.signal),
          format: "xlsx",
        }),
        /cancel/i,
      );
    } finally {
      if (timer) clearTimeout(timer);
      await rm(dir, { recursive: true, force: true });
    }
  },
);
test("isolated XLSX renderer preserves workbook data and dates", async () => {
  const dir = await mkdtemp(join(tmpdir(), "xlsx-isolated-"));
  try {
    const provider = createXlsxProvider({
      workbookModulePath: require.resolve("exceljs"),
      source: async () => ({
        columns: ["Id", "Date"],
        rows: [{ values: [7, new Date("2026-01-01T00:00:00.000Z")] }],
      }),
    });
    await provider.generate({ ...context(dir), format: "xlsx" });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(join(dir, "result"));
    assert.equal(workbook.worksheets[0].getCell("A2").value, 7);
    assert.equal(
      (workbook.worksheets[0].getCell("B2").value as Date).toISOString(),
      "2026-01-01T00:00:00.000Z",
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test(
  "isolated XLSX cancellation kills synchronous renderer work",
  { timeout: 5000 },
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "xlsx-isolated-cancel-"));
    const controller = new AbortController();
    try {
      const modulePath = join(dir, "workbook.mjs");
      await writeFile(
        modulePath,
        "export class Workbook{addWorksheet(){return {addRow:()=>({})}};xlsx={write(){while(true){}}}}",
      );
      const provider = createXlsxProvider({
        workbookModulePath: modulePath,
        source: async () => ({ columns: ["Id"], rows: [{ values: [1] }] }),
      });
      const timer = setTimeout(
        () => controller.abort(new Error("cancel isolated archive")),
        100,
      );
      const started = Date.now();
      await assert.rejects(
        provider.generate({
          ...context(dir, controller.signal),
          format: "xlsx",
        }),
        /cancel/,
      );
      clearTimeout(timer);
      assert.ok(Date.now() - started < 3000);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
);

test("React PDF invalid template exports retain a useful application diagnostic", async () => {
  const dir = await mkdtemp(join(tmpdir(), "react-invalid-template-"));
  try {
    const modulePath = join(dir, "template.mjs"),
      rendererModulePath = join(dir, "renderer.mjs");
    await writeFile(modulePath, "export default {};");
    await writeFile(rendererModulePath, "export const renderToStream=()=>{};");
    const provider = createReactPdfProvider({
      templates: { app: { modulePath, rendererModulePath } },
    });
    await assert.rejects(
      provider.generate({ ...context(dir), input: { templateRef: "app" } }),
      (error) => {
        assert.match(
          (error as Error).message,
          /Error: Template export must be a function/,
        );
        assert.doesNotMatch((error as Error).message, /ReferenceError/);
        return true;
      },
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
function progressGate() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}
async function progressFixture(dir: string, body: string) {
  const modulePath = join(dir, "template.mjs");
  const rendererModulePath = join(dir, "renderer.mjs");
  await writeFile(
    modulePath,
    `import {writeFileSync} from 'node:fs';\n${body}`,
  );
  await writeFile(
    rendererModulePath,
    "import {Readable} from 'node:stream';export const renderToStream=()=>Readable.from(['rendered']);",
  );
  return createReactPdfProvider({
    templates: { app: { modulePath, rendererModulePath } },
  });
}
async function waitForProgressFixture(path: string) {
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    if (
      await readFile(path).then(
        () => true,
        () => false,
      )
    )
      return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("Application fixture did not finish producing progress");
}
test(
  "React progress coalesces 10000 unawaited updates while durable progress is blocked",
  { timeout: 5000 },
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "react-progress-bounded-"));
    const gate = progressGate();
    const entered = progressGate();
    const controller = new AbortController();
    let task: Promise<unknown> | undefined;
    const completed: number[] = [];
    try {
      const provider = await progressFixture(
        dir,
        "export default (_data,{reportProgress})=>{for(let i=1;i<=10000;i++)void reportProgress({completed:i,total:10000});writeFileSync(new URL('./produced',import.meta.url),'yes');return 'element';};",
      );
      task = provider.generate({
        ...context(dir, controller.signal),
        input: { templateRef: "app" },
        reportProgress: async (progress) => {
          completed.push(progress.completed);
          if (completed.length > 2)
            throw new Error("Unbounded durable progress writes");
          if (completed.length === 1) {
            entered.release();
            await gate.promise;
          }
        },
      });
      void task.catch(() => {});
      await waitForProgressFixture(join(dir, "produced"));
      await entered.promise;
      assert.equal(completed.length, 1);
      gate.release();
      await task;
      assert.ok(completed.length <= 2);
      assert.equal(completed.at(-1), 10000);
    } finally {
      gate.release();
      controller.abort();
      await task?.catch(() => {});
      await rm(dir, { recursive: true, force: true });
    }
  },
);
test(
  "React progress await waits for the durable callback acknowledgement",
  { timeout: 5000 },
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "react-progress-ack-"));
    const gate = progressGate();
    const entered = progressGate();
    const controller = new AbortController();
    let task: Promise<unknown> | undefined;
    try {
      const provider = await progressFixture(
        dir,
        "export default async (_data,{reportProgress})=>{await reportProgress({completed:1});writeFileSync(new URL('./after-ack',import.meta.url),'yes');return 'element';};",
      );
      task = provider.generate({
        ...context(dir, controller.signal),
        input: { templateRef: "app" },
        reportProgress: async () => {
          entered.release();
          await gate.promise;
        },
      });
      void task.catch(() => {});
      await entered.promise;
      await new Promise((resolve) => setTimeout(resolve, 30));
      await assert.rejects(readFile(join(dir, "after-ack")), {
        code: "ENOENT",
      });
      gate.release();
      await task;
      assert.equal(await readFile(join(dir, "after-ack"), "utf8"), "yes");
    } finally {
      gate.release();
      controller.abort();
      await task?.catch(() => {});
      await rm(dir, { recursive: true, force: true });
    }
  },
);
test(
  "React cancellation stops queued progress after a blocked durable callback",
  { timeout: 5000 },
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "react-progress-cancel-"));
    const gate = progressGate();
    const entered = progressGate();
    const controller = new AbortController();
    const completed: number[] = [];
    let task: Promise<unknown> | undefined;
    try {
      const provider = await progressFixture(
        dir,
        "export default async (_data,{reportProgress})=>{await reportProgress({completed:1});await reportProgress({completed:2});await reportProgress({completed:3});return 'element';};",
      );
      task = provider.generate({
        ...context(dir, controller.signal),
        input: { templateRef: "app" },
        reportProgress: async (progress) => {
          completed.push(progress.completed);
          entered.release();
          await gate.promise;
        },
      });
      void task.catch(() => {});
      await entered.promise;
      await new Promise((resolve) => setTimeout(resolve, 30));
      controller.abort(new Error("cancel progress"));
      let deadline: ReturnType<typeof setTimeout> | undefined;
      try {
        await assert.rejects(
          Promise.race([
            task,
            new Promise<void>((_resolve, reject) => {
              deadline = setTimeout(
                () => reject(new Error("progress did not settle on abort")),
                500,
              );
            }),
          ]),
          /cancel progress/,
        );
      } finally {
        if (deadline) clearTimeout(deadline);
      }
      gate.release();
      await new Promise((resolve) => setTimeout(resolve, 30));
      assert.deepEqual(completed, [1]);
    } finally {
      gate.release();
      controller.abort();
      await task?.catch(() => {});
      await rm(dir, { recursive: true, force: true });
    }
  },
);
for (const fixture of [
  {
    name: "compiled CommonJS default",
    extension: "cjs",
    source: "exports.default=async()=> 'compiled default';",
    expected: "compiled default",
  },
  {
    name: "CommonJS named object export",
    extension: "cjs",
    source: "module.exports={report:async()=> 'named commonjs'};",
    exportName: "report",
    expected: "named commonjs",
  },
  {
    name: "CommonJS module.exports function",
    extension: "cjs",
    source: "module.exports=async()=> 'module function';",
    expected: "module function",
  },
  {
    name: "ESM named export",
    extension: "mjs",
    source: "export async function report(){return 'named esm';}",
    exportName: "report",
    expected: "named esm",
  },
]) {
  test(`React PDF loads ${fixture.name}`, async () => {
    const dir = await mkdtemp(join(tmpdir(), "react-module-interop-"));
    try {
      const modulePath = join(dir, `template.${fixture.extension}`);
      const rendererModulePath = join(dir, "renderer.mjs");
      await writeFile(modulePath, fixture.source);
      await writeFile(
        rendererModulePath,
        "import {Readable} from 'node:stream';export const renderToStream=value=>Readable.from([value]);",
      );
      const provider = createReactPdfProvider({
        templates: {
          app: {
            modulePath,
            rendererModulePath,
            ...(fixture.exportName ? { exportName: fixture.exportName } : {}),
          },
        },
      });
      await provider.generate({
        ...context(dir),
        input: { templateRef: "app" },
      });
      assert.equal(
        await readFile(join(dir, "result"), "utf8"),
        fixture.expected,
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
}
test("React PDF rejects inherited CommonJS properties as template exports", async () => {
  const dir = await mkdtemp(join(tmpdir(), "react-inherited-export-"));
  try {
    const modulePath = join(dir, "template.cjs"),
      rendererModulePath = join(dir, "renderer.mjs");
    await writeFile(modulePath, "module.exports={};");
    await writeFile(rendererModulePath, "export const renderToStream=()=>{};");
    const provider = createReactPdfProvider({
      templates: {
        app: { modulePath, rendererModulePath, exportName: "toString" },
      },
    });
    await assert.rejects(
      provider.generate({ ...context(dir), input: { templateRef: "app" } }),
      /Template export must be a function/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
