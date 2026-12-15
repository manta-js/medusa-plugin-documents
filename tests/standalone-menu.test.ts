import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
test("generic plugin route owns the native menu and real UI; optional B2B adapter has no menu", () => {
 const generic = readFileSync("src/admin/routes/documents/page.tsx", "utf8");
 const b2b = readFileSync("src/admin/routes/b2b/documents/page.tsx", "utf8");
 assert.match(generic, /defineRouteConfig/);
 assert.doesNotMatch(generic, /<Navigate/);
 assert.doesNotMatch(b2b, /export const config/);
 assert.doesNotMatch(generic + b2b, /@mantajs\/core|fetch\(|hasRegistration/);
});
