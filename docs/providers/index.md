# Choose the template format that fits your document

An invoice, quote or shipping document needs a layout and reliable business data. Choose the engine that best matches how your team wants to author that layout. Documents keeps the generation request and stored result consistent while the provider interprets its own template.

All four engines are available from one package:

```sh
npm install @mantajs/documents@0.5.0
```

Import and configure the providers your application uses. They are available in the package, but no business template or provider instance is selected automatically for a request. Several PDF providers can coexist, alongside Excel. The request's `provider_id` selects a configured instance.

| Choose | Why it fits | Template authoring | Output |
| --- | --- | --- | --- |
| React PDF | Your team already builds layouts as React components and wants to compose invoice or quote sections in that model. | React PDF components in a server-renderable application module. | PDF |
| pdfme | You start from a PDF layout or need positioned fields, such as a fixed label layout with validated application-supplied data. | Native pdfme JSON, or pdfme's own JSX language. | PDF |
| pdfmake | You want a direct document definition for an invoice or quote with flowing text, totals supplied by the app and tables. | Native pdfmake document definitions returned by an application callback. | PDF |
| Excel | A sales team or another system needs product rows, workbook sheets or a spreadsheet export. | Sheets, columns, scalar values and supported embedded images. | XLSX, CSV |

## React PDF: compose a PDF layout in React

```ts
import { createReactPdfProvider } from "@mantajs/documents/providers/react-pdf"
```

Use React PDF when your invoice or quote naturally consists of reusable layout components. The application supplies and versions the component module and registers the trusted template. The renderer is part of the package's engine support; the exact module options follow the React PDF provider reference.

A React PDF component is not React Email or ordinary browser HTML. Choosing React PDF does not make that source file portable to pdfme or pdfmake.

## pdfme: populate a PDF layout and positioned fields

```ts
import { createPdfmeProvider } from "@mantajs/documents/providers/pdfme"
import { createPdfmeJsxProvider } from "@mantajs/documents/providers/pdfme/jsx"
```

Use pdfme when the document begins with a PDF layout and named fields, or when precise positioning suits the output. A shipping-label layout is one possible application use case, provided the application already supplies the validated label data or assets it needs.

Choose native JSON templates with `createPdfmeProvider`, or pdfme's native JSX factory with `createPdfmeJsxProvider`. That JSX is pdfme's own document language. It does not turn a React PDF component into a pdfme template. A layout engine does not provide a carrier account, postage purchase or label-compliance service.

## pdfmake: build flowing documents and tables

```ts
import { createPdfmakeProvider } from "@mantajs/documents/providers/pdfmake"
```

Use pdfmake for an invoice, quote or packing document that is naturally expressed as text and tables. A registered application callback receives the template data and returns a native pdfmake document definition. Fonts and images follow the engine's supported configuration.

The [first-invoice guide](../installation.md) uses this approach. Its server reads the actual order and provides the template input. The browser does not submit the invoice amounts or customer identity.

## Excel: produce a workbook people can use

```ts
import { createExcelProvider } from "@mantajs/documents/providers/excel"
```

Use Excel for an illustrated line sheet, product selection or operational export. Register the sheets and columns in application code. For Northstar Supply, Products contains Jacket, Backpack, Bottle, Cap and Tote bag, with a product photograph, SKU and price in each row; Summary describes that collection.

XLSX can hold multiple worksheets and supported embedded images. CSV represents a single sheet of values and has no workbook formatting or embedded pictures. An illustrated two-sheet line sheet therefore uses XLSX; a text-only CSV is a separate export choice.

The Admin preview is read only. It displays supported images and basic formatting, and uses saved formula results rather than calculating new formulas. It is not the Excel application.

## Configure the chosen instances once

Register the actual providers in the plugin options used by your API and worker:

```ts
plugins: [
  {
    resolve: "@mantajs/documents",
    options: {
      providers: [invoiceProvider, excelProvider],
      tags: documentTags,
    },
  },
]
```

The variables in this excerpt are the application-owned configured instances and tag registry from their complete setup examples. The native plugin discovers its module from this registration; do not add a second Documents entry to `modules`. Keep the application's native Redis/workflow/File configuration in place.

Keep templates in trusted application code and keep the revisions needed by queued jobs and retries available to the worker. A request sends serializable data and a template reference, not executable rendering code. The provider guides and interface reference give the exact authoring and input contract for each engine.

## Provider guides

[React PDF](react-pdf.md) · [PDFme](pdfme.md) · [PDFMake](pdfmake.md) · [Excel](excel.md)
