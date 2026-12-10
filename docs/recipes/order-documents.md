# Generate and list documents on an order

Add an application-owned Generate document button and an order document list. The server authorizes access, reads the order, imports a prepared template and submits its JSON data.

## Introduction

![Invoice output from the illustrated order integration.](../images/first-invoice-preview.png)

Illustrated example. Invoice output from the illustrated order integration.

Prerequisite: [install Documents](https://docs.mantajs.com/docs/medusa-plugins/documents/installation/). The example uses an invoice template. The same integration pattern applies to a quote or packing slip: choose its prepared template and supply the matching application data.

## 1. Prepare the invoice template

Create `src/documents/invoice.ts`:

```ts
import { defineDocumentTemplate } from "@mantajs/documents"
import { type TDocumentDefinitions } from "@mantajs/documents/providers/pdfmake"

type InvoiceLine = { name: string; quantity: number; unitPrice: number }
export type InvoiceData = {
  reference: string; customerName: string; currency: string; items: InvoiceLine[]
}

function readLine(value: unknown): InvoiceLine {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("An invoice line must be an object")
  }
  const row = value as Record<string, unknown>
  if (
    typeof row.name !== "string" ||
    typeof row.quantity !== "number" || !Number.isFinite(row.quantity) || row.quantity <= 0 ||
    typeof row.unitPrice !== "number" || !Number.isFinite(row.unitPrice) || row.unitPrice < 0
  ) {
    throw new Error("Invalid invoice line")
  }
  return { name: row.name, quantity: row.quantity, unitPrice: row.unitPrice }
}

export const invoice = defineDocumentTemplate({
  id: "invoice",
  version: "1",
  engine: "pdfmake",
  format: "pdf",
  tags: [{ id: "invoice", label: "Invoice" }],
  layout: (data): TDocumentDefinitions => {
    if (
      typeof data.reference !== "string" ||
      typeof data.customerName !== "string" ||
      typeof data.currency !== "string" ||
      !Array.isArray(data.items)
    ) {
      throw new Error("The invoice requires its reference, customer, currency and items")
    }
    const lines = data.items.map(readLine)
    const subtotal = lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0)
    return {
      content: [
        { text: "Northstar Supply", fontSize: 12, margin: [0, 0, 0, 8] },
        { text: `Invoice ${data.reference}`, fontSize: 24, bold: true },
        { text: data.customerName, margin: [0, 8, 0, 16] },
        {
          table: {
            headerRows: 1,
            widths: ["*", "auto", "auto", "auto"],
            body: [
              ["Item", "Quantity", `Unit price (${data.currency})`, "Line subtotal"],
              ...lines.map((line) => [
                line.name,
                String(line.quantity),
                line.unitPrice.toFixed(2),
                (line.quantity * line.unitPrice).toFixed(2),
              ]),
            ],
          },
        },
        { text: `Items subtotal: ${subtotal.toFixed(2)} ${data.currency}`, margin: [0, 16, 0, 8] },
        { text: "Teaching example: tax, shipping, discounts and required legal fields are not included.", fontSize: 9 },
      ],
    }
  },
})
```

The layout is application code. It reads a prepared data snapshot; it does not calculate the order's taxes, shipping or final legal invoice amounts. In a production template, render those authoritative values from your business source instead of extending the teaching arithmetic into a tax engine.

The code below is a minimal line-item layout. The illustrated Admin captures use a styled template with the same input fields. Adapt legal wording, numbering and required totals in the application for your document policy.

## 2. Authorize and submit order data

Create `src/api/admin/orders/[id]/documents/invoice/route.ts`:

```ts
import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import type {
  IOrderModuleService,
  ICustomerModuleService,
} from "@medusajs/framework/types"
import { MedusaError, Modules } from "@medusajs/framework/utils"
import { submitDocumentJob, documentRequester } from "@mantajs/documents"
import { invoice, type InvoiceData } from "../../../../../../documents/invoice"

export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const actorId = req.auth_context?.actor_id
  if (!actorId) {
    throw new MedusaError(MedusaError.Types.UNAUTHORIZED, "Admin authentication required")
  }
  if (req.body && (typeof req.body !== "object" || Array.isArray(req.body) || Object.keys(req.body).length)) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "This action does not accept invoice data from the browser")
  }
  const scope = (req as AuthenticatedMedusaRequest & {
    rbac_context?: { scope?: unknown }
  }).rbac_context?.scope
  if (scope != null) {
    throw new MedusaError(MedusaError.Types.FORBIDDEN, "This example requires global Documents permissions")
  }

  const orders = req.scope.resolve<IOrderModuleService>(Modules.ORDER)
  const order = await orders.retrieveOrder(req.params.id, { relations: ["items"] })
  const customer = order.customer_id
    ? await req.scope.resolve<ICustomerModuleService>(Modules.CUSTOMER).retrieveCustomer(
        order.customer_id, { select: ["first_name", "last_name"] }
      )
    : null

  const rawReference = typeof order.metadata?.document_reference === "string"
    ? order.metadata.document_reference
    : String(order.display_id)
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(rawReference)) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "Invalid application invoice reference")
  }
  const reference = rawReference
  const sourceRevision = String(order.version ?? 1)
  const data: InvoiceData = {
      reference,
      customerName: customer
        ? [customer.first_name, customer.last_name].filter(Boolean).join(" ")
        : "Customer",
      currency: order.currency_code.toUpperCase(),
      items: (order.items ?? []).map((item) => ({
        name: item.title,
        quantity: Number(item.quantity),
        unitPrice: Number(item.unit_price),
      })),
    }
  const document = await submitDocumentJob(req.scope, {
    template: invoice,
    requested_by: await documentRequester(req),
    filename: `Northstar invoice ${reference}.pdf`,
    access: "private",
    metadata: { order_id: order.id, customer_id: order.customer_id ?? null },
    source_ref: order.id,
    source_revision: sourceRevision,
    data,
    owner_scope: `merchant:${actorId}`,
    idempotency_key: `invoice:${order.id}:${sourceRevision}:template-1`,
  })

  res.status(202).json({
    document: { id: document.id, status: document.status, filename: document.filename },
  })
}
```

The server reads the selected order and customer. It does not trust prices, customer IDs or template code submitted by a browser. The example uses the order version as its source revision; an application whose other edits do not change that version needs its own frozen snapshot/revision strategy.

Merge this route's middleware into the application's existing `src/api/middlewares.ts`:

```ts
import "@mantajs/documents/types/rbac"
import {
  authenticate, authorize, defineMiddlewares,
  type AuthenticatedMedusaRequest, type MedusaRequest,
  type MedusaResponse, type MedusaNextFunction,
} from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"

function requirePolicy(policy: Parameters<typeof authorize>[0]) {
  const guard = authorize(policy)
  return Object.assign(
    (req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) => {
      if (!("auth_context" in req)) {
        throw new MedusaError(MedusaError.Types.UNAUTHORIZED, "Admin authentication required")
      }
      return guard(req as AuthenticatedMedusaRequest, res, next)
    },
    { policies: guard.policies },
  )
}

export default defineMiddlewares({
  routes: [
    {
      matcher: /^\/admin\/orders\/[^/]+\/documents\/invoice\/?$/,
      method: ["POST"],
      middlewares: [
        authenticate("user", ["session", "bearer", "api-key"]),
        requirePolicy({ resource: "order", operation: "read" }),
        requirePolicy({ resource: "customer", operation: "read" }),
        requirePolicy({ resource: "manta_document", operation: "create" }),
      ],
    },
  ],
})
```

Preserve other middleware entries. This is a global merchant-Admin example. Where native RBAC is configured, grant the appropriate read/create policies to the Admin role; viewing Documents also needs its read policy. A customer-facing or narrower company-scoped feature needs its own application source-authorization rules.

## 3. Add the Generate document button

![Find document jobs for an authorized order by matching metadata.order_id, or by declaring an application-owned native link. Metadata alone creates no relation.](../images/order-documents-en.svg)

Two application choices: filter the stored order ID in metadata, or define a native module link.

![Order NS-1042 in Medusa Admin with the application-owned Generate invoice widget.](../images/first-invoice-action.png)

Illustrated example. The application adds this order widget and its server route. The button requests generation; it does not wait for the PDF to be ready.

Create `src/admin/widgets/generate-invoice.tsx`:

```tsx
import { defineWidgetConfig } from "@medusajs/admin-sdk"
import type { DetailWidgetProps, HttpTypes } from "@medusajs/framework/types"
import { Button, Container, Heading, Text } from "@medusajs/ui"
import { useState } from "react"
import { Link } from "react-router-dom"

type SubmittedDocument = { id: string; status: string; filename: string }

export default function GenerateInvoice({ data: order }: DetailWidgetProps<HttpTypes.AdminOrder>) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [document, setDocument] = useState<SubmittedDocument | null>(null)

  async function generate() {
    setBusy(true)
    setError("")
    try {
      const response = await fetch(`/admin/orders/${encodeURIComponent(order.id)}/documents/invoice`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.message || "Unable to request the invoice")
      setDocument(result.document)
    } catch (error) {
      setError(error instanceof Error ? error.message : "Unable to request the invoice")
    } finally {
      setBusy(false)
    }
  }

  return (
    <Container className="space-y-3">
      <Heading level="h2">Invoice</Heading>
      <Text size="small" className="text-ui-fg-subtle">
        Generate a private PDF from this order's server-side data.
      </Text>
      <Button size="small" isLoading={busy} onClick={() => void generate()}>
        Generate document
      </Button>
      {error && <Text role="alert" className="text-ui-fg-error">{error}</Text>}
      {document && (
        <div className="space-y-1">
          <Text size="small">{document.filename} has been requested.</Text>
          <Link className="text-sm text-ui-fg-interactive" to={`/documents?q=${encodeURIComponent(document.id)}`}>
            View in Documents
          </Link>
        </div>
      )}
    </Container>
  )
}

export const config = defineWidgetConfig({ zone: "order.details" })
```

This button only requests the invoice and links to its library record. It does not add a list of all order documents or create native module links. The [order-documents recipe](https://docs.mantajs.com/docs/medusa-plugins/documents/recipes/order-documents/#1-find-the-documents-belonging-to-an-order) explains that separate application integration.

## 4. List and open order documents

Create `src/api/admin/orders/[id]/documents/route.ts`. It lists the current actor’s documents whose server-owned metadata references this order. The route returns the latest 20 records.

```ts
import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"
import { DOCUMENTS_MODULE } from "@mantajs/documents"
import DocumentsModule from "@mantajs/documents/modules/documents"

// src/api/admin/orders/[id]/documents/route.ts
// Protect this application route with order:read and manta_document:read middleware.
// This recipe uses the same actor-owned scope and metadata.order_id as its submit action.
export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const actor = req.auth_context?.actor_id
  if (!actor) throw new MedusaError(MedusaError.Types.UNAUTHORIZED, "Admin authentication required")
  const scope = (req as AuthenticatedMedusaRequest & {
    rbac_context?: { scope?: unknown }
  }).rbac_context?.scope
  if (scope != null) throw new MedusaError(MedusaError.Types.FORBIDDEN, "This example requires global Documents permissions")
  const documents = req.scope.resolve<InstanceType<typeof DocumentsModule.service>>(DOCUMENTS_MODULE)
  const [rows, count] = await documents.listAndCountDocumentJobs({
    owner_scope: `merchant:${actor}`,
    metadata: { order_id: req.params.id },
  }, { take: 20, skip: 0, order: { created_at: "DESC" } })
  res.json({ count, documents: rows.map(row => ({
    id: row.id, filename: row.filename, format: row.format, status: row.status,
    access: row.access, provider_id: row.provider_id,
    ...(row.file_id ? { file_id: row.file_id } : {}),
    byte_size: row.byte_size, error_code: row.error_code,
    progress: row.progress, tags: row.tags,
  })) })
}
```

Add this GET route to the application middleware with native Admin authentication and the `order:read` and `manta_document:read` policies. Use the `requirePolicy` helper shown above. This example requires global permissions, matching the generation action.

```ts
{
  matcher: /^\/admin\/orders\/[^/]+\/documents\/?$/,
  method: ["GET"],
  middlewares: [
    authenticate("user", ["session", "bearer", "api-key"]),
    requirePolicy({ resource: "order", operation: "read" }),
    requirePolicy({ resource: "manta_document", operation: "read" }),
  ],
}
```

Create `src/admin/widgets/order-documents.tsx`. This application widget polls the list every two seconds and opens a record in the exported Documents review drawer.

```tsx
import { defineWidgetConfig } from "@medusajs/admin-sdk"
import type { DetailWidgetProps, HttpTypes } from "@medusajs/framework/types"
import { Button, Container, Heading, Text } from "@medusajs/ui"
import { useEffect, useState } from "react"
import { DocumentReviewDrawer, documentRequest, type DocumentRecord } from "@mantajs/documents/ui"

export default function OrderDocuments({ data: order }: DetailWidgetProps<HttpTypes.AdminOrder>) {
  const [rows, setRows] = useState<DocumentRecord[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [error, setError] = useState("")
  useEffect(() => {
    let active = true
    async function refresh() {
      try {
        const result = await documentRequest<{ documents: DocumentRecord[]; count: number }>(
          `/admin/orders/${encodeURIComponent(order.id)}/documents`,
        )
        if (active) { setRows(result.documents); setError("") }
      } catch (error) {
        if (active) setError(error instanceof Error ? error.message : "Unable to load documents")
      }
    }
    setSelectedId(null)
    void refresh()
    const timer = setInterval(() => void refresh(), 2000)
    return () => { active = false; clearInterval(timer) }
  }, [order.id])
  const selected = rows.find(row => row.id === selectedId) ?? null
  return <>
    <Container className="space-y-3">
      <Heading level="h2">Documents</Heading>
      {error && <Text role="alert">{error}</Text>}
      {rows.map(row => <div key={row.id} className="flex items-center justify-between gap-3">
        <Button variant="transparent" onClick={() => setSelectedId(row.id)}>{row.filename}</Button>
        <Text size="small">{row.status}</Text>
      </div>)}
      {!rows.length && <Text size="small">No documents for this order yet.</Text>}
    </Container>
    <DocumentReviewDrawer document={selected} onClose={() => setSelectedId(null)} />
  </>
}
export const config = defineWidgetConfig({ zone: "order.details" })
```

The Generate document widget and the list are application integrations. Reuse this pattern with a quote or packing slip template and the data required by that document.

## 5. Generate and review

Build and run the API and worker with the same application code. Open an order, click **Generate document**, then follow its status in the order list or Documents library. Open the ready row to review the PDF.
