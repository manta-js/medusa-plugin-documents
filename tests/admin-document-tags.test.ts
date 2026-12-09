import { strict as assert } from "node:assert";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DocumentTags } from "../src/admin/components/document-tags";

test("document tags show declared labels and preserve unknown historical keys", () => {
  const html = renderToStaticMarkup(createElement(DocumentTags, {
    tags: ["invoice", "old-tag", "invoice"],
    definitions: [{ id: "invoice", label: "Invoice" }],
  }));
  assert.match(html, />Invoice<\/span>/);
  assert.match(html, />old-tag<\/span>/);
  assert.equal((html.match(/>Invoice<\/span>/g) ?? []).length, 1);
  assert.doesNotMatch(html, /bg-ui-tag-(?:red|blue|green|orange)/);
});

test("documents without saved tags do not display a fabricated tag", () => {
  assert.equal(renderToStaticMarkup(createElement(DocumentTags, {})), "");
  assert.equal(renderToStaticMarkup(createElement(DocumentTags, { tags: [] })), "");
});
