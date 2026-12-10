# Generate a large catalogue from a worker-owned source

Keep the normal template-and-data request for an invoice or another small document. For a large catalogue, `data` contains a small, authorized snapshot reference instead of every product and image. The template's engine opens that source in the worker. The submission API and its JSON limit do not change.

Do not pass a JavaScript stream, an iterator, a database connection, an arbitrary file path or thousands of base64 pictures in the request. Executable source code belongs to the application release that runs on both API and worker.

## Use the existing template contract

The following application template selects the existing asynchronous XLSX engine. `openCatalogueSnapshot` is application code: it must authorize the snapshot for the job's source/owner, verify its immutable revision, and return a `DataSource`. It is not a service automatically installed by Documents.

```ts
import { defineDocumentTemplate } from "@mantajs/documents"
import { createXlsxProvider } from "@mantajs/documents/providers/async-xlsx"
import { openCatalogueSnapshot } from "../catalogue-snapshots"

export const lineSheet = defineDocumentTemplate({
  id: "catalogue-line-sheet",
  version: "1",
  format: "xlsx",
  engine: createXlsxProvider({
    workbookModulePath: require.resolve("exceljs"),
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

The application action still submits a template and JSON data:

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

The action authorizes the source before submission. The source adapter also checks the source access rules appropriate to execution or retry. Tags and metadata do not authorize a snapshot. A retry preserves the saved reference; keep that snapshot available and immutable for the retention period. A saved filter against a changing live catalogue is not a snapshot.

For this illustrated profile, configure the Documents module with `max_concurrency: 1` and a generation deadline large enough for the measured catalogue. The default concurrency of two is not a safe memory reservation for two large workbooks. Give the worker its own process-tree memory and disk limits, while leaving capacity for the API, database and Redis. The renderer's sampled RSS limit does not reserve that memory or account for those other services.

## Read a bounded page at a time

A source returns headers and an `AsyncIterable` of rows. Each row has scalar `values` and, for document-mode XLSX, optional file-backed `images`. The source can supply `total` when it already knows the snapshot count; Documents checks that the produced row count matches it.

Implement the source using a stable cursor and a bounded page, for example 100 products. Query only the fields needed by the export. Yield that page before fetching the next one. Use the supplied `context.signal` in the database, HTTP or file work and close those resources in the iterator's cleanup. The provider stops waiting when cancelled, but cannot terminate arbitrary application promises or synchronous work.

For pictures, prepare small local thumbnails in trusted application code and yield their paths. Check the image content and dimensions before using it. The provider counts the file bytes and validates row/image metadata; it is not an image decoder or a source authorization layer. Keep these files stable until the attempt finishes. Source paging does not help if the source itself first builds an array of 10,000 products or preloads every image.

## Select the rendering mode deliberately

| Output | Provider or mode | Behavior |
| --- | --- | --- |
| Text CSV | `createCsvProvider({ source, limits })` | Writes rows progressively. Images on a shared row source are omitted from CSV. |
| XLSX without pictures | `createXlsxProvider({ mode: "streaming", workbookModulePath, source, limits })` | Uses ExcelJS `WorkbookWriter`, commits each row and disables shared strings. Embedded images are refused. |
| Illustrated XLSX | `createXlsxProvider({ mode: "document", workbookModulePath, source, limits })` | Reads the source progressively and renders in a separate process, but ExcelJS retains the workbook and ZIP structures. |
| Large flowing PDF | Existing PDFKit adapter with an application template | The template can consume its source progressively and write pages to the output stream. Configure the PDF library and qualify its image/page retention. |

Changing `mode` never removes pictures silently. The simple built-in Excel engine still accepts its existing JSON row arrays and has its existing limits; this recipe does not raise them. React PDF, pdfmake and pdfme keep their native layout contracts. A streamed output file does not make their layout trees progressive, and Documents does not silently convert their templates to another engine.

## Set budgets and qualify the actual catalogue

Both asynchronous CSV and XLSX sources use these defaults. Override them in trusted server configuration, not in browser data.

| Source budget | Default |
| --- | --- |
| Rows | 100,000 |
| Columns | 1,024 |
| Bytes in a scalar cell | 1 MiB |
| Encoded bytes in a row | 8 MiB |
| Encoded source bytes, excluding image file contents | 256 MiB |
| Image placements | 10,000 |
| Bytes in one image file | 512 KiB |
| Cumulative image file bytes, counted per placement | 256 MiB |

These are source admission budgets, not a formula for renderer memory. The illustrated workbook example above uses stricter thumbnail limits. Its 10,000-image configuration is a target to qualify on the application's real data, not a universal capacity guarantee.

`maxOldSpaceSizeMb` limits the isolated Node heap, which excludes some buffers and native allocations. On Linux, optional `maxRssMb` samples the isolated renderer's RSS using `/proc`; the default sampling interval is 100 ms. The provider terminates and reaps a renderer observed above that budget. Allocation can overshoot between samples. The guard covers that renderer process, not arbitrary descendants or the whole worker. Configure an OS/container process-tree memory limit and enough temporary disk for the application. An unsupported platform refuses the optional RSS guard instead of pretending to enforce it.

Qualify the complete path with representative image sizes, template, storage and concurrent jobs: all product IDs and image-to-row associations, maximum process-tree memory, temporary disk, output size, cancellation during source and archive work, and worker loss/retry. Reduce concurrency, thumbnail sizes or split the output into several documents when the budget is insufficient. A checkpoint does not automatically make ExcelJS or a PDF library resume in the middle of a file.
