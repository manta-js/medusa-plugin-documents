import assert from "node:assert/strict";
import test from "node:test";
import { templates, templatePreview } from "../src/lib/admin";
import { createReactPdfProvider } from "../src/providers/react-pdf";
const provider = createReactPdfProvider({ templates: { report: { "1": { modulePath: "/private/report.js", rendererModulePath: "/private/renderer.js" } } }, templateMetadata: { report: { "1": { variables: [{ name: "title", type: "string" }], source: { language: "tsx", code: "export default Report" }, exampleData: { title: "Configured example" }, structureData: { layoutPreview: true } } }, phantom: { "1": { name: "phantom" } } } });
function request(query = {}, body: unknown = undefined) {
  const admitted: any[] = [];
  const req = { method: body === undefined ? "GET" : "POST", query, body, auth_context: { actor_id: "merchant_test", actor_type: "user" }, scope: { resolve: () => ({ jobProviders: new Map([[provider.id, provider]]), privateStorageVerified: true, admitDocumentJob: async (value: any) => { admitted.push(value); return { ...value, id: "job", status: "queued" }; }, prepareDocumentJobDispatch: async () => null }) } };
  let payload: any; let status = 200;
  const res = { json(value: any) { payload = value; }, status(value: number) { status = value; return this; }, setHeader() {} };
  return { req, res, admitted, result: () => ({ payload, status }) };
}
test("factory catalog enumerates only actual revisions and omits paths and example input", () => {
  const entries = provider.listTemplates!() as any[];
  assert.equal(entries.length, 1);
  assert.equal(entries[0].template_version, "1");
  assert.equal(entries[0].preview_available, true);
  assert.ok(entries[0].source.code);
  assert.doesNotMatch(JSON.stringify(entries), /private|Configured example|phantom/);
  entries[0].variables[0].name = "changed";
  assert.equal((provider.listTemplates!() as any[])[0].variables[0].name, "title");
  assert.equal(provider.getTemplatePreviewInput!("missing", "1"), undefined);
});
test("catalog searches before pagination, counts matches, and bounds queries", async () => {
  const context = request({ q: "report", provider_id: "react-pdf", format: "pdf", limit: "1", offset: "1" });
  await templates(context.req as never, context.res as never);
  assert.deepEqual(context.result().payload, { templates: [], count: 1, limit: 1, offset: 1 });
  for (const query of [{ limit: "201" }, { offset: "-1" }, { q: "x".repeat(201) }, { format: "../pdf" }]) {
    const invalid = request(query);
    await assert.rejects(templates(invalid.req as never, invalid.res as never), /Invalid template/);
  }
});
test("preview admits a private asynchronous merchant job using server example data only", async () => {
  const context = request({}, { provider_id: "react-pdf", template_ref: "report", template_version: "1", format: "pdf" });
  await templatePreview(context.req as never, context.res as never);
  assert.equal(context.result().status, 202);
  assert.equal(context.admitted[0].owner_scope, "merchant:merchant_test");
  assert.equal(context.admitted[0].access, "private");
  assert.deepEqual({ ...context.admitted[0].input.data }, { title: "Configured example" });
  assert.doesNotMatch(JSON.stringify(context.result()), /Configured example|private\/report/);
});
test("preview rejects arbitrary fields, unsupported formats and unregistered revisions", async () => {
  const base = { provider_id: "react-pdf", template_ref: "report", template_version: "1", format: "pdf" };
  for (const body of [{ ...base, input: {} }, { ...base, access: "public" }, { ...base, modulePath: "/x" }, { ...base, format: "txt" }, { ...base, template_version: "2" }]) {
    const context = request({}, body);
    await assert.rejects(templatePreview(context.req as never, context.res as never));
    assert.equal(context.admitted.length, 0);
  }
});
test("missing server example returns actionable conflict and auth rejects customers", async () => {
  const context = request({}, { provider_id: "react-pdf", template_ref: "report", template_version: "1", format: "pdf" });
  const bare = createReactPdfProvider({ templates: { report: { "1": { modulePath: "/private/report.js", rendererModulePath: "/private/renderer.js" } } } });
  const original = context.req.scope.resolve;
  context.req.scope.resolve = () => ({ ...original(), jobProviders: new Map([[bare.id, bare]]) });
  await assert.rejects(templatePreview(context.req as never, context.res as never), /Configure server-owned example data/);
  assert.equal(context.admitted.length, 0);
  context.req.auth_context.actor_type = "customer";
  await assert.rejects(templatePreview(context.req as never, context.res as never), /merchant|user|Unauthorized/i);
});
test("generic providers can omit catalog capability and extra registration fields stay private", async () => {
  const context = request();
  context.req.scope.resolve = (() => ({ jobProviders: new Map([["generic", { id: "generic", formats: ["pdf"] }]]) })) as never;
  await templates(context.req as never, context.res as never);
  assert.equal(context.result().payload.count, 0);
  context.req.scope.resolve = (() => ({ jobProviders: new Map([["generic", { id: "generic", formats: ["pdf"], listTemplates: () => [{ template_ref: "safe", preview_available: false, modulePath: "/secret/path", input: { secret: true }, source: { language: "js", code: "export {}", path: "/secret/source" }, variables: [{ name: "title", secret: true }] }] }]]) })) as never;
  await templates(context.req as never, context.res as never);
  assert.doesNotMatch(JSON.stringify(context.result()), /secret|modulePath|input/);
});
test("catalog rejects overlarge source and accessor/prototype JSON", async () => {
  const { catalogJson } = await import("../src/lib/template-catalog");
  for (const value of [JSON.parse('{"__proto__":{}}'), { get secret() { throw new Error("accessor invoked"); } }, { text: "x".repeat(200001) }]) assert.throws(() => catalogJson(value), /catalog/);
  const context = request();
  context.req.scope.resolve = (() => ({ jobProviders: new Map([["generic", { id: "generic", formats: ["pdf"], listTemplates: () => Array.from({ length: 20001 }, () => ({})) }]]) })) as never;
  await assert.rejects(templates(context.req as never, context.res as never), /20000/);
});


test("template output restrictions filter before count and refuse unsupported example formats", async () => {
  const context = request({ format: "csv" });
  const limited = { id: "workbook", formats: ["xlsx", "csv"], listTemplates: () => [{ template_ref: "sheets", formats: ["xlsx"], preview_available: true }], getTemplatePreviewInput: () => { throw new Error("must not generate unsupported format"); } };
  context.req.scope.resolve = (() => ({ jobProviders: new Map([[limited.id, limited]]) })) as never;
  await templates(context.req as never, context.res as never);
  assert.equal(context.result().payload.count, 0);
  context.req.body = { provider_id: "workbook", template_ref: "sheets", format: "csv" };
  await assert.rejects(templatePreview(context.req as never, context.res as never), /does not support/);
});

test("structure preview uses private server structure data and never example records", async () => {
  const context = request({}, { provider_id: "react-pdf", template_ref: "report", template_version: "1", format: "pdf", mode: "structure" });
  await templatePreview(context.req as never, context.res as never);
  assert.equal(context.result().status, 202);
  assert.equal(context.admitted[0].access, "private");
  assert.deepEqual({ ...context.admitted[0].input.data }, { layoutPreview: true });
  assert.match(context.admitted[0].filename, /-structure\.pdf$/);
  const catalog = request();
  await templates(catalog.req as never, catalog.res as never);
  assert.equal(catalog.result().payload.templates[0].structure_preview_available, true);
  assert.doesNotMatch(JSON.stringify(catalog.result()), /exampleData|structureData|layoutPreview|Configured example/);
});
test("preview mode is strict and structure support is explicit", async () => {
  const base = { provider_id: "react-pdf", template_ref: "report", template_version: "1", format: "pdf" };
  const invalid = request({}, { ...base, mode: "empty" });
  await assert.rejects(templatePreview(invalid.req as never, invalid.res as never), /Invalid template/);
  assert.equal(invalid.admitted.length, 0);
  const bare = createReactPdfProvider({ templates: { report: { "1": { modulePath: "/private/report.js", rendererModulePath: "/private/renderer.js" } } }, templateMetadata: { report: { "1": { exampleData: { title: "Example only" } } } } });
  const unsupported = request({}, { ...base, mode: "structure" });
  const original = unsupported.req.scope.resolve;
  unsupported.req.scope.resolve = () => ({ ...original(), jobProviders: new Map([[bare.id, bare]]) });
  await assert.rejects(templatePreview(unsupported.req as never, unsupported.res as never), (error: any) => error.type === "conflict" && /structure/.test(error.message));
  assert.equal(unsupported.admitted.length, 0);
  const noMethod = request();
  noMethod.req.scope.resolve = (() => ({ jobProviders: new Map([["generic", { id: "generic", formats: ["pdf"], listTemplates: () => [{ template_ref: "safe", structure_preview_available: true }] }]]) })) as never;
  await templates(noMethod.req as never, noMethod.res as never);
  assert.equal(noMethod.result().payload.templates[0].structure_preview_available, false);
});
