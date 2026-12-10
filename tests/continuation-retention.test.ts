import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import DocumentsModuleService from "../src/modules/documents/service";
import { runDocumentWorker } from "../src/lib/document-worker";

const DAY = 24 * 60 * 60 * 1000;

test("continuation retention defaults to seven days and rejects unbounded or invalid windows", () => {
  const service: any = new DocumentsModuleService({});
  assert.equal(service.continuationRetentionMs, 7 * DAY);
  for (const value of [0, -1, 999, 1000.5, 365 * DAY + 1, NaN, Infinity]) {
    assert.throws(() => new DocumentsModuleService({}, { continuation_retention_ms: value } as any), /continuation_retention_ms/);
  }
  for (const value of [1000, 365 * DAY]) {
    assert.equal((new DocumentsModuleService({}, { continuation_retention_ms: value } as any) as any).continuationRetentionMs, value);
  }
});

test("the native module prepare-shutdown hook drains bounded worker tasks and stops new wakeups", async () => {
  const service: any = new DocumentsModuleService({}, { cleanup_timeout_ms: 10 });
  let release!: () => void;
  let claims = 0;
  const pending = new Promise<null>(resolve => { release = () => resolve(null); });
  service.claimDocumentJob = async () => { claims++; return pending; };
  const container: any = { resolve: (key: string) => key === "manta_documents" ? service : { error() {}, warn() {} } };
  const work = runDocumentWorker(container, "shutdown-owned", { workflow_transaction_id: "owned" }).catch(error => error);
  assert.equal(typeof service.__hooks?.onApplicationPrepareShutdown, "function");
  const started = Date.now();
  await service.__hooks.onApplicationPrepareShutdown();
  assert(Date.now() - started < 500);
  await runDocumentWorker(container, "shutdown-new", { workflow_transaction_id: "new" });
  release();
  const result = await work;
  if (result instanceof Error) assert.match(result.message, /claim timed out/);
  assert.equal(claims, 1);
});

test("terminal or orphan pending subscriptions expire only at or beyond their registration retention", async () => {
  const db = new DatabaseSync(":memory:");
  db.function("now", () => "2026-12-08T12:00:00.000Z");
  db.exec(`create table manta_document_job (id text primary key, status text, deleted_at text);
    create table manta_document_continuation (id text primary key, job_id text, continuation_key text, status text, created_at text, updated_at text, deleted_at text, acknowledged_at text, last_error text);
    insert into manta_document_job values ('ready','ready',null),('failed','failed',null),('cancelled','cancelled',null),('running','running',null),('deleted','ready','2026-12-01T00:00:00.000Z');`);
  const insert = db.prepare("insert into manta_document_continuation (id,job_id,continuation_key,status,created_at,updated_at,deleted_at) values (?,?,?,?,?,'2026-12-08T12:00:00.000Z',?)");
  const cutoff = "2026-12-01T12:00:00.000Z";
  insert.run("boundary-ready", "ready", "parent:1:await:invoke", "pending", cutoff, null);
  insert.run("old-failed", "failed", "parent:2:await:invoke", "pending", "2026-11-30T00:00:00.000Z", null);
  insert.run("old-cancelled", "cancelled", "parent:3:await:invoke", "pending", cutoff, null);
  insert.run("recent", "ready", "parent:4:await:invoke", "pending", "2026-12-01T12:00:00.001Z", null);
  insert.run("running", "running", "parent:5:await:invoke", "pending", cutoff, null);
  insert.run("acknowledged", "ready", "parent:6:await:invoke", "acknowledged", cutoff, null);
  insert.run("deleted-job", "deleted", "parent:7:await:invoke", "pending", cutoff, null);
  insert.run("deleted-waiter", "ready", "parent:8:await:invoke", "pending", cutoff, cutoff);
  insert.run("missing-job", "missing", "parent:9:await:invoke", "pending", cutoff, null);
  insert.run("recent-missing", "missing", "parent:10:await:invoke", "pending", "2026-12-01T12:00:00.001Z", null);
  insert.run("recent-deleted", "deleted", "parent:11:await:invoke", "pending", "2026-12-01T12:00:00.001Z", null);
  const manager = {
    execute: async (sql: string, values: any[] = []) => {
      // SQLite covers the state predicate and exact cutoff. PostgreSQL locking and
      // interval semantics require the integrated native runtime checks.
      const translated = sql.replace(" for update of c skip locked", "")
        .replace("now() - (? * interval '1 millisecond')", "strftime('%Y-%m-%dT%H:%M:%fZ', now(), '-' || (? / 1000.0) || ' seconds')");
      return db.prepare(translated).all(...values);
    },
  };
  const service: any = Object.create(DocumentsModuleService.prototype);
  service.continuationRetentionMs = 7 * DAY;
  const expired = await service.expireDocumentContinuations({ manager, transactionManager: manager });
  assert.deepEqual(expired.map((row: any) => row.id).sort(), ["boundary-ready", "deleted-job", "missing-job", "old-cancelled", "old-failed"]);
  const row = db.prepare("select * from manta_document_continuation where id='boundary-ready'").get()!;
  assert.equal(row.status, "expired");
  assert.equal(row.last_error, "CONTINUATION_RETENTION_EXPIRED");
  assert.equal(row.acknowledged_at, null);
  for (const id of ["missing-job", "deleted-job"]) {
    const orphan = db.prepare("select status, acknowledged_at from manta_document_continuation where id=?").get(id)!;
    assert.equal(orphan.status, "expired");
    assert.equal(orphan.acknowledged_at, null);
  }
  for (const id of ["recent-missing", "recent-deleted"]) {
    assert.equal(db.prepare("select status from manta_document_continuation where id=?").get(id)!.status, "pending");
  }
  assert.equal(await service.hasDocumentContinuation("parent:1:await:invoke", { manager }), true);
  assert.equal((await service.listPendingDocumentContinuations(undefined, { manager })).some((candidate: any) => candidate.id === "boundary-ready"), false);
  assert.equal(db.prepare("select count(*) as count from manta_document_continuation").get()!.count, 11);
  assert.deepEqual(await service.expireDocumentContinuations({ manager, transactionManager: manager }), []);
  db.close();
});
