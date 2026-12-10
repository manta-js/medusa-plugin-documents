import assert from "node:assert/strict";
import test from "node:test";
import { executeNativeDocumentStep, finalizeNativeDocumentStep } from "../src/lib/native-execution";
import { submitDocumentJob } from "../src/async";
import { guardDocumentWorkflowMutation } from "../src/lib/workflow-http";

function fixture(status = "queued", mode = "worker") {
  const row: any = { id: "job", execution_version: 2, workflow_transaction_id: "tx", status, file_id: null };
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

test("v2 admission starts the native execution without Event Bus scheduling", async () => {
  const f = fixture();
  f.service.privateStorageVerified = true;
  f.service.jobProviders = new Map([["fixture", { formats: ["csv"] }]]);
  f.service.admitDocumentJob = async () => f.row;
  f.service.prepareDocumentJobDispatch = async () => f.row;
  const calls: any[] = [];
  const container: any = { resolve: (key: string) => key === "manta_documents" ? f.service : key === "workflows" ? { run: async (...args: any[]) => { calls.push(args); } } : { emit() { throw new Error("Event Bus must not schedule v2 rendering"); }, warn() {} } };
  await submitDocumentJob(container, { provider_id: "fixture", format: "csv", filename: "test.csv", input: {}, owner_scope: "fixture", idempotency_key: "fixture" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "manta-document-execution-v2");
  assert.deepEqual(calls[0][1].input, { job_id: "job", execution_id: "tx" });
});

test("the native execution cannot be mutated through the generic HTTP workflow runner", async () => {
  await assert.rejects(() => guardDocumentWorkflowMutation({ originalUrl: "/admin/workflows-executions/manta-document-execution-v2/run" } as never, {} as never, () => { throw new Error("must refuse"); }), /dedicated/);
});
