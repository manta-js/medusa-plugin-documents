import assert from "node:assert/strict";
import test from "node:test";
import { createDocumentWatcher } from "../src/admin/lib/completion-watcher";

const job = (status = "queued", requested_by: unknown = { type: "user", id: "alice", name: "Alice Owen" }) => ({ id: "job", filename: "report.pdf", status, requested_by, requested_at: "2026-12-10T09:00:00Z" });
function fixture(options: { actor?: string; enabled?: boolean; requester?: unknown; statuses?: string[]; failOnce?: boolean } = {}) {
  const notices: string[] = [];
  let actor = options.actor ?? "alice";
  let reads = 0;
  let waits = 0;
  let fail = options.failOnce;
  const statuses = [...(options.statuses ?? ["queued", "ready"])];
  const watcher = createDocumentWatcher({
    async request<T>(path: string): Promise<T> {
      if (path === "/admin/users/me") return { user: { id: actor } } as T;
      if (path.endsWith("/settings")) return { admin: { completion_toasts: options.enabled ?? true } } as T;
      reads++;
      if (fail) { fail = false; throw new Error("Temporary network error"); }
      return { document: job(statuses.length > 1 ? statuses.shift()! : statuses[0], options.requester) } as T;
    },
    notify(document) { notices.push(document.status); },
    async wait() { waits++; },
    now: () => waits * 1000,
  });
  return { watcher, notices, reads: () => reads, actor: (id: string) => { actor = id; } };
}

test("only initiating Alice is notified, including after a transient read failure", async () => {
  const f = fixture({ failOnce: true });
  await f.watcher("job");
  assert.deepEqual(f.notices, ["ready"]);
  assert.equal(f.reads(), 4);
});
test("Bob, workflows, system jobs and historic jobs never notify", async () => {
  for (const options of [{ actor: "bob" }, { requester: { type: "workflow", name: "Nightly" } }, { requester: { type: "system" } }, { requester: null }]) {
    const f = fixture(options); await f.watcher("job"); assert.deepEqual(f.notices, []);
  }
});
test("configuration disables tracking and concurrent/repeated subscriptions deduplicate", async () => {
  const disabled = fixture({ enabled: false }); await disabled.watcher("job"); assert.equal(disabled.reads(), 0);
  const f = fixture(); await Promise.all([f.watcher("job"), f.watcher("job")]); await f.watcher("job");
  assert.deepEqual(f.notices, ["ready"]);
});
test("failed and cancelled states notify once", async () => {
  for (const status of ["failed", "cancelled"]) { const f = fixture({ statuses: [status] }); await f.watcher("job"); assert.deepEqual(f.notices, [status]); }
});
test("authentication changes stop an active subscription", async () => {
  const f = fixture(); const pending = f.watcher("job"); f.actor("bob"); await pending; assert.deepEqual(f.notices, []);
});

test("same document retry is a new generation and notifies the actor who retries", async () => {
  const notices: string[] = [];
  let actor = "alice";
  let requested_at = "2026-12-10T09:00:00Z";
  const watcher = createDocumentWatcher({
    async request<T>(path: string): Promise<T> {
      if (path === "/admin/users/me") return { user: { id: actor } } as T;
      if (path.endsWith("/settings")) return { admin: { completion_toasts: true } } as T;
      return { document: { ...job("ready", { type: "user", id: actor, name: actor }), requested_at } } as T;
    },
    notify(document) { notices.push(`${document.requested_by?.type}:${document.requested_at}`); },
    async wait() {}, now: Date.now,
  });
  await watcher("job"); await watcher("job");
  actor = "bob"; requested_at = "2026-12-10T10:00:00Z"; await watcher("job");
  requested_at = "2026-12-10T11:00:00Z"; await watcher("job");
  assert.equal(notices.length, 3);
});
test("permanent read failures and a job that never completes release subscriptions", async () => {
  for (const fail of [true, false]) {
    let reads = 0;
    const watcher = createDocumentWatcher({
      async request<T>(path: string): Promise<T> {
        if (path === "/admin/users/me") return { user: { id: "alice" } } as T;
        if (path.endsWith("/settings")) return { admin: { completion_toasts: true } } as T;
        reads++; if (fail) throw new Error("Unavailable"); return { document: job() } as T;
      },
      notify() { assert.fail("Unfinished job should not notify"); }, async wait() {}, now: () => 0,
    });
    await watcher("job"); assert.equal(reads, fail ? 3 : 1800);
    await watcher("job"); assert.equal(reads, fail ? 6 : 3600);
  }
});
