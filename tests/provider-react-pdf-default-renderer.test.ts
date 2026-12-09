import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { PDFDocument } from "pdf-lib";
import { createReactPdfProvider } from "../src/providers/react-pdf";

const resolve = createRequire(__filename).resolve;
test("React PDF accepts a trusted template without a redundant renderer path", () => {
  const provider = createReactPdfProvider({ templates: { summary: { modulePath: "/trusted/summary.mjs" } } });
  assert.doesNotThrow(() => provider.validate!({ templateRef: "summary", data: {} }));
});
test("React PDF lazily resolves the packaged renderer and produces a real PDF", async () => {
  const dir = await mkdtemp(join(tmpdir(), "documents-react-default-"));
  try {
    const rendererPath = resolve("@react-pdf/renderer");
    const reactPath = createRequire(rendererPath).resolve("react");
    const templatePath = join(dir, "summary.mjs");
    await writeFile(templatePath, `import React from ${JSON.stringify(pathToFileURL(reactPath).href)};
import {Document,Page,Text} from ${JSON.stringify(pathToFileURL(rendererPath).href)};
export default data => React.createElement(Document,null,React.createElement(Page,null,React.createElement(Text,null,data.title)));
`);
    const provider = createReactPdfProvider({ templates: { summary: { modulePath: templatePath } } });
    const artifact = await provider.generate({ input: { templateRef: "summary", data: { title: "Account summary" } }, format: "pdf", outputPath: join(dir, "summary.pdf"), workspacePath: dir, signal: new AbortController().signal, job_id: "default-renderer", attempt_id: "first", container: {} as never, checkpoint: null, reportProgress: async () => {}, saveCheckpoint: async () => {} });
    assert.ok(artifact.path);
    assert.equal((await PDFDocument.load(await readFile(artifact.path))).getPageCount(), 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
