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

test("Documents page owns its stylesheet independently of whether a navigation icon is rendered", () => {
  const source = ts.createSourceFile("page.tsx", readFileSync("src/admin/routes/b2b/documents/page.tsx", "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let page: ts.VariableDeclaration | undefined;
  function find(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === "DocumentsPage") page = node;
    ts.forEachChild(node, find);
  }
  find(source);
  assert.ok(page);
  let styles = 0;
  function visit(node: ts.Node) {
    if (ts.isJsxElement(node) && node.openingElement.tagName.getText(source) === "style" && node.children.some(child => ts.isJsxExpression(child) && child.expression?.getText(source) === "styles")) styles++;
    ts.forEachChild(node, visit);
  }
  visit(page);
  assert.equal(styles, 1, "The page fragment must mount documents.css without depending on DocumentsIcon");
});
