import assert from "node:assert/strict";
import test from "node:test";
import { documents } from "../src/lib/admin";

test("a generic provider request is admitted as202 without a built-in template", async () => {
  let status = 200;
  let response: unknown;
  const req = {
    method: "POST",
    auth_context: { actor_type: "user", actor_id: "merchant_test" },
    body: {
      provider_id: "application-pdf",
      format: "pdf",
      filename: "catalog.pdf",
      input: { data_ref: "catalog-snapshot-1" },
      idempotency_key: "catalog-request-1",
    },
    scope: {
      resolve: () => ({
        jobProviders: new Map([["application-pdf", { formats: ["pdf"] }]]),
        privateStorageVerified: true,
        admitDocumentJob: async (request: unknown) => ({
          ...(request as object),
          id: "docjob_test",
          status: "queued",
        }),
        prepareDocumentJobDispatch: async () => null,
      }),
    },
  };
  const res = {
    status(code: number) {
      status = code;
      return this;
    },
    json(value: unknown) {
      response = value;
    },
  };
  await documents(req as never, res as never);
  assert.equal(status, 202);
  assert.ok(response);
});

test("HTTP does not accept a client-controlled owner scope", async () => {
  await assert.rejects(
    documents(
      {
        method: "POST",
        auth_context: { actor_type: "user", actor_id: "merchant_test" },
        body: { owner_scope: "merchant:other" },
      } as never,
      {} as never,
    ),
    /assigned by the server/,
  );
});

test("job metadata excludes provider data, checkpoints and internal paths", async () => {
  const { documentMetadata } = await import("../src/lib/admin");
  const metadata = documentMetadata({
    id: "job",
    status: "running",
    input: { secret: "hidden" },
    checkpoint: { path: "/private" },
    file_id: "unpublished",
  } as never);
  assert.equal("input" in metadata, false);
  assert.equal("checkpoint" in metadata, false);
  assert.equal("file_id" in metadata, false);
});

test("disconnecting a download closes the File source", async () => {
  const { download } = await import("../src/lib/admin");
  const { PassThrough } = await import("node:stream");
  const { once } = await import("node:events");
  const source = new PassThrough();
  const response = Object.assign(new PassThrough(), { setHeader: () => {} });
  const req = {
    params: { id: "job" },
    auth_context: { actor_type: "user", actor_id: "merchant_test" },
    scope: {
      resolve: (key: string) =>
        key === "file"
          ? { getDownloadStream: async () => source }
          : {
              retrieveDocumentJob: async () => ({
                id: "job",
                status: "ready",
                file_id: "key",
                filename: "report.pdf",
                mime_type: "application/pdf",
              }),
            },
    },
  };
  await download(req as never, response as never);
  const closed = once(source, "close");
  response.destroy();
  await closed;
  assert.equal(source.destroyed, true);
});

test("document search and filters apply before pagination and preserve the matching count", async () => {
  let received: any;
  let payload: any;
  await documents({
    method: "GET",
    auth_context: { actor_type: "user", actor_id: "merchant_test" },
    query: { q: "  Catalog_50%  ", status: "failed", format: "pdf", access: "private", limit: "10", offset: "20" },
    scope: { resolve: () => ({
      listAndCountDocumentJobs: async (filter: any, config: any) => {
        received = { filter, config };
        return [[{ id: "job-match", status: "failed", error_code: "GENERATION_FAILED" }], 21];
      },
    }) },
  } as never, { json: (body: any) => { payload = body; } } as never);
  assert.equal(received.filter.status, "failed");
  assert.equal(received.filter.format, "pdf");
  assert.equal(received.filter.access, "private");
  assert.deepEqual(received.filter.$or, ["filename", "source_ref", "id", "provider_id"].map((field) => ({
    [field]: { $ilike: "%Catalog\\_50\\%%" },
  })));
  assert.equal(received.config.take, 10);
  assert.equal(received.config.skip, 20);
  assert.equal(payload.count, 21);
  assert.equal(payload.documents[0].id, "job-match");
});

test("document query rejects invalid filters and oversized searches before accessing storage", async () => {
  for (const query of [{ legacy: "true", access: "private" }, { access: "invented" }, { status: "invented" }, { format: "../pdf" }, { q: "x".repeat(201) }, { limit: "0" }]) {
    await assert.rejects(documents({
      method: "GET", query,
      auth_context: { actor_type: "user", actor_id: "merchant_test" },
      scope: { resolve: () => { throw new Error("must not access storage"); } },
    } as never, {} as never), /Invalid document/);
  }
});

test("failure metadata provides actionable safe diagnostics and attempt state without renderer internals", async () => {
  const { documentMetadata } = await import("../src/lib/admin");
  const metadata = documentMetadata({ id: "job", status: "failed", error_code: "GENERATION_TIMEOUT", attempt_count: 2, cancel_requested: false });
  assert.match(metadata.error_message ?? "", /time limit/i);
  assert.equal(metadata.attempt_count, 2);
  assert.equal(metadata.cancel_requested, false);
  assert.equal(documentMetadata({ status: "ready", error_code: null }).error_message, null);
  assert.match(documentMetadata({ status: "failed", error_code: "/private/renderer-secret" }).error_message ?? "", /failed/i);
  assert.equal(documentMetadata({ status: "failed", error_code: "/private/renderer-secret" }).error_code, "UNKNOWN_ERROR");
});


test("metadata reads project only persisted public fields for jobs and legacy rows", async () => {
  const { document, download } = await import("../src/lib/admin");
  const { MedusaError } = await import("@medusajs/framework/utils");
  for (const legacy of [false, true]) {
    const calls: any[] = [];
    const check = (config: any) => {
      assert.ok(Array.isArray(config?.select), "storage must receive a strict select");
      for (const field of ["input", "checkpoint", "owner_scope", "template_snapshot", "attempt_id", "fingerprint", "idempotency_key"])
        assert.equal(config.select.includes(field), false, field);
      assert.equal(config.select.includes("provider_id"), !legacy);
      assert.ok(config.select.includes("file_id"));
    };
    const svc = {
      listAndCountDocumentJobs: async (_: any, config: any) => { check(config); return [[], 0]; },
      listAndCountGeneratedDocuments: async (_: any, config: any) => { check(config); return [[], 0]; },
      retrieveDocumentJob: async (_: string, config: any) => {
        if (legacy) throw new MedusaError(MedusaError.Types.NOT_FOUND, "missing");
        check(config); calls.push("job"); return { status: "queued" };
      },
      retrieveGeneratedDocument: async (_: string, config: any) => { check(config); calls.push("legacy"); return { status: "generating" }; },
    };
    const req = { method: "GET", query: { legacy: String(legacy) }, params: { id: "doc" }, auth_context: { actor_type: "user", actor_id: "merchant_test" }, scope: { resolve: () => svc } };
    await documents(req as never, { json() {} } as never);
    await document(req as never, { json() {} } as never);
    await assert.rejects(download(req as never, {} as never), /not ready/);
    assert.deepEqual(calls, legacy ? ["legacy", "legacy"] : ["job", "job"]);
  }
});

test("repeated worker interruption exposes a safe actionable retry diagnostic", async () => {
  const { documentMetadata } = await import("../src/lib/admin");
  const metadata = documentMetadata({ status: "failed", error_code: "WORKER_LOST" });
  assert.equal(metadata.error_code, "WORKER_LOST");
  assert.match(metadata.error_message ?? "", /repeatedly|repeated/i);
  assert.match(metadata.error_message ?? "", /fix|correct|resolve/i);
  assert.match(metadata.error_message ?? "", /retry/i);
});
