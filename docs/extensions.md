# Providers and application templates

Documents orchestrates generation. A provider interprets its own opaque `input`. No business templates, product layouts, invoices, offer templates, or template editor are supplied by Documents. The application owns rendering dependencies and template code. Register the same providers on server and worker.

## Generic contract

```ts
import { writeFile } from 'node:fs/promises';
import type { AsyncDocumentProvider } from '@mantajs/documents';
const provider: AsyncDocumentProvider = {
  id: 'my-format',
  formats: ['txt'],
  mimeTypes: { txt: 'text/plain' },
  async generate(ctx) {
    // ctx.input is small JSON; resolve large datasets using trusted app code.
    // Observe ctx.signal; await progress/checkpoint updates.
    await writeFile(ctx.outputPath, 'Example\n', {signal: ctx.signal});
    return { path: ctx.outputPath, mime_type: 'text/plain' };
  },
};
```

The returned path must be inside the current attempt workspace. Return a completed file or a readable stream, never a required whole-document Buffer/base64 payload. The engine owns upload, SHA256, byte limit and final publication. `validate(input)` is optional and runs in the worker: provider validation must not delay HTTP admission. Rejected input produces a failed job.

`ctx` includes `input`, `format`, `outputPath`, `workspacePath`, `signal`, `job_id`, `attempt_id`, `container`, `checkpoint`, `reportProgress({completed,total?,phase?})` and `saveCheckpoint(json)`. Progress and checkpoints are bounded JSON, not document bytes. Checkpointing does not automatically resume a PDF: the provider decides whether to resume its source/materialized parts or safely rebuild from a frozen source revision. No incomplete file becomes ready.

Providers are trusted server code, not a sandbox. Never allow an HTTP value to choose a module path, arbitrary file path, URL or executable. Template registration keys may select only predefined application code. Module paths below are configuration, not request data.

## PDFKit

Install PDFKit in the consuming application. For TypeScript, also install `@types/pdfkit` as an application development dependency. Documents does not import or install either package for you.

```ts
import PDFDocument from 'pdfkit';
import { createPdfKitProvider } from '@mantajs/documents/providers/pdfkit';
const pdf = createPdfKitProvider({
  createDocument: () => new PDFDocument(),
  templates: { report: async (doc, data, ctx) => {
    const fields: Record<string, unknown> = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    doc.text(String(fields.title ?? 'Report'));
    // App-owned data source may page records/images here.
    await ctx.reportProgress({completed: 1, total: 1});
  } },
});
// input: {templateRef:'report', data:{title:'Example'}}
```

The adapter streams PDFKit output into the attempt file with backpressure. Application callbacks must yield to Node and observe `ctx.signal`. CPU-bound synchronous application code can block its worker; use process isolation when that behavior is possible.

## React PDF

React PDF templates may be ESM JavaScript or the standard CommonJS output of a compiled TS/TSX application. Both default and explicit named exports are supported; the template must export a callable function.

Install `react` and `@react-pdf/renderer` in the app. Compile the application's template to a loadable JavaScript module that exports an async/default function `(data, {reportProgress}) => ReactElement`. Register its absolute module path and the installed renderer's entry point:

```ts
import { createReactPdfProvider } from '@mantajs/documents/providers/react-pdf';
const pdf = createReactPdfProvider({
  maxOldSpaceSizeMb: 512,
  templates: { report: {
    modulePath: '/srv/app/dist/document-templates/report.js',
    rendererModulePath: require.resolve('@react-pdf/renderer'),
  } },
});
// input: {templateRef:'report', data:{source_ref:'frozen-export-123'}}
```

For example, the consuming application's own `report.tsx` can export this function. Compile it with the application's normal TSX build before registering its emitted JavaScript path; Documents does not compile TSX or choose its layout.

```tsx
export default async function Report(data: unknown) {
  const { Document, Page, Text } = await import('@react-pdf/renderer');
  const title = data && typeof data === 'object' && 'title' in data
    ? String(data.title) : 'Report';
  return <Document><Page><Text>{title}</Text></Page></Document>;
}
```

The dynamic import also works when a standard Medusa Node16 TypeScript configuration emits CommonJS while the installed React PDF renderer is ESM. Use the emitted path and module format of the application; do not rename CommonJS output to `.mjs`.

Await `reportProgress(...)` when source progress must be persisted before continuing. The adapter coalesces unawaited bursts and keeps IPC/SQL progress bounded; it does not queue an unbounded write per call.

Rendering runs in a child process, with a V8 heap limit and forced termination on cancellation. This limit is not a total RSS limit: native/image memory also counts. Set process/container memory limits. React PDF builds a layout tree; a data iterator alone does not make its memory use constant. The application template loads its own trusted data source; container services are not serialized into the child.

## CSV and XLSX

Both accept a configured asynchronous source function. No PDF template is involved. Source result: `{columns, rows}`, where `rows` is an async iterable of `{values, images?}`. See exported source types for column/cell/image fields. `values` are scalar cells; images are trusted local file references supplied by source code.

```ts
import { createCsvProvider } from '@mantajs/documents/providers/async-csv';
import type { OpenDataSource } from '@mantajs/documents/providers/async-csv';
import { createXlsxProvider } from '@mantajs/documents/providers/async-xlsx';
const applicationSource: OpenDataSource = async (ctx) => ({
  columns: ['Reference', 'Quantity'],
  rows: (async function* () {
    ctx.signal.throwIfAborted();
    yield {values: ['example', 2]};
  })(),
});
const csv = createCsvProvider({source: applicationSource});
const xlsx = createXlsxProvider({
  source: applicationSource,
  workbookModulePath: require.resolve('exceljs'),
  maxOldSpaceSizeMb: 512,
});
```

CSV emits incrementally with escaping and spreadsheet-formula protection. XLSX supports image file paths. Use isolated `workbookModulePath` mode for cancellation during archive compression; alternatively inject `createWorkbook` for controlled same-process rendering. ExcelJS's image-capable workbook retains metadata and internally buffers the final ZIP: **XLSX is not constant-memory**, even with a paged source. The streaming ExcelJS writer does not support images. Qualify your image sizes, row count and memory profile.

Replace the example row with the application's revisioned asynchronous iterator. For an illustrated XLSX row, add `images:[{path:trustedThumbnailPath,extension:'png',column:0,width:160,height:120}]` alongside `values`. `column` is zero-based; the adapter reserves row zero for headings. Only trusted source code supplies local image paths. The engine's HTTP input should carry a small source reference, not these local paths or image bytes.

## Other formats

Register another `AsyncDocumentProvider` with its own unique id, extensions and MIME mapping. The engine has no PDF, spreadsheet, template or business-schema assumptions. A provider can generate an image, text, archive or another format using an app-owned library.
