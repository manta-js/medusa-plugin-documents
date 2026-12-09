import assert from "node:assert/strict";
import { test } from "node:test";
import { pdfPageLayout, nearestPdfPages } from "../src/admin/lib/preview-pdf-layout";

test("PDF zoom preserves display size while bounding canvas allocation", () => {
  const layout = pdfPageLayout({ width: 2400, height: 3600 }, 800, 2);
  assert.equal(layout.width, 4800);
  assert.equal(layout.height, 7200);
  assert.ok(Math.ceil(3600 * layout.renderScale) <= 4096);
});
test("PDF fit width follows the viewport and keeps the page aspect ratio", () => {
  const layout = pdfPageLayout({ width: 600, height: 900 }, 400, null);
  assert.equal(layout.width, 400);
  assert.equal(layout.height, 600);
});
test("large PDF retains a bounded nearest viewport page window", () => {
  const nearby = Array.from({ length: 300 }, (_, index) => ({ page: index + 1, distance: Math.abs(index - 149) }));
  assert.deepEqual(nearestPdfPages(nearby), [150, 149, 151, 148]);
  assert.equal(nearestPdfPages([]).length, 0);
});

test("Retina PDF backing pixels match screen density without changing display zoom", () => {
  const normal = pdfPageLayout({ width: 600, height: 900 }, 600, 1, 1);
  const retina = pdfPageLayout({ width: 600, height: 900 }, 600, 1, 2);
  assert.equal(retina.width, normal.width);
  assert.equal(retina.height, normal.height);
  assert.equal(retina.renderScale, 2);
  assert.equal(pdfPageLayout({ width: 600, height: 900 }, 600, 2, 2).renderScale, 4);
  assert.ok(pdfPageLayout({ width: 2400, height: 3600 }, 800, 2, 3).renderScale * 3600 <= 4096);
});
