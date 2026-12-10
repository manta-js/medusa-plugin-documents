# Generate PDF, Excel and CSV documents in Medusa

[Documentation](https://mantajs.com/docs/medusa-plugins/documents/) · [Medusa plugins](https://mantajs.com/docs/medusa-plugins/)

Documents generates PDFs, Excel workbooks (XLSX) and CSV exports in Medusa from your business templates and data. Author an invoice with PDFMake, a catalogue with React PDF, a positioned form with PDFme or a line sheet with Excel. All four rendering engines are included and can run together.

## Introduction

Building document generation into a store means handling more than the file itself: processing requests, tracking progress, retrying failures, storing files and making the results available to your team. Documents brings that work together inside Medusa, with one extensible engine and a dashboard to follow every document.

Each template declares its rendering engine, format, version, tags and layout. Your application calls that template with its business data; Documents handles background generation and stores the result through Medusa File. It works independently of Manta's B2B packages and supports additional rendering engines.

[Generate your first document](https://mantajs.com/docs/medusa-plugins/documents/installation/)

## Generate the documents your business needs

**Prepare an invoice or quote.** Use your own layouts and the amounts supplied by your application. Give the sales team a document they can find again, rather than a file detached from the work that produced it.

**Help the warehouse prepare the order.** Generate a packing slip from the items and packing information your application provides. Keep the document's progress visible while the team continues its work.

**Prepare shipping paperwork.** Render a shipping label or US customs document from validated shipment, carrier or declaration data. Your application remains responsible for obtaining the right data and satisfying the relevant business requirements. Documents renders and stores the file; it does not purchase postage, calculate tax or duties, or certify carrier or customs compliance.

**Put the file where it is useful.** Add a Generate invoice button to an order page, make a private invoice available through a customer account, or continue an application workflow after the document is Ready. These are application integrations built on the same document journey.

## A dashboard for the finished work and the work in progress

![Documents in Medusa Admin](docs/images/documents-dashboard.png)

Illustrated example. Documents in Medusa Admin

Open Documents in Medusa Admin to search generated documents, filter by tag, status or visibility, and see what is waiting, processing or Ready. Open a row to inspect the document and its generation details.

If generation fails, review the error and retry the saved request. If active work is no longer needed, request cancellation. The dashboard updates its statuses as the work progresses.

Public or temporary sharing links are available when the configured File provider supports them. Your application chooses the stored file's visibility when it requests generation and enforces any customer-specific access rules.

## Preview an invoice without leaving Medusa

![Northstar Supply invoice in the PDF preview](docs/images/invoice-preview.png)

Illustrated example. Northstar Supply invoice in the PDF preview

Preview the invoice PDF inside the Admin, then download it or copy a sharing link when your File provider supports it.

The illustrated output uses fictional order and customer data. The application prepares the values rendered by the template.

The invoice shown uses a styled application-owned PDFMake template with embedded Poppins fonts. Your templates control typography, spacing and branding; the order-documents recipe starts with a minimal invoice layout.

## Product documents use the same flow

![Read-only spreadsheet preview with five product images](docs/images/line-sheet-preview.png)

Illustrated example. Read-only spreadsheet preview with five product images

The same library can hold a public product catalogue and a private sales workbook. Give a buyer an illustrated Excel line sheet with five product photographs, SKUs and prices, or export a text-only CSV for another system. PDF pages and supported spreadsheet content can be reviewed in the Admin preview.

[Explore the Products and Summary worksheets](https://mantajs.com/docs/medusa-plugins/documents/providers/excel/#review-the-workbook-in-medusa).

## One package, four rendering engines

Install `@mantajs/documents` once. An invoice template can declare PDFMake while a catalogue declares React PDF and a sales workbook declares Excel. The template selects its engine; the button supplies the data. There is no built-in provider list to repeat in `medusa-config.ts`.

Use React PDF for React-authored PDF layouts, pdfme for its PDF template and positioned-field model, pdfmake for flowing text and table definitions, and Excel for XLSX or CSV exports. Each engine interprets its own layout format. A shared document workflow does not mean that one template source works in every engine.

[Choose a template technology](https://mantajs.com/docs/medusa-plugins/documents/providers/)

## From template to stored file

Prepare the layout in a native template. The application authorizes an action and submits the template with JSON data. Documents runs generation asynchronously and exposes the job and stored result in Admin.

[Generate your first document](https://mantajs.com/docs/medusa-plugins/documents/installation/)

## What your integration can use

- Four built-in rendering engines in one package, selected by business templates.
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

These instructions target candidate 0.6.0. Use the npm command once this version is published by the release pipeline. Before publication, contributors build and qualify the repository; the consumer guide does not claim npm availability.

```sh
npm install @mantajs/documents@0.6.0
```

[Generate your first document](https://mantajs.com/docs/medusa-plugins/documents/installation/) · [Learn the document journey](https://mantajs.com/docs/medusa-plugins/documents/learn/) · [Integration recipes](https://mantajs.com/docs/medusa-plugins/documents/use-cases/) · [API reference](https://mantajs.com/docs/medusa-plugins/documents/api/)

## Find the contract you need

- [Declare templates and extend rendering](https://mantajs.com/docs/medusa-plugins/documents/extensions/).
- [Submit, follow, retry and cancel](https://mantajs.com/docs/medusa-plugins/documents/api/).
- [Tags, metadata and document fields](https://mantajs.com/docs/medusa-plugins/documents/data/).
- [File sharing and customer access](https://mantajs.com/docs/medusa-plugins/documents/security/).
- [Operate the server and worker](https://mantajs.com/docs/medusa-plugins/documents/operations/).
- [Compatibility](https://mantajs.com/docs/medusa-plugins/documents/compatibility/) and [changes](https://mantajs.com/docs/medusa-plugins/documents/release/).
