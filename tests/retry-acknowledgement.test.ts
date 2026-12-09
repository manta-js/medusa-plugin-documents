import { test } from "node:test";
import assert from "node:assert/strict";
import { retryDocumentJob, DOCUMENT_JOB_STEP } from "../src/async";
function fixture(accepted = false, outage = false) {
  const events: string[] = [];
  const row: any = { id: "djob_retry", status: "failed", workflow_transaction_id: "old_transaction", workflow_step_id: null };
  const service: any = {
    retrieveDocumentJob: async () => ({ ...row }),
    acknowledgeDocumentJob: async () => { events.push("ack-persisted"); row.workflow_step_id = "acknowledged"; },
    controlDocumentJob: async () => {
      events.push("retry");
      assert.equal(row.workflow_step_id, "acknowledged", "the prior internal execution must remain discoverable until accepted");
      row.status = "queued"; row.workflow_transaction_id = null; return { ...row };
    },
    prepareDocumentJobDispatch: async () => ({ ...row, workflow_transaction_id: "new_transaction" }),
  };
  const engine: any = {
    retrieveWorkflowExecution: async () => ({ execution: { steps: accepted ? { wait: { definition: { action: DOCUMENT_JOB_STEP }, invoke: { status: "ok", state: "done" } } } : {} } }),
    setStepSuccess: async () => { events.push("accept"); if (outage) throw new Error("offline"); if (accepted) throw new Error("already done"); accepted = true; },
    run: async (_: string, args: any) => { events.push(args.transactionId === "old_transaction" ? "old-run" : "new-run"); if (outage) throw new Error("offline"); },
  };
  const container: any = { resolve: (key: string) => key === "manta_documents" ? service : key === "workflows" ? engine : { warn() {}, error() {} } };
  return { container, events, row };
}
test("Retry closes the prior internal execution before admitting another cycle", async () => {
  const x = fixture(); await retryDocumentJob(x.container, "djob_retry");
  assert(x.events.indexOf("ack-persisted") < x.events.indexOf("retry")); assert.equal(x.row.status, "queued");
});
test("unavailable acknowledgement keeps the failed job and transaction recoverable", async () => {
  const x = fixture(false, true); await assert.rejects(retryDocumentJob(x.container, "djob_retry"));
  assert.equal(x.row.status, "failed"); assert.equal(x.row.workflow_transaction_id, "old_transaction"); assert(!x.events.includes("retry"));
});
test("persisted native acceptance is acknowledged without invoking the step again", async () => {
  const x = fixture(true); await retryDocumentJob(x.container, "djob_retry");
  assert(!x.events.includes("accept")); assert(x.events.includes("ack-persisted"));
});
