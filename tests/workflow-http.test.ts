import assert from "node:assert/strict";
import test from "node:test";
import { guardDocumentWorkflowMutation } from "../src/lib/workflow-http";
for (const path of [
  "/admin/workflows-executions/manta-document-job/run",
  "/admin/workflows-executions/manta-document-job/steps/success",
  "/admin/workflows-executions/manta-document-job-await-worker/run",
  "/admin/workflows-executions/manta-generate-document/run",
  "/ADMIN/WORKFLOWS-EXECUTIONS/MANTA-GENERATE-DOCUMENT/steps/success",
  "/admin/workflows-executions/%6danta-generate-document/steps/failure",
  "/admin/workflows-executions/manta-generate-document-file/run",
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
        "/admin/workflows-executions/custom-manta-generate-document/run?x=1",
    } as never,
    {} as never,
    () => {
      continued = true;
    },
  );
  assert.equal(continued, true);
});
