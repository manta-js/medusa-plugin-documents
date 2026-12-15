import { test } from "node:test";
import assert from "node:assert/strict";
import { canonicalAdminPath, legacyAdminLocation } from "../src/admin/lib/admin-route";
test("legacy Admin URLs preserve deep IDs, query and fragment under the B2B canonical route", () => {
 const legacy = "/documents";
 assert.equal(canonicalAdminPath, "/b2b/documents");
 for (const suffix of ["", "/job_123", "/job%2Fencoded"])
  assert.equal(legacyAdminLocation({pathname:legacy+suffix,search:"?q=quoted%20name&context=company",hash:"#details"}), canonicalAdminPath+suffix+"?q=quoted%20name&context=company#details");
});

import { readFileSync } from "node:fs";
test("only canonical route contributes menu navigation; legacy alias is a replace redirect", () => {
 const canonical = readFileSync("src/admin/routes/b2b/documents/page.tsx", "utf8");
 const alias = readFileSync("src/admin/routes/documents/page.tsx", "utf8");
 assert.match(canonical, /defineRouteConfig/);
 assert.doesNotMatch(alias, /export const config/);
 assert.match(alias, /<Navigate replace/);
});
