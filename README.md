# Generate PDF, Excel and CSV documents in Medusa

Documents is a Medusa plugin that adds a document generation engine to your commerce backend. Generate PDF files, Excel workbooks (XLSX) and CSV exports from your own templates and business data.

[Online documentation](https://mantajs.com/docs/medusa-plugins/documents/) · [Documentation en français](https://mantajs.com/fr/docs/medusa-plugins/documents/) · [Medusa plugins](https://mantajs.com/docs/medusa-plugins/)

Building document generation into a store means handling more than the file itself: processing requests, tracking progress, retrying failures, storing files and making the results available to your team. Documents brings that work together inside Medusa, with one extensible engine and a dashboard to follow every document.

Install it in your Medusa project, choose your rendering engines and connect your templates and data. Documents works independently of Manta's B2B packages. You can also add providers for other document formats as your needs grow.

**[Generate your first invoice](docs/installation.md)**

## Generate the documents your business needs

**Prepare an invoice or quote.** Use your own layouts and the amounts supplied by your application. Give the sales team a document they can find again, rather than a file detached from the work that produced it.

**Help the warehouse prepare the order.** Generate a packing slip from the items and packing information your application provides. Keep the document's progress visible while the team continues its work.

**Prepare shipping paperwork.** Render a shipping label or US customs document from validated shipment, carrier or declaration data. Your application remains responsible for obtaining the right data and satisfying the relevant business requirements. Documents renders and stores the file; it does not purchase postage, calculate tax or duties, or certify carrier or customs compliance.

**Put the file where it is useful.** Add a Generate invoice button to an order page, make a private invoice available through a customer account, or continue an application workflow after the document is Ready. These are application integrations built on the same document journey.

## A dashboard for the finished work and the work in progress

![Documents in Medusa Admin](docs/images/documents-dashboard.png)

Open Documents in Medusa Admin to search generated documents, filter by tag, status or visibility, and see what is waiting, processing or Ready. Open a row to inspect the document and its generation details.

If generation fails, review the error and retry the saved request. If active work is no longer needed, request cancellation. The dashboard updates its statuses as the work progresses.

Public or temporary sharing links are available when the configured File provider supports them. Your application chooses the stored file's visibility when it requests generation and enforces any customer-specific access rules.

## Preview an invoice without leaving Medusa

![Northstar Supply invoice in the PDF preview](docs/images/invoice-preview.png)

Preview the invoice PDF inside the Admin, then download it or copy a sharing link when your File provider supports it.

The example follows the fictional merchant Northstar Supply. Emma Reed's Order NS-1042 contains two Jackets at EUR 149.00 and one Backpack at EUR 79.00, for an illustrative items total of EUR 377.00.

The invoice shown uses a styled application-owned PDFMake template with embedded Poppins fonts. Your templates control typography, spacing and branding; the first-invoice guide starts with a minimal layout.

## Product documents use the same flow

![Read-only spreadsheet preview with five product images](docs/images/line-sheet-preview.png)

The same library can hold a public product catalogue and a private sales workbook. Give a buyer an illustrated Excel line sheet with five product photographs, SKUs and prices, or export a text-only CSV for another system. PDF pages and supported spreadsheet content can be reviewed in the Admin preview.

[Explore the Products and Summary worksheets](docs/providers/excel.md#review-the-workbook-in-medusa).

[Example image credits](docs/images/credits.md)

## One package, four rendering engines

Install `@mantajs/documents` and configure the providers your application needs. React PDF, pdfme, pdfmake and Excel are available through provider subpaths in the same package. You can configure several engines together and choose a provider for each request.

Use React PDF for React-authored PDF layouts, pdfme for its PDF template and positioned-field model, pdfmake for flowing text and table definitions, and Excel for XLSX or CSV exports. Each provider owns its template format. A shared document workflow does not mean that one template source works in every engine.

[Choose a provider](docs/providers/index.md)

## From a button to a document

1. Your application reads the relevant server-side data and selects a registered template.
2. Documents accepts the request and a worker generates the file in the background.
3. Your team finds the Ready file in Documents, or an application workflow continues after a successful durable wait.

The [first-invoice guide](docs/installation.md) adds an application-owned order widget and server route. The button demonstrates an integration; installing the generic plugin alone does not add an order button, native order links or customer permissions.

## What your integration can use

- Four built-in rendering engines in one package, with provider-specific templates.
- Background generation, visible statuses and optional provider-reported progress.
- Durable workflow waiting when the next action needs a finished file.
- Retry and cancellation controls.
- Idempotent requests that reuse the same saved generation request.
- Public or private storage selected at admission through Medusa File.
- Authorized downloads and provider-supported public or temporary URLs.
- Typed document tags, tag filters and generic JSON metadata.
- Read-only PDF and spreadsheet previews in Medusa Admin.
- Generic UI and workflow building blocks for application buttons, widgets and subscribers.

Documents is a generic Medusa plugin maintained by Manta. It works independently of Manta's B2B packages. Your application owns the business templates, order/customer associations, customer access decisions and notification delivery.

## Start building

```sh
npm install @mantajs/documents@0.5.0
```

[Generate an invoice from an order](docs/installation.md) · [Learn the document journey](docs/learn.md) · [Integration recipes](docs/use-cases.md) · [API reference](docs/api.md)

## Find the contract you need

- [Configure providers and templates](docs/extensions.md).
- [Submit, follow, retry and cancel](docs/api.md).
- [Tags, metadata and document fields](docs/data.md).
- [File sharing and customer access](docs/security.md).
- [Operate the server and worker](docs/operations.md).
- [Compatibility](docs/compatibility.md) and [changes](docs/release.md).
