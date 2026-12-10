# Generate a large XLSX or PDF catalogue

Submit a small immutable snapshot reference, then read products and thumbnail files in bounded pages on the worker.

## Keep the template-and-data request

Use the normal JSON request for small documents. For a large catalogue, data contains an authorized snapshot reference and revision. The application owns the source service, business permissions and immutable data. Never submit the entire catalogue, base64 images, streams, iterators, database connections or client-selected file paths.

**src/documents/catalogue-line-sheet.ts**

```ts
import { defineDocumentTemplate } from "@mantajs/documents"
import { createXlsxProvider } from "@mantajs/documents/providers/async-xlsx"
import { openCatalogueSnapshot } from "../catalogue-snapshots"

export const lineSheet = defineDocumentTemplate({
  id: "catalogue-line-sheet",
  version: "1",
  format: "xlsx",
  engine: createXlsxProvider({
    workbookModulePath: require.resolve("@mantajs/documents/providers/excel/workbook"),
    mode: "document",
    maxOldSpaceSizeMb: 512,
    maxRssMb: 1024,
    rssPollIntervalMs: 100,
    limits: {
      maxRows: 10_000,
      maxImages: 10_000,
      maxImageBytes: 64 * 1024,
      maxImageBytesTotal: 192 * 1024 * 1024,
    },
    source: openCatalogueSnapshot,
  }),
})
```

This example resolves the package-owned ExcelJS runtime through its public workbook entry and uses the existing asynchronous adapter in illustrated document mode. Set Documents max_concurrency to 1 and qualify the deadline, temporary disk and OS/container process-tree memory budget. A sampled 1024 MiB renderer guard is an example termination threshold, not a memory reservation.

**Authorized server action**

```ts
await submitDocumentJob(container, {
  template: lineSheet,
  data: { snapshot_ref: snapshot.id, snapshot_revision: snapshot.revision },
  owner_scope: authorizedOwnerScope,
  source_ref: snapshot.id,
  source_revision: snapshot.revision,
  idempotency_key: requestKey,
  access: "private",
})
```

Authorize the snapshot before admission and check the execution/retry access rules in the source service. Keep the revision and template immutable for the request retention period. Tags, metadata and source_ref are descriptive fields, not authorization. A retry preserves the saved reference.

## Read 100 products per page

Implement and register the application-owned catalogueSnapshots service described below; Documents does not install it. Snapshot creation materializes ordered product IDs, scalar values and immutable thumbnail files. openAuthorizedForJob validates the job/reference/revision pair and returns a handle whose close method is safe even before iteration. readPage uses immutable keyset ordering and returns at most 100 records; all image paths belong to trusted application storage.

**src/catalogue-snapshots.ts**

```ts
import type { OpenDataSource } from "@mantajs/documents/providers/async-xlsx"

type Product = {
  id: string; sku: string; name: string; price: number
  thumbnail: { path: string; extension: "png" | "jpeg" }
}
// Application-owned contract; readPage uses immutable keyset ordering by id.
export interface CatalogueSnapshots {
  openAuthorizedForJob(input: {
    jobId: string; ref: string; revision: string; signal: AbortSignal
  }): Promise<{
    total: number
    readPage(input: { after?: string; take: number; signal: AbortSignal }): Promise<Product[]>
    close(): Promise<void>
  }>
}

export const openCatalogueSnapshot: OpenDataSource = async (context) => {
  // A custom engine receives the submitted data as context.input.
  const { snapshot_ref: ref, snapshot_revision: revision } = context.input
  if (typeof ref !== "string" || typeof revision !== "string") {
    throw new Error("An immutable catalogue reference and revision are required")
  }
  context.signal.throwIfAborted()
  const store = context.container.resolve<CatalogueSnapshots>("catalogueSnapshots")
  const snapshot = await store.openAuthorizedForJob({
    jobId: context.job_id, ref, revision, signal: context.signal,
  })
  return {
    columns: ["Image", "Product ID", "SKU", "Product", "Price (EUR)"],
    total: snapshot.total,
    rows: (async function* () {
      let after: string | undefined
      try {
        for (;;) {
          context.signal.throwIfAborted()
          const page = await snapshot.readPage({ after, take: 100, signal: context.signal })
          if (page.length > 100) throw new Error("Snapshot page exceeds its budget")
          if (!page.length) break
          for (const product of page) {
            context.signal.throwIfAborted()
            if (after !== undefined && product.id <= after) throw new Error("Unstable snapshot order")
            yield {
              values: [null, product.id, product.sku, product.name, product.price],
              images: [{ ...product.thumbnail, column: 0, width: 160, height: 120 }],
            }
            after = product.id
          }
        }
      } finally {
        await snapshot.close()
      }
    })(),
  }
}
```

The pull iterator fetches the next page only after the current page is consumed. The isolated XLSX adapter also waits for its child transport. The application service must propagate context.signal to cancellable database/network operations, close cursors and connections in cleanup, and bound cleanup time. Keep snapshot opening free of long-lived resources before iteration, or provide abort cleanup before the first row. Do not preload all images or start detached downloads. Prepare validated small thumbnails, for example 160 × 120 PNG/JPEG files, and retain them until the attempt finishes.

## Choose the ExcelJS mode

Illustrated XLSX uses mode: "document": source reads are progressive, but ExcelJS retains workbook and ZIP structures. Text-only XLSX uses mode: "streaming": WorkbookWriter commits each row with shared strings disabled and rejects any image placement. Give the text template a source without images. CSV writes values progressively and omits image placements. The built-in simple Excel JSON layout retains its existing limits.

## Reuse the existing PDFKit adapter

PDFKit remains an optional application library and its adapter is unchanged. This excerpt uses the same source with an application flowing layout and unbuffered previous pages. React PDF, pdfmake and pdfme templates keep their existing authoring contracts. Install it in the consuming application with `npm install pdfkit` and `npm install --save-dev @types/pdfkit`. The example places five products per A4 page.

**src/documents/catalogue-pdf.ts**

```ts
import PDFDocument from "pdfkit"
import { stat } from "node:fs/promises"
import { createPdfKitProvider } from "@mantajs/documents/providers/pdfkit"
import { defineDocumentTemplate } from "@mantajs/documents"
import { openCatalogueSnapshot } from "../catalogue-snapshots"

const cataloguePdfEngine = createPdfKitProvider({
  createDocument: () => new PDFDocument({ autoFirstPage: false, bufferPages: false, compress: true }),
  templates: {
    catalogue: async (document, data, context) => {
      if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Invalid snapshot data")
      const source = await openCatalogueSnapshot({ ...context, input: data })
      let completed = 0
      let imageBytes = 0
      for await (const row of source.rows) {
        context.signal.throwIfAborted()
        if (completed >= 10_000) throw new Error("PDF row budget exceeded")
        const image = row.images?.[0]
        if (image) {
          const bytes = (await stat(image.path)).size
          imageBytes += bytes
          if (bytes > 64 * 1024 || imageBytes > 192 * 1024 * 1024) throw new Error("PDF image budget exceeded")
        }
        if (completed % 5 === 0) document.addPage({ size: "A4", margin: 30 })
        const top = 50 + (completed % 5) * 145
        document.fontSize(9).text(String(row.values[1]), 30, top, { width: 300, lineBreak: false })
        document.text(String(row.values[2]), 30, top + 18, { width: 300, lineBreak: false })
        document.text(String(row.values[3]), 30, top + 36, { width: 300, lineBreak: false })
        document.text(String(row.values[4]), 30, top + 54, { width: 300, lineBreak: false })
        if (image) document.image(image.path, 400, top, { width: 160, height: 120 })
        // Yield to the existing adapter's file consumer, checking abort while waiting.
        while (document.readableLength > 1024 * 1024) {
          context.signal.throwIfAborted()
          await new Promise<void>(resolve => setTimeout(resolve, 1))
        }
        if (++completed % 100 === 0) {
          await context.reportProgress({ completed, total: source.total, phase: "rendering" })
          await new Promise<void>(resolve => setImmediate(resolve))
        }
      }
    },
  },
})
export const cataloguePdf = defineDocumentTemplate({
  id: "catalogue-pdf", version: "1", format: "pdf", engine: cataloguePdfEngine,
})
```

Submit cataloguePdf with data: { templateRef: "catalogue", data: { snapshot_ref, snapshot_revision } } and the same trusted owner/source controls. The adapter pipelines the PDFKit stream into the attempt file with cancellation, then destroys it on failure. Synchronous drawing calls do not automatically respect output backpressure. The example waits when the readable queue exceeds 1 MiB, checks abort while waiting and caps rows and thumbnail bytes. One product may overshoot the queue threshold. Internal caches and native allocations still require process-tree RSS qualification and an OS budget; XLSX child RSS settings do not govern PDFKit. Validate scalar fields and bound their bytes in the snapshot service.

## Bound the source and renderer

Trusted CSV/XLSX source defaults are 100,000 rows, 1,024 columns, 1 MiB per scalar cell, 8 MiB per encoded row, 256 MiB encoded source excluding image files, 10,000 image placements, 512 KiB per image and 256 MiB cumulative image bytes counted per placement. Override them in server configuration. These source quotas do not predict renderer memory.

maxOldSpaceSizeMb caps the isolated Node heap, excluding some buffers/native allocations. On Linux, maxRssMb samples the renderer through /proc, normally every 100 ms; it terminates and reaps a renderer observed above budget, with possible overshoot between samples. It does not cover descendants or other services. Unsupported platforms reject the optional guard. If a live renderer cannot be sampled reliably, the guard fails the generation and terminates the renderer; an unreadable sample does not disable the configured budget. Qualify maximum process-tree memory, output/disk size, concurrency, source/archive cancellation and worker loss/retry. Reduce thumbnails, concurrency or split documents when the budget is insufficient. Checkpoints do not resume a renderer mid-file automatically.

## Measured boundaries

A local engine comparison used 10,000 distinct 160 × 120 PNG images totaling 163,819,181 bytes. Illustrated XLSX peak RSS changed from about 982 to 976 MiB; PDFKit from 309 to 305 MiB. Illustrated XLSX remains near 1 GiB. Text XLSX changed from 462 to 332 MiB with WorkbookWriter. Paging and isolated XLSX rendering already existed; source quotas, the RSS guard and text-only WorkbookWriter are the additions. These are workload-specific measurements, not universal capacity guarantees.

A separate native catalogue validation generated 10,000 products/images from a 204-byte persisted input, read 100 pages and produced an approximately 165 MB XLSX with every product/image association checked. It does not qualify general HTTP/Admin throughput or production use.

## Download the stored File

Return the admitted document ID, follow status and use the authenticated [download endpoint](https://docs.mantajs.com/docs/medusa-plugins/documents/api/) after Ready. The browser receives a stored Medusa File, never a worker path. For a customer route, enforce [application ownership checks](https://docs.mantajs.com/docs/medusa-plugins/documents/recipes/customer-download/). Requester attribution and optional requester-only completion toasts apply to these jobs too.
