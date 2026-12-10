# Documents 0.5.0

Use the built-in entries instead of separate provider packages:

## Changes

- One `@mantajs/documents` plugin includes React PDF, PDFMake, PDFme and Excel. Business templates declare their engine, format, version, tags and native layout. An application action imports a template and submits its data. Multiple technologies coexist without listing built-in providers in `medusa-config.ts`.
- Typed project-owned tags classify and filter documents. Generic JSON metadata stores application references independently of rendering input.
- Asynchronous admission, progress, cancellation, retry and persisted workflow continuation share the same job API.
- The native `document.ready` event carries `job_id` and `file_id` after File storage and Ready. Applications can resume a persisted workflow, follow status in a button, or react in a subscriber. Event delivery is at least once; subscriber effects must be idempotent.
- Native File references support authenticated downloads, public URLs and private-provider URLs.
- The Documents Admin provides native search/filter/pagination, live statuses and a combined details/preview drawer. PDF pages scroll continuously; XLSX/CSV previews use read-only worksheet views.
- Public UI components support application-owned buttons and entity widgets. Business templates, Order/Customer relationships and delivery services remain application integrations.
- Requests record typed requester provenance and current request date. Native Admin toasts follow only the initiating user, continue across SPA navigation, and can be disabled. Retry assigns the new initiating actor without changing Created.

## Update provider imports

| Previous import | 0.5.0 import |
| --- | --- |
| `@mantajs/documents-excel` | `@mantajs/documents/providers/excel` |
| `@mantajs/documents-pdfme` | `@mantajs/documents/providers/pdfme` |
| `@mantajs/documents-pdfme/jsx` | `@mantajs/documents/providers/pdfme/jsx` |
| `@mantajs/documents-pdfmake` | `@mantajs/documents/providers/pdfmake` |

Advanced provider factory names remain `createExcelProvider`, `createPdfmeProvider`, `createPdfmeJsxProvider` and `createPdfmakeProvider`. React PDF remains at `/providers/react-pdf`; an explicit renderer module path is optional. Templates and data stay in the application.

## Upgrade an application

1. Back up the document database and File storage together.
2. Install compatible dependencies and follow [installation](https://mantajs.com/docs/medusa-plugins/documents/installation/) for the plugin configuration. Deploy the same application build and retained template versions to API and worker.
3. Run native Medusa migrations. Added requester/date columns are nullable; old jobs keep unknown provenance and existing File/checksum/status. Existing Ready jobs are not announced again.
4. Check admission, Ready/download, a failed request, cancellation/retry and any parent workflow in the application. Verify public/private File access and real roles.
5. Keep existing template versions and source revisions stable. Submit a new idempotency key when changing an intended document.

Business templates are exported application declarations. Stored-template creation returns `410`. Use the asynchronous submission and await steps to generate documents and continue dependent workflows.

See [compatibility](https://mantajs.com/docs/medusa-plugins/documents/compatibility/), [security](https://mantajs.com/docs/medusa-plugins/documents/security/) and [operations](https://mantajs.com/docs/medusa-plugins/documents/operations/) before choosing deployment limits. When reporting an issue, include package/Medusa/provider versions, the document ID, sanitized error code and a reproducible input/template description. Exclude credentials, signatures and private customer data.

## Native execution and large catalogue budgets

Generation uses a native Medusa workflow with capacity guards and fenced File publication. The asynchronous source adapters add server-owned row/cell/image quotas. The isolated ExcelJS adapter adds text-only WorkbookWriter mode and an optional Linux renderer RSS guard. Progressive reading and the XLSX child process already existed. Illustrated XLSX still retains the workbook; the existing PDFKit adapter and React PDF, pdfmake and pdfme template contracts are unchanged. See the [large catalogue recipe](https://mantajs.com/docs/medusa-plugins/documents/recipes/large-catalogue/) for measured limits.
