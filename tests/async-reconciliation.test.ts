import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import DocumentsModuleService from "../src/modules/documents/service";

test("reconciliation capacity excludes live leases even when one hundred running jobs are older", async () => {
  const db = new DatabaseSync(":memory:");
  db.function("now", () => "2026-11-25T12:00:00.000Z");
  db.exec(
    `create table manta_document_job (id text, status text, deleted_at text, lease_expires_at text, upload_file_id text, workspace_path text, workflow_transaction_id text, workflow_step_id text, updated_at text);`,
  );
  const insert = db.prepare(
    "insert into manta_document_job (id,status,lease_expires_at,updated_at,workspace_path) values (?,?,?,?,?)",
  );
  for (let i = 0; i < 100; i++)
    insert.run(
      `active-${i}`,
      "running",
      "2026-11-25T12:01:00.000Z",
      "2026-11-25T10:00:00.000Z",
      "/active-workspace",
    );
  insert.run("queued", "queued", null, "2026-11-25T11:00:00.000Z", null);
  insert.run(
    "terminal",
    "failed",
    null,
    "2026-11-25T11:01:00.000Z",
    "/cleanup-workspace",
  );
  insert.run(
    "expired",
    "uploading",
    "2026-11-25T11:59:00.000Z",
    "2026-11-25T11:02:00.000Z",
    "/stale-workspace",
  );
  const manager = { execute: async (sql: string) => db.prepare(sql).all() };
  const service = Object.create(
    DocumentsModuleService.prototype,
  ) as DocumentsModuleService;
  const jobs = await service.listDocumentJobsForReconciliation({
    manager,
  } as never);
  assert.deepEqual(
    jobs.map((job: any) => job.id),
    ["expired", "queued", "terminal"],
  );
  db.close();
});
test("redispatch advances queued rows so a full first batch cannot starve later admissions", async () => {
  const db = new DatabaseSync(":memory:");
  db.function("now", () => "2026-11-25T12:00:00.000Z");
  db.exec(
    `create table manta_document_job (id text, status text, deleted_at text, lease_expires_at text, upload_file_id text, workspace_path text, workflow_transaction_id text, workflow_step_id text, updated_at text, attempt_count integer);`,
  );
  const insert = db.prepare(
    "insert into manta_document_job (id,status,attempt_count,updated_at) values (?,'queued',0,?)",
  );
  for (let i = 0; i < 101; i++)
    insert.run(
      `queued-${String(i).padStart(3, "0")}`,
      "2026-11-25T11:00:00.000Z",
    );
  const manager = {
    execute: async (sql: string, bindings: any[] = []) =>
      db.prepare(sql.replace(" for update", "")).all(...bindings),
  };
  const service = Object.create(
    DocumentsModuleService.prototype,
  ) as DocumentsModuleService;
  const context: any = { manager, transactionManager: manager };
  const first = await service.listDocumentJobsForReconciliation(context);
  assert.equal(first.length, 100);
  assert.equal(
    first.some((job: any) => job.id === "queued-100"),
    false,
  );
  for (const job of first)
    await service.prepareDocumentJobDispatch(job.id, context);
  const second = await service.listDocumentJobsForReconciliation(context);
  assert.equal(second[0].id, "queued-100");
  db.close();
});
test("admission returns database defaults when native create returns a sparse DTO", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec(
    `create table manta_document_job (id text, owner_scope text, idempotency_key text, fingerprint text, status text default 'queued', deleted_at text);`,
  );
  let pendingInsert: (() => void) | undefined;
  const manager = {
    execute: async (sql: string, bindings: any[] = []) =>
      sql.includes("pg_advisory_xact_lock")
        ? []
        : db.prepare(sql).all(...bindings),
    // Native2.23 persists the entity without flushing; verified by D30's rollback probe.
    flush: async () => {
      pendingInsert?.();
      pendingInsert = undefined;
    },
  };
  const service = Object.create(
    DocumentsModuleService.prototype,
  ) as DocumentsModuleService;
  service.createDocumentJobs = (async (data: any) => {
    pendingInsert = () => {
      db.prepare(
        "insert into manta_document_job (id,owner_scope,idempotency_key,fingerprint) values (?,?,?,?)",
      ).run(
        "djob_sparse",
        data.owner_scope,
        data.idempotency_key,
        data.fingerprint,
      );
    };
    return { id: "djob_sparse" };
  }) as any;
  const row = await service.admitDocumentJob(
    {
      owner_scope: "owner",
      idempotency_key: "key",
      fingerprint: "fingerprint",
    },
    { manager, transactionManager: manager } as never,
  );
  assert.equal(row.id, "djob_sparse");
  assert.equal(row.status, "queued");
  db.close();
});
test("ready publication flushes staged native ORM updates before reading the full result", async () => {
  const db = new DatabaseSync(":memory:");
  db.function("now", () => "2026-11-25T12:00:00.000Z");
  db.exec(`create table manta_document_job (id text, status text, attempt_id text, lease_expires_at text, deleted_at text, cancel_requested integer, file_id text);
    create table manta_document_upload_orphan (job_id text, attempt_id text, file_id text);
    insert into manta_document_job values ('job','uploading','attempt','2026-11-25T12:01:00.000Z',null,0,null);
    insert into manta_document_upload_orphan values ('job','attempt','file-key');
    alter table manta_document_job add column ready_event_pending boolean not null default false;`);
  let pending: (() => void) | undefined;
  const manager = {
    execute: async (sql: string, bindings: any[] = []) =>
      db.prepare(sql.replace(" for update", "")).all(...bindings),
    flush: async () => {
      pending?.();
      pending = undefined;
    },
  };
  const service = Object.create(
    DocumentsModuleService.prototype,
  ) as DocumentsModuleService;
  service.updateDocumentJobs = (async (data: any) => {
    pending = () => {
      db.prepare(
        "update manta_document_job set status = ?, file_id = ?, ready_event_pending = ? where id = ?",
      ).run(data.status, data.file_id, Number(data.ready_event_pending), data.id);
    };
    return { ...data };
  }) as any;
  const ready = await service.fenceDocumentJob(
    "job",
    "attempt",
    { status: "ready", file_id: "file-key" },
    { manager, transactionManager: manager } as never,
  );
  assert.equal(ready.status, "ready");
  assert.equal(ready.file_id, "file-key");
  assert.equal(ready.ready_event_pending, 1);
  assert.equal(ready.attempt_id, "attempt");
  assert.equal(
    db
      .prepare("select count(*) as count from manta_document_upload_orphan")
      .get()!.count,
    0,
  );
  db.close();
});

test("upload cleanup reads the canonical reference and lease under the transaction lock", async () => {
  const db = new DatabaseSync(":memory:");
  db.function("now", () => "2026-11-25T12:00:00.000Z");
  db.exec(
    "create table manta_document_job (id text,attempt_id text,status text,file_id text,lease_expires_at text);",
  );
  db.prepare("insert into manta_document_job values (?,?,?,?,?)").run(
    "job",
    "attempt",
    "ready",
    "canonical",
    "2026-11-25T11:00:00.000Z",
  );
  const manager = {
    execute: async (sql: string, bindings: any[] = []) =>
      db.prepare(sql.replace(" for update", "")).all(...bindings),
  };
  const service = Object.create(
    DocumentsModuleService.prototype,
  ) as DocumentsModuleService;
  const context: any = { manager, transactionManager: manager };
  assert.equal(
    await service.documentUploadCleanupState(
      "job",
      "attempt",
      "canonical",
      context,
    ),
    "referenced",
  );
  db.prepare(
    "update manta_document_job set status=?,file_id=null,lease_expires_at=?",
  ).run("uploading", "2026-11-25T12:01:00.000Z");
  assert.equal(
    await service.documentUploadCleanupState(
      "job",
      "attempt",
      "partial",
      context,
    ),
    "active",
  );
  assert.equal(
    await service.documentUploadCleanupState(
      "job",
      "older-attempt",
      "partial",
      context,
    ),
    "unreferenced",
  );
  db.prepare("update manta_document_job set lease_expires_at=?").run(
    "2026-11-25T11:59:00.000Z",
  );
  assert.equal(
    await service.documentUploadCleanupState(
      "job",
      "attempt",
      "partial",
      context,
    ),
    "unreferenced",
  );
  assert.equal(
    await service.documentUploadCleanupState(
      "missing",
      "attempt",
      "partial",
      context,
    ),
    "unreferenced",
  );
  db.close();
});

test("retry clears the previous attempt progress before the job is queued again", async () => {
  const row: any = { id: "job-retry", status: "failed", progress: { completed: 6, total: 6 }, error_code: "GENERATION_FAILED" };
  let pending: any;
  const manager = {
    execute: async () => [{ ...row }],
    flush: async () => { Object.assign(row, pending); },
  };
  const service = Object.create(DocumentsModuleService.prototype) as DocumentsModuleService;
  service.updateDocumentJobs = (async (data: any) => { pending = data; }) as any;
  const retried = await service.controlDocumentJob("job-retry", "retry", { manager, transactionManager: manager } as never);
  assert.equal(retried.status, "queued");
  assert.equal(retried.progress, null);
  assert.equal(retried.error_code, null);
});
