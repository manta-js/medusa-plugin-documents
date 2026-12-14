# Documents 0.6.3 — local candidate

Documents 0.6.3 targets exactly Medusa 2.23.1 and Medusa UI 4.3.1. This candidate is not published. Its native npm lock, types, lint, unit tests, Medusa build, archive and application qualification must pass before promotion. Do not install the public 0.6.2 package into this profile by bypassing its peers.

## Candidate changes

- Align the development and peer dependency profiles with Medusa 2.23.1 and UI 4.3.1 without widening the supported version range.
- Retain the document APIs, engines, bundled patched ExcelJS runtime and third-party notices.

The release approval for 0.6.2 does not qualify 0.6.3. No new release approval is recorded until the exact candidate has been verified.

## Current public release

# Documents 0.6.2

Documents 0.6.2 provides asynchronous PDF, Excel and CSV generation for Medusa. Install `@mantajs/documents@0.6.2` and follow the setup guide below.

## Changes in 0.6.2

- The npm archive includes the patched ExcelJS runtime dependency closure through standard `bundleDependencies`. Install from npm; GitHub distributes source code.
- Custom isolated XLSX adapters resolve the package-owned runtime with `require.resolve("@mantajs/documents/providers/excel/workbook")` for `workbookModulePath`.
- Rendering engines, native template contracts and asynchronous document APIs are unchanged.

## Document generation

- Generation uses one native Medusa workflow, `manta-document-execution`, with `manta-document-execute` and `manta-document-finalize` steps. PostgreSQL capacity guards and attempt ownership protect rendering and File publication. `submitDocumentJob`, `submitDocumentJobStep` and `awaitDocumentJobStep` remain the application APIs.
- The PDF and Excel engines are unchanged: React PDF, PDFMake, PDFme and ExcelJS keep their native template contracts. Business templates declare their engine, format, version, tags and layout; application actions submit the template and its data. The existing optional PDFKit adapter also remains unchanged.
- Asynchronous catalogue sources add server-owned row/cell/image quotas. The isolated ExcelJS adapter adds text-only `WorkbookWriter` mode and an optional Linux renderer RSS guard. Progressive reading and the XLSX child process already existed. Illustrated XLSX still retains the workbook and remains near 1 GiB on the measured 10,000-image workload.
- Admission, progress, cancellation, retry and durable parent-workflow waiting use the same job API. After File storage and Ready, `document.ready` carries `job_id` and `file_id`; application subscribers must make their effects idempotent because delivery is at least once.
- The native Documents Admin provides search, filters, pagination, status and read-only previews. Requests retain `requested_by` and `requested_at`; optional completion toasts follow only the initiating user across Admin navigation. Retry records its new requester without changing Created.

## Current engine entries

All built-in engines belong to `@mantajs/documents`. Business templates select an engine without a provider list in `medusa-config.ts`. Advanced application integrations can use these public entries.

| Engine | Public entry |
| --- | --- |
| React PDF | `@mantajs/documents/providers/react-pdf` |
| PDFMake | `@mantajs/documents/providers/pdfmake` |
| PDFme | `@mantajs/documents/providers/pdfme` |
| PDFme JSX | `@mantajs/documents/providers/pdfme/jsx` |
| Excel and CSV | `@mantajs/documents/providers/excel` |

Templates, data sources, business permissions, Order/Customer relationships and delivery actions belong to the application. See [extensions](https://docs.mantajs.com/docs/medusa-plugins/documents/extensions/) for custom engines and the existing PDFKit adapter.

## Prepare a fresh installation

1. Install `@mantajs/documents@0.6.2` in your Medusa application with npm.
2. Follow [installation](https://docs.mantajs.com/docs/medusa-plugins/documents/installation/) to configure a compatible Medusa application, native durable workers and File storage. Deploy the same application build and template versions to API and worker.
3. Run native Medusa migrations to create the document job tables. Configure private File isolation and native Admin permissions before accepting requests.
4. Verify admission, Ready/download, a failed request, cancellation/retry, requester-only toasts and any dependent parent workflow. Check public/private File access with the application’s actual roles.
5. Keep template versions and source revisions immutable for the retention period of saved requests. Back up document records and File objects together.

## Generate a large catalogue

Follow the [large XLSX/PDF catalogue recipe](https://docs.mantajs.com/docs/medusa-plugins/documents/recipes/large-catalogue/) for a small authorized snapshot reference, immutable 100-product pages, file-backed thumbnails and explicit source, renderer and OS budgets. The RSS guard terminates an observed over-budget renderer; it does not make an illustrated workbook fit within 1 GiB.

Review [compatibility](https://docs.mantajs.com/docs/medusa-plugins/documents/compatibility/), [security](https://docs.mantajs.com/docs/medusa-plugins/documents/security/) and [operations](https://docs.mantajs.com/docs/medusa-plugins/documents/operations/) before choosing deployment limits. Report issues with package/Medusa/engine versions, the document ID, a sanitized error code and a reproducible template/input description. Exclude credentials, signatures and private customer data.
