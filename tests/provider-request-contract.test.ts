import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { validateDocumentJobRequest } from "../src/lib/job-schema";

for (const provider of ["react-pdf", "pdfme", "pdfmake", "excel"]) {
  for (const locale of ["en", "fr"]) {
    test(`complete ${provider} ${locale} HTTP request contract fixtures match the admission schema`, () => {
      const fixtures = JSON.parse(readFileSync(new URL("./fixtures/provider-http-requests.json", import.meta.url), "utf8")) as Record<string, Record<string, unknown>[]>;
      const requests = fixtures[`${provider}:${locale}`];
      assert.ok(requests.length > 0);
      for (const request of requests) {
        assert.ok(Object.hasOwn(request, "provider_id"));
        assert.ok(Object.hasOwn(request, "idempotency_key"));
        assert.equal(request.access, "public");
        assert.equal(Object.hasOwn(request, "owner_scope"), false);
        // HTTP derives this scope from the merchant; it is not supplied by the browser.
        assert.doesNotThrow(() => validateDocumentJobRequest({ ...request, owner_scope: "merchant:documentation" }));
      }
    });
  }
}
