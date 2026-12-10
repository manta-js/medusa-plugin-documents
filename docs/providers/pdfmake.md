# PDFMake: invoices and flowing documents

Choose PDFMake for flowing text, tables and totals supplied by the application. Prepare a native document definition in a server callback, then submit that template with JSON data.

## Rendered example

![pdfmake output generated from its native template.](../images/provider-pdfmake.png)

Illustrated example. pdfmake output generated from its native template. Content area shown; the generated PDF keeps its full page size.

## Introduction

Create `src/documents/invoice.ts`:

```ts
import { defineDocumentTemplate } from "@mantajs/documents"

export const invoice = defineDocumentTemplate({
  id: "invoice",
  version: "1",
  engine: "pdfmake",
  format: "pdf",
  tags: [{ id: "invoice", label: "Invoice" }],
  layout: (data) => {
    if (typeof data.reference !== "string" || typeof data.customer !== "string") {
      throw new Error("An invoice reference and customer are required")
    }
    return { content: [
      { text: "Northstar Supply", fontSize: 24 },
      { text: `Invoice ${data.reference}`, fontSize: 18 },
      { text: data.customer },
    ] }
  },
})
```

The illustrated output uses fictional order and customer data. The application prepares the values rendered by the template.

The full [order integration template](https://docs.mantajs.com/docs/medusa-plugins/documents/recipes/order-documents/) adds validated order lines and a table. Keep business amounts and calculations on the application server. A new layout revision gets a new template version; retain revisions needed by queued jobs and retries.

## Fonts, images and limits

Default Helvetica is available for a first document. Supply trusted PDFMake font configuration when the layout needs other fonts. Embedded PNG/JPEG data URIs are supported; arbitrary remote image addresses are rejected by this provider. Fonts and template callbacks are trusted server configuration.

`maxInputBytes` bounds JSON input; `maxOutputBytes` bounds the rendered file. Defaults are 1 MiB and 32 MiB respectively. The Documents module's own limits also apply. The provider writes into the generation's output path and reports progress; File upload and the Ready status are handled by Documents.

This template format is specific to PDFMake. It does not interpret React PDF components or PDFme schemas.

The styled demonstration embeds [Poppins](https://fonts.google.com/specimen/Poppins) under the [SIL Open Font License](https://github.com/google/fonts/blob/main/ofl/poppins/OFL.txt). Retain font and dependency license notices when distributing their assets.
