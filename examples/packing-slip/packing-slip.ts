import { createHash } from "node:crypto";
import { defineDocumentTemplate, documentJobRequest } from "../../src/lib/document-template.js";
import type { JsonValue, TDocumentDefinitions } from "../../src/providers/pdfmake/index.js";

/** Minimal native projections. Fetch through the authorized Order association. */
export type PackingOrder = {
  id: string;
  display_id: number | string;
  shipping_address: {
    first_name?: string | null; last_name?: string | null; company?: string | null;
    address_1?: string | null; address_2?: string | null; postal_code?: string | null;
    city?: string | null; province?: string | null; country_code?: string | null;
  } | null;
  items: { id: string; title: string; variant_title?: string | null; variant_sku?: string | null; quantity: number }[];
};
export type PackingFulfillment = {
  id: string; created_at: Date | string; canceled_at?: Date | string | null;
  items: { line_item_id: string | null; quantity: number }[];
};
export type PackingSlipSnapshot = {
  [key: string]: JsonValue;
  example: boolean; order_id: string; order_reference: string; fulfillment_id: string;
  fulfillment_date: string; cancelled_at: string | null; status: "created" | "cancelled";
  company_name: string | null; recipient: string; address: string[];
  lines: { sku: string; product: string; variant: string; quantity: number }[];
};
function date(value: Date | string): string {
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) throw new Error("Invalid fulfillment date");
  return parsed.toISOString();
}
/** No references to mutable source objects or financial fields enter the snapshot. */
export function packingSlipSnapshot(order: PackingOrder, fulfillment: PackingFulfillment, options: { example: boolean; company_name?: string }): PackingSlipSnapshot {
  if (!order.id || !fulfillment.id || !order.shipping_address || !fulfillment.items.length) throw new Error("Order, fulfillment, address and fulfilled lines are required");
  const address = order.shipping_address;
  const seen = new Set<string>();
  const lines = fulfillment.items.map(item => {
    const source = order.items.find(line => line.id === item.line_item_id);
    if (!source || seen.has(source.id) || !Number.isSafeInteger(item.quantity) || item.quantity <= 0 || item.quantity > source.quantity) throw new Error("Invalid or unresolved fulfillment line");
    seen.add(source.id);
    return { sku: source.variant_sku || "—", product: source.title, variant: source.variant_title || "—", quantity: item.quantity };
  });
  const cancelled = fulfillment.canceled_at ? date(fulfillment.canceled_at) : null;
  return {
    example: options.example, order_id: order.id, order_reference: `#${order.display_id}`,
    fulfillment_id: fulfillment.id, fulfillment_date: date(fulfillment.created_at),
    cancelled_at: cancelled, status: cancelled ? "cancelled" : "created",
    company_name: options.company_name || null,
    recipient: [address.first_name, address.last_name].filter(Boolean).join(" "),
    address: [address.company, address.address_1, address.address_2, [address.postal_code, address.city].filter(Boolean).join(" "), address.province, address.country_code?.toUpperCase()].filter((line): line is string => !!line),
    lines,
  };
}

export function packingSlipLayout(data: Record<string, JsonValue>): TDocumentDefinitions {
  const snapshot = data as PackingSlipSnapshot;
  return {
    pageSize: "A4", pageMargins: [40, 40, 40, 45],
    info: { title: `Packing slip ${snapshot.fulfillment_id}`, author: "Manta Documents example" },
    defaultStyle: { font: "Helvetica", fontSize: 10, color: "#151515" },
    content: [
      { text: "MANTA / DOCUMENTS", fontSize: 10, bold: true, characterSpacing: 2, margin: [0, 0, 0, 25] },
      { text: "PACKING SLIP", fontSize: 26, bold: true },
      { text: "Bon de colisage", fontSize: 12, color: "#555555", margin: [0, 3, 0, 16] },
      ...(snapshot.example ? [{ text: "EXAMPLE — FICTIONAL DATA / EXEMPLE — DONNEES FICTIVES", bold: true, color: "#555555", fontSize: 9, margin: [0, 0, 0, 18] as [number, number, number, number] }] : []),
      ...(snapshot.status === "cancelled" ? [{ text: `CANCELLED / ANNULE — ${snapshot.cancelled_at}`, bold: true, color: "#a60000", margin: [0, 0, 0, 15] as [number, number, number, number] }] : []),
      { columns: [
        { width: "*", stack: [
          { text: "SHIP TO / DESTINATAIRE", bold: true, fontSize: 9, color: "#555555" },
          ...(snapshot.company_name ? [{ text: `Company: ${snapshot.company_name}`, bold: true, margin: [0, 8, 0, 3] as [number, number, number, number] }] : []),
          { text: [snapshot.recipient, ...snapshot.address].join("\n"), lineHeight: 1.3, margin: [0, 5, 0, 0] },
        ] },
        { width: 220, stack: [
          { text: `Order / Commande: ${snapshot.order_reference}`, bold: true },
          { text: `Shipment / Envoi:\n${snapshot.fulfillment_id}`, margin: [0, 8, 0, 8] },
          { text: `Date (UTC): ${snapshot.fulfillment_date.replace("T", " ").replace(".000Z", "")}` },
        ] },
      ], margin: [0, 0, 0, 28] },
      { text: "ITEMS IN THIS FULFILLMENT / ARTICLES DE CET ENVOI", bold: true, fontSize: 9, margin: [0, 0, 0, 10] },
      { table: { headerRows: 1, widths: [90, "*", 105, 36], body: [
        ["SKU", "Product / Produit", "Variant / Variante", "Qty"].map(text => ({ text, bold: true, fillColor: "#efefef" })),
        ...snapshot.lines.map(line => [line.sku, line.product, line.variant, { text: String(line.quantity), alignment: "right" as const }]),
      ] }, layout: "lightHorizontalLines" },
      { text: "Quantities apply to this fulfillment only.\nLes quantites concernent uniquement cet envoi.", fontSize: 9, color: "#555555", margin: [0, 20, 0, 0] },
    ],
    footer: (current, total) => ({ text: `${snapshot.example ? "EXAMPLE • " : ""}${snapshot.fulfillment_id}  |  ${current} / ${total}`, fontSize: 8, color: "#666666", margin: [40, 10, 40, 0] }),
  };
}
export const packingSlipTemplate = defineDocumentTemplate({ id: "packing-slip", version: "1", engine: "pdfmake", format: "pdf", layout: packingSlipLayout });

/** Call with a durable saved snapshot and a stable server-derived owner scope. */
export function packingSlipRequest(snapshot: PackingSlipSnapshot, owner_scope: string) {
  const identity = createHash("sha256").update(JSON.stringify([snapshot.order_id, snapshot.fulfillment_id])).digest("hex");
  return documentJobRequest(packingSlipTemplate, {
    data: snapshot, owner_scope, idempotency_key: `packing-slip:${identity}`,
    filename: `packing-slip-${identity.slice(0, 16)}.pdf`,
  });
}
