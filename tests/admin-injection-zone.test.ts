import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

// Check the page's actual JSX contract without replacing the native dashboard
// with a test-only widget loader.
test("Documents exposes its table through a stable native widget layout", () => {
  const source = ts.createSourceFile("page.tsx", readFileSync("src/admin/routes/b2b/documents/page.tsx", "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let composer: ts.JsxSelfClosingElement | undefined;
  function visit(node: ts.Node) {
    if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(source) === "LayoutComposer") composer = node;
    ts.forEachChild(node, visit);
  }
  visit(source);
  assert.ok(composer, "The Documents route must expose Medusa's native LayoutComposer");
  const attributes = composer.attributes.properties;
  const value = (name: string) => attributes.find(item => ts.isJsxAttribute(item) && item.name.getText(source) === name)?.getText(source);
  assert.equal(value("widgetsZonePrefix"), 'widgetsZonePrefix="documents.list"');
  assert.equal(value("preferredLayoutId"), 'preferredLayoutId="core:single-column"');
  assert.match(value("data") ?? "", /refreshDocuments: \(\) => refreshRef\.current\(true\)/);
  const sections = value("sections") ?? "";
  assert.match(sections, /<LayoutComposer\.Entry id="DocumentsListTable">/);
  assert.match(sections, /<DataTable instance=\{table\}>/);
  assert.match(sections, /<Heading>Documents<\/Heading>/);
});
