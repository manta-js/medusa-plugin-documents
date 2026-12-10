import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import DocumentsModuleService from "../src/modules/documents/service";

function fixture() {
  const db = new DatabaseSync(":memory:");
  db.function("now", () => "2026-12-10T12:00:00Z");
  db.exec(`create table manta_document_job (id text primary key, status text, file_id text, ready_event_pending boolean not null default false, deleted_at text, updated_at text);
    insert into manta_document_job(id,status,file_id,ready_event_pending) values ('new','ready','file-new',true),('old','ready','file-old',false),('failed','failed',null,false),('cancelled','cancelled',null,false),('incomplete','ready',null,true);`);
  const locks = new Set<string>();
  const manager = { execute: async (sql: string, values: any[] = []) => {
    if (sql.includes("for update skip locked")) {
      if (locks.has(values[0])) return [];
      locks.add(values[0]);
    }
    return db.prepare(sql.replace(" for update skip locked", "")).all(...values);
  } };
  const service: any = Object.create(DocumentsModuleService.prototype);
  service.dispatchTimeoutMs = 20;
  const context = { manager, transactionManager: manager };
  const deliver = async (id: string, publish: any) => {
    try { await service.withDocumentReadyEvent(id, publish, context); }
    finally { locks.delete(id); }
  };
  return { db, service, context, deliver };
}

test("durable publication excludes old Ready, failed, cancelled and incomplete files", async () => {
  const f = fixture();
  assert.deepEqual((await f.service.listPendingDocumentReadyEvents(undefined, f.context)).map((r: any) => r.id), ["new"]);
  const events: any[] = [];
  for (const id of ["old", "failed", "cancelled", "incomplete", "new"]) await f.deliver(id, async (data: any) => events.push(data));
  assert.deepEqual(events, [{ job_id: "new", file_id: "file-new" }]);
  assert.equal(f.db.prepare("select ready_event_pending from manta_document_job where id='new'").get()!.ready_event_pending, 0);
  f.db.close();
});

test("failed and stalled bus delivery retain durable pending for later retry", async () => {
  const f = fixture();
  for (const publish of [async () => { throw Error("offline"); }, async () => new Promise(() => {})]) {
    await f.deliver("new", publish);
    assert.equal(f.db.prepare("select ready_event_pending from manta_document_job where id='new'").get()!.ready_event_pending, 1);
  }
  let delivered = 0;
  await f.deliver("new", async () => { delivered++; });
  assert.equal(delivered, 1);
  assert.equal((await f.service.listPendingDocumentReadyEvents(undefined, f.context)).length, 0);
  f.db.close();
});

test("concurrent emitters skip a row while native bus acceptance is pending", async () => {
  const f = fixture();
  let release!: () => void;
  let entered!: () => void;
  const start = new Promise<void>(resolve => { entered = resolve; });
  const blocked = new Promise<void>(resolve => { release = resolve; });
  let delivered = 0;
  const first = f.deliver("new", async () => { delivered++; entered(); await blocked; });
  await start;
  await f.deliver("new", async () => { delivered++; });
  assert.equal(delivered, 1);
  release();
  await first;
  f.db.close();
});

test("acceptance before lost database acknowledgement can replay, preserving Ready and File", async () => {
  const f = fixture();
  let accepted = 0;
  // Model rollback of a transaction whose post-acceptance commit was lost.
  f.db.exec("begin");
  await f.deliver("new", async () => { accepted++; });
  f.db.exec("rollback");
  await f.deliver("new", async () => { accepted++; });
  assert.equal(accepted, 2);
  const job = f.db.prepare("select status,file_id,ready_event_pending from manta_document_job where id='new'").get();
  assert.deepEqual({ ...job }, { status: "ready", file_id: "file-new", ready_event_pending: 0 });
  f.db.close();
});
