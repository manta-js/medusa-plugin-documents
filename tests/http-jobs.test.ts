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
