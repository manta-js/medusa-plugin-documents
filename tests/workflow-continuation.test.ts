import { test } from "node:test";
import assert from "node:assert/strict";
import {
  registerDocumentJobWaiter,
  drainDocumentJobContinuations,
} from "../src/lib/continuations";

function fixture(status = "running") {
  const rows: any[] = [];
  const job: any = {
    id: "job-1",
    status,
    file_id: "file-1",
    checksum: "sha256",
  };
  const calls: any[] = [];
  const service: any = {
    registerDocumentContinuation: async (data: any) => {
      let row = rows.find((r) => r.continuation_key === data.continuation_key);
      if (!row)
        rows.push(
          (row = { id: `wait-${rows.length}`, ...data, status: "pending" }),
        );
      return row;
    },
    deferDocumentContinuation: async () => undefined,
    retrieveDocumentJob: async () => ({ ...job }),
    acknowledgeDocumentContinuation: async (id: string) => {
      rows.find((r) => r.id === id).status = "acknowledged";
    },
    listPendingDocumentContinuations: async () =>
      rows.filter((r) => r.status === "pending"),
  };
  const delivering = new Set<string>();
  service.withDocumentContinuation = async (id: string, handler: any) => {
    const row = rows.find((r) => r.id === id && r.status === "pending");
    if (!row || delivering.has(id)) return;
    delivering.add(id);
    try {
      if (await handler(row)) await service.acknowledgeDocumentContinuation(id);
    } catch { await service.deferDocumentContinuation(id); }
    finally { delivering.delete(id); }
  };
  const engine: any = {
    setStepSuccess: async (data: any) => {
      calls.push(data);
    },
    setStepFailure: async (data: any) => {
      calls.push(data);
    },
    retrieveWorkflowExecution: async () => {
      throw Error("execution unavailable");
    },
  };
  const container: any = {
    resolve: (name: string) => (name === "manta_documents" ? service : engine),
  };
  const context = (id = "parent-1") => ({
    idempotencyKey: `workflow:${id}:await:invoke`,
    workflowId: "workflow",
    transactionId: id,
    stepName: "await",
  });
  return { rows, job, calls, service, engine, container, context };
}
test("pending await persists native context and returns undefined; multiple parents share the job", async () => {
  const f = fixture();
  assert.equal(
    await registerDocumentJobWaiter(
      f.container,
      { job_id: f.job.id, continuation_key: "untrusted" } as any,
      f.context(),
    ),
    undefined,
  );
  await registerDocumentJobWaiter(
    f.container,
    { job_id: f.job.id },
    f.context("parent-2"),
  );
  assert.equal(f.rows.length, 2);
  assert.equal(f.rows[0].continuation_key, f.context().idempotencyKey);
  f.job.status = "ready";
  await drainDocumentJobContinuations(f.container);
  assert.equal(f.calls.length, 2);
  assert.deepEqual(f.calls[0].stepResponse.output, {
    job_id: "job-1",
    status: "ready",
    file_id: "file-1",
    checksum: "sha256",
    mime_type: undefined,
    byte_size: undefined,
  });
  assert.ok(f.rows.every((r) => r.status === "acknowledged"));
});
test("ready before registration and terminal transition during registration use serialized async delivery", async () => {
  for (const ready of [true, false]) {
    const f = fixture(ready ? "ready" : "running");
    const register = f.service.registerDocumentContinuation;
    f.service.registerDocumentContinuation = async (data: any) => {
      const row = await register(data);
      f.job.status = "ready";
      return row;
    };
    const result = await registerDocumentJobWaiter(
      f.container,
      { job_id: f.job.id },
      f.context(),
    );
    assert.equal(result, undefined);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(f.rows[0].status, "acknowledged");
    assert.equal(f.calls.length, 1);
  }
});
test("engine outage leaves a waiter pending; ack gap requires confirmed persisted invoke outcome", async () => {
  const f = fixture();
  await registerDocumentJobWaiter(
    f.container,
    { job_id: f.job.id },
    f.context(),
  );
  f.job.status = "ready";
  f.engine.setStepSuccess = async () => {
    throw Error("broker offline or already done");
  };
  await drainDocumentJobContinuations(f.container);
  assert.equal(f.rows[0].status, "pending");
  f.engine.retrieveWorkflowExecution = async () => ({
    execution: {
      steps: {
        await: {
          definition: { action: "await" },
          invoke: { state: "done", status: "ok" },
        },
      },
    },
  });
  await drainDocumentJobContinuations(f.container);
  assert.equal(f.rows[0].status, "acknowledged");
});
test("failed and cancelled jobs fail parent permanently, including a cancelling parent", async () => {
  for (const status of ["failed", "cancelled"]) {
    const f = fixture();
    await registerDocumentJobWaiter(
      f.container,
      { job_id: f.job.id },
      f.context(),
    );
    f.job.status = status;
    await drainDocumentJobContinuations(f.container);
    assert.equal(f.calls[0].options.forcePermanentFailure, true);
    assert.equal(f.calls[0].options.throwOnError, false);
    assert.match(f.calls[0].stepResponse.message, new RegExp(status));
    const g = fixture(status);
    assert.equal(await registerDocumentJobWaiter(g.container, { job_id: g.job.id }, g.context()), undefined);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(g.calls[0].options.forcePermanentFailure, true);
  }
});
test("returned engine errors and unconfirmed states never acknowledge; later persisted acceptance recovers lost DB ack", async () => {
  const f = fixture();
  await registerDocumentJobWaiter(
    f.container,
    { job_id: f.job.id },
    f.context(),
  );
  f.job.status = "ready";
  f.engine.setStepSuccess = async () => ({
    thrownError: Error("not waiting yet"),
  });
  for (const invoke of [
    { state: "invoking", status: "waiting_response" },
    { state: "skipped", status: "ok" },
  ]) {
    f.engine.retrieveWorkflowExecution = async () => ({
      execution: {
        steps: { step: { definition: { action: "await" }, invoke } },
      },
    });
    await drainDocumentJobContinuations(f.container);
    assert.equal(f.rows[0].status, "pending");
  }
  f.engine.setStepSuccess = async () => undefined;
  const ack = f.service.acknowledgeDocumentContinuation;
  f.service.acknowledgeDocumentContinuation = async () => {
    throw Error("database disconnected after native acceptance");
  };
  await drainDocumentJobContinuations(f.container);
  assert.equal(f.rows[0].status, "pending");
  f.service.acknowledgeDocumentContinuation = ack;
  f.engine.setStepSuccess = async () => {
    throw Error("already done");
  };
  f.engine.retrieveWorkflowExecution = async () => ({
    execution: {
      steps: {
        step: {
          definition: { action: "await" },
          invoke: { state: "done", status: "ok" },
          compensate: { state: "reverted", status: "ok" },
        },
      },
    },
  });
  await drainDocumentJobContinuations(f.container);
  assert.equal(f.rows[0].status, "acknowledged");
});
test("durable SQL registration deduplicates one native parent and rejects rebinding its job", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const { default: DocumentsModuleService } =
    await import("../src/modules/documents/service");
  const db = new DatabaseSync(":memory:");
  db.function("now", () => "2026-12-08T15:00:00Z");
  db.exec(`create table manta_document_continuation (id text primary key, job_id text, continuation_key text, workflow_id text, transaction_id text, step_id text, status text default 'pending', acknowledged_at text, last_error text, created_at text default 'now', updated_at text default 'now', deleted_at text);
    create unique index continuation_key_unique on manta_document_continuation(continuation_key) where deleted_at is null;`);
  const service = Object.create(DocumentsModuleService.prototype) as any;
  const manager = {
    execute: async (sql: string, values: any[] = []) =>
      db.prepare(sql).all(...values),
  };
  const context = { manager };
  const input = {
    job_id: "job-1",
    continuation_key: "native:key",
    workflow_id: "parent",
    transaction_id: "parent-1",
    step_id: "wait",
  };
  const first = await service.registerDocumentContinuation(input, context);
  const second = await service.registerDocumentContinuation(input, context);
  assert.equal(first.id, second.id);
  await assert.rejects(
    service.registerDocumentContinuation(
      { ...input, job_id: "job-2" },
      context,
    ),
    /already belongs/,
  );
  await service.registerDocumentContinuation(
    {
      ...input,
      continuation_key: "another-native:key",
      transaction_id: "parent-2",
    },
    context,
  );
  assert.equal(
    db
      .prepare("select count(*) as count from manta_document_continuation")
      .get()?.count,
    2,
  );
  await service.deferDocumentContinuation(first.id, context);
  assert.equal(
    db
      .prepare(
        "select last_error from manta_document_continuation where id = ?",
      )
      .get(first.id)?.last_error,
    "CONTINUATION_DELIVERY_PENDING",
  );
  await service.acknowledgeDocumentContinuation(first.id, context);
  assert.equal(
    db
      .prepare("select status from manta_document_continuation where id = ?")
      .get(first.id)?.status,
    "acknowledged",
  );
  db.close();
});

test("concurrent drainers deliver a parent once while its native callback is still running", async () => {
  const f = fixture();
  await registerDocumentJobWaiter(f.container, { job_id: f.job.id }, f.context());
  f.job.status = "ready";
  let entered!: () => void;
  let release!: () => void;
  const started = new Promise<void>((resolve) => { entered = resolve; });
  const blocked = new Promise<void>((resolve) => { release = resolve; });
  f.engine.setStepSuccess = async (data: any) => {
    f.calls.push(data);
    entered();
    await blocked;
  };
  const first = drainDocumentJobContinuations(f.container);
  await started;
  await drainDocumentJobContinuations(f.container);
  assert.equal(f.calls.length, 1);
  assert.equal(f.rows[0].status, "pending");
  release();
  await first;
  assert.equal(f.rows[0].status, "acknowledged");
});

test("persisted native acceptance recovers a crash before DB acknowledgement without invoking the parent again", async () => {
  const f = fixture();
  await registerDocumentJobWaiter(f.container, { job_id: f.job.id }, f.context());
  f.job.status = "ready";
  f.engine.retrieveWorkflowExecution = async () => ({ execution: { steps: {
    await: { definition: { action: "await" }, invoke: { status: "ok", state: "done" } },
  } } });
  await drainDocumentJobContinuations(f.container);
  assert.equal(f.rows[0].status, "acknowledged");
  assert.equal(f.calls.length, 0);
});

test("await rejects a missing document before persisting any parent subscription", async () => {
  const f = fixture();
  f.service.retrieveDocumentJob = async () => { throw Error("Document job not found"); };
  await assert.rejects(registerDocumentJobWaiter(f.container, { job_id: "missing" }, f.context()), /not found/);
  assert.equal(f.rows.length, 0);
  assert.equal(f.calls.length, 0);
});

test("same native identity rearms completed or expired subscriptions without extending pending delivery retention", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const { default: DocumentsModuleService } = await import("../src/modules/documents/service");
  const db = new DatabaseSync(":memory:");
  let now = "2026-12-01T12:00:00Z";
  db.function("now", () => now);
  db.exec(`create table manta_document_continuation (id text primary key, job_id text, continuation_key text, workflow_id text, transaction_id text, step_id text, status text default 'pending', acknowledged_at text, last_error text, created_at text default (now()), updated_at text default (now()), deleted_at text);
    create unique index continuation_key_unique on manta_document_continuation(continuation_key) where deleted_at is null;`);
  const manager = { execute: async (sql: string, values: any[] = []) => db.prepare(sql).all(...values) };
  const service: any = Object.create(DocumentsModuleService.prototype);
  const input = { job_id: "job-1", continuation_key: "parent:stable:await:invoke", workflow_id: "parent", transaction_id: "stable", step_id: "await" };
  const first = await service.registerDocumentContinuation(input, { manager });
  now = "2026-12-02T12:00:00Z";
  const pending = await service.registerDocumentContinuation(input, { manager });
  assert.equal(pending.created_at, first.created_at, "a pending replay must not extend its delivery window");
  await service.acknowledgeDocumentContinuation(first.id, { manager });
  for (const previous of ["acknowledged", "expired"]) {
    db.prepare("update manta_document_continuation set status=?,last_error='OLD_DELIVERY_ERROR' where id=?").run(previous, first.id);
    now = previous === "acknowledged" ? "2026-12-10T12:00:00Z" : "2026-12-20T12:00:00Z";
    const next = await service.registerDocumentContinuation(input, { manager });
    assert.equal(next.id, first.id);
    assert.equal(next.status, "pending");
    assert.equal(next.created_at, now);
    assert.equal(next.acknowledged_at, null);
    assert.equal(next.last_error, null);
  }
  const before = db.prepare("select * from manta_document_continuation").get();
  now = "2026-12-21T12:00:00Z";
  await assert.rejects(service.registerDocumentContinuation({ ...input, job_id: "another-job" }, { manager }), /already belongs/);
  assert.deepEqual(db.prepare("select * from manta_document_continuation").get(), before, "conflicting rebinding must not mutate the existing subscription");
  db.close();
});

test("a second native execution with the same key resumes while replay of a completed execution does not repeat effects", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const { default: DocumentsModuleService } = await import("../src/modules/documents/service");
  const db = new DatabaseSync(":memory:");
  let now = "2026-12-01T12:00:00Z";
  db.function("now", () => now);
  db.exec(`create table manta_document_continuation (id text primary key, job_id text, continuation_key text, workflow_id text, transaction_id text, step_id text, status text default 'pending', acknowledged_at text, last_error text, created_at text default (now()), updated_at text default (now()), deleted_at text);
    create unique index continuation_key_unique on manta_document_continuation(continuation_key) where deleted_at is null;`);
  const manager = { execute: async (sql: string, values: any[] = []) => db.prepare(sql.replace(" for update skip locked", "")).all(...values) };
  const context = { manager, transactionManager: manager };
  const persisted: any = Object.create(DocumentsModuleService.prototype);
  const f = fixture("ready");
  f.service.registerDocumentContinuation = (input: any) => persisted.registerDocumentContinuation(input, context);
  f.service.listPendingDocumentContinuations = async () => db.prepare("select * from manta_document_continuation where status='pending'").all();
  f.service.withDocumentContinuation = (id: string, callback: any) => persisted.withDocumentContinuation(id, callback, context);
  let invoke: any = { status: "waiting_response", state: "invoking" };
  let effects = 0;
  f.engine.retrieveWorkflowExecution = async () => ({ execution: { steps: { await: { definition: { action: "await" }, invoke } } } });
  f.engine.setStepSuccess = async () => { effects++; invoke = { status: "ok", state: "done" }; };
  const register = async () => {
    assert.equal(await registerDocumentJobWaiter(f.container, { job_id: f.job.id }, f.context()), undefined);
    await new Promise(resolve => setImmediate(resolve));
  };
  await register();
  assert.equal(effects, 1);
  await register();
  assert.equal(effects, 1, "persisted native acceptance prevents duplicate downstream effects");
  // SDK retention cleanup removes the previous native execution. A fresh run at
  // the same workflow/transaction/step key is now observed in waiting_response.
  now = "2026-12-10T12:00:00Z";
  invoke = { status: "waiting_response", state: "invoking" };
  await register();
  assert.equal(effects, 2);
  assert.equal(db.prepare("select status from manta_document_continuation").get()!.status, "acknowledged");
  db.close();
});
