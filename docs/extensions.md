# Templates, rendering engines and extensions

A template is a business document: an invoice, catalogue, packing slip or price list. Its declaration keeps the layout, rendering technology, output format, version and default tags together. An application action imports that template and submits its data.

## Declare a business template

Create `src/documents/invoice.ts`:

```ts
import { defineDocumentTemplate, submitDocumentJob } from "@mantajs/documents"

export const invoice = defineDocumentTemplate({
  id: "invoice",
  version: "1",
  engine: "pdfmake",
  format: "pdf",
  tags: [{ id: "invoice", label: "Invoice" }],
  layout: (data) => ({ content: [{ text: String(data.reference) }] }),
})

// In an authorized server action:
// await submitDocumentJob(container, {
//   template: invoice,
//   data: { reference: "NS-1042" },
//   owner_scope: "merchant:authorized-actor",
//   idempotency_key: "invoice:NS-1042:1",
// })
```

Export declarations from `.ts` or `.tsx` files under `src/documents/`. Deploy the same application build to API and worker processes. The standard application build compiles those files. Keep older template versions available for queued requests and retries.

| Declaration | Type | Presence | Meaning |
| --- | --- | --- | --- |
| `id` | `string` | Required | Stable business template identifier. |
| `version` | `string` | Optional | Immutable layout revision; defaults to `"1"`. |
| `engine` | `BuiltinDocumentEngine \| AsyncDocumentProvider` | Required | `"react-pdf"`, `"pdfmake"`, `"pdfme"`, `"excel"`, or a custom `AsyncDocumentProvider` object. |
| `format` | `string` | Required | Output supported by that engine, such as `pdf`, `xlsx` or `csv`. |
| `layout` | `Engine-native callback or schema` | Required for built-in engines | Engine-native callback or schema. |
| `tags` | `readonly DocumentTagDefinition[]` | Optional | Default tag definitions with `id` and `label`. A request can override the default selection with tag IDs. |
| `engine_options` | `Native engine options` | Optional | Optional native engine options, such as fonts or size limits. Excludes provider `id`, `templates` and `templateMetadata`. |
| `metadata` | `TemplateMetadata` | Optional | Optional safe template description and example/layout preview metadata. Separate from generated-document metadata. |

An invoice can use PDFMake while a catalogue uses React PDF and a workbook uses Excel in the same application. The submission does not select a rendering engine or duplicate the template's format and tags. `filename` defaults to the template ID plus its format extension; supply a business filename when useful.

Each engine keeps its own authoring language. See the [engine guides](providers/index.md). Use a new version when layout or behavior changes; saved requests retain a version reference, not a private copy of application code. Duplicate template identities and unknown engines are configuration errors. The saved rendering fingerprint covers the template identity, engine, format, layout and engine options; editorial tags and metadata are excluded. It detects differences in those declared rendering fields, not changes to imported helpers or the complete build. Keep versions immutable and deploy the same application build to API and worker.

### Template metadata fields

| Field | Type | Presence | Purpose |
| --- | --- | --- | --- |
| `name, description` | `string` | Optional | Safe catalogue text. |
| `variables` | `{ name: string; type?: string; required?: boolean; description?: string }[]` | Optional | Describes expected application data. |
| `sections` | `{ name: string; description?: string }[]` | Optional | Describes layout sections. |
| `layout, definition` | `unknown` | Optional | JSON-compatible layout descriptions exposed in the catalogue. |
| `source` | `{ language: string; code: string }` | Optional | Source text exposed in the catalogue. |
| `exampleData` | `Record<string, unknown>` | Optional | Server-side data for the example preview. |
| `structureData` | `Record<string, unknown>` | Optional | Server-side input for the layout preview. |

## Compose a persisted workflow

`documentJobRequest(template, { data, owner_scope, idempotency_key, ... })` produces a JSON-safe `DocumentJobRequest` for `submitDocumentJobStep({ request })`. Prepare that request in trusted server code before invoking a persisted workflow. Pass serializable requests into workflow inputs; template callbacks belong in application files.

Follow submission with `awaitDocumentJobStep({ job_id: job.id })` when the next application step needs the finished File. See [the workflow recipe](recipes/workflow-after-ready.md#add-wait).

## Additional tag definitions

Templates declare their own default tags. Applications can also define shared tags with `defineDocumentTags` and pass those definitions in the plugin's `tags` option. `DocumentTagId<typeof definitions>` preserves the IDs in TypeScript. Tag IDs describe documents; they never grant business access.

## Implement another provider

An additional engine implements `AsyncDocumentProvider`. A business template can use that object as its `engine`; `layout` remains the engine's own authoring contract. Existing integrations can also register providers explicitly through the advanced `options.providers` array and submit the lower-level `provider_id`, `format` and `input` request. The example below uses a custom engine with a business template. Its layout supplies the prefix and its request data supplies the message.

```ts
import { writeFile } from 'node:fs/promises'
import { defineDocumentTemplate, type AsyncDocumentProvider } from '@mantajs/documents'

function readPrefix(layout: unknown): string {
  if (!layout || typeof layout !== 'object' || !('prefix' in layout) || typeof layout.prefix !== 'string') {
    throw new Error('A text layout prefix is required')
  }
  return layout.prefix
}

export const textNoteProvider: AsyncDocumentProvider = {
  id: 'text-note',
  formats: ['txt'],
  mimeTypes: { txt: 'text/plain' },
  validate(data, _format, template) {
    if (typeof data.message !== 'string') throw new Error('A message is required')
    readPrefix(template)
  },
  async generate(context) {
    context.signal.throwIfAborted()
    await writeFile(context.outputPath, readPrefix(context.template) + String(context.input.message), {
      flag: 'wx', mode: 0o600, signal: context.signal,
    })
    await context.reportProgress({ completed: 1, total: 1, phase: 'rendering' })
    return { path: context.outputPath, mime_type: 'text/plain' }
  },
}

export const salesNote = defineDocumentTemplate({
  id: 'sales-note', version: '1', engine: textNoteProvider, format: 'txt',
  layout: { prefix: 'Northstar Supply: ' },
})
```

`AsyncDocumentProvider` declares `id`, `formats`, `mimeTypes`, optional `templating` and optional `validate(data, format?, template?)`, plus asynchronous `generate(context)`. For template-first submission, validation runs at admission and again in the worker. The third argument is the trusted declared layout. Existing lower-level provider requests retain worker validation. The result is a completed artifact path inside the attempt workspace or a readable `stream`, together with the declared MIME type. Return neither a whole-file base64 payload nor a bare Buffer as the artifact contract.

For a custom template engine, `context.input` is the submitted `data` and `context.template` is the declaration's trusted `layout`. The layout is resolved from application code and is never persisted as request data. The engine receives the layout, not the whole template declaration.

The context also provides `format`, `outputPath`, `workspacePath`, `signal`, `job_id`, `attempt_id`, `container`, `checkpoint`, `reportProgress({ completed, total?, phase? })` and `saveCheckpoint(json)`. Resolve application data through trusted code. Observe cancellation and await progress/checkpoint writes when ordering matters. Checkpoints do not automatically resume a rendering library; the provider decides how to resume or rebuild safely.

Optional `listTemplates()` and `getTemplatePreviewInput(ref, version?, mode?)` expose safe descriptors and server-owned example/layout inputs to the catalogue API. These capabilities are available through the API; no template menu or visual template editor is provided in the Admin.

## Reuse the Admin UI

Import `DocumentReviewDrawer`, `DocumentTags`, `documentRequest`, `documentDownload`, `statusPresentation` and `isDocumentActive` from `@mantajs/documents/ui`. The same entry exports `DocumentRecord`, `DocumentLink` and `DocumentTagDefinition` types. Import `@mantajs/documents/ui/styles.css` for the shared component styles.

`documentRequest<T>(path, method?, body?)` uses native Admin authentication for JSON GET/POST calls; `documentDownload(path)` returns a Blob. The drawer accepts a document, optional action content/link/error/tag definitions and an `onClose` callback. Its PDF and spreadsheet previews are read-only.

The consuming application adds its own buttons, entity widgets and source-specific routes. The generic plugin does not add Order/Customer links, business widgets or a Store download endpoint.

## Advanced adapters and compatibility exports

| Entry | Intended use |
| --- | --- |
| `/providers/pdfkit` | `createPdfKitProvider` accepts an application-supplied PDFKit document factory and template callbacks. PDFKit is an optional application library. |
| `/providers/async-csv` | `createCsvProvider` accepts an asynchronous row source with server-owned `limits`; CSV omits image placements. |
| `/providers/async-xlsx` | `createXlsxProvider` accepts an asynchronous source and server-owned `limits`. Isolated `mode: "streaming"` commits rows and refuses images; `mode: "document"` preserves illustrated workbooks and can sample renderer RSS on Linux. A trusted workbook factory remains supported for document mode. |
| `/providers/excel/workbook` | Package-owned ExcelJS runtime for isolated custom XLSX adapters. Pass `require.resolve("@mantajs/documents/providers/excel/workbook")` as `workbookModulePath`; it supports document and text-only streaming modes. |
| `/providers/pdfmake`, `/providers/exceljs`, `/providers/csv` | The older `PdfmakeDocumentProvider`, `ExceljsDocumentProvider` and `CsvDocumentProvider` classes use the legacy Buffer contract. They are not `AsyncDocumentProvider` registrations. The pdfmake class/default export remains compatible alongside its new factory. |

New integrations submit a business template with `submitDocumentJob`. The asynchronous provider factories remain available for advanced engine integration. Root exports such as `generateDocument`, `generateInputSchema`, `validateData`, `canonical` and the legacy generated-document types remain low-level compatibility utilities; they do not enable a synchronous job mode or auto-register stored templates. The workflow entry exports `submitDocumentJobStep` and `awaitDocumentJobStep` for admission and durable waiting.

`validateDocumentJobRequest`, `normalizeDocumentMetadata`, `validateJobJson` and `createAsyncProviderRegistry` validate the public request/provider contracts. The exported `processDocumentJob`, `reconcileDocumentJobs` and internal workflow/dispatch constants support worker integration. Normal plugin installation wires those operations; applications should submit work rather than treating a worker entry point as an inline renderer.

## Add a widget to Documents

The Documents page exposes the native Medusa injection zone `documents.list`. Add an application widget with `defineWidgetConfig({ zone: "documents.list" })`. Import `DocumentsListWidgetData` from `@mantajs/documents/admin-injection-zones` to register the zone’s types.

| Widget data | Type | Use |
| --- | --- | --- |
| `data.refreshDocuments` | `() => Promise<void>` | Refresh the current list after your application action submits a document. |

The [first document guide](installation.md) contains a complete button and server-action example. Widgets, business templates and their generation actions belong to the application. Medusa Admin users can arrange widgets through native layout controls.

## Optional commerce classification

A consuming server may register `documentCommerceAccess` in its request container, implementing `DocumentCommerceAccess` from `@mantajs/documents/lib/document-commerce`. `jobFilter(segment)` returns a nonempty native ORM predicate applied before list/count pagination. `assertJobScope({ job, segment })` checks the same predicate for a direct ID and throws Not Found on the opposite segment. Segments are `personal` and `company`. This hook classifies jobs; native merchant/owner authorization remains separate. Documents itself imports no Core package and performs no Core capability request.

The Manta host resolves order-owned jobs through durable Core order context and placement records, including pending Company placement. It never trusts a Company ID in editable document input or metadata. A host must register consistent list and ID predicates; it cannot return an empty predicate to disable segmentation.

Admin routes `/documents` and `/documents/:id` are generic and own the native Documents menu entry. Optional `/b2b/documents` adapters have no native menu entry. The shared view preserves its base for details, return navigation, preview and actions. `DocumentRequestOptions.documentsBasePath` may explicitly select `/documents` or `/b2b/documents`; otherwise the requester origin is captured before asynchronous admission/UI work. Completion actions keep that captured origin across later navigation. `DocumentsListWidgetData` additionally provides `commerceSegment` and `apiBase`; generic creation widgets should not fabricate Company context on a Company page.
