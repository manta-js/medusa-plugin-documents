import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { PDFDocument, PDFDict, PDFName } from "pdf-lib";
import type { PdfmeJsonData } from "../src/providers/pdfme/jsx.js";
// Explicit synthetic application-owned fixture, confined to this provider’s test suite.
import {
  catalogueV1,
  createCatalogueProvider,
} from "./fixtures/provider-pdfme/catalogue.js";

test("native JSX catalogue renders six illustrations across two A4 pages, three products each", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pdfme-catalogue-"));
  const data = JSON.parse(
    await readFile(
      new URL(
        "./fixtures/provider-pdfme/products.json",
        import.meta.url,
      ),
      "utf8",
    ),
  ) as PdfmeJsonData;
  try {
    const { template } = await catalogueV1(data);
    assert.equal(template.schemas.length, 2);
    for (let page = 0; page < 2; page++) {
      const schemas = template.schemas[page];
      assert.equal(
        schemas.filter((schema) => schema.type === "image").length,
        3,
      );
      for (let index = 0; index < 6; index++) {
        const sku = `DOC-${String(index + 1).padStart(5, "0")}`;
        assert.equal(
          schemas.filter((schema) => schema.content === sku).length,
          Math.floor(index / 3) === page ? 1 : 0,
        );
      }
    }
    const result = await createCatalogueProvider().generate({
      input: { templateRef: "catalogue", templateVersion: "1", data },
      outputPath: join(dir, "catalogue.pdf"),
      signal: new AbortController().signal,
      reportProgress: async () => {},
    });
    const pdf = await PDFDocument.load(await readFile(result.path));
    assert.equal(pdf.getPageCount(), 2);
    for (const page of pdf.getPages()) {
      assert.equal(Math.round(page.getWidth()), 595);
      assert.equal(Math.round(page.getHeight()), 842);
      const xObjects = page.node
        .Resources()!
        .lookup(PDFName.of("XObject"), PDFDict);
      assert.equal(xObjects.keys().length, 3);
      for (const ref of xObjects.values()) {
        const stream = pdf.context.lookup(ref) as unknown as { dict: PDFDict };
        assert.equal(
          stream.dict.get(PDFName.of("Subtype")),
          PDFName.of("Image"),
        );
        assert.ok(Number(stream.dict.get(PDFName.of("Width"))) > 0);
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the catalogue rejects malformed product data and remote assets before rendering", async () => {
  const valid = JSON.parse(
    await readFile(
      new URL(
        "./fixtures/provider-pdfme/products.json",
        import.meta.url,
      ),
      "utf8",
    ),
  ) as PdfmeJsonData;
  await assert.rejects(catalogueV1({ products: [] }), /six products/);
  const data = structuredClone(valid);
  (data.products as PdfmeJsonData[])[0].image = "https://example.com/image.png";
  await assert.rejects(catalogueV1(data), /embedded PNG/);
});
