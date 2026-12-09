# Providers and public extensions

Use `@mantajs/documents` for the job API and import rendering factories from its provider subpaths. One package contains the four main rendering engines. Applications supply their own templates, data and provider registrations.

## Choose a built-in provider

| Import | Factory | Template and output |
| --- | --- | --- |
| `@mantajs/documents/providers/react-pdf` | `createReactPdfProvider` | A trusted compiled React PDF template module. PDF output. |
| `@mantajs/documents/providers/pdfme` | `createPdfmeProvider` | A registered native pdfme JSON template and revision. PDF output. |
| `@mantajs/documents/providers/pdfme/jsx` | `createPdfmeJsxProvider` | A native pdfme JSX callback. PDF output; this is not React PDF JSX. |
| `@mantajs/documents/providers/pdfmake` | `createPdfmakeProvider` | A callback returning a native pdfmake document definition. PDF output. |
| `@mantajs/documents/providers/excel` | `createExcelProvider` | A typed sheets/columns schema. XLSX, or text-only single-sheet CSV. |

React PDF's renderer is resolved when a generation uses it. Its template registration accepts a trusted absolute `modulePath`, optional `exportName`, and optional explicit `rendererModulePath`. Compile application TSX to loadable JavaScript before registering that template path. Other provider factories retain their native authoring formats; no universal React-to-pdfme/pdfmake conversion is performed.

Several providers can expose `pdf` at the same time. Give each instance a unique ID and select it through the request's `provider_id`. Register matching instances/templates on API and worker. See [installation](installation.md) for plugin options.

Use a new template version when its layout or behavior changes. Retrying a job reuses its saved input and template reference, not a private copy of application source code. Template metadata is optional; declare any reviewable variables or source deliberately rather than exposing arbitrary callbacks.

## Declare typed tags

```ts
import { defineDocumentTags, type DocumentTagId, type DocumentJobRequest } from '@mantajs/documents'

export const documentTags = defineDocumentTags([
  { id: 'export', label: 'Export' },
  { id: 'summary', label: 'Summary' },
])
export type ApplicationTag = DocumentTagId<typeof documentTags>
export type ApplicationDocumentRequest = DocumentJobRequest<ApplicationTag>
```

Pass these definitions as the `tags` option and use their IDs in requests. The server validates registration as well as TypeScript call sites. Tags created dynamically elsewhere do not automatically become compile-time union members.

## Implement another provider

```ts
import { writeFile } from 'node:fs/promises'
import type { AsyncDocumentProvider } from '@mantajs/documents'

export const textNoteProvider: AsyncDocumentProvider = {
  id: 'text-note',
  formats: ['txt'],
  mimeTypes: { txt: 'text/plain' },
  validate(input) {
    if (typeof input.message !== 'string') throw new Error('A message is required')
  },
  async generate(context) {
    context.signal.throwIfAborted()
    await writeFile(context.outputPath, String(context.input.message), {
      flag: 'wx', mode: 0o600, signal: context.signal,
    })
    await context.reportProgress({ completed: 1, total: 1, phase: 'rendering' })
    return { path: context.outputPath, mime_type: 'text/plain' }
  },
}
```

`AsyncDocumentProvider` declares `id`, `formats`, `mimeTypes`, optional `templating` and optional `validate(input)`, plus asynchronous `generate(context)`. Validation runs in the worker after admission. The result is a completed artifact path inside the attempt workspace or a readable `stream`, together with the declared MIME type. Return neither a whole-file base64 payload nor a bare Buffer as the artifact contract.

The context provides `input`, `format`, `outputPath`, `workspacePath`, `signal`, `job_id`, `attempt_id`, `container`, `checkpoint`, `reportProgress({ completed, total?, phase? })` and `saveCheckpoint(json)`. Resolve application data through trusted code. Observe cancellation and await progress/checkpoint writes when ordering matters. Checkpoints do not automatically resume a rendering library; the provider decides how to resume or rebuild safely.

Optional `listTemplates()` and `getTemplatePreviewInput(ref, version?, mode?)` expose safe descriptors and server-owned example/layout inputs to the catalogue API. These capabilities are available through the API; no template menu or visual template editor is provided in the Admin.

## Reuse the Admin UI

Import `DocumentReviewDrawer`, `DocumentTags`, `documentRequest`, `documentDownload`, `statusPresentation` and `isDocumentActive` from `@mantajs/documents/ui`. The same entry exports `DocumentRecord`, `DocumentLink` and `DocumentTagDefinition` types. Import `@mantajs/documents/ui/styles.css` for the shared component styles.

`documentRequest<T>(path, method?, body?)` uses native Admin authentication for JSON GET/POST calls; `documentDownload(path)` returns a Blob. The drawer accepts a document, optional action content/link/error/tag definitions and an `onClose` callback. Its PDF and spreadsheet previews are read-only.

The consuming application adds its own buttons, entity widgets and source-specific routes. The generic plugin does not add Order/Customer links, business widgets or a Store download endpoint.

## Advanced adapters and compatibility exports

| Entry | Intended use |
| --- | --- |
| `/providers/pdfkit` | `createPdfKitProvider` accepts an application-supplied PDFKit document factory and template callbacks. PDFKit is an optional application library. |
| `/providers/async-csv` | `createCsvProvider` and exported source types accept an asynchronous row source for streamed CSV. |
| `/providers/async-xlsx` | `createXlsxProvider` accepts an asynchronous row source, plus a trusted workbook module or factory. Image-capable XLSX still retains workbook/archive data in memory. |
| `/providers/pdfmake`, `/providers/exceljs`, `/providers/csv` | The older `PdfmakeDocumentProvider`, `ExceljsDocumentProvider` and `CsvDocumentProvider` classes use the legacy Buffer contract. They are not `AsyncDocumentProvider` registrations. The pdfmake class/default export remains compatible alongside its new factory. |

New integrations use `submitDocumentJob` and the asynchronous factories. Root exports such as `generateDocument`, `generateInputSchema`, `validateData`, `canonical` and the legacy generated-document types remain low-level compatibility utilities; they do not enable a synchronous job mode or auto-register stored templates. Legacy workflow aliases `generateDocumentStep` and `generateDocumentWorkflow` are not the new submission API.

`validateDocumentJobRequest`, `normalizeDocumentMetadata`, `validateJobJson` and `createAsyncProviderRegistry` validate the public request/provider contracts. The exported `processDocumentJob`, `reconcileDocumentJobs` and internal workflow/event constants support worker integration. Normal plugin installation wires those operations; applications should submit work rather than treating a worker entry point as an inline renderer.
