import assert from "node:assert/strict";
import test from "node:test";
import { executeNativeDocumentStep, finalizeNativeDocumentStep } from "../src/lib/native-execution";
import { submitDocumentJob, reconcileDocumentJobs } from "../src/async";
import { guardDocumentWorkflowMutation } from "../src/lib/workflow-http";
import { DatabaseSync } from "node:sqlite";
import DocumentsModuleService from "../src/modules/documents/service";

function fixture(status = "queued", mode = "worker") {
  const row: any = { id: "job", workflow_transaction_id: "tx", status, file_id: null };
  let claims = 0, acknowledgements = 0;
  const service: any = {
    retrieveDocumentJob: async () => ({ ...row }),
    claimDocumentJob: async () => { claims++; return null; },
    acknowledgeDocumentJob: async (id: string, tx: string) => { if (id === row.id && tx === row.workflow_transaction_id) acknowledgements++; },
  };
  const container: any = { resolve: (key: string) => key === "manta_documents" ? service : key === "configModule" ? { projectConfig: { workerMode: mode } } : { warn() {}, error() {} } };
  return { row, service, container, claims: () => claims, acknowledgements: () => acknowledgements };
}

test("server-only admission defers rendering to a native worker retry", async () => {
  const f = fixture("queued", "server");
  assert.equal(await executeNativeDocumentStep(f.container, { job_id: "job", execution_id: "tx" }), undefined);
  assert.equal(f.claims(), 0);
});

test("native execution stays waiting when global document capacity is unavailable", async () => {
  const f = fixture();
  assert.equal(await executeNativeDocumentStep(f.container, { job_id: "job", execution_id: "tx" }), undefined);
  assert.equal(f.claims(), 1);
});

test("a terminal document completes the native render step without a second generation", async () => {
  const f = fixture("ready");
  f.row.file_id = "file-canonical";
  const result = await executeNativeDocumentStep(f.container, { job_id: "job", execution_id: "tx" });
  assert.deepEqual(result, { job_id: "job", execution_id: "tx", status: "ready" });
  assert.equal(f.claims(), 0);
  await finalizeNativeDocumentStep(f.container, result!);
  assert.equal(f.acknowledgements(), 1);
});

test("an obsolete native transaction cannot render or finalize a new retry", async () => {
  const f = fixture();
  f.row.workflow_transaction_id = "new-tx";
  const result = await executeNativeDocumentStep(f.container, { job_id: "job", execution_id: "old-tx" });
  assert.equal(result?.status, "superseded");
  await finalizeNativeDocumentStep(f.container, { job_id: "job", execution_id: "old-tx", status: "failed" });
  assert.equal(f.claims(), 0); assert.equal(f.acknowledgements(), 0);
});

test("admission starts the native execution without Event Bus scheduling", async () => {
  const f = fixture();
  f.service.privateStorageVerified = true;
  f.service.jobProviders = new Map([["fixture", { formats: ["csv"] }]]);
  f.service.admitDocumentJob = async () => f.row;
  f.service.prepareDocumentJobDispatch = async () => f.row;
  const calls: any[] = [];
  const container: any = { resolve: (key: string) => key === "manta_documents" ? f.service : key === "workflows" ? { run: async (...args: any[]) => { calls.push(args); } } : { emit() { throw new Error("Event Bus must not schedule rendering"); }, warn() {} } };
  await submitDocumentJob(container, { provider_id: "fixture", format: "csv", filename: "test.csv", input: {}, owner_scope: "fixture", idempotency_key: "fixture" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "manta-document-execution");
  assert.deepEqual(calls[0][1].input, { job_id: "job", execution_id: "tx" });
});

test("the native execution cannot be mutated through the generic HTTP workflow runner", async () => {
  await assert.rejects(() => guardDocumentWorkflowMutation({ originalUrl: "/admin/workflows-executions/manta-document-execution/run" } as never, {} as never, () => { throw new Error("must refuse"); }), /dedicated/);
});

test("an obsolete transaction suspended before claim cannot claim a later retry", { timeout: 2000 }, async () => {
  const f = fixture();
  let release!: () => void, entered!: () => void, claimed = 0;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  const entering = new Promise<void>(resolve => { entered = resolve; });
  const claim = async (_id: string, _attempt: string, expected?: any) => {
    entered(); await blocked;
    if (!expected || expected.workflow_transaction_id === f.row.workflow_transaction_id) claimed++;
    return null;
  };
  f.service.claimDocumentJob = claim;
  const pending = executeNativeDocumentStep(f.container, { job_id: "job", execution_id: "tx" });
  await entering; f.row.workflow_transaction_id = "new-tx"; release();
  assert.equal((await pending)?.status, "superseded");
  assert.equal(claimed, 0);
});

test("execution identity is guarded in the database before claim can mutate a new cycle", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec("create table manta_document_job(id text, workflow_transaction_id text, deleted_at text); insert into manta_document_job values ('job','new-tx',null)");
  const manager = { execute: async (sql: string, values: any[] = []) => {
    if (sql.includes("pg_advisory_xact_lock")) return [];
    if (/^update /i.test(sql)) throw new Error("must not mutate a foreign execution");
    return db.prepare(sql.replace(/ for update/gi, "")).all(...values);
  } };
  const service: any = Object.create(DocumentsModuleService.prototype);
  assert.equal(await service.claimDocumentJob("job", "attempt", { workflow_transaction_id: "old-tx" }, { manager, transactionManager: manager }), null);
  assert.equal(db.prepare("select workflow_transaction_id from manta_document_job").get()!.workflow_transaction_id, "new-tx");
  db.close();
});

test("temporary native bookkeeping failures remain recoverable beyond four attempts", async () => {
  const f = fixture("ready");
  let attempts = 0;
  f.service.acknowledgeDocumentJob = async () => { if (++attempts <= 4) throw new Error("fixture database unavailable"); };
  const outcomes = [];
  for (let i = 0; i < 5; i++) outcomes.push(await finalizeNativeDocumentStep(f.container, { job_id: "job", execution_id: "tx", status: "ready" }));
  assert.deepEqual(outcomes, [false, false, false, false, true]);
});

test("temporary source-state lookup errors leave native execution waiting", async () => {
  const f = fixture();
  f.service.retrieveDocumentJob = async () => { throw new Error("fixture database unavailable"); };
  assert.equal(await executeNativeDocumentStep(f.container, { job_id: "job", execution_id: "tx" }), undefined);
  assert.equal(f.claims(), 0);
});

test("native worker failures retain the server-side diagnostic", async () => {
  const f = fixture();
  const failure = new Error("fixture renderer diagnostic");
  f.service.claimDocumentJob = async () => { throw failure; };
  const diagnostics: unknown[][] = [];
  const resolve = f.container.resolve;
  f.container.resolve = (key: string) => key === "logger" ? { warn() {}, error: (...args: unknown[]) => diagnostics.push(args) } : resolve(key);
  await executeNativeDocumentStep(f.container, { job_id: "job", execution_id: "tx" });
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0][1], failure);
});

test("reconciliation resumes an expired execution using its existing native identity", async () => {
  const f = fixture("running");
  Object.assign(f.row, { lease_expires_at: new Date(0), cancel_requested: false });
  f.service.listOrphanDocumentUploads = async () => [];
  f.service.listDocumentJobsForReconciliation = async () => [f.row];
  f.service.prepareDocumentJobDispatch = async () => undefined; // Only queued rows can be admitted.
  const calls: any[] = [];
  const original = f.container.resolve;
  f.container.resolve = (key: string) => key === "workflows" ? { run: async (...args: any[]) => calls.push(args) } : original(key);
  await reconcileDocumentJobs(f.container);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "manta-document-execution");
  assert.equal(calls[0][1].transactionId, "tx");
  assert.deepEqual(calls[0][1].input, { job_id: "job", execution_id: "tx" });
});
