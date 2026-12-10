# Continue a workflow after the document is ready

Submit a document, pause only this workflow, then run its next action with the stored File.

## Before you start

Use the [first document setup](https://docs.mantajs.com/docs/medusa-plugins/documents/installation/) with durable native workers and Workflow Engine. The application prepares an authorized serializable request with `documentJobRequest(template, { data, ... })`.

## Add the durable wait step

Create `src/workflows/document-then-receipt.ts`. `submitDocumentJobStep` admits the job. `awaitDocumentJobStep` pauses the parent workflow until the File is ready. The receipt step below then retrieves the real File and records that continuation.

**src/workflows/document-then-receipt.ts**

```ts
import { createStep, createWorkflow, StepResponse, WorkflowResponse } from "@medusajs/framework/workflows-sdk"
import { Modules } from "@medusajs/framework/utils"
import { submitDocumentJobStep, awaitDocumentJobStep, type DocumentJobResult } from "@mantajs/documents/workflows"
import type { DocumentJobRequest } from "@mantajs/documents"

// A real next step. It cannot run until the worker has persisted the File and Ready.
const receiptStep = createStep("application-document-ready-receipt", async (ready: DocumentJobResult, { container }) => {
  if (ready.status !== "ready" || !ready.file_id) throw new Error("Document File is not ready")
  const file = await container.resolve(Modules.FILE).retrieveFile(ready.file_id)
  if (!file.id) throw new Error("Document File is not ready")
  container.resolve("logger").info(`Document workflow continued: ${ready.job_id}, File ${file.id}`)
  return new StepResponse({ job_id: ready.job_id, file_id: file.id, continued: true })
})
export const documentThenReceipt = createWorkflow(
  { name: "application-document-then-receipt", store: true, retentionTime: 604800, idempotent: true },
  (input: { request: DocumentJobRequest }) => {
    const job = submitDocumentJobStep({ request: input.request })
    const ready = awaitDocumentJobStep({ job_id: job.id })
    const receipt = receiptStep(ready)
    return new WorkflowResponse(receipt)
  },
)
```

## Call it from your application

Run this application workflow from an authorized server action with `{ request }`, rather than calling only the submit step. Keep API and worker on the same application build so the persisted workflow and template definitions are available to both.

The [API reference](https://docs.mantajs.com/docs/medusa-plugins/documents/api/#continue-a-persisted-workflow-after-ready) shows the serializable request contract. Medusa documents [long-running workflows](https://docs.medusajs.com/learn/fundamentals/workflows/long-running-workflow).

The [demo server action](https://docs.mantajs.com/docs/medusa-plugins/documents/recipes/button-loader/#server-action) shows the authenticated invocation with a stable transaction ID. Its Run workflow button starts this workflow.

## Follow the pause and continuation

![A real application workflow waiting for its document](../images/workflow-waiting.png)

The parent waits while the separate worker generates the document.

In the demo, Run workflow calls the authenticated application action. While the worker is paused, the execution remains waiting and the receipt has not run. After generation, the same execution completes and the receipt contains the real File ID.

A Failed or Cancelled document fails the wait step. Retrying the document does not automatically restart an already failed parent workflow; the application decides how to retry its own operation.
