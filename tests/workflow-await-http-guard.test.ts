import assert from "node:assert/strict";
import test from "node:test";
import { guardDocumentWorkflowMutation } from "../src/lib/workflow-http";

// DOC-06 regression authored against installed Medusa 2.23.0 HTTP contracts.
// Focused HTTP regressions; native integration receipts are recorded separately.
// HTTP step_id is the action name, not a workflow:transaction:step:action key.
const forgedResponse = {
  job_id: "djob_pending",
  status: "ready",
  file_id: "unrelated-file-key",
  checksum: "0".repeat(64),
  mime_type: "application/pdf",
  byte_size: 1200,
};

for (const endpoint of ["success", "failure"]) {
  for (const stepId of [
    "manta-await-document-job",
    "manta-submit-document-job",
  ]) {
    for (const source of ["body", "validatedBody"] as const) {
      test(`generic ${endpoint} rejects ${stepId} in arbitrary workflow via ${source}`, async () => {
        let continued = false;
        await assert.rejects(async () => {
          await guardDocumentWorkflowMutation(
            {
              originalUrl: `/admin/workflows-executions/invoice-order/steps/${endpoint}`,
              [source]: {
                transaction_id: "tx-existing",
                step_id: stepId,
                response: forgedResponse,
                action: "invoke",
              },
            } as never,
            {} as never,
            () => { continued = true; },
          );
        }, /dedicated|Documents|document/i);
        assert.equal(continued, false);
      });
    }
  }
}

for (const endpoint of ["success", "failure"]) {
  test(`generic ${endpoint} cannot hide document action in transaction_id delimiter`, async () => {
    // Native engine joins these fields, then orchestration splits the first four
    // colon-delimited parts. Effective action is manta-await-document-job.
    const body = {
      transaction_id: "tx-existing:manta-await-document-job",
      step_id: "invoke",
      response: forgedResponse,
    };
    const effectiveKey = ["invoice-order", body.transaction_id, body.step_id, "invoke"].join(":");
    assert.deepEqual(effectiveKey.split(":").slice(0, 4), [
      "invoice-order", "tx-existing", "manta-await-document-job", "invoke",
    ]);
    let continued = false;
    await assert.rejects(async () => {
      await guardDocumentWorkflowMutation(
        { originalUrl: `/admin/workflows-executions/invoice-order/steps/${endpoint}`, body } as never,
        {} as never,
        () => { continued = true; },
      );
    }, /dedicated|Documents|document|encoding|identifier|invalid/i);
    assert.equal(continued, false);
  });
}

for (const stepId of ["payment-authorize", "manta-stock-reservation", "%6danta-await-document-job"]) {
  test(`unrelated native completion stays available for ${stepId}`, async () => {
    let continued = false;
    await guardDocumentWorkflowMutation(
      {
        originalUrl: "/admin/workflows-executions/invoice-order/steps/success",
        body: { transaction_id: "tx-existing", step_id: stepId, response: { ok: true } },
      } as never,
      {} as never,
      () => { continued = true; },
    );
    assert.equal(continued, true);
  });
}

test("custom generic run stays available even when input has a matching business property", async () => {
  let continued = false;
  await guardDocumentWorkflowMutation(
    {
      originalUrl: "/admin/workflows-executions/invoice-order/run",
      body: { input: { step_id: "manta-await-document-job" } },
    } as never,
    {} as never,
    () => { continued = true; },
  );
  assert.equal(continued, true);
});

// SDK .config({ name: "invoice-document-ready" }) legally renames this action.
// The persisted continuation key protects this identity independently of its name.
// The component test below does not replace a native integration scenario.


test("renamed await is protected by effective continuation key without blocking other steps", async () => {
  const keys: string[] = [];
  const scope = { resolve: () => ({ hasDocumentContinuation: async (key: string) => {
    keys.push(key);
    return key === "invoice-order:tx-existing:invoice-document-ready:invoke";
  } }) };
  for (const body of [
    { transaction_id: "tx-existing", step_id: "invoice-document-ready", action: "INVOKE" },
    { transaction_id: "tx-existing:invoice-document-ready", step_id: "invoke" },
  ]) {
    await assert.rejects(guardDocumentWorkflowMutation({
      originalUrl: "/admin/workflows-executions/invoice-order/steps/success", body, scope,
    } as never, {} as never, () => { throw new Error("continued"); }), /Documents/);
  }
  let continued = false;
  await guardDocumentWorkflowMutation({
    originalUrl: "/admin/workflows-executions/invoice-order/steps/success",
    validatedBody: { transaction_id: "tx-existing", step_id: "payment-authorize" }, scope,
  } as never, {} as never, () => { continued = true; });
  assert.equal(continued, true);
  assert.deepEqual(keys, ["invoice-order:tx-existing:invoice-document-ready:invoke", "invoice-order:tx-existing:invoice-document-ready:invoke", "invoice-order:tx-existing:payment-authorize:invoke"]);
});


test("encoded slash in a consumer workflow keeps its actual continuation identity", async () => {
  let received: string | undefined;
  await assert.rejects(guardDocumentWorkflowMutation({
    originalUrl: "/admin/workflows-executions/invoice%2Forder/steps/failure",
    body: { transaction_id: "tx-existing", step_id: "renamed-await" },
    scope: { resolve: () => ({ hasDocumentContinuation: async (key: string) => {
      received = key;
      return key === "invoice/order:tx-existing:renamed-await:invoke";
    } }) },
  } as never, {} as never, () => { throw new Error("continued"); }), /Documents/);
  assert.equal(received, "invoice/order:tx-existing:renamed-await:invoke");
});
