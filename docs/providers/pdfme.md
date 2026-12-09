# PDFme: fixed layouts and positioned fields

Choose PDFme when you want to populate an existing PDF layout or position named fields on a page. An invoice form, packing label or customs document can use this model when the application supplies the required data. Documents renders the layout; obtaining carrier data or validating a customs declaration belongs to the application.

## Register a native JSON template

```ts
import { createPdfmeProvider } from "@mantajs/documents/providers/pdfme"

export const invoiceProvider = createPdfmeProvider({
  id: "invoice-pdfme",
  templates: {
    invoice: {
      "1": {
        basePdf: { width: 210, height: 297, padding: [15, 15, 15, 15] },
        schemas: [[
          { name: "reference", type: "text", position: { x: 20, y: 20 },
            width: 170, height: 15, fontSize: 20 },
          { name: "customer", type: "text", position: { x: 20, y: 45 },
            width: 170, height: 10, fontSize: 12 },
        ]],
      },
    },
  },
})
```

Add the provider to `options.providers`. Select `provider_id: "invoice-pdfme"`, `format: "pdf"` and input:

```json
{
  "templateRef": "invoice",
  "templateVersion": "1",
  "data": { "reference": "Invoice NS-1042", "customer": "Emma Reed" }
}
```

PDFme interprets its own template schemas and plugins. Keep templates, plugin implementations and font configuration on the server. Request data selects a registered revision; it cannot provide template code or a module path.

## Native PDFme JSX

`createPdfmeJsxProvider` is available from `@mantajs/documents/providers/pdfme/jsx`. Register callbacks returning native `@pdfme/jsx` rendering results. That is PDFme's JSX language, with its own authoring library, not React PDF JSX. The Documents registry and request reference/version/data flow remain the same.

A callback receives JSON data and can return its render result synchronously or as a Promise. The overall Documents request still executes as background work.

## Limits

For JSON templates the default input limit is 64 KiB and output limit 32 MiB. JSX has its own configurable byte limits. Register immutable template revisions and retain versions needed by queued requests and retries. The rendering engine handles layout; Documents manages the lifecycle and File upload.

See [provider contracts](../extensions.md) and the [first invoice](../installation.md) for request and application configuration.
