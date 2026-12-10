# Generate an illustrated Excel line sheet

Prepare a two-sheet XLSX template, embed five product images in server-side data and inspect Products and Summary in Admin.

## Prerequisites

Complete [installation](https://docs.mantajs.com/docs/medusa-plugins/documents/installation/). Keep product image files in trusted application storage and validate their format and size before embedding them.

## 1. Prepare Products and Summary

Create `src/documents/line-sheet.ts`. Sheets and columns belong to the template.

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
    }, {
      name: "Summary", source: "summary",
      columns: [
        { key: "collection", header: "Collection", width: 30 },
        { key: "currency", header: "Currency", width: 15 },
        { key: "productCount", header: "Products", width: 15 },
      ],
    }],
  },
})
```

## 2. Prepare and submit data

Place five trusted PNG product images under `assets/line-sheet/`. Create `src/generate-line-sheet.ts`. The server reads their bytes and converts them to data URIs before submission.

```ts
import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import type { MedusaContainer } from "@medusajs/framework/types"
import { submitDocumentJob } from "@mantajs/documents"
import { lineSheet } from "./documents/line-sheet"

type ProductRow = { sku: string; name: string; price: number; image: string }
const products = [
  { sku: "NS-JACKET", name: "Jacket", price: 149, imageFile: "jacket.png" },
  { sku: "NS-BACKPACK", name: "Backpack", price: 79, imageFile: "backpack.png" },
  { sku: "NS-SNEAKERS", name: "Sneakers", price: 119, imageFile: "sneakers.png" },
  { sku: "NS-CAP", name: "Cap", price: 29, imageFile: "cap.png" },
  { sku: "NS-BOTTLE", name: "Bottle", price: 24, imageFile: "bottle.png" },
]

export async function generateLineSheet(container: MedusaContainer) {
  const rows: ProductRow[] = await Promise.all(products.map(async ({ imageFile, ...product }) => {
    const bytes = await readFile(resolve(process.cwd(), "assets/line-sheet", imageFile))
    return { ...product, image: `data:image/png;base64,${bytes.toString("base64")}` }
  }))
  const data = {
    products: rows,
    summary: [{ collection: "Winter collection", currency: "EUR", productCount: rows.length }],
  }
  return submitDocumentJob(container, {
    template: lineSheet,
    data,
    filename: "winter-line-sheet.xlsx",
    access: "private",
    owner_scope: "application:catalogue",
    idempotency_key: "winter-line-sheet:example:1",
  })
}
```

This illustrated dataset is application-owned. For catalogue data, authorize and query the products on the server, validate images, then build the same JSON shape. The Excel engine accepts PNG/JPEG data URIs in image columns.

## Review the workbook in Medusa

![Five products in the read-only line sheet](../images/line-sheet-preview.png)

Illustrated example. Five products in the read-only line sheet

The Northstar Supply example contains five products with embedded photographs, SKUs and EUR prices. Open the document to browse the Products sheet. Its row gutter starts at 1 and remains visible when you scroll horizontally.

### Switch to Summary

![The Summary worksheet with a product count of five](../images/line-sheet-summary.png)

Illustrated example. The Summary worksheet with a product count of five

Use the sheet tabs at the bottom to switch to Summary. This sheet shows the collection, currency and product count. Switching back returns to the product grid without opening another document or changing the workbook.
