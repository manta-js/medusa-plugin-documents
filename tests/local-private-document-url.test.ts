import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { mkdtemp, mkdir, readFile, rm, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { PassThrough } from "node:stream";
import { once } from "node:events";
import express from "express";
import { LocalFileService } from "@medusajs/medusa/file-local";
import { MedusaError } from "@medusajs/framework/utils";
import { documentUrl, download } from "../src/lib/admin";
import { nativeFileUrlExpiry } from "../src/lib/file-url";

/** Real Medusa local storage, with only the public directory mounted over HTTP.
 * The File module port delegates verbatim to its native LocalFileService, just
 * like Medusa 2.23.1 FileModuleService; file keys are never parsed or rewritten. */
async function fixture(t: TestContext, visibility: "private" | "public" = "private") {
  const directory = await mkdtemp(join(tmpdir(), "documents-local-link-"));
  const publicRoot = join(directory, "public");
  const privateRoot = join(directory, "private");
  await Promise.all([mkdir(publicRoot), mkdir(privateRoot)]);
  const app = express();
  app.use("/static", express.static(publicRoot));
  const server = createServer(app);
  t.after(async () => {
    server.closeAllConnections();
    if (server.listening) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await rm(directory, { recursive: true, force: true });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const local = new LocalFileService({}, {
    upload_dir: publicRoot, private_upload_dir: privateRoot,
    backend_url: `http://127.0.0.1:${address.port}/static`,
  });
  const content = Buffer.from("%PDF-1.4\nNative LocalFileService private document fixture\n%%EOF\n");
  const uploaded = await local.upload({ filename: "report.pdf", mimeType: "application/pdf", content: content.toString("base64"), access: visibility });
  let urlReads = 0;
  const files = {
    retrieveFile: async (id: string) => {
      urlReads++;
      return { id, url: await local.getPresignedDownloadUrl({ fileKey: id }) };
    },
    getDownloadStream: (id: string) => local.getDownloadStream({ fileKey: id }),
  };
  const documents = {
    // Proposed generic operator capability, intentionally ignored by baseline.
    privateDownloadLinksEnabled: false,
    retrieveDocumentJob: async () => ({
      id: "local-document", owner_scope: "merchant:merchant_test", status: "ready", file_id: uploaded.key, access: visibility,
      public_url: visibility === "public" ? uploaded.url : null,
      filename: "report.pdf", mime_type: "application/pdf",
    }),
  };
  const req = {
    params: { id: "local-document" },
    auth_context: { actor_type: "user", actor_id: "merchant_test" },
    scope: { resolve: (key: string) => {
      if (key === "file") return files;
      if (key === "manta_documents") return documents;
      throw new Error(`Unexpected dependency ${key}`);
    } },
  };
  return { req, local, uploaded, publicRoot, privateRoot, content, urlReads: () => urlReads };
}

test("disabled private links refuse the native Local URL that is non-expiring and HTTP-inaccessible", async t => {
  const f = await fixture(t);
  assert.deepEqual(await readFile(join(f.privateRoot, f.uploaded.key)), f.content);
  await assert.rejects(access(join(f.publicRoot, f.uploaded.key)), { code: "ENOENT" });
  const providerUrl = await f.local.getPresignedDownloadUrl({ fileKey: f.uploaded.key });
  assert.equal(nativeFileUrlExpiry(providerUrl), null);
  const nativeResponse = await fetch(providerUrl);
  assert.equal(nativeResponse.status, 404);
  await nativeResponse.arrayBuffer();
  let payload: unknown;
  await assert.rejects(async () => {
    await documentUrl(f.req as never, { setHeader() {}, json(value: unknown) { payload = value; } } as never);
    // Baseline characterization: the actual Documents route returns this broken
    // URL as a private link. After the fix it must reject before resolving File.
    assert.ok(payload && typeof payload === "object" && "url" in payload && typeof payload.url === "string" && "expires_at" in payload);
    assert.equal(payload.url, providerUrl);
    assert.equal(payload.expires_at, null);
    const response = await fetch(payload.url);
    assert.equal(response.status, 404);
    await response.arrayBuffer();
    t.diagnostic("Actual documentUrl returned a private URL with expires_at:null and HTTP404 despite private links being disabled.");
  }, error => error instanceof MedusaError && error.type === MedusaError.Types.CONFLICT);
  assert.equal(f.urlReads(), 0, "disabled private links must not invoke native URL retrieval");
});

test("disabling private links preserves actual authenticated Download bytes", async t => {
  const f = await fixture(t);
  const response = Object.assign(new PassThrough(), { setHeader() {} });
  const chunks: Buffer[] = [];
  response.on("data", chunk => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
  const ended = once(response, "end");
  await download(f.req as never, response as never);
  await ended;
  assert.deepEqual(Buffer.concat(chunks), f.content);
  assert.equal(f.urlReads(), 0);
});

test("disabling private links preserves native permanent public URLs and HTTP access", async t => {
  const f = await fixture(t, "public");
  let payload: unknown;
  await documentUrl(f.req as never, { setHeader() {}, json(value: unknown) { payload = value; } } as never);
  assert.ok(payload && typeof payload === "object" && "url" in payload && typeof payload.url === "string");
  assert.equal(payload.url, f.uploaded.url);
  const response = await fetch(payload.url);
  assert.equal(response.status, 200);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), f.content);
  assert.equal(f.urlReads(), 0);
});
