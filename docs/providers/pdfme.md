# PDFme: fixed layouts and positioned fields

Choose PDFme when you want to populate an existing PDF layout or position named fields on a page. An invoice form, packing label or customs document can use this model when the application supplies the required data. Documents renders the layout; obtaining carrier data or validating a customs declaration belongs to the application.

## Rendered example

![pdfme output generated from its native template.](../images/provider-pdfme.png)

Illustrated example. pdfme output generated from its native template. Content area shown; the generated PDF keeps its full page size.

## Declare a positioned form

Create `src/documents/invoice-form.ts`:

```ts
import { defineDocumentTemplate } from "@mantajs/documents"

export const invoiceForm = defineDocumentTemplate({
  id: "invoice-form",
  version: "1",
  engine: "pdfme",
  format: "pdf",
  tags: [{ id: "invoice", label: "Invoice" }],
  layout: {
    basePdf: { width: 210, height: 297, padding: [15, 15, 15, 15] },
    schemas: [[
      { name: "reference", type: "text", position: { x: 20, y: 20 },
        width: 170, height: 15, fontSize: 20 },
      { name: "customer", type: "text", position: { x: 20, y: 45 },
        width: 170, height: 10, fontSize: 12 },
    ]],
  },
})
```

The illustrated output uses fictional order and customer data. The application prepares the values rendered by the template.

PDFme interprets its own template schemas and plugins. Keep templates, plugin implementations and font configuration on the server. `engine_options` carries supported provider options. Request data supplies field values; executable layout code belongs in the application.

## Native PDFme JSX

`createPdfmeJsxProvider` is available from `@mantajs/documents/providers/pdfme/jsx`. Register callbacks returning native `@pdfme/jsx` rendering results. That is PDFme's JSX language, with its own authoring library, not React PDF JSX. This advanced factory uses the provider request contract described in [extensions](https://docs.mantajs.com/docs/medusa-plugins/documents/extensions/).

A callback receives JSON data and can return its render result synchronously or as a Promise. The overall Documents request still executes as background work.

## Limits

For JSON templates the default input limit is 64 KiB and output limit 32 MiB. JSX has its own configurable byte limits. Keep immutable template revisions and retain versions needed by queued requests and retries. The rendering engine handles layout; Documents manages the lifecycle and File upload.

See [provider contracts](https://docs.mantajs.com/docs/medusa-plugins/documents/extensions/) and the [order document recipe](https://docs.mantajs.com/docs/medusa-plugins/documents/recipes/order-documents/) for request and application configuration.
