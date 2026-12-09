# Choose the template format that fits your document

An invoice, quote or shipping document needs a layout and reliable business data. Choose the engine that best matches how your team wants to author that layout. Documents keeps the generation request and stored result consistent while the provider interprets its own template.

All four engines are available from one package:

```sh
npm install @mantajs/documents@0.5.0
```

Declare the engine in each business template. An invoice can use PDFMake while a catalogue uses React PDF and a line sheet uses Excel. All coexist in one application. The calling button or server action imports its template and supplies data; it does not select a provider.

| Choose | Why it fits | Template authoring | Output |
| --- | --- | --- | --- |
| React PDF | Your team already builds layouts as React components and wants to compose invoice or quote sections in that model. | React PDF components in a server-renderable application module. | PDF |
| pdfme | You start from a PDF layout or need positioned fields, such as a fixed label layout with validated application-supplied data. | Native pdfme JSON, or pdfme's own JSX language. | PDF |
| pdfmake | You want a direct document definition for an invoice or quote with flowing text, totals supplied by the app and tables. | Native pdfmake document definitions returned by an application callback. | PDF |
| Excel | A sales team or another system needs product rows, workbook sheets or a spreadsheet export. | Sheets, columns, scalar values and supported embedded images. | XLSX, CSV |

## Keep technology inside the business template

```ts
import { defineDocumentTemplate } from "@mantajs/documents"

export const invoice = defineDocumentTemplate({
  id: "invoice", version: "1", engine: "pdfmake", format: "pdf",
  tags: [{ id: "invoice", label: "Invoice" }],
  layout: (data) => ({ content: [{ text: String(data.reference) }] }),
})
```

The template's layout uses the chosen engine's native language. React PDF components, PDFme schemas, PDFMake definitions and Excel sheets remain distinct authoring models. Changing a business template's engine means adapting its layout, while its application integration can keep calling that template with the same business data.

Export template declarations from `src/documents/` and use the application's normal build. Keep the same application build and retained template revisions on the API and worker. The [first invoice](../installation.md) supplies the complete plugin configuration, route and button. Additional engines can implement the [provider extension contract](../extensions.md#implement-another-provider).

A shipping-label template expects carrier-approved data or assets from the application. Rendering a layout does not purchase postage or validate carrier or customs compliance.

## Engine guides

[React PDF](react-pdf.md) · [PDFme](pdfme.md) · [PDFMake](pdfmake.md) · [Excel](excel.md)
