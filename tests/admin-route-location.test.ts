import { test } from "node:test";
import assert from "node:assert/strict";
import { documentsBasePath, rememberDocumentBase, documentBase } from "../src/admin/lib/admin-route";
test("standalone is generic and B2B is explicit or captured from its original route", () => {
 assert.equal(documentsBasePath(undefined, "/app/orders"), "/documents");
 assert.equal(documentsBasePath(undefined, "/app/b2b/orders/order_1"), "/b2b/documents");
 assert.equal(documentsBasePath("/documents", "/app/b2b/orders"), "/documents");
 assert.equal(documentsBasePath("/b2b/documents", "/app/orders"), "/b2b/documents");
 rememberDocumentBase("origin-test", "generation", "/b2b/documents");
 rememberDocumentBase("origin-test", "generation", "/documents");
 assert.equal(documentBase("origin-test", "generation"), "/b2b/documents");
});
