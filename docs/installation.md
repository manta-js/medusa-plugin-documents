# Generate an invoice from an order

Add a **Generate invoice** button to an existing Medusa order page. The button calls your application server, which reads that order and customer, prepares the template data and submits a background generation request. Open the finished PDF in Documents.

This guide follows the fictional merchant Northstar Supply. Emma Reed's example Order NS-1042 contains two Jackets at EUR 149.00 and one Backpack at EUR 79.00, giving an items subtotal of EUR 377.00. Tax, shipping, discounts and legally required invoice fields are excluded from this teaching layout. Your application must supply its authoritative calculations and required business fields for a customer-facing invoice.

The order widget and its server route are **application integration code**. Installing Documents alone does not add this button, an order-document association or customer invoice permissions.

## Before you start

Use an existing compatible Medusa application with an Admin account, PostgreSQL, native Redis Event Bus and Workflow Engine, a running worker and a File integration that really stores private files. The current qualification baseline is Medusa 2.23.0, UI 4.3.0 and Node 24.14.1. Preserve the project's existing database, Redis, HTTP, authentication and File settings.

This walkthrough starts from that operational project. Keep its working database, Redis, worker and File configuration in place.

## 1. Install Documents

```sh
npm install @mantajs/documents@0.5.0
```

React PDF, PDFMake, PDFme and Excel are included. This first invoice declares PDFMake as its rendering engine.

## 2. Declare the invoice template

Create `src/documents/invoice.ts`:

```ts
import { defineDocumentTemplate } from "@mantajs/documents"
import { type TDocumentDefinitions } from "@mantajs/documents/providers/pdfmake"

type InvoiceLine = { name: string; quantity: number; unitPrice: number }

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

## 3. Configure the plugin on the API and worker

Add one entry to the existing `plugins` array:

```ts
{
  resolve: "@mantajs/documents",
  options: {
    private_storage_verified: true,
    max_concurrency: 1,
  },
}
```

The native plugin discovers its Documents module and passes these options to it. Do not add a second Documents entry to `modules`. Keep existing native Redis, workflow and File registrations.

Set `private_storage_verified: true` only after the configured File provider's private-storage behaviour has actually been verified. This setting records that prerequisite; it does not make a public directory private. The example invoice deliberately uses private access.

Keep the same application build, template revisions and plugin configuration on the API and worker. Templates live in `src/documents/` and are compiled by the application build. Export each template declaration from its file. No template or built-in engine registration is needed in `medusa-config.ts`.

In `projectConfig`, keep the native Redis URL and use the application's server/worker mode setting:

```ts
redisUrl: process.env.REDIS_URL,
workerMode: (process.env.MEDUSA_WORKER_MODE || "server") as "server" | "worker",
```

## 4. Add the application server action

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
import { submitDocumentJob } from "@mantajs/documents"
import { invoice } from "../../../../../../documents/invoice"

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
  const document = await submitDocumentJob(req.scope, {
    template: invoice,
    filename: `Northstar invoice ${reference}.pdf`,
    access: "private",
    metadata: { order_id: order.id, customer_id: order.customer_id ?? null },
    source_ref: order.id,
    source_revision: sourceRevision,
    data: {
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
    },
    owner_scope: `merchant:${actorId}`,
    idempotency_key: `invoice:${order.id}:${sourceRevision}:template-1`,
  })

  res.status(202).json({
    document: { id: document.id, status: document.status, filename: document.filename },
  })
}
```

The server reads the selected order and customer. It does not trust prices, customer IDs or template code submitted by a browser. The example uses the order version as its source revision; an application whose other edits do not change that version needs its own frozen snapshot/revision strategy.

For the Northstar Supply fixture, the native order's application metadata contains `document_reference: "NS-1042"`. Other orders use their actual display number unless the application supplies a valid business reference.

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

## 5. Add the order widget button

![Order NS-1042 in Medusa Admin with the application-owned Generate invoice widget.](images/first-invoice-action.png)

The application adds this order widget and its server route. The button requests generation; it does not wait for the PDF to be ready.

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
        Generate invoice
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

This button only requests the invoice and links to its library record. It does not add a list of all order documents or create native module links. The [order-documents recipe](use-cases.md#1-find-the-documents-belonging-to-an-order) explains that separate application integration.

## 6. Build, run and click

![Preview of Northstar invoice NS-1042.pdf generated by this guide’s PDFMake template, for Emma Reed with a EUR 377.00 items subtotal.](images/first-invoice-preview.png)

Result of the template and order data shown in this guide: Emma Reed, Order NS-1042, two Jackets and one Backpack, EUR 377.00 items subtotal.

Migrate and build using the application's normal commands:

```sh
npx medusa db:migrate
npm run build
```

Run the server and worker with the same database, Redis, File settings and application code. For a project whose start command uses Medusa's configured worker mode:

```sh
# Server terminal
MEDUSA_WORKER_MODE=server npm run start
```

```sh
# Worker terminal
MEDUSA_WORKER_MODE=worker npm run start
```

Open an order in Medusa Admin and click **Generate invoice** in your application widget. The 202 response means the request was admitted, not that rendering has finished. Open **View in Documents**, follow the status and click the row when Ready to inspect or download the actual PDF.

For the prepared Northstar Supply data, the result is **Northstar invoice NS-1042.pdf**, with Emma Reed and the illustrative EUR 377.00 items subtotal. A fast generation can already be Ready when the library opens. Repeating the same request for the same source/template revision reuses the saved job; changed inputs need an appropriate new revision/key.

You now have an application button, authoritative server-side data, a business template and an asynchronously generated document in Medusa. Customer downloads, notifications and order-document lists are the next integrations, not hidden features of this first button.
