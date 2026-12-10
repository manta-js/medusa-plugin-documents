# Put documents into your application

Northstar Supply first generated Emma Reed's invoice from an order button. These recipes keep that same document useful on the order page, in Emma's account and in a notification workflow. The application adds these business connections; the generic Documents plugin provides generation, lifecycle, File storage and the Admin library.

## 1. Find the documents belonging to an order

![Two alternative ways to reach the document jobs of order NS-1042, after the order is authorized. NS-1042 is the display reference; order.id is the internal ID. Either filter jobs whose metadata.order_id equals order.id, which is a value match and creates no relation, or declare a native link owned by the application between the order and its jobs. Metadata does not create the link. The list shows an invoice with status ready and its file, and an invoice with status queued and no file yet.](images/order-documents-en.svg)

Two alternative associations: a metadata value filter, or a native link defined by the application.


**Outcome:** the team opens Order NS-1042 and sees its documents, including requests still being generated.

The [first invoice action](installation.md) already stores `metadata.order_id` from the server's real order. An authorized application route can list that context with the native service:

```ts
const [documents, count] = await documentsService.listAndCountDocumentJobs(
  { metadata: { order_id: order.id } },
  { select: ["id", "filename", "status", "format", "access", "metadata", "tags"], take: 20, skip: 0 },
)
```

Resolve and authorize `order` before this query. The database applies the filter and pagination; tags and metadata do not authorize the caller. A widget belongs to the application and can use `@mantajs/documents/ui` to open the generic review drawer.

When the application needs a native Query relation instead, declare its own link:

```ts
import { defineLink } from "@medusajs/framework/utils"
import OrderModule from "@medusajs/medusa/order"
import DocumentsModule from "@mantajs/documents/modules/documents"

export default defineLink(
  OrderModule.linkable.order,
  { linkable: DocumentsModule.linkable.mantaDocumentJob, isList: true, alias: "documents" },
)
```

Apply the native link migration and create the relation in the application workflow that admits the document. An order ID in metadata is context; it does not create this native link automatically. Keep association retries idempotent and verify the source before attaching a job. Query the relation before generation finishes when the UI needs to display queued work.

**Check the result:** NS-1042's invoice appears, a different order's document does not, and Retry keeps the intended association.

## 2. Let Emma retrieve her private invoice

![A job ID is context, not permission. A customer sends a request by job ID to the application route, which runs three checks: signed-in customer, order.customer_id equal to the caller after reading the trusted metadata.order_id, and a private, PDF, ready job with a file_id. Each failed check is rejected with no file and no URL, so a caller who does not own the order stops at the owner check. Only when all three pass is the saved File, here Emma Reed's invoice NS-1042, streamed with private, no-store.](images/customer-download-en.svg)

The application route checks the customer, the real order owner and the document before streaming. A job ID alone never grants the file.


**Outcome:** Emma can retrieve her invoice from her customer account; another customer cannot retrieve it by guessing the document ID.

Keep the invoice private at admission and verify private File storage. Add an application Store route with customer authentication. The route below uses a trusted `metadata.order_id` written by the application's generation action, checks the real order owner, then streams the stored file. It does not expose a generic customer download endpoint for every document.

Register customer authentication for `/store/invoices/:id/download` in the application's middleware. The route's `[id]` is the Documents job ID. Use the normal Store API publishable-key setup required by the application.

```ts
import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import type {
  IOrderModuleService,
  IFileModuleService,
} from "@medusajs/framework/types"
import { MedusaError, Modules } from "@medusajs/framework/utils"
import DocumentsModule from "@mantajs/documents/modules/documents"
import { DOCUMENTS_MODULE } from "@mantajs/documents"

type DocumentsService = InstanceType<typeof DocumentsModule.service>

export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  if (req.auth_context?.actor_type !== "customer" || !req.auth_context.actor_id) {
    throw new MedusaError(MedusaError.Types.UNAUTHORIZED, "Customer required")
  }
  const documents = req.scope.resolve<DocumentsService>(DOCUMENTS_MODULE)
  const job = await documents.retrieveDocumentJob(req.params.id, {
    select: ["id", "status", "file_id", "mime_type", "format", "metadata", "access"],
  })
  const orderId = (job.metadata as Record<string, unknown> | null)?.order_id
  if (typeof orderId !== "string") {
    throw new MedusaError(MedusaError.Types.NOT_FOUND, "Invoice not found")
  }
  const orders = req.scope.resolve<IOrderModuleService>(Modules.ORDER)
  const order = await orders.retrieveOrder(orderId, {
    select: ["id", "customer_id"],
  })
  if (order.customer_id !== req.auth_context.actor_id) {
    throw new MedusaError(MedusaError.Types.NOT_FOUND, "Invoice not found")
  }
  if (job.access !== "private" || job.format !== "pdf" || job.status !== "ready" || !job.file_id) {
    throw new MedusaError(MedusaError.Types.CONFLICT, "Private invoice is not ready")
  }
  const files = req.scope.resolve<IFileModuleService>(Modules.FILE)
  const stream = await files.getDownloadStream(job.file_id)
  res.setHeader("Content-Type", job.mime_type || "application/pdf")
  res.setHeader("Content-Disposition", 'attachment; filename="invoice.pdf"')
  res.setHeader("Cache-Control", "private, no-store")
  res.setHeader("X-Content-Type-Options", "nosniff")
  res.once("close", () => stream.destroy())
  stream.once("error", () => res.destroy())
  stream.pipe(res)
}
```

For a temporary URL, repeat the same customer, source ownership and Ready/private checks, then call `files.retrieveFile(job.file_id)` and return its supported URL with `Cache-Control: private, no-store`. Never use the merchant Admin URL endpoint from the storefront or place an Admin credential in browser code.

The File provider owns URL signing and validity. With S3, configure its download duration; Documents has no universal per-request expiry argument. A signed URL is usable by its holder during its validity. Use authenticated streaming when each read must check current application permissions. Do not store or log temporary URLs.

**Check the result:** Emma succeeds, an anonymous request is refused, another customer gets no file or URL, a not-Ready invoice is unavailable, and a fresh authorized request can obtain a new link after expiry. This example does not grant guest-order access; an application needs its own verified guest access flow.

## 3. Continue only after the document is ready

![Your application workflow requests the invoice for order NS-1042 from Documents and waits durably. Documents renders, stores and returns the File ID. The wait has two exits. On ready, the announceReady step emits app.document.ready, and a separate subscriber reacting to that event notifies Emma Reed, deduplicating by job. On failed or cancelled, the wait fails and no event or message follows. Documents does not send the notification.](images/ready-workflow-en.svg)

Only a ready result reaches announceReady; the notification is an application subscriber to its event.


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

[Interfaces and errors](api.md) · [File and access boundaries](security.md) · [Template technology choices](providers/index.md)
