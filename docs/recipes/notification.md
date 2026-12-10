# Continue a notification workflow

Wait for the generated file before continuing an application notification workflow.

## Prerequisites

Use durable native Workflow Engine and Event Bus modules. Prepare an authorized document request in trusted server code. The workflow below emits `app.document.ready` with the job and file IDs; connect an application subscriber to the configured notification provider.

## Continue after Ready

![Your application workflow requests the invoice for order NS-1042 from Documents and waits durably. Documents renders, stores and returns the File ID. The wait has two exits. On ready, the announceReady step emits app.document.ready, and a separate subscriber reacting to that event notifies the customer, deduplicating by job. On failed or cancelled, the wait fails and no event or message follows. Documents does not send the notification.](../images/ready-workflow-en.svg)

Illustrated example. Only a ready result reaches announceReady; the notification is an application subscriber to its event.

**Outcome:** the application sends a ready message after the file exists, never merely because a generation request was accepted.

A persisted parent workflow submits the document, waits durably and then performs its application action. This example emits an application event; its subscriber can send a notification or invoke an application-owned webhook.

```ts
import {
  createStep,
  createWorkflow,
  StepResponse,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk"
import { Modules } from "@medusajs/framework/utils"
import type { IEventBusModuleService } from "@medusajs/framework/types"
import type { DocumentJobRequest } from "@mantajs/documents"
import {
  submitDocumentJobStep,
  awaitDocumentJobStep,
  type DocumentJobResult,
} from "@mantajs/documents/workflows"

const announceReady = createStep(
  "app-announce-report-ready",
  async (document: DocumentJobResult, { container }) => {
    const events = container.resolve<IEventBusModuleService>(Modules.EVENT_BUS)
    await events.emit({
      name: "app.document.ready",
      data: { job_id: document.job_id, file_id: document.file_id },
    })
    return new StepResponse({ job_id: document.job_id })
  },
)

export const generateReportWorkflow = createWorkflow(
  {
    name: "app-generate-report",
    store: true,
    retentionTime: 604800,
    idempotent: true,
  },
  (input: { request: DocumentJobRequest }) => {
    const job = submitDocumentJobStep({ request: input.request })
    const ready = awaitDocumentJobStep({ job_id: job.id })
    return new WorkflowResponse(announceReady(ready))
  },
)
```

The application authorizes the source on the server and prepares `input.request` with `documentJobRequest(template, { data, owner_scope, idempotency_key, ... })` before invoking this workflow. The request is serializable; template callbacks stay in application files. Keep the parent workflow's retention at least as long as the configured Documents continuation window. Do not expose this privileged workflow through the generic HTTP workflow runner.

`app.document.ready` belongs to this recipe. The plugin does not automatically emit that public event or deliver webhooks. Failed or cancelled jobs fail the wait step and skip the success action. Retrying a failed document does not automatically rerun a parent that already failed. A notification subscriber must deduplicate by the document/job identity and manage its own delivery retries.

**Check the result:** success continues with a stored File ID, failure/cancellation does not send a ready message, and a repeated delivery does not notify twice.

[Interfaces and errors](https://mantajs.com/docs/medusa-plugins/documents/api/) · [File and access boundaries](https://mantajs.com/docs/medusa-plugins/documents/security/) · [Template technology choices](https://mantajs.com/docs/medusa-plugins/documents/providers/)
