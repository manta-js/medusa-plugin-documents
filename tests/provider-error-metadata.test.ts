import { test } from "node:test";
import assert from "node:assert/strict";
import { documentMetadata } from "../src/lib/admin";
test("single-sheet CSV failures explain the required correction in Details", () => {
  const metadata = documentMetadata({ status: "failed", error_code: "CSV_REQUIRES_SINGLE_SHEET" });
  assert.equal(metadata.error_code, "CSV_REQUIRES_SINGLE_SHEET");
  assert.match(metadata.error_message!, /exactly one worksheet/i);
});
