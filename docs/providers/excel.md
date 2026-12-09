# Excel: illustrated line sheets and exports

Choose Excel for product line sheets, operational exports or workbooks with named sheets. One provider supports XLSX and CSV. XLSX can include embedded product images; CSV is a single sheet of values.

## Register a workbook

```ts
import { createExcelProvider } from "@mantajs/documents/providers/excel"

export const salesWorkbookProvider = createExcelProvider({
  id: "sales-workbook",
  templates: {
    "line-sheet": {
      "1": {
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
    },
    "price-list": {
      "1": {
        sheets: [{ name: "Prices", source: "products", columns: [
          { key: "sku", header: "SKU" },
          { key: "name", header: "Product" },
          { key: "price", header: "Price (EUR)", numFmt: "0.00" },
        ] }],
      },
    },
  },
})
```

Add this provider to `options.providers`. Use `provider_id: "sales-workbook"`, `format: "xlsx"` and select `line-sheet` revision `1`. Supply product rows in `input.data.products`. Each image value is an embedded PNG/JPEG data URI prepared by trusted application code. A remote product image address is not an embedded workbook image.

For a scalar price list, use this input with `format: "csv"` or `format: "xlsx"`:

```json
{
  "templateRef": "price-list",
  "templateVersion": "1",
  "data": { "products": [
    { "sku": "NS-JACKET", "name": "Jacket", "price": 149 },
    { "sku": "NS-BACKPACK", "name": "Backpack", "price": 79 },
    { "sku": "NS-BOTTLE", "name": "Bottle", "price": 29 },
    { "sku": "NS-CAP", "name": "Cap", "price": 39 },
    { "sku": "NS-TOTE-BAG", "name": "Tote bag", "price": 49 }
  ] }
}
```

## Sheets, inline schemas and preview

A workbook can contain several registered sheets, each with a data source and column definitions. CSV requires exactly one sheet and cannot contain images, extra sheets or workbook formatting.

Registered server templates are the default. Trusted applications can opt in to inline workbook schemas with `allowInlineTemplate: true`; they must still validate and authorize the request. This is data describing a workbook, never executable browser code.

The Admin preview is read only, supports sheet tabs and horizontal scrolling, and displays supported embedded images and formatting. An untitled fixed gutter numbers the displayed data rows from 1. Column headers remain above the data; this preview counter does not add a column to the downloaded workbook. Saved formula results can be displayed; the preview does not recalculate formulas or reproduce every Excel feature.

`maxInputBytes` and `maxOutputBytes` bound request and output size. Individual workbooks are also subject to provider row, sheet, image and template validation limits. See the [provider contract](../extensions.md) before accepting large datasets.

## Review the workbook in Medusa

![Five products in the read-only line sheet](../images/line-sheet-preview.png)

The Northstar Supply example contains five products with embedded photographs, SKUs and EUR prices. Open the document to browse the Products sheet. Its row gutter starts at 1 and remains visible when you scroll horizontally.

### Switch to Summary

![The Summary worksheet with a product count of five](../images/line-sheet-summary.png)

Use the sheet tabs at the bottom to switch to Summary. This sheet shows the collection, currency and product count. Switching back returns to the product grid without opening another document or changing the workbook.

