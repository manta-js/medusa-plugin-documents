import assert from "node:assert/strict";
import test from "node:test";
import { guardDocumentWorkflowMutation } from "../src/lib/workflow-http";
for (const path of [
  "/admin/workflows-executions/manta-document-execution/run",
  "/admin/workflows-executions/manta-document-execution/steps/success",
  "/admin/workflows-executions/manta-document-execute/run",
  "/admin/workflows-executions/manta-document-execution/run",
  "/ADMIN/WORKFLOWS-EXECUTIONS/MANTA-DOCUMENT-EXECUTION/steps/success",
  "/admin/workflows-executions/%6danta-document-execution/steps/failure",
  "/admin/workflows-executions/manta-document-finalize/run",
]) {
  test(`generic workflow API refuses privileged generation ${path}`, async () => {
    await assert.rejects(
      () =>
        guardDocumentWorkflowMutation(
          { originalUrl: path } as never,
          {} as never,
          () => {
            throw new Error("unexpected continuation");
          },
        ),
      /dedicated|Dedicated/,
    );
  });
}
test("unrelated custom workflows keep their generic runner", async () => {
  let continued = false;
  await guardDocumentWorkflowMutation(
    {
      originalUrl:
        "/admin/workflows-executions/custom-manta-document-execution/run?x=1",
    } as never,
    {} as never,
    () => {
      continued = true;
    },
  );
  assert.equal(continued, true);
});
