# Excel: illustrated line sheets and exports

Choose Excel for product line sheets, operational exports or workbooks with named sheets. The engine supports XLSX and CSV. XLSX can include embedded product images; CSV is a single sheet of values.

## Declare an illustrated workbook

Create `src/documents/line-sheet.ts`:

```ts
import { defineDocumentTemplate } from "@mantajs/documents"

export const lineSheet = defineDocumentTemplate({
  id: "line-sheet",
  version: "1",
  engine: "excel",
  format: "xlsx",
  tags: [{ id: "catalogue", label: "Catalogue" }],
  layout: {
    sheets: [{
      name: "Products", source: "products",
      columns: [
        { key: "image", header: "Image", width: 20, image: { width: 112, height: 112 } },
        { key: "sku", header: "SKU", width: 20 },
        { key: "name", header: "Product", width: 30 },
        { key: "price", header: "Price (EUR)", width: 18, numFmt: "0.00" },
      ],
    }],
  },
})
```

Import `lineSheet` in your server action and submit `{ template: lineSheet, data: { products }, owner_scope, idempotency_key }`. Each row supplies the schema's column keys. Each image value is an embedded PNG/JPEG data URI prepared by trusted application code. A remote image address is not an embedded workbook image.

A text-only export is a separate business template. It can coexist with the illustrated workbook:

```ts
export const priceList = defineDocumentTemplate({
  id: "price-list",
  version: "1",
  engine: "excel",
  format: "csv",
  tags: [{ id: "catalogue", label: "Catalogue" }],
  layout: { sheets: [{ name: "Prices", source: "products", columns: [
    { key: "sku", header: "SKU" },
    { key: "name", header: "Product" },
    { key: "price", header: "Price (EUR)" },
  ] }] },
})
```

Submit `priceList` with rows such as `{ sku: "NS-JACKET", name: "Jacket", price: 149 }`. The template selects CSV; the button only supplies its data and admission controls.

## Sheets, inline schemas and preview

A workbook can contain several registered sheets, each with a data source and column definitions. CSV requires exactly one sheet and cannot contain images, extra sheets or workbook formatting.

Keep sheets and columns in the template. Engine limits can be set through `engine_options`. Advanced provider integrations can opt into inline workbook schemas with `allowInlineTemplate: true`; they must validate and authorize their request.

The Admin preview is read only, supports sheet tabs and horizontal scrolling, and displays supported embedded images and formatting. An untitled fixed gutter numbers the displayed data rows from 1. Column headers remain above the data; this preview counter does not add a column to the downloaded workbook. Saved formula results can be displayed; the preview does not recalculate formulas or reproduce every Excel feature.

`maxInputBytes` and `maxOutputBytes` bound request and output size. Individual workbooks are also subject to provider row, sheet, image and template validation limits. See the [provider contract](https://docs.mantajs.com/docs/medusa-plugins/documents/extensions/) before accepting large datasets.

## Review the workbook in Medusa

![Five products in the read-only line sheet](../images/line-sheet-preview.png)

Illustrated example. Five products in the read-only line sheet

The Northstar Supply example contains five products with embedded photographs, SKUs and EUR prices. Open the document to browse the Products sheet. Its row gutter starts at 1 and remains visible when you scroll horizontally.

### Switch to Summary

![The Summary worksheet with a product count of five](../images/line-sheet-summary.png)

Illustrated example. The Summary worksheet with a product count of five

Use the sheet tabs at the bottom to switch to Summary. This sheet shows the collection, currency and product count. Switching back returns to the product grid without opening another document or changing the workbook.

## Excel template fields

| Field | Type | Presence | Purpose |
| --- | --- | --- | --- |
| `sheets` | `ExcelSheet[]` | Required | Workbook sheets. |
| `sheet.name` | `string` | Required | Sheet tab name. |
| `sheet.source` | `string` | Required | Key of the row array in data. |
| `sheet.columns` | `ExcelColumn[]` | Required | Column definitions. |
| `column.key`, `column.header` | `string` | Required | Row key and displayed heading. |
| `column.width` | `number` | Optional | Column width. |
| `column.numFmt` | `string` | Optional | Excel number format. |
| `column.image` | `{ width?: number; height?: number }` | Optional | Image dimensions for a PNG/JPEG data URI value. |

[Build the two-sheet illustrated example](https://docs.mantajs.com/docs/medusa-plugins/documents/recipes/excel-line-sheet/)

## Large catalogues

For thousands of products, follow the [large XLSX/PDF catalogue recipe](https://docs.mantajs.com/docs/medusa-plugins/documents/recipes/large-catalogue/): immutable references, 100-product pages, file-backed thumbnails and explicit budgets.
