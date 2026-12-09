import assert from "node:assert/strict";
import { test } from "node:test";
import { createPdfmeProvider } from "../src/providers/pdfme/index.js";


test("request descriptors are rejected without executing getters or serialization hooks", () => {
  const provider = createPdfmeProvider({ templates: { proof: { "1": { basePdf: { width: 210, height: 297, padding: [0, 0, 0, 0] }, schemas: [] } } }, maxInputBytes: 512 });
  let calls = 0;
  const hook = () => { calls++; return {}; };
  const input = () => ({ templateRef: "proof", templateVersion: "1", data: { company: "x".repeat(1024) } });
  const getterInput = Object.defineProperty(input(), "templateRef", { enumerable: true, get: hook });
  const getterData = Object.defineProperty({}, "company", { enumerable: true, get: hook });
  const hiddenHook = Object.defineProperty(input(), "toJSON", { value: hook });
  const hiddenDataHook = Object.defineProperty(input().data, "toJSON", { value: hook });
  for (const request of [getterInput, { ...input(), data: getterData }, hiddenHook, { ...input(), data: hiddenDataHook }, { ...input(), toJSON: hook }]) {
    assert.throws(() => provider.validate(request));
    assert.equal(calls, 0, "untrusted input must never run application code");
  }
  assert.throws(() => provider.validate(input()), /byte limit/);
});


test("encoded input limits include all validated strings at the exact boundary", () => {
  const templates = { proof: { "1": { basePdf: { width: 210, height: 297, padding: [0, 0, 0, 0] as [number, number, number, number] }, schemas: [] } } };
  const input = { templateRef: "proof", templateVersion: "1", data: { company: "Café €", toJSON: "literal field" } };
  const bytes = Buffer.byteLength(JSON.stringify(input));
  createPdfmeProvider({ templates, maxInputBytes: bytes }).validate(input);
  assert.throws(() => createPdfmeProvider({ templates, maxInputBytes: bytes - 1 }).validate(input), /byte limit/);
});
