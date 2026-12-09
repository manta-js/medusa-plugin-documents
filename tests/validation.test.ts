import assert from "node:assert/strict";
import test from "node:test";
import {
  validateData,
  canonical,
  generateInputSchema,
} from "../src/lib/schema";
test("validation requires declared fields and rejects undeclared private data", () => {
  const schema = {
    type: "object" as const,
    required: ["title"],
    properties: { title: { type: "string" as const } },
  };
  assert.throws(() => validateData(schema, {}), /required/);
  assert.throws(
    () => validateData(schema, { title: "OK", secret: "hidden" }),
    /not allowed/,
  );
  validateData(schema, { title: "OK" });
});
test("validation rejects nonfinite numbers and excessive arrays", () => {
  assert.throws(() => validateData({ type: "number" }, Infinity));
  assert.throws(() =>
    validateData({ type: "array", maxItems: 1, items: { type: "string" } }, [
      "a",
      "b",
    ]),
  );
});
test("validation rejects executable and prototype payloads", () => {
  assert.throws(() =>
    validateData(
      { type: "object", additionalProperties: true },
      { fn: () => 1 },
    ),
  );
  assert.throws(() =>
    validateData(
      { type: "object", additionalProperties: true },
      JSON.parse('{"__proto__":{"x":true}}'),
    ),
  );
});
test("fingerprint canonicalization is independent of JSON property order", () => {
  assert.equal(canonical({ b: 2, a: 1 }), canonical({ a: 1, b: 2 }));
});
test("input rejects traversal filenames and unknown visibility flags", () => {
  const value = {
    owner_scope: "company_a",
    source_ref: "offer_a",
    source_revision: "1",
    template_handle: "proposal",
    template_version: 1,
    format: "pdf",
    data: {},
    idempotency_key: "once",
    filename: "../private.pdf",
  };
  assert.equal(generateInputSchema.safeParse(value).success, false);
  assert.equal(
    generateInputSchema.safeParse({
      ...value,
      filename: "safe.pdf",
      access: "internal",
    }).success,
    false,
  );
});
