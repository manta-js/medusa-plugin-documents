import assert from "node:assert/strict";
import test from "node:test";
import { requireMerchantActor } from "../src/lib/authorization";
test("merchant User and native secret key contexts retain their stable actor identity", () => {
  assert.equal(
    requireMerchantActor({ actor_type: "user", actor_id: "user_a" }),
    "user_a",
  );
  assert.equal(
    requireMerchantActor({ actor_type: "api-key", actor_id: "apk_a" }),
    "apk_a",
  );
});
test("authenticated customers and unregistered/anonymous contexts cannot access merchant documents", () => {
  for (const context of [
    undefined,
    { actor_type: "customer", actor_id: "cus_a" },
    { actor_type: "user", actor_id: "" },
    { actor_type: "user", actor_id: 42 },
  ])
    assert.throws(
      () => requireMerchantActor(context),
      /Merchant authentication required/,
    );
});
