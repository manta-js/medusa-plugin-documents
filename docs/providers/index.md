# Choose a PDF template engine

Choose the native authoring model for a PDF layout: React PDF components, PDFMake definitions or PDFme positioned fields. All three are included in Documents.

## Introduction

All three PDF engines are included in the Documents package. Declare the engine in each prepared template.

These instructions target candidate 0.6.0. Use the npm command once this version is published by the release pipeline. Before publication, contributors build and qualify the repository; the consumer guide does not claim npm availability.

```sh
npm install @mantajs/documents@0.6.0
```

| Choose | Why it fits | Template authoring | Output |
| --- | --- | --- | --- |
| React PDF | Your team already builds layouts as React components and wants to compose invoice or quote sections in that model. | React PDF components in a server-renderable application module. | PDF |
| pdfme | You start from a PDF layout or need positioned fields, such as a fixed label layout with validated application-supplied data. | Native pdfme JSON, or pdfme's own JSX language. | PDF |
| pdfmake | You want a direct document definition for an invoice or quote with flowing text, totals supplied by the app and tables. | Native pdfmake document definitions returned by an application callback. | PDF |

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

Export template declarations from `src/documents/` and use the application's normal build. Keep the same application build and retained template revisions on the API and worker. The [order integration recipe](https://mantajs.com/docs/medusa-plugins/documents/recipes/order-documents/) supplies the complete plugin configuration, route and button. Additional engines can implement the [provider extension contract](https://mantajs.com/docs/medusa-plugins/documents/extensions/#implement-another-provider).

## Engine guides

[React PDF](https://mantajs.com/docs/medusa-plugins/documents/providers/react-pdf/)

[PDFMake](https://mantajs.com/docs/medusa-plugins/documents/providers/pdfmake/)

[PDFme](https://mantajs.com/docs/medusa-plugins/documents/providers/pdfme/)

[Excel and CSV templates](https://mantajs.com/docs/medusa-plugins/documents/providers/excel/)
