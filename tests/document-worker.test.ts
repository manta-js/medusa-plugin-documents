import { test } from "node:test";
import assert from "node:assert/strict";
import { prepareDocumentWorkerShutdown, runDocumentWorker } from "../src/lib/document-worker";
function pendingClaim() {
  let release!: (value: null) => void;
  const promise = new Promise<null>(resolve => { release = resolve; });
  let claims = 0;
  const service = { claimDocumentJob: () => { claims++; return promise; } };
  const container: any = { resolve: (key: string) => key === "manta_documents" ? service : { error() {}, warn() {} } };
  return { container, service, release, claims: () => claims };
}
test("overlapping native callbacks in one worker track only one render per cycle", async () => {
  const f = pendingClaim();
  const identity = { workflow_transaction_id: "tx" };
  const first = runDocumentWorker(f.container, "job", identity);
  assert.equal(await runDocumentWorker(f.container, "job", identity), null);
  assert.equal(f.claims(), 1);
  f.release(null); await first;
});
test("a pending old cycle does not block the new native retry cycle", async () => {
  const f = pendingClaim();
  const first = runDocumentWorker(f.container, "job", { workflow_transaction_id: "old" });
  const second = runDocumentWorker(f.container, "job", { workflow_transaction_id: "new" });
  assert.equal(f.claims(), 2);
  f.release(null); await Promise.all([first, second]);
});
test("shutdown is bounded and leaves later work for durable native recovery", async () => {
  const f = pendingClaim();
  const pending = runDocumentWorker(f.container, "job", { workflow_transaction_id: "tx" });
  const start = Date.now();
  await prepareDocumentWorkerShutdown(f.service, 10);
  assert(Date.now() - start < 500);
  assert.equal(await runDocumentWorker(f.container, "later", { workflow_transaction_id: "later" }), null);
  f.release(null); await pending;
  assert.equal(f.claims(), 1);
});
