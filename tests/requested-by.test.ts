import assert from "node:assert/strict";
import test from "node:test";
import { submitDocumentJob } from "../src/async";
import { documents, documentMetadata } from "../src/lib/admin";
import { validateDocumentJobRequest } from "../src/lib/job-schema";
const input = { provider_id: "fixture", format: "csv", filename: "test.csv", input: {}, owner_scope: "merchant:scope", idempotency_key: "request", access: "public" as const };
function fixture() {
  const rows: any[] = [];
  const service: any = { tagDefinitions: [], privateStorageVerified: true, jobProviders: new Map([["fixture", { formats: ["csv"] }]]), prepareDocumentJobDispatch: async () => null, admitDocumentJob: async (data: any) => {
    const old = rows.find(row => row.idempotency_key === data.idempotency_key);
    if (old) { assert.equal(old.fingerprint, data.fingerprint); return old; }
    const row = { ...data, id: "job", status: "queued" }; rows.push(row); return row;
  }};
  return { rows, service, container: { resolve: (key: string) => key === "user" ? { retrieveUser: async (id: string) => ({ id, first_name: id === "A" ? "Alice" : "Bob", last_name: "User" }) } : service } as any };
}
test("trusted admission records system or explicit workflow while provenance does not change replay identity", async () => {
  const x = fixture(); const system = await submitDocumentJob(x.container, input);
  assert.deepEqual(system.requested_by, { type: "system" }); assert.ok(system.requested_at);
  const replay = await submitDocumentJob(x.container, { ...input, requested_by: { type: "workflow", name: "nightly" } } as any);
  assert.equal(replay, system); assert.deepEqual(replay.requested_by, { type: "system" });
  const workflow = await submitDocumentJob(x.container, { ...input, idempotency_key: "workflow", requested_by: { type: "workflow", name: "nightly" } } as any);
  assert.deepEqual(workflow.requested_by, { type: "workflow", name: "nightly" });
});
test("HTTP derives actual user names and rejects client provenance and timestamps", async () => {
  const x = fixture(); const { owner_scope: _owner, ...body } = input;
  for (const spoof of [{ requested_by: { type: "user", id: "B", name: "Bob" } }, { requested_at: "2000-01-01" }])
    await assert.rejects(documents({ method: "POST", auth_context: { actor_type: "user", actor_id: "A" }, body: { ...body, ...spoof }, scope: x.container } as any, {} as any));
  for (const id of ["A", "B"]) {
    let payload: any;
    await documents({ method: "POST", auth_context: { actor_type: "user", actor_id: id }, body: { ...body, idempotency_key: id }, scope: x.container } as any, { status() { return this; }, json(value: any) { payload = value; } } as any);
    assert.deepEqual(payload.document.requested_by, { type: "user", id, name: `${id === "A" ? "Alice" : "Bob"} User` });
  }
});
test("history stays unknown and server timestamps cannot be supplied", () => {
  assert.equal(documentMetadata({ status: "ready" }).requested_by, null);
  assert.equal(documentMetadata({ status: "ready" }).requested_at, null);
  assert.throws(() => validateDocumentJobRequest({ ...input, requested_at: "2000-01-01" }));
});

test("retry changes the current initiator/date only after acceptance, preserving creation and input", async () => {
  const { default: DocumentsModuleService } = await import("../src/modules/documents/service");
  const row: any = { id: "job", status: "failed", created_at: "2026-01-01", requested_at: "2026-01-02", requested_by: { type: "user", id: "A", name: "Alice" }, input: { immutable: true } };
  const service: any = Object.create(DocumentsModuleService.prototype);
  service.updateDocumentJobs = async (data: any) => Object.assign(row, data);
  const manager = { execute: async () => [{ ...row }], flush: async () => {} };
  const context = { manager, transactionManager: manager };
  const bob = { type: "user", id: "B", name: "Bob" };
  await service.controlDocumentJob("job", "retry", context, bob);
  assert.deepEqual(row.requested_by, bob); assert(row.requested_at instanceof Date);
  assert.equal(row.created_at, "2026-01-01"); assert.deepEqual(row.input, { immutable: true });
  const accepted = row.requested_at;
  await assert.rejects(service.controlDocumentJob("job", "retry", context, { type: "system" }), /Only failed/);
  assert.deepEqual(row.requested_by, bob); assert.equal(row.requested_at, accepted);
  row.status = "failed"; row.workflow_transaction_id = "pending";
  await assert.rejects(service.controlDocumentJob("job", "retry", context, { type: "system" }), /acknowledged/);
  assert.deepEqual(row.requested_by, bob); assert.equal(row.requested_at, accepted);
});

test("atomic admission assigns its own time and preserves existing row provenance on replay", async () => {
  const { default: DocumentsModuleService } = await import("../src/modules/documents/service");
  const rows: any[] = [];
  const service: any = Object.create(DocumentsModuleService.prototype);
  service.createDocumentJobs = async (data: any) => { const row = { ...data, id: "job" }; rows.push(row); return row; };
  const manager = { execute: async (sql: string) => sql.includes("pg_advisory") ? [] : rows, flush: async () => {} };
  const context = { manager, transactionManager: manager };
  const first = await service.admitDocumentJob({ ...input, fingerprint: "same", requested_at: "forged" }, context);
  assert(first.requested_at instanceof Date); assert.deepEqual(first.requested_by, { type: "system" });
  const replay = await service.admitDocumentJob({ ...input, fingerprint: "same", requested_by: { type: "user", id: "B", name: null } }, context);
  assert.equal(first, replay); assert.equal(rows.length, 1);
  await assert.rejects(service.admitDocumentJob({ ...input, fingerprint: "different" }, context), /Idempotency/);
  assert.deepEqual(first.requested_by, { type: "system" });
});

test("Admin settings default on and honor native module opt-out without changing read authorization", async () => {
  const { default: DocumentsModuleService } = await import("../src/modules/documents/service");
  const { documentSettings } = await import("../src/lib/admin");
  for (const disabled of [false, true]) {
    const service = new DocumentsModuleService({}, disabled ? { admin: { completion_toasts: false } } : {});
    let payload: any;
    await documentSettings({ auth_context: { actor_type: "user", actor_id: "A" }, scope: { resolve: () => service } } as any, { setHeader() {}, json(value: any) { payload = value; } } as any);
    assert.deepEqual(payload, { admin: { completion_toasts: !disabled }, capabilities: { private_download_links: true } });
  }
  await assert.rejects(documentSettings({ auth_context: { actor_type: "customer", actor_id: "A" } } as any, {} as any), /authentication/);
});

test("public helper preserves authenticated context across template and workflow requests and rejects backend lookup errors", async () => {
  const { documentRequester } = await import("../src/lib/document-requester");
  const { defineDocumentTemplate, documentJobRequest, TEMPLATE_PROVIDER_ID } = await import("../src/lib/document-template");
  const x = fixture();
  const user = await documentRequester({ auth_context: { actor_type: "user", actor_id: "A" }, scope: x.container } as any);
  const template = defineDocumentTemplate({ id: "test", engine: { id: "test", formats: ["csv"], mimeTypes: { csv: "text/csv" }, generate: async () => ({ path: "test", mime_type: "text/csv" }) }, format: "csv" });
  const request = documentJobRequest(template, { data: {}, owner_scope: "scope", idempotency_key: "template", requested_by: user });
  assert.deepEqual(JSON.parse(JSON.stringify(request)).requested_by, user);
  x.service.jobProviders.set(TEMPLATE_PROVIDER_ID, { formats: ["csv"] });
  const wrapped = await submitDocumentJob(x.container, { template, data: {}, owner_scope: "scope", idempotency_key: "wrapped", requested_by: user, access: "public" });
  assert.deepEqual(wrapped.requested_by, user);
  assert.deepEqual(await documentRequester({ auth_context: { actor_type: "api-key", actor_id: "key" } } as any), { type: "system" });
  await assert.rejects(documentRequester({ auth_context: { actor_type: "user", actor_id: "A" }, scope: { resolve: () => ({ retrieveUser: async () => { throw Error("User backend unavailable"); } }) } } as any), /unavailable/);
});

test("application-facing workflow admission records the parent name and preserves an explicit user", async () => {
  const { createWorkflow, WorkflowResponse } = await import("@medusajs/framework/workflows-sdk");
  const { createMedusaContainer } = await import("@medusajs/framework/utils");
  const { asValue } = await import("@medusajs/framework/awilix");
  const { submitDocumentJobStep } = await import("../src/workflows/await-job");
  const workflow = createWorkflow("requested-by-parent-test", function (data: { request: typeof input }) {
    return new WorkflowResponse(submitDocumentJobStep({ request: data.request }));
  });
  for (const requested_by of [undefined, { type: "user" as const, id: "A", name: "Alice" }]) {
    const x = fixture(); const container = createMedusaContainer();
    container.register({ manta_documents: asValue(x.service) });
    const { result } = await workflow(container).run({ input: { request: { ...input, ...(requested_by ? { requested_by } : {}) } } });
    assert.deepEqual(result.requested_by, requested_by ?? { type: "workflow", name: "requested-by-parent-test" });
  }
});

test("HTTP retry derives the retrying actor and refuses any client provenance", async () => {
  const { retry } = await import("../src/lib/admin");
  const x = fixture();
  x.service.retrieveDocumentJob = async () => ({ id: "job", owner_scope: input.owner_scope, status: "failed" });
  x.service.controlDocumentJob = async (_id: string, _action: string, _context: unknown, requester: unknown) => ({ id: "job", status: "queued", requested_by: requester, requested_at: new Date() });
  for (const body of [{ requested_by: { type: "user", id: "A", name: "Alice" } }, { requested_at: "2000-01-01" }, { owner_scope: "merchant:A" }])
    await assert.rejects(retry({ params: { id: "job" }, body, auth_context: { actor_type: "user", actor_id: "B" }, scope: x.container } as any, {} as any), /no client-controlled/);
  let response: any;
  await retry({ params: { id: "job" }, body: {}, auth_context: { actor_type: "user", actor_id: "B" }, scope: x.container } as any, { status() { return this; }, json(value: any) { response = value; } } as any);
  assert.deepEqual(response.document.requested_by, { type: "user", id: "B", name: "Bob User" });
  assert(response.document.requested_at instanceof Date);
});
