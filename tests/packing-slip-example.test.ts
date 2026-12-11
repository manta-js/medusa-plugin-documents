import assert from "node:assert/strict";
import test from "node:test";
import { packingSlipSnapshot, packingSlipRequest, packingSlipTemplate } from "../examples/packing-slip/packing-slip.js";

const order = {
  id: "order_example", display_id: 1042,
  shipping_address: { first_name: "Camille", last_name: "Martin", company: "Atelier Exemple SAS", address_1: "12 rue des Ateliers", postal_code: "75011", city: "Paris", country_code: "fr" },
  items: [
    { id: "item_a", title: "Work gloves", variant_title: "Size M", variant_sku: "GLV-M", quantity: 8, unit_price: 1200 },
    { id: "item_b", title: "Protective glasses", variant_title: "Clear", variant_sku: "GLS-CLR", quantity: 4, unit_price: 3000 },
  ],
};
const fulfillment = { id: "ful_example_a", created_at: "2026-12-11T09:00:00Z", canceled_at: null, items: [{ line_item_id: "item_a", quantity: 3 }] };

test("packing slip contains only quantities of its fulfillment and no financial fields", () => {
  const source = structuredClone(order);
  const snapshot = packingSlipSnapshot(source, fulfillment, { example: true, company_name: "Atelier Exemple SAS" });
  assert.deepEqual(snapshot.lines, [{ sku: "GLV-M", product: "Work gloves", variant: "Size M", quantity: 3 }]);
  assert.equal(snapshot.company_name, "Atelier Exemple SAS");
  assert.doesNotMatch(JSON.stringify(snapshot), /unit_price|total|tax|payment|1200|3000/);
  source.items[0].title = "Changed after snapshot";
  assert.equal(snapshot.lines[0].product, "Work gloves");
});

test("two partial fulfillments produce separate requests; reprint has the same document key and snapshot", () => {
  const first = packingSlipSnapshot(order, fulfillment, { example: true });
  const second = packingSlipSnapshot(order, { ...fulfillment, id: "ful_example_b", items: [{ line_item_id: "item_a", quantity: 5 }, { line_item_id: "item_b", quantity: 4 }] }, { example: true });
  const request = packingSlipRequest(first, "admin:example");
  assert.equal(request.idempotency_key, packingSlipRequest(structuredClone(first), "admin:example").idempotency_key);
  assert.notEqual(request.idempotency_key, packingSlipRequest(second, "admin:example").idempotency_key);
  assert.deepEqual(second.lines.map(line => line.quantity), [5, 4]);
  assert.deepEqual(request.input.data, first);
});

test("cancelled fulfillment is explicitly identified without mutating native order or fulfillment", () => {
  const cancelled = { ...fulfillment, canceled_at: "2026-12-11T10:00:00Z" };
  const before = JSON.stringify(cancelled);
  const snapshot = packingSlipSnapshot(order, cancelled, { example: true });
  assert.equal(snapshot.status, "cancelled");
  assert.match(JSON.stringify(packingSlipTemplate.layout(snapshot)), /CANCELLED/);
  assert.equal(JSON.stringify(cancelled), before);
});

test("unresolved, duplicate or invalid fulfillment lines fail rather than print the order quantities", () => {
  for (const items of [[{ line_item_id: "missing", quantity: 1 }], [{ line_item_id: "item_a", quantity: 0 }], [{ line_item_id: "item_a", quantity: 9 }], [fulfillment.items[0], fulfillment.items[0]], []]) {
    assert.throws(() => packingSlipSnapshot(order, { ...fulfillment, items }, { example: true }));
  }
});
