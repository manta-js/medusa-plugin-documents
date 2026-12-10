# React PDF: reusable React layouts

Choose React PDF for invoices, quotes or catalogues composed from React PDF components. Its renderer is included alongside PDFMake, PDFme and Excel.

## Rendered example

![react-pdf output generated from its native template.](../images/provider-react-pdf.png)

Illustrated example. react-pdf output generated from its native template. Content area shown; the generated PDF keeps its full page size.

## Introduction

Create `src/documents/catalogue.tsx`:

```tsx
import { defineDocumentTemplate } from "@mantajs/documents"

export const catalogue = defineDocumentTemplate({
  id: "catalogue",
  version: "1",
  engine: "react-pdf",
  format: "pdf",
  tags: [{ id: "catalogue", label: "Catalogue" }],
  layout: async (data) => {
    const { Document, Page, Text } = await import("@react-pdf/renderer")
    if (typeof data.title !== "string") throw new Error("Catalogue title required")
    return (
      <Document>
        <Page size="A4" style={{ padding: 40 }}>
          <Text style={{ fontSize: 24 }}>Northstar Supply</Text>
          <Text>{data.title}</Text>
        </Page>
      </Document>
    )
  },
})
```

Import `catalogue` in a trusted server action and submit it with `{ template: catalogue, data: { title: "Winter collection" }, owner_scope, idempotency_key }`. No rendering-engine selection is needed in that action. The [order integration recipe](https://docs.mantajs.com/docs/medusa-plugins/documents/recipes/order-documents/) shows a complete server action and Admin button.

The callback returns React PDF elements. Use React PDF components for layout; browser HTML and React Email components have different rendering models. The normal application build compiles TSX. Deploy the same application and retained template versions to the API and worker.

`engine_options` accepts supported React PDF provider options. Keep fonts and engine configuration in trusted server code. Templates can report meaningful rendering progress through their rendering context. Documents owns the job status, cancellation, upload and File reference.

For advanced integrations the `createReactPdfProvider` factory remains available from `@mantajs/documents/providers/react-pdf`, including its trusted module-path template contract. See [extensions](https://docs.mantajs.com/docs/medusa-plugins/documents/extensions/).
