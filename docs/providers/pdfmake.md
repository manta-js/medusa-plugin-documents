# PDFMake: invoices and flowing documents

Choose PDFMake when your layout is mostly text, tables and totals supplied by the application. It is the engine used in the [first invoice](../installation.md). Its template is an ordinary server callback returning a native PDFMake document definition.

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

Import `invoice` in your server action and call `submitDocumentJob(container, { template: invoice, data: { reference: "NS-1042", customer: "Emma Reed" }, owner_scope, idempotency_key })`. The template supplies engine, format and tags. The [first invoice](../installation.md) includes the complete route and button.

The full [first-invoice template](../installation.md) adds validated order lines and a table. Keep business amounts and calculations on the application server. A new layout revision gets a new template version; retain revisions needed by queued jobs and retries.

## Fonts, images and limits

Default Helvetica is available for a first document. Supply trusted PDFMake font configuration when the layout needs other fonts. Embedded PNG/JPEG data URIs are supported; arbitrary remote image addresses are rejected by this provider. Fonts and template callbacks are trusted server configuration.

`maxInputBytes` bounds JSON input; `maxOutputBytes` bounds the rendered file. Defaults are 1 MiB and 32 MiB respectively. The Documents module's own limits also apply. The provider writes into the generation's output path and reports progress; File upload and the Ready status are handled by Documents.

This template format is specific to PDFMake. It does not interpret React PDF components or PDFme schemas.

The styled demonstration embeds [Poppins](https://fonts.google.com/specimen/Poppins) under the [SIL Open Font License](https://github.com/google/fonts/blob/main/ofl/poppins/OFL.txt). Retain font and dependency license notices when distributing their assets.
