# Offer a private customer download

Authenticate the customer, authorize access to the linked order and stream the ready private file through Medusa File.

## Prerequisites

Install Documents and generate a private PDF with server-owned `metadata.order_id`. The application route below belongs at `src/api/store/documents/[id]/download/route.ts`.

## Authorize and stream the private file

![A job ID is context, not permission. A customer sends a request by job ID to the application route, which runs three checks: signed-in customer, order.customer_id equal to the caller after reading the trusted metadata.order_id, and a private, PDF, ready job with a file_id. Each failed check is rejected with no file and no URL, so a caller who does not own the order stops at the owner check. Only when all three pass is the saved File, here the customer’s invoice NS-1042, streamed with private, no-store.](../images/customer-download-en.svg)

Illustrated example. The application route checks the customer, the real order owner and the document before streaming. A job ID alone never grants the file.

Keep the invoice private at admission and verify private File storage. Add an application Store route with customer authentication. The route below uses a trusted `metadata.order_id` written by the application's generation action, checks the real order owner, then streams the stored file. It does not expose a generic customer download endpoint for every document.

Register customer authentication for `/store/documents/:id/download` in the application's middleware. The route's `[id]` is the Documents job ID. Use the normal Store API publishable-key setup required by the application.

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
