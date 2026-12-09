import { test } from "node:test";
import assert from "node:assert/strict";
import { createContainer, asValue } from "@medusajs/framework/awilix";
import {
  setDocumentRequester,
  getDocumentRequester,
  assertDocumentJobAuthorized,
  DocumentJobAuthorizationError,
} from "../src/lib/job-authorization";
import { documents } from "../src/lib/admin";

test("trusted document requester is scoped and contains no browser-provided Company", () => {
  const container = createContainer();
  setDocumentRequester(container as any, {
    actor_type: "user",
    actor_id: "bob",
    company_id: "forged",
  });
  assert.deepEqual(getDocumentRequester(container as any), {
    actor_type: "user",
    actor_id: "bob",
  });
  assert.equal(getDocumentRequester(createContainer() as any), undefined);
});
test("generic document policies receive original identity and fail closed", async () => {
  const container = createContainer();
  let seen: any;
  container.register({
    manta_documents: asValue({
      jobAuthorizers: new Map([
        [
          "sales",
          async (job: any, _container: any, stage: any) => {
            seen = { job, stage };
            throw new Error("private reason");
          },
        ],
      ]),
    }),
  });
  const job = {
    provider_id: "test",
    format: "csv",
    filename: "test.csv",
    input: {},
    owner_scope: "company:a",
    idempotency_key: "one",
    requested_by: { actor_type: "user" as const, actor_id: "bob" },
  };
  await assert.rejects(
    assertDocumentJobAuthorized(container as any, job, "execute"),
    (error: any) =>
      error instanceof DocumentJobAuthorizationError &&
      error.error_code === "AUTHORIZATION_DENIED",
  );
  assert.equal(seen.job.requested_by.actor_id, "bob");
  assert.equal(seen.stage, "execute");
});
test("Documents remains autonomous with no installed authorization extension", async () => {
  const container = createContainer();
  container.register({ manta_documents: asValue({}) });
  await assertDocumentJobAuthorized(
    container as any,
    {
      provider_id: "test",
      format: "csv",
      filename: "test.csv",
      input: {},
      owner_scope: "merchant:alice",
      idempotency_key: "one",
    },
    "execute",
  );
});
test("generic HTTP cannot forge the persisted requester", async () => {
  const req: any = {
    auth_context: { actor_type: "user", actor_id: "bob" },
    method: "POST",
    body: { requested_by: { actor_type: "user", actor_id: "alice" } },
    scope: {},
  };
  await assert.rejects(documents(req, {} as any), /assigned by the server/);
});

test("authorizer registration is immediately effective and returns a real Promise", async () => {
  const { default: DocumentsModuleService } =
    await import("../src/modules/documents/service");
  const service = Object.create(
    DocumentsModuleService.prototype,
  ) as InstanceType<typeof DocumentsModuleService>;
  Object.defineProperty(service, "jobAuthorizers", { value: new Map() });
  const container = createContainer();
  container.register({ manta_documents: asValue(service) });
  let calls = 0;
  const result = service.registerJobAuthorizer("fixture", () => {
    calls++;
  });
  assert.ok(result instanceof Promise);
  await assertDocumentJobAuthorized(
    container as any,
    {
      provider_id: "test",
      format: "csv",
      filename: "test.csv",
      input: {},
      owner_scope: "merchant:alice",
      idempotency_key: "one",
    },
    "execute",
  );
  assert.equal(calls, 1);
  assert.throws(
    () => service.registerJobAuthorizer("fixture", () => {}),
    /duplicate/,
  );
  await result;
});
