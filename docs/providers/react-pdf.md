# React PDF: reusable React layouts

Choose React PDF when your team composes invoices, quotes or catalogues from React PDF components. Its renderer is included in Documents. The template is application-owned JavaScript that the worker can load as a server module.

## Create the template module

Save this as an application asset named `invoice.mjs` and deploy it with both the API and worker:

```js
import React from "react"
import { Document, Page, Text } from "@react-pdf/renderer"

export default function invoice(data) {
  if (typeof data.reference !== "string") throw new Error("Invoice reference required")
  return React.createElement(
    Document,
    null,
    React.createElement(
      Page,
      { size: "A4", style: { padding: 40 } },
      React.createElement(Text, { style: { fontSize: 24 } }, "Northstar Supply"),
      React.createElement(Text, null, `Invoice ${data.reference}`),
    ),
  )
}
```

The module returns a React PDF element. It does not return browser HTML, a React Email component or a finished file. You may author it in JSX if your application compiles that source to a server-loadable JavaScript module. The provider loads the resulting module; it does not compile raw TSX.

## Register and select it

Set `INVOICE_TEMPLATE_MODULE` to the absolute path of the deployed `invoice.mjs` file. Configure the provider on both processes:

```ts
import { createReactPdfProvider } from "@mantajs/documents/providers/react-pdf"

const modulePath = process.env.INVOICE_TEMPLATE_MODULE
if (!modulePath) throw new Error("Set INVOICE_TEMPLATE_MODULE")

export const invoiceProvider = createReactPdfProvider({
  id: "invoice-react",
  templates: { invoice: { "1": { modulePath } } },
})
```

Add it to `options.providers`, then request `provider_id: "invoice-react"`, `format: "pdf"` and:

```json
{ "templateRef": "invoice", "templateVersion": "1", "data": { "reference": "NS-1042" } }
```

The renderer resolves the installed React PDF engine by default. `rendererModulePath` remains an optional trusted override. `exportName` selects a named template export when it is not the default. Module paths are absolute server configuration, never browser request fields. `maxOldSpaceSizeMb` controls the renderer child process's heap budget.

Templates can receive a second argument with `reportProgress`. Report actual progress when your template has meaningful stages. Documents owns the job status, cancellation, upload and stored File reference.

Use the [first invoice guide](../installation.md) for the application button, server-side data lookup and complete generation request.
