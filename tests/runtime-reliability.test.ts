import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readdirSync } from "node:fs";
import DocumentsModuleService from "../src/modules/documents/service";

function fixture() {
  const db = new DatabaseSync(":memory:");
  db.function("now", () => "2026-12-08T12:00:00Z");
  db.exec(`create table manta_document_job (
    id text primary key, status text, attempt_id text, attempt_count integer default 0,
    requested_by text, requested_at text,
    recovery_count integer default 0, execution_version integer default 1, deleted_at text, cancel_requested integer default 0,
    heartbeat_at text, lease_expires_at text, updated_at text default '2026-12-08T10:00:00Z',
    workflow_transaction_id text, workflow_step_id text, error_code text, progress text,
    upload_file_id text, workspace_path text);
    create table manta_document_continuation (id text primary key, continuation_key text, status text default 'pending', deleted_at text,
    last_error text, acknowledged_at text, updated_at text);`);
  const manager = {
    execute: async (sql: string, values: any[] = []) => {
      if (sql.includes("pg_advisory_xact_lock")) return [];
      return db.prepare(sql.replace(/ for update(?: skip locked)?/gi, "")
        .replace("count(*)::int", "count(*)")
        .replace("now() + (? * interval '1 millisecond')", "datetime(now(), '+' || ? || ' milliseconds')"))
        .all(...values);
    },
    flush: async () => {},
  };
  const service: any = Object.create(DocumentsModuleService.prototype);
  Object.assign(service, { maxConcurrency: 2, leaseMs: 30000, maxRecoveryAttempts: 2 });
  service.updateDocumentJobs = async ({ id, ...data }: any) => {
    const keys = Object.keys(data);
    db.prepare(`update manta_document_job set ${keys.map(key => `${key} = ?`).join(", ")} where id = ?`)
      .run(...keys.map(key => typeof data[key] === "boolean" ? Number(data[key]) : data[key] instanceof Date ? data[key].toISOString() : typeof data[key] === "object" && data[key] !== null ? JSON.stringify(data[key]) : data[key]), id);
  };
  return { db, manager, service, context: { manager, transactionManager: manager } };
}

test("expired workers have two recoveries then become terminal without losing total attempts", async () => {
  const { db, service, context } = fixture();
  db.exec("insert into manta_document_job (id,status) values ('job','queued')");
  for (let attempt = 1; attempt <= 3; attempt++) {
    const job = await service.claimDocumentJob("job", `attempt-${attempt}`, context);
    assert.equal(job.status, "running");
    assert.equal(job.attempt_count, attempt);
    assert.equal(job.recovery_count, attempt - 1);
    db.exec("update manta_document_job set lease_expires_at = '2026-12-08T11:00:00Z'");
  }
  const lost = await service.claimDocumentJob("job", "attempt-4", context);
  assert.equal(lost.status, "failed");
  assert.equal(lost.error_code, "WORKER_LOST");
  assert.equal(lost.attempt_count, 3);
  assert.equal(lost.recovery_count, 2);
  const retry = await service.controlDocumentJob("job", "retry", context);
  assert.equal(retry.recovery_count, 0);
  assert.equal(retry.attempt_count, 3);
  db.close();
});

test("retry refuses an unacknowledged native transaction and a new cycle gets a distinct dispatch identity", async () => {
  const { db, service, context } = fixture();
  db.exec("insert into manta_document_job (id,status,workflow_transaction_id) values ('job','cancelled','old-native-run')");
  await assert.rejects(service.controlDocumentJob("job", "retry", context), /acknowledged/);
  await service.acknowledgeDocumentJob("job", "old-native-run", context);
  await service.controlDocumentJob("job", "retry", context);
  const first = await service.prepareDocumentJobDispatch("job", context);
  const duplicate = await service.prepareDocumentJobDispatch("job", context);
  assert.equal(first.workflow_transaction_id, duplicate.workflow_transaction_id);
  db.exec("update manta_document_job set status = 'cancelled'");
  await service.acknowledgeDocumentJob("job", first.workflow_transaction_id, context);
  await service.controlDocumentJob("job", "retry", context);
  const next = await service.prepareDocumentJobDispatch("job", context);
  assert.notEqual(next.workflow_transaction_id, first.workflow_transaction_id);
  db.close();
});

test("reconciliation prioritizes abandoned work over a hundred old terminal cleanup failures and rotates failures", async () => {
  const { db, service, context } = fixture();
  for (let i = 0; i < 101; i++) db.prepare("insert into manta_document_job(id,status,workspace_path) values (?,'failed','/cleanup')").run(`terminal-${String(i).padStart(3,"0")}`);
  db.exec("insert into manta_document_job(id,status,updated_at) values ('queued','queued','2026-12-08T11:00:00Z'); insert into manta_document_job(id,status,lease_expires_at,updated_at) values ('expired','uploading','2026-12-08T11:00:00Z','2026-12-08T11:01:00Z')");
  const first = await service.listDocumentJobsForReconciliation(context);
  assert.deepEqual(first.slice(0, 2).map((job: any) => job.id), ["expired", "queued"]);
  for (const job of first) await service.deferDocumentJobReconciliation(job.id, context);
  const second = await service.listDocumentJobsForReconciliation(context);
  assert.equal(second[2].id, "terminal-098");
  db.close();
});

test("continuation requests a transactional row lock and acknowledges after callback completion", async () => {
  const { db, service, context, manager } = fixture();
  db.exec("insert into manta_document_continuation(id) values ('wait')");
  const execute = manager.execute;
  let locked = false;
  manager.execute = async (sql: string, values: any[]) => {
    if (/select .*manta_document_continuation.*for update skip locked/i.test(sql)) locked = true;
    if (sql.includes("status = 'acknowledged'")) assert.equal(locked, true);
    return execute(sql, values);
  };
  let delivered = 0;
  await service.withDocumentContinuation("wait", async () => { assert.equal(locked,true); delivered++; return true; }, context);
  await service.withDocumentContinuation("wait", async () => { delivered++; return true; }, context);
  assert.equal(delivered,1);
  assert.equal(db.prepare("select status from manta_document_continuation").get()!.status, "acknowledged");
  db.close();
});

test("discovered Documents migrations do not expose the historical Purchase Rules timestamp", () => {
  const files = readdirSync(new URL("../src/modules/documents/migrations", import.meta.url));
  assert.equal(files.includes("Migration20261124010000.ts"), false);
});


test("continuation failures remain pending, rotate, and skipped locks do not invoke a callback", async () => {
  const { db, service, context, manager } = fixture();
  db.exec("insert into manta_document_continuation(id) values ('wait')");
  await service.withDocumentContinuation("wait", async () => { throw Error("engine unavailable"); }, context);
  const pending = db.prepare("select * from manta_document_continuation").get()!;
  assert.equal(pending.status, "pending");
  assert.equal(pending.last_error, "CONTINUATION_DELIVERY_PENDING");
  assert.equal(pending.updated_at, "2026-12-08T12:00:00Z");
  manager.execute = async () => [];
  let called = false;
  await service.withDocumentContinuation("wait", async () => { called = true; return true; }, context);
  assert.equal(called, false);
  db.close();
});

test("continuation key lookup includes acknowledged records and excludes unrelated parent keys", async () => {
  const { db, service, context } = fixture();
  db.exec("insert into manta_document_continuation(id,continuation_key,status) values ('wait','alias:tx:step:invoke','acknowledged')");
  assert.equal(await service.hasDocumentContinuation("alias:tx:step:invoke", context), true);
  assert.equal(await service.hasDocumentContinuation("other:tx:step:invoke", context), false);
  db.exec("update manta_document_continuation set deleted_at = now()");
  assert.equal(await service.hasDocumentContinuation("alias:tx:step:invoke", context), false);
  db.close();
});
