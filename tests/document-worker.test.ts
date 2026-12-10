import { test } from "node:test";
import assert from "node:assert/strict";
import documentJobSubscriber from "../src/subscribers/document-job";
import { prepareDocumentWorkerShutdown, requestDocumentWorkerWakeup } from "../src/lib/document-worker";
function pendingClaim() {
  let release!: (value: null) => void;
  const promise = new Promise<null>(resolve => { release = resolve; });
  let claims = 0;
  const claim = () => { claims++; return promise; };
  const service = { claimDocumentJob: claim, claimDocumentJobForExecution: claim };
  const container: any = { resolve: (key: string) => key === "manta_documents" ? service : { error() {}, warn() {} } };
  return { container, service, release, claims: () => claims };
}
test("document event is acknowledged while rendering is still pending", async () => {
  const fixture = pendingClaim();
  const returned = documentJobSubscriber({ container: fixture.container, event: { data: { job_id: "djob_background" } } } as any);
  const quick = await Promise.race([Promise.resolve(returned).then(() => true), new Promise<boolean>(resolve => setTimeout(() => resolve(false), 40))]);
  fixture.release(null);
  await returned;
  assert.equal(quick, true, "a document must not occupy the global event-bus worker for its full generation");
});
test("duplicate wakeups while a claim is pending start only one tracked task", async () => {
  const fixture = pendingClaim();
  const data: any = { container: fixture.container, event: { data: { job_id: "djob_duplicate" } } };
  const a = documentJobSubscriber(data); const b = documentJobSubscriber(data);
  fixture.release(null); await Promise.all([a, b]);
  assert.equal(fixture.claims(), 1);
});

test("shutdown is bounded and leaves later wakeups for durable recovery", async () => {
  const fixture = pendingClaim();
  const data: any = { container: fixture.container, event: { data: { job_id: "djob_shutdown" } } };
  await documentJobSubscriber(data);
  const start = Date.now();
  await prepareDocumentWorkerShutdown(fixture.service, 10);
  assert(Date.now() - start < 500);
  await documentJobSubscriber({ ...data, event: { data: { job_id: "djob_later" } } });
  fixture.release(null);
  assert.equal(fixture.claims(), 1);
});

test("a broker wakeup failure leaves the internal async workflow waiting for durable reconciliation", async () => {
  const warnings: string[] = [];
  const container: any = { resolve: (key: string) => key === "event_bus" ? { emit: async () => { throw new Error("broker unavailable"); } } : { warn: (message: string) => warnings.push(message) } };
  assert.equal(await requestDocumentWorkerWakeup(container, "djob_broker"), undefined);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0]!, /djob_broker/);
});

test("an offline broker cannot hold the internal invoke open indefinitely", async () => {
  const warnings: string[] = [];
  const container: any = { resolve: (key: string) => key === "event_bus" ? { emit: () => new Promise(() => {}) } : key === "manta_documents" ? { dispatchTimeoutMs: 10 } : { warn: (message: string) => warnings.push(message) } };
  const outcome = await Promise.race([requestDocumentWorkerWakeup(container, "djob_offline").then(() => "returned"), new Promise<string>(resolve => setTimeout(() => resolve("blocked"), 100))]);
  assert.equal(outcome, "returned");
  assert.equal(warnings.length, 1);
});
